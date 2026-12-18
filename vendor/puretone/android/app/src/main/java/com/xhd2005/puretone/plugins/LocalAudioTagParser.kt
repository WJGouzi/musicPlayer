package com.xhd2005.puretone.plugins

import android.content.Context
import android.net.Uri
import java.io.BufferedInputStream
import java.io.InputStream
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets

data class ExtractedAudioTags(
    val title: String = "",
    val artist: String = "",
    val album: String = "",
    val durationMs: Long = 0L,
) {
    fun hasAnyText(): Boolean = title.isNotBlank() || artist.isNotBlank() || album.isNotBlank()
}

/**
 * Pure-Kotlin, JVM-testable embedded audio metadata parser and charset cleaner.
 * Handles:
 * - GBK / GB18030 CJK tags mis-decoded as ISO-8859-1 (common in older MP3 ID3v1/v2.3 files)
 * - Direct ID3v2.2 / v2.3 / v2.4 header frame parsing (TIT2, TPE1, TPE2, TALB)
 * - Direct FLAC VORBIS_COMMENT block parsing (TITLE, ARTIST, ALBUMARTIST, ALBUM)
 * - Graceful merging with Android MediaStore + filename inference
 */
object LocalAudioTagParser {

    private val GB18030: Charset by lazy {
        runCatching { Charset.forName("GB18030") }
            .recoverCatching { Charset.forName("GBK") }
            .getOrDefault(StandardCharsets.UTF_8)
    }

    private val UNKNOWN_VALUES = setOf(
        "",
        "<unknown>",
        "unknown",
        "unknown artist",
        "unknown album",
        "未知歌手",
        "未知专辑",
        "未知艺术家",
        "null",
    )

    fun isUnknownTagValue(raw: String?): Boolean {
        val clean = raw?.trim().orEmpty()
        if (clean.isEmpty()) return true
        return clean.lowercase() in UNKNOWN_VALUES
    }

    fun containsCjk(text: String): Boolean {
        for (ch in text) {
            val code = ch.code
            if (code in 0x4E00..0x9FFF || code in 0x3400..0x4DBF || code in 0x3040..0x30FF || code in 0xAC00..0xD7AF) {
                return true
            }
        }
        return false
    }

    /**
     * Repairs classic MP3 ID3 Latin-1 mojibake where GBK/GB18030 bytes were read as ISO-8859-1.
     * Leaves valid ASCII, UTF-8 CJK, and European accented Latin strings untouched.
     */
    fun repairMojibake(raw: String?): String {
        val cleaned = raw?.replace("\u0000", "")?.trim().orEmpty()
        if (cleaned.isEmpty()) return ""
        if (containsCjk(cleaned)) return cleaned

        var highLatinCount = 0
        for (ch in cleaned) {
            val code = ch.code
            if (code > 0xFF) return cleaned
            if (code in 0x80..0xFF) highLatinCount += 1
        }
        if (highLatinCount < 2) return cleaned

        val rawBytes = cleaned.toByteArray(StandardCharsets.ISO_8859_1)
        val decoded = runCatching { String(rawBytes, GB18030).trim() }.getOrDefault("")
        if (decoded.isEmpty() || decoded.contains('\uFFFD')) return cleaned
        // Accept GB18030 repair only when it genuinely recovers CJK characters
        return if (containsCjk(decoded)) decoded else cleaned
    }

    fun parseFlacVorbisComments(input: InputStream): ExtractedAudioTags? {
        val bis = if (input is BufferedInputStream) input else BufferedInputStream(input, 8192)
        val magic = ByteArray(4)
        if (!readFully(bis, magic) || String(magic, StandardCharsets.US_ASCII) != "fLaC") {
            return null
        }

        var blocksRead = 0
        while (blocksRead < 32) {
            blocksRead += 1
            val hdr = ByteArray(4)
            if (!readFully(bis, hdr)) break
            val isLast = (hdr[0].toInt() and 0x80) != 0
            val blockType = hdr[0].toInt() and 0x7F
            val length = ((hdr[1].toInt() and 0xFF) shl 16) or
                ((hdr[2].toInt() and 0xFF) shl 8) or
                (hdr[3].toInt() and 0xFF)

            if (blockType == 4 && length in 8..(2 * 1024 * 1024)) {
                val payload = ByteArray(length)
                if (!readFully(bis, payload)) return null
                return decodeVorbisCommentPayload(payload)
            } else {
                if (length > 0 && !skipFully(bis, length.toLong())) break
            }
            if (isLast) break
        }
        return null
    }

