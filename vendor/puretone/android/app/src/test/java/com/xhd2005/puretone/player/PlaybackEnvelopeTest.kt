package com.xhd2005.puretone.player

import androidx.media3.common.C
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackEnvelopeTest {
    @Test
    fun keepsRecentAttacksInOrderAndClearsThemOnFlush() {
        val envelope = PlaybackEnvelope()
        repeat(20) { envelope.add(it / 255f) }
        assertEquals((4..19).toList(), envelope.read().toList())
        envelope.add(1f)
        envelope.add(0f)
        assertEquals(listOf(255, 0), envelope.read().toList().takeLast(2))
        envelope.reset()
        assertTrue(envelope.read().all { it == 0 })
    }

    @Test
    fun pauseSlopesAreGentleAndReachSilence() {
        assertEquals(1f, pauseGain(0f), 0f)
        assertEquals(0f, pauseGain(1f), 0f)
        assertEquals(0.5f, pauseGain(0.5f), 0.0001f)
        assertTrue(pauseGain(0.02f) > 0.998f)
        assertTrue(pauseGain(0.98f) < 0.002f)
        for (i in 1..100) assertTrue(pauseGain(i / 100f) <= pauseGain((i - 1) / 100f))
    }

    @Test
    fun meterReadsBothChannelsWithoutConsumingOrAlteringPlaybackData() {
        val pcm = ByteBuffer.allocateDirect(2002).order(ByteOrder.nativeOrder())
        pcm.putShort(42)
        repeat(500) { pcm.putShort(0).putShort(-16384) }
        pcm.position(2)
        val level = visualLevel(pcm, C.ENCODING_PCM_16BIT, 2, 2)
        assertEquals(0.5946f, level, 0.001f)
        assertEquals(2, pcm.position())
        assertEquals(2002, pcm.limit())
        repeat(500) {
            assertEquals(0, pcm.short.toInt())
            assertEquals(-16384, pcm.short.toInt())
        }
    }

    @Test
    fun floatsAndHighResolutionPcmHaveTheSameLevel() {
        val buf = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(0f, visualLevel(buf, C.ENCODING_PCM_FLOAT, 1, 4), 0f)
        buf.putFloat(0, -0.25f)
        assertEquals(0.5f, visualLevel(buf, C.ENCODING_PCM_FLOAT, 1, 4), 0.0001f)
        buf.putInt(0, 1 shl 29)
        assertEquals(0.5f, visualLevel(buf, C.ENCODING_PCM_32BIT, 1, 4), 0.0001f)
        buf.position(1)
        assertEquals(0.5f, visualLevel(buf, C.ENCODING_PCM_24BIT, 1, 3), 0.0001f)
        buf.position(3)
        assertEquals(0f, visualLevel(buf, C.ENCODING_PCM_24BIT, 1, 3), 0f)
    }
}
