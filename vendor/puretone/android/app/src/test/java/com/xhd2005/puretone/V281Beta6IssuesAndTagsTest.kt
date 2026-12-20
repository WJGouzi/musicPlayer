package com.xhd2005.puretone

import com.xhd2005.puretone.player.ColorOsLyricsPublisher
import com.xhd2005.puretone.player.EchoPlaybackService
import com.xhd2005.puretone.player.NativeLyricLine
import com.xhd2005.puretone.plugins.ExtractedAudioTags
import com.xhd2005.puretone.plugins.LocalAudioTagParser
import com.xhd2005.puretone.plugins.MeluneLanHostServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets

class V281Beta6IssuesAndTagsTest {

    @Test
    fun nativeShufflePrefersUnheardTracksAndHonorsUserChoices() {
        val recent = setOf(0, 2, 3)
        assertEquals(4, EchoPlaybackService.resolveNativeCatalogSkipIndex(1, 5, 1, "shuffle", avoid = recent))
        assertEquals(2, EchoPlaybackService.resolveNativeCatalogSkipIndex(1, 5, 1, "shuffle", queuedNext = true, avoid = recent))
        assertEquals(0, EchoPlaybackService.resolveNativeCatalogSkipIndex(1, 2, 1, "shuffle", avoid = recent))
    }

    @Test
    fun queuedNextOverridesShuffleForForwardSkipsOnly() {
        for (mode in listOf("sequence", "shuffle")) {
            assertEquals(4, EchoPlaybackService.resolveNativeCatalogSkipIndex(3, 10, 1, mode, queuedNext = true))
            assertEquals(2, EchoPlaybackService.resolveNativeCatalogSkipIndex(3, 10, -1, mode, queuedNext = true))
        }
    }