    private fun decodeVorbisCommentPayload(payload: ByteArray): ExtractedAudioTags? {
        var offset = 0
        if (payload.size < 8) return null
        val vendorLen = readLittleEndianInt(payload, offset)
        offset += 4
        if (vendorLen < 0 || offset + vendorLen + 4 > payload.size) return null
        offset += vendorLen

        val commentCount = readLittleEndianInt(payload, offset).coerceIn(0, 256)
        offset += 4

        var title = ""
        var artist = ""
        var albumArtist = ""
        var album = ""

        for (i in 0 until commentCount) {
            if (offset + 4 > payload.size) break
            val len = readLittleEndianInt(payload, offset)
            offset += 4
            if (len <= 0 || offset + len > payload.size) break
            val entry = String(payload, offset, len, StandardCharsets.UTF_8)
            offset += len
            val eq = entry.indexOf('=')
            if (eq <= 0) continue
            val key = entry.substring(0, eq).trim().uppercase()
            val value = repairMojibake(entry.substring(eq + 1))
            if (isUnknownTagValue(value)) continue
            when (key) {
                "TITLE" -> if (title.isEmpty()) title = value
                "ARTIST" -> artist = if (artist.isEmpty()) value else if (!artist.contains(value)) "$artist / $value" else artist
                "ALBUMARTIST", "ALBUM ARTIST" -> if (albumArtist.isEmpty()) albumArtist = value
                "ALBUM" -> if (album.isEmpty()) album = value
            }
        }

        val finalArtist = artist.ifEmpty { albumArtist }
        val result = ExtractedAudioTags(title = title, artist = finalArtist, album = album)
        return if (result.hasAnyText()) result else null
    }

