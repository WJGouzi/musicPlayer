package com.xhd2005.puretone

import com.xhd2005.puretone.player.AudioStreamProbe
import com.xhd2005.puretone.player.IntroRanges
import com.xhd2005.puretone.player.ResolvedNativeStream
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioStreamProbeTest {
    private val stream = ResolvedNativeStream(
        "https://example.invalid/track", "320", null, 180000, false,
        mapOf("Referer" to "https://example.invalid/"),
    )

    @Test
    fun readsOnlyFullSourcesWithPlaybackHeaders() {
        var calls = 0
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            calls++
            assertEquals("bytes=0-131071", request.header("Range"))
            assertEquals(stream.headers["Referer"], request.header("Referer"))
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).message("test")
                .code(if (calls == 1) 206 else 403)
                .header("Content-Type", "audio/mpeg").body("ID3audio".toResponseBody()).build()
        }.build()
        val ranges = IntroRanges(client, stream)
        assertTrue(ranges.open())
        val first = ByteArray(8)
        assertEquals(8, ranges.readAt(0, first, 0, 8))
        assertEquals("ID3audio", String(first))
        assertFalse(IntroRanges(client, stream).open())
        assertEquals(2, calls)
    }

    @Test
    fun limitsDataWhenCdnIgnoresRangesAndReusesPreviouslyReadBytes() {
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).message("ok")
                .code(200).body(ByteArray(1024 * 1024).toResponseBody()).build()
        }.build()
        val ranges = IntroRanges(client, stream)
        assertTrue(ranges.open())
        assertEquals(1024 * 1024L, ranges.length)
        assertEquals(128 * 1024, ranges.bytesRead)
        assertEquals(100, ranges.readAt(0, ByteArray(100), 0, 100))
        assertEquals(-1, ranges.readAt(200000, ByteArray(100), 0, 100))
        assertEquals(128 * 1024, ranges.bytesRead)
    }

    @Test
    fun rejectsEmptyAndDisguisedErrorPages() {
        assertFalse(AudioStreamProbe.audioPrefix("audio/mpeg", byteArrayOf()))
        assertFalse(AudioStreamProbe.audioPrefix("audio/mpeg", "  <html>error".toByteArray()))
        assertFalse(AudioStreamProbe.audioPrefix("audio/mpeg", "access denied".toByteArray()))
        assertFalse(AudioStreamProbe.audioPrefix("application/json", "null".toByteArray()))
        assertFalse(AudioStreamProbe.audioPrefix("application/octet-stream", "{error}".toByteArray()))
        assertTrue(AudioStreamProbe.audioPrefix("application/octet-stream", "fLaC".toByteArray()))
    }
}
