package com.xhd2005.puretone

import androidx.media3.common.util.UnstableApi
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.xhd2005.puretone.player.AudioStreamProbe
import com.xhd2005.puretone.player.EchoPlaybackService
import com.xhd2005.puretone.player.ResolvedNativeStream
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
@androidx.annotation.OptIn(UnstableApi::class)
class AudioIntroInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun wave(): ByteArray {
        val length = 16000 * 6 * 2
        val b = ByteBuffer.allocate(44 + length).order(ByteOrder.LITTLE_ENDIAN)
        b.put("RIFF".toByteArray()).putInt(length + 36).put("WAVEfmt ".toByteArray()).putInt(16)
        b.putShort(1).putShort(1).putInt(16000).putInt(32000).putShort(2).putShort(16)
        b.put("data".toByteArray()).putInt(length)
        repeat(length / 2) { b.putShort((it % 200 - 100).toShort()) }
        return b.array()
    }

    private fun verify(bytes: ByteArray, playable: Boolean, quality: String = "320") {
        val cache = EchoPlaybackService.getOrCreateAudioCache(context)
        val key = "test-intro-${System.nanoTime()}"
        val track = ResolvedNativeStream("https://example.invalid/track", quality, key, 180000, false)
        val probe = AudioStreamProbe(OkHttpClient.Builder().addInterceptor { chain ->
            val req = chain.request()
            val range = req.header("Range")!!.removePrefix("bytes=").split('-')
            android.util.Log.i("IntroTest", "range=$range total=${bytes.size}")
            val start = range[0].toInt()
            val end = minOf(bytes.lastIndex, range[1].toInt())
            val body = if (start <= end) bytes.copyOfRange(start, end + 1) else byteArrayOf()
            Response.Builder().request(req).protocol(Protocol.HTTP_1_1).message("partial")
                .code(if (start <= end) 206 else 416)
                .header("Content-Range", "bytes $start-$end/${bytes.size}")
                .body(body.toResponseBody()).build()
        }.build())
        try {
            assertEquals(playable, probe.check(context, track))
            assertEquals(playable, cache.isCached(key, 0L, 4096))
            if (playable) assertFalse(cache.isCached(key, 0L, bytes.size.toLong()))
        } finally {
            cache.removeResource(key)
        }
    }

    @Test fun decodesAndReusesTheIntroButRejectsAOneSecondTruncation() {
        val track = wave()
        verify(track, true)
        verify(track.copyOf(32044), false)
    }

    @Test fun compressedFixturesWhenProvided() {
        val fixtures = InstrumentationRegistry.getArguments().getString("fixtures") ?: return
        for (file in fixtures.split(',')) {
            val bytes = context.openFileInput(file).use { it.readBytes() }
            verify(bytes, true, if (file.endsWith(".flac")) "flac" else "320")
            verify(bytes.copyOf(8192), false)
        }
    }
}
