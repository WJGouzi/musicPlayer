package com.xhd2005.puretone.player

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sqrt

/** The decoder runs ahead of the speakers. Stamp each input using the media timeline. */
@OptIn(UnstableApi::class)
internal class SpectrumSink(sink: AudioSink, private val spectrum: MusicSpectrum) : ForwardingAudioSink(sink) {
    private var offsetUs = 0L

    override fun setOutputStreamOffsetUs(outputStreamOffsetUs: Long) {
        offsetUs = outputStreamOffsetUs
        super.setOutputStreamOffsetUs(outputStreamOffsetUs)
    }

    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        spectrum.bufferTimeUs = presentationTimeUs - offsetUs
        return super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
    }
}

/**
 * One writer (the audio thread), one reader (the plugin worker). No locks,
 * transforms or per-buffer allocations on the audio path. A short lease
 * stops PCM sampling automatically when the visualizer leaves the screen.
 */
@OptIn(UnstableApi::class)
internal class MusicSpectrum {
    private companion object {
        const val SIZE = 2048
        const val CAPACITY = 131072
        val hann = DoubleArray(SIZE) { .5 - .5 * cos(2 * PI * it / (SIZE - 1)) }
        val edges = intArrayOf(68, 103, 147, 204, 300, 425, 605, 865, 1230, 1760, 2500, 3500, 4900, 6900, 9800, 17500)
    }

    var bufferTimeUs = 0L
    @Volatile private var requestedUntil = 0L
    @Volatile private var revision = 0
    private var rate = 0
    private var endUs = 0L
    private var frames = 0L
    private val pcm = FloatArray(CAPACITY)
    private val real = DoubleArray(SIZE)
    private val imaginary = DoubleArray(SIZE)
    private val power = DoubleArray(16)

    fun reset() {
        revision++
        frames = 0
        endUs = 0
        revision++
    }

    fun capture(input: ByteBuffer, sampleRate: Int, channels: Int, encoding: Int, bytes: Int) {
        if (System.nanoTime() >= requestedUntil) return
        val stride = channels * bytes
        val count = input.remaining() / stride
        if (count == 0) return
        revision++
        if (rate != sampleRate || abs(endUs - bufferTimeUs) > 60_000) {
            frames = 0
            rate = sampleRate
        }
        var p = input.position()
        for (i in 0 until count) {
            val left = sample(input, p, encoding)
            val value = if (channels == 1) left else (left + sample(input, p + bytes, encoding)) * .5f
            pcm[(frames + i).toInt() and (CAPACITY - 1)] = if (value.isFinite()) value else 0f
            p += stride
        }
        frames += count
        endUs = bufferTimeUs + count * 1_000_000L / rate
        revision++
    }

    private fun sample(input: ByteBuffer, position: Int, encoding: Int): Float = when (encoding) {
        C.ENCODING_PCM_FLOAT -> input.getFloat(position)
        C.ENCODING_PCM_32BIT -> input.getInt(position) / 2147483648f
        C.ENCODING_PCM_24BIT -> input.getShort(position + 1) / 32768f
        else -> input.getShort(position) / 32768f
    }

    fun read(positionMs: Long): IntArray? {
        requestedUntil = System.nanoTime() + 500_000_000L
        val stamp = revision
        if (stamp and 1 != 0 || frames == 0L) return null
        val sampleRate = rate
        val center = frames - ((endUs - positionMs * 1000) * sampleRate / 1_000_000)
        val first = max(0L, frames - CAPACITY)
        if (center < first || center > frames + sampleRate / 20) return null
        // Center the Hann window at the playhead, allowing for the next display frame.
        val start = minOf(center + sampleRate / 70 - SIZE / 2, frames - SIZE)
        for (i in real.indices) {
            val index = start + i
            real[i] = if (index < first) 0.0 else pcm[index.toInt() and (CAPACITY - 1)] * hann[i]
        }
        if (revision != stamp) return null
        imaginary.fill(0.0)
        ConvolverDsp.fft(real, imaginary, false)
        power.fill(0.0)
        var band = 0
        for (i in 1 until SIZE / 2) {
            val hz = i.toDouble() * sampleRate / SIZE
            while (band < edges.size && hz >= edges[band]) band++
            if (band == edges.size) break
            power[band] += real[i] * real[i] + imaginary[i] * imaginary[i]
        }
        // Soft compression with modest treble compensation. Silence stays at zero.
        return IntArray(16) { i ->
            val rms = sqrt(power[i] / .1875) / SIZE
            (255 * sqrt(max(0.0, rms - .0003) * (4.0 + i * i * .066))).toInt().coerceIn(0, 255)
        }
    }
}