    fun parseId3v2Frames(input: InputStream): ExtractedAudioTags? {
        val bis = if (input is BufferedInputStream) input else BufferedInputStream(input, 8192)
        val header = ByteArray(10)
        if (!readFully(bis, header)) return null
        if (header[0] != 'I'.code.toByte() || header[1] != 'D'.code.toByte() || header[2] != '3'.code.toByte()) {
            return null
        }
        val majorVersion = header[3].toInt() and 0xFF
        if (majorVersion !in 2..4) return null
        val flags = header[5].toInt() and 0xFF
        val tagSize = ((header[6].toInt() and 0x7F) shl 21) or
            ((header[7].toInt() and 0x7F) shl 14) or
            ((header[8].toInt() and 0x7F) shl 7) or
            (header[9].toInt() and 0x7F)
        if (tagSize <= 0) return null

        val readLimit = tagSize.coerceAtMost(512 * 1024)
        val buf = ByteArray(readLimit)
        val actualLen = readUpTo(bis, buf)
        if (actualLen <= 0) return null

        var pos = 0
        // Skip extended header if present (v2.3 / v2.4)
        if ((flags and 0x40) != 0 && majorVersion >= 3 && pos + 4 <= actualLen) {
            val extSize = if (majorVersion == 4) {
                readSynchsafeInt(buf, pos)
            } else {
                readBigEndianInt(buf, pos) + 4
            }
            if (extSize in 4..(actualLen - pos)) {
                pos += extSize
            }
        }

        var title = ""
        var artist = ""
        var albumArtist = ""
        var album = ""

        val frameHeaderLen = if (majorVersion == 2) 6 else 10
        while (pos + frameHeaderLen <= actualLen) {
            if (buf[pos].toInt() == 0) break // padding
            val frameId: String
            val frameSize: Int
            if (majorVersion == 2) {
                frameId = String(buf, pos, 3, StandardCharsets.ISO_8859_1)
                frameSize = ((buf[pos + 3].toInt() and 0xFF) shl 16) or
                    ((buf[pos + 4].toInt() and 0xFF) shl 8) or
                    (buf[pos + 5].toInt() and 0xFF)
            } else {
                frameId = String(buf, pos, 4, StandardCharsets.ISO_8859_1)
                frameSize = if (majorVersion == 4) {
                    readSynchsafeInt(buf, pos + 4)
                } else {
                    readBigEndianInt(buf, pos + 4)
                }
            }
            pos += frameHeaderLen
            if (frameSize <= 0 || pos + frameSize > actualLen) break

            val normalizedId = when (frameId) {
                "TIT2", "TT2" -> "TITLE"
                "TPE1", "TP1" -> "ARTIST"
                "TPE2", "TP2" -> "ALBUMARTIST"
                "TALB", "TAL" -> "ALBUM"
                else -> ""
            }
            if (normalizedId.isNotEmpty() && frameSize > 1) {
                val decoded = decodeId3TextFrame(buf, pos, frameSize)
                if (!isUnknownTagValue(decoded)) {
                    when (normalizedId) {
                        "TITLE" -> if (title.isEmpty()) title = decoded
                        "ARTIST" -> if (artist.isEmpty()) artist = decoded
                        "ALBUMARTIST" -> if (albumArtist.isEmpty()) albumArtist = decoded
                        "ALBUM" -> if (album.isEmpty()) album = decoded
                    }
                }
            }
            pos += frameSize
            if (title.isNotEmpty() && artist.isNotEmpty() && album.isNotEmpty()) break
        }

        val finalArtist = artist.ifEmpty { albumArtist }
        val result = ExtractedAudioTags(title = title, artist = finalArtist, album = album)
        return if (result.hasAnyText()) result else null
    }

    private fun decodeId3TextFrame(buf: ByteArray, offset: Int, length: Int): String {
        if (length <= 1) return ""
        val encoding = buf[offset].toInt() and 0xFF
        val dataStart = offset + 1
        val dataLen = length - 1
        val raw = when (encoding) {
            0 -> {
                // ISO-8859-1 (often actually GBK/GB18030 in Chinese MP3 libraries)
                val latin = String(buf, dataStart, dataLen, StandardCharsets.ISO_8859_1)
                repairMojibake(latin)
            }
            1 -> runCatching { String(buf, dataStart, dataLen, StandardCharsets.UTF_16) }.getOrDefault("")
            2 -> runCatching { String(buf, dataStart, dataLen, StandardCharsets.UTF_16BE) }.getOrDefault("")
            3 -> String(buf, dataStart, dataLen, StandardCharsets.UTF_8)
            else -> repairMojibake(String(buf, dataStart, dataLen, StandardCharsets.ISO_8859_1))
        }
        return raw.replace("\u0000", " / ").trim().trim('/').trim()
    }

