package com.xhd2005.puretone.player

import android.content.Context
import android.media.MediaDataSource
import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.SimpleCache
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

// Fetch bounded ranges, including a possible MP4 index at the end of the file.
// Neither the response body nor any audio data is sent over the WebView bridge.
internal class IntroRanges(
    private val client: OkHttpClient,
    private val stream: ResolvedNativeStream,
) {
    private val blocks = mutableMapOf<Long, ByteArray>()
    private var prefixEnd = 0L
    private val chunkSize = when (stream.quality) {
        "128" -> 64 * 1024
        "320" -> 128 * 1024
        "flac" -> 384 * 1024
        else -> 640 * 1024
    }
    private val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(6)
    var length = -1L
        private set
    var bytesRead = 0
        private set
    var failure: IOException? = null
        private set

    private fun fetch(start: Long): ByteArray? {
        if (blocks.size >= 6 || (length >= 0 && start >= length)) return null
        val remaining = deadline - System.nanoTime()
        if (remaining <= 0 || Thread.currentThread().isInterrupted) throw IOException("intro timeout")
        // Android extractors may read ahead after already buffering enough
        // samples. Leave a gap before a tail index instead of pulling the body.
        if (start > 0 && start == prefixEnd && length > 0 && start >= length / 2) return null
        val wanted = if (start == prefixEnd) chunkSize else 32 * 1024
        val size = minOf(wanted, 1536 * 1024 - bytesRead)
        if (size <= 0) return null
        val builder = Request.Builder().url(stream.url)
        stream.headers.forEach { (name, value) -> builder.header(name, value) }
        val request = builder.header("Range", "bytes=$start-${start + size - 1}").build()
        val call = client.newCall(request)
        call.timeout().deadlineNanoTime(deadline)
        call.execute().use { response ->
            if (response.code == 408 || response.code == 429 || response.code >= 500) throw IOException("busy")
            if (response.code != 206 && !(start == 0L && response.code == 200)) return null
            val range = response.header("Content-Range")
            if (range != null && !range.startsWith("bytes $start-", ignoreCase = true)) return null
            val total = range?.substringAfterLast('/')?.toLongOrNull()
                ?: if (response.code == 200) response.body?.contentLength() else null
            if (total != null && total > 0) length = total
            val bytes = response.peekBody(size.toLong()).bytes()
            if (bytes.isEmpty() || (start == 0L &&
                    !AudioStreamProbe.audioPrefix(response.header("Content-Type").orEmpty(), bytes))) return null
            bytesRead += bytes.size
            blocks[start] = bytes
            if (start == prefixEnd) prefixEnd += bytes.size
            return bytes
        }
    }

    fun open() = fetch(0) != null

    @Synchronized
    fun readAt(position: Long, output: ByteArray, offset: Int, size: Int): Int {
        if (size <= 0) return 0
        if (position < 0 || failure != null) return -1
        val block = blocks.entries.firstOrNull { position >= it.key && position < it.key + it.value.size }
        val start = block?.key ?: position
        val data = block?.value ?: try {
            fetch(start) ?: return -1
        } catch (e: IOException) {
            failure = e
            return -1
        }
        val from = (position - start).toInt()
        val count = minOf(size, data.size - from)
        data.copyInto(output, offset, from, from + count)
        return count
    }

    // Commit only decoded sources. Never wait on a cache span already owned by playback.
    @OptIn(UnstableApi::class)
    fun saveTo(cache: SimpleCache) {
        val key = stream.cacheKey?.takeIf { it.isNotBlank() } ?: return
        for ((start, data) in blocks) {
            var at = start
            val end = start + data.size
            while (at < end) {
                val span = cache.startReadWriteNonBlocking(key, at, end - at) ?: break
                if (span.isCached) {
                    at = span.position + span.length
                    continue
                }
                try {
                    val count = minOf(end - at, span.length)
                    if (count <= 0) break
                    val sink = CacheDataSink.Factory().setCache(cache).createDataSink()
                    val spec = DataSpec.Builder().setUri(Uri.parse(stream.url)).setKey(key)
                        .setPosition(at).setLength(count).build()
                    sink.open(spec)
                    try {
                        sink.write(data, (at - start).toInt(), count.toInt())
                    } finally {
                        sink.close()
                    }
                    at += count
                } finally {
                    cache.releaseHoleSpan(span)
                }
            }
        }
    }
}

@OptIn(UnstableApi::class)
internal class AudioStreamProbe(base: OkHttpClient) {
    private val client = base.newBuilder().callTimeout(4, TimeUnit.SECONDS)
        .connectTimeout(2, TimeUnit.SECONDS).readTimeout(3, TimeUnit.SECONDS).build()

    // Always run on an IO worker. Null means retry later, not a bad recording.
    fun check(context: Context, stream: ResolvedNativeStream): Boolean? {
        if (stream.isTrial || stream.url.isBlank()) return false
        if (EchoPlaybackService.isLocalAudioUri(stream.url)) return true
        val cached = stream.url.startsWith("https://melune.local.cache/")
        val ranges = if (cached) null else IntroRanges(client, stream)
        return try {
            val cache = EchoPlaybackService.getOrCreateAudioCache(context)
            val source = if (ranges == null) {
                val key = stream.cacheKey ?: return false
                TrackAcousticProbe.CacheMediaDataSource(cache, stream.url, key)
            } else {
                if (!ranges.open()) return false
                object : MediaDataSource() {
                    override fun getSize() = ranges.length
                    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int) =
                        ranges.readAt(position, buffer, offset, size)
                    override fun close() = Unit
                }
            }
            val decoded = source.use {
                decoderSlots.acquire()
                try { IntroDecoder.durationUs(it) } finally { decoderSlots.release() }
            }
            val ok = decoded >= IntroDecoder.MIN_US
            if (ok) runCatching { ranges?.saveTo(cache) }
            Log.i("TingyuIntro", "decodedMs=${decoded / 1000} bytes=${ranges?.bytesRead ?: 0} ready=$ok")
            if (!ok && ranges?.failure != null) null else ok
        } catch (_: IOException) {
            null
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            null
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        private val decoderSlots = Semaphore(2, true)
        fun audioPrefix(contentType: String, bytes: ByteArray): Boolean {
            val type = contentType.lowercase()
            if (bytes.size < 4 || listOf("text/", "html", "json", "xml").any { it in type }) return false
            val first = bytes.firstOrNull { it.toInt() !in 9..13 && it.toInt() != 32 } ?: return false
            if (first.toInt().toChar() in "<{[") return false
            val prefix = String(bytes, 0, 4, Charsets.US_ASCII)
            return prefix.startsWith("ID3") || prefix in setOf("fLaC", "OggS", "RIFF", "ADIF", "FORM", "wvpk", "MAC ") ||
                bytes.any { it.toInt() !in 9..13 && it.toInt() !in 32..126 }
        }
    }
}
