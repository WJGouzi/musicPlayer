package com.xhd2005.puretone.player

import androidx.media3.common.C
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.sin

class MusicSpectrumTest {
    private val spectrum = MusicSpectrum()

    private fun tone(hz: Int, startMs: Long, rate: Int = 48000) {
        val n = rate / 5
        val data = ByteBuffer.allocate(4 * n + 4).order(ByteOrder.LITTLE_ENDIAN)
        data.position(4)
        repeat(n) {
            val v = (3600 * sin(2 * PI * it * hz / rate)).toInt().toShort()
            data.putShort(v).putShort(v)
        }
        data.position(4)
        spectrum.bufferTimeUs = startMs * 1000
        spectrum.capture(data, rate, 2, C.ENCODING_PCM_16BIT, 2)
        assertEquals(4, data.position())
    }

    @Test fun readsThePlayheadNotTheNewestDecodedBuffer() {
        assertNull(spectrum.read(0))
        tone(80, 0)
        tone(1000, 200)
        tone(8000, 400)
        tone(0, 600)
        for ((time, expected) in listOf(100L to 1, 300L to 8, 500L to 14)) {
            val bands = spectrum.read(time)!!
            assertEquals(expected, bands.indices.maxByOrNull { bands[it] })
            assertTrue(bands[expected] > 100)
        }
        assertTrue(spectrum.read(700)!!.all { it == 0 })
    }

    @Test fun ignoresUnrequestedPcmAndOldBuffersAfterSeeking() {
        tone(120, 0)
        assertNull(spectrum.read(100))
        tone(1000, 200)
        tone(8000, 10000, 44100)
        assertNull(spectrum.read(300))
        assertTrue(spectrum.read(10100)!![14] > 100)
        spectrum.reset()
        assertNull(spectrum.read(10100))
    }

    @Test fun preservesLowAndHighNotesAcrossRingWrap() {
        repeat(20) {
            spectrum.read(it * 200L)
            tone(if (it % 2 == 0) 80 else 8000, it * 200L)
        }
        assertNull(spectrum.read(0))
        assertTrue(spectrum.read(3700)!![1] > 100)
        assertTrue(spectrum.read(3900)!![14] > 100)
    }
}