    fun parseEmbeddedTagsFromUri(context: Context, contentUri: String, formatHint: String): ExtractedAudioTags? {
        val uri = runCatching { Uri.parse(contentUri) }.getOrNull() ?: return null
        val upper = formatHint.uppercase()
        return runCatching {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                val bis = BufferedInputStream(stream, 8192)
                bis.mark(16)
                val head = ByteArray(4)
                val n = bis.read(head)
                bis.reset()
                if (n < 3) return null
                when {
                    head[0] == 'f'.code.toByte() && head[1] == 'L'.code.toByte() && head[2] == 'a'.code.toByte() ->
                        parseFlacVorbisComments(bis)
                    head[0] == 'I'.code.toByte() && head[1] == 'D'.code.toByte() && head[2] == '3'.code.toByte() ->
                        parseId3v2Frames(bis)
                    upper == "FLAC" -> parseFlacVorbisComments(bis)
                    upper == "MP3" -> parseId3v2Frames(bis)
                    else -> null
                }
            }
        }.getOrNull()
    }

    fun mergeBestLocalTags(
        mediaStoreTitle: String,
        mediaStoreArtist: String,
        mediaStoreAlbum: String,
        embedded: ExtractedAudioTags?,
        displayName: String,
        inferredTitle: String,
        inferredArtist: String,
    ): ExtractedAudioTags {
        val baseNoExt = displayName.substringBeforeLast('.').trim()

        val cleanMsTitle = repairMojibake(mediaStoreTitle)
        val cleanMsArtist = repairMojibake(mediaStoreArtist)
        val cleanMsAlbum = repairMojibake(mediaStoreAlbum)

        val embTitle = repairMojibake(embedded?.title)
        val embArtist = repairMojibake(embedded?.artist)
        val embAlbum = repairMojibake(embedded?.album)

        val msTitleLooksFilename = cleanMsTitle.isEmpty() ||
            cleanMsTitle.equals(baseNoExt, ignoreCase = true) ||
            cleanMsTitle.equals(displayName, ignoreCase = true)

        val finalTitle = when {
            !isUnknownTagValue(embTitle) && !embTitle.equals(displayName, ignoreCase = true) -> embTitle
            !isUnknownTagValue(cleanMsTitle) && !msTitleLooksFilename -> cleanMsTitle
            inferredTitle.isNotEmpty() -> inferredTitle
            !isUnknownTagValue(cleanMsTitle) -> cleanMsTitle
            else -> baseNoExt.ifEmpty { "本地音频" }
        }

        val finalArtist = when {
            !isUnknownTagValue(embArtist) -> embArtist
            !isUnknownTagValue(cleanMsArtist) -> cleanMsArtist
            inferredArtist.isNotEmpty() -> inferredArtist
            else -> "未知歌手"
        }

        val finalAlbum = when {
            !isUnknownTagValue(embAlbum) -> embAlbum
            !isUnknownTagValue(cleanMsAlbum) -> cleanMsAlbum
            else -> ""
        }

        return ExtractedAudioTags(
            title = finalTitle,
            artist = finalArtist,
            album = finalAlbum,
            durationMs = embedded?.durationMs ?: 0L,
        )
    }

    private fun readFully(input: InputStream, dst: ByteArray): Boolean {
        var offset = 0
        while (offset < dst.size) {
            val n = input.read(dst, offset, dst.size - offset)
            if (n <= 0) return false
            offset += n
        }
        return true
    }

    private fun readUpTo(input: InputStream, dst: ByteArray): Int {
        var offset = 0
        while (offset < dst.size) {
            val n = input.read(dst, offset, dst.size - offset)
            if (n <= 0) break
            offset += n
        }
        return offset
    }

    private fun skipFully(input: InputStream, bytes: Long): Boolean {
        var rem = bytes
        while (rem > 0) {
            val skipped = input.skip(rem)
            if (skipped > 0) {
                rem -= skipped
            } else {
                if (input.read() < 0) return false
                rem -= 1
            }
        }
        return true
    }

    private fun readLittleEndianInt(buf: ByteArray, offset: Int): Int {
        return (buf[offset].toInt() and 0xFF) or
            ((buf[offset + 1].toInt() and 0xFF) shl 8) or
            ((buf[offset + 2].toInt() and 0xFF) shl 16) or
            ((buf[offset + 3].toInt() and 0xFF) shl 24)
    }

    private fun readBigEndianInt(buf: ByteArray, offset: Int): Int {
        return ((buf[offset].toInt() and 0xFF) shl 24) or
            ((buf[offset + 1].toInt() and 0xFF) shl 16) or
            ((buf[offset + 2].toInt() and 0xFF) shl 8) or
            (buf[offset + 3].toInt() and 0xFF)
    }

    private fun readSynchsafeInt(buf: ByteArray, offset: Int): Int {
        return ((buf[offset].toInt() and 0x7F) shl 21) or
            ((buf[offset + 1].toInt() and 0x7F) shl 14) or
            ((buf[offset + 2].toInt() and 0x7F) shl 7) or
            (buf[offset + 3].toInt() and 0x7F)
    }
}