    @Test
    fun fmNextNeverWrapsAtCatalogEnd() {
        assertEquals(1, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 2, 1, "fm"))
        assertEquals(-1, EchoPlaybackService.resolveNativeCatalogSkipIndex(1, 2, 1, "fm"))
        assertEquals(-1, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 1, 1, "fm"))
    }

    @Test
    fun nativeCatalogSkipIndexWrapsForwardAndBackwardCleanly() {
        assertEquals(1, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 5, delta = 1, playMode = "sequence"))
        assertEquals(0, EchoPlaybackService.resolveNativeCatalogSkipIndex(4, 5, delta = 1, playMode = "sequence"))
        assertEquals(4, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 5, delta = -1, playMode = "sequence"))
        assertEquals(2, EchoPlaybackService.resolveNativeCatalogSkipIndex(3, 5, delta = -1, playMode = "sequence"))
        assertEquals(0, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 1, delta = 1, playMode = "sequence"))
        assertEquals(-1, EchoPlaybackService.resolveNativeCatalogSkipIndex(0, 0, delta = 1, playMode = "sequence"))
    }

    @Test
    fun systemDynamicIslandPromotedLiveUpdateGateMatchesApi36() {
        assertTrue(EchoPlaybackService.shouldUsePromotedLiveUpdate(sdkInt = 36, canPostPromoted = true))
        assertFalse(EchoPlaybackService.shouldUsePromotedLiveUpdate(sdkInt = 36, canPostPromoted = false))
        assertFalse(EchoPlaybackService.shouldUsePromotedLiveUpdate(sdkInt = 35, canPostPromoted = true))
        assertEquals("晴天", EchoPlaybackService.formatShortCriticalTitle("晴天"))
        assertTrue(EchoPlaybackService.formatShortCriticalTitle("这是一首名字非常非常非常非常长的测试歌曲名").endsWith("…"))
    }

    @Test
    fun localAudioTagParserRepairsGbkMojibakeAndPreservesValidUtf8() {
        val gbk = Charset.forName("GB18030")
        val mojibakeTitle = String("晴天".toByteArray(gbk), StandardCharsets.ISO_8859_1)
        assertEquals("晴天", LocalAudioTagParser.repairMojibake(mojibakeTitle))
        assertEquals("周杰伦", LocalAudioTagParser.repairMojibake("周杰伦"))
        assertEquals("Hotel California", LocalAudioTagParser.repairMojibake("Hotel California"))
    }

    @Test
    fun localAudioTagParserDecodesFlacVorbisComments() {
        val commentBuf = ByteArrayOutputStream()
        fun writeLeInt(out: ByteArrayOutputStream, v: Int) {
            out.write(v and 0xFF)
            out.write((v ushr 8) and 0xFF)
            out.write((v ushr 16) and 0xFF)
            out.write((v ushr 24) and 0xFF)
        }
        val vendor = "reference libFLAC".toByteArray(StandardCharsets.UTF_8)
        writeLeInt(commentBuf, vendor.size)
        commentBuf.write(vendor)
        val fields = listOf("TITLE=夜曲", "ARTIST=周杰伦", "ALBUM=十一月的萧邦")
        writeLeInt(commentBuf, fields.size)
        for (f in fields) {
            val b = f.toByteArray(StandardCharsets.UTF_8)
            writeLeInt(commentBuf, b.size)
            commentBuf.write(b)
        }
        val payload = commentBuf.toByteArray()

        val flac = ByteArrayOutputStream()
        flac.write("fLaC".toByteArray(StandardCharsets.US_ASCII))
        // Last block flag (0x80) | VORBIS_COMMENT type (4)
        flac.write(0x84)
        flac.write((payload.size ushr 16) and 0xFF)
        flac.write((payload.size ushr 8) and 0xFF)
        flac.write(payload.size and 0xFF)
        flac.write(payload)

        val tags = LocalAudioTagParser.parseFlacVorbisComments(ByteArrayInputStream(flac.toByteArray()))
        assertNotNull(tags)
        assertEquals("夜曲", tags!!.title)
        assertEquals("周杰伦", tags.artist)
        assertEquals("十一月的萧邦", tags.album)
    }

    @Test
    fun localAudioTagParserDecodesId3v2FramesIncludingUtf8AndGbk() {
        val gbk = Charset.forName("GB18030")
        val frames = ByteArrayOutputStream()
        fun writeId3v23Frame(id: String, encodingByte: Int, textBytes: ByteArray) {
            frames.write(id.toByteArray(StandardCharsets.ISO_8859_1))
            val sz = textBytes.size + 1
            frames.write((sz ushr 24) and 0xFF)
            frames.write((sz ushr 16) and 0xFF)
            frames.write((sz ushr 8) and 0xFF)
            frames.write(sz and 0xFF)
            frames.write(0)
            frames.write(0)
            frames.write(encodingByte)
            frames.write(textBytes)
        }
        // TIT2 encoded as GBK inside encoding=0 (classic legacy Chinese MP3)
        writeId3v23Frame("TIT2", 0, "稻香".toByteArray(gbk))
        // TPE1 & TALB encoded as UTF-8 (encoding=3)
        writeId3v23Frame("TPE1", 3, "周杰伦".toByteArray(StandardCharsets.UTF_8))
        writeId3v23Frame("TALB", 3, "魔杰座".toByteArray(StandardCharsets.UTF_8))

        val body = frames.toByteArray()
        val id3 = ByteArrayOutputStream()
        id3.write("ID3".toByteArray(StandardCharsets.ISO_8859_1))
        id3.write(3) // v2.3
        id3.write(0)
        id3.write(0) // flags
        // synchsafe size
        id3.write((body.size ushr 21) and 0x7F)
        id3.write((body.size ushr 14) and 0x7F)
        id3.write((body.size ushr 7) and 0x7F)
        id3.write(body.size and 0x7F)
        id3.write(body)

        val parsed = LocalAudioTagParser.parseId3v2Frames(ByteArrayInputStream(id3.toByteArray()))
        assertNotNull(parsed)
        assertEquals("稻香", parsed!!.title)
        assertEquals("周杰伦", parsed.artist)
        assertEquals("魔杰座", parsed.album)
    }

    @Test
    fun mergeBestLocalTagsPrefersEmbeddedOverUnknownMediaStore() {
        val merged = LocalAudioTagParser.mergeBestLocalTags(
            mediaStoreTitle = "01_track_final",
            mediaStoreArtist = "<unknown>",
            mediaStoreAlbum = "<unknown>",
            embedded = ExtractedAudioTags(title = "梦的点滴", artist = "松たか子", album = "いつかの冬", durationMs = 285_000L),
            displayName = "01_track_final.flac",
            inferredTitle = "01_track_final",
            inferredArtist = "",
        )
        assertEquals("梦的点滴", merged.title)
        assertEquals("松たか子", merged.artist)
        assertEquals("いつかの冬", merged.album)
        assertEquals(285_000L, merged.durationMs)
    }

    @Test
    fun nativeSleepTimerRemainingCalculationClampsCleanlyAtZero() {
        assertEquals(60_000L, EchoPlaybackService.computeSleepRemainingMs(1_060_000L, 1_000_000L))
        assertEquals(0L, EchoPlaybackService.computeSleepRemainingMs(999_000L, 1_000_000L))
        assertEquals(0L, EchoPlaybackService.computeSleepRemainingMs(0L, 1_000_000L))
    }

    @Test
    fun platformLyricPublisherFormatsUniversalStandardLrcTimestamps() {
        val lrc = ColorOsLyricsPublisher.buildPlainLrcText(
            listOf(
                NativeLyricLine(12_340L, "如果说 你曾苦过我的甜", ""),
                NativeLyricLine(65_005L, "我愿活成你的愿", ""),
            ),
        )
        assertEquals("[00:12.340]如果说 你曾苦过我的甜\n[01:05.005]我愿活成你的愿", lrc)
    }

    @Test
    fun lanInterfaceFilterPrefersWifiAndEthernetWhileBlockingVpnAndCellular() {
        assertTrue(MeluneLanHostServer.isPreferredLanInterfaceName("wlan0"))
        assertTrue(MeluneLanHostServer.isPreferredLanInterfaceName("eth0"))
        assertFalse(MeluneLanHostServer.isPreferredLanInterfaceName("tun0"))
        assertFalse(MeluneLanHostServer.isPreferredLanInterfaceName("rmnet_data0"))
        assertFalse(MeluneLanHostServer.isPreferredLanInterfaceName("ccmni0"))
        assertFalse(MeluneLanHostServer.isPreferredLanInterfaceName("wg0"))
        assertFalse(MeluneLanHostServer.isPreferredLanInterfaceName("ppp0"))
    }
}
