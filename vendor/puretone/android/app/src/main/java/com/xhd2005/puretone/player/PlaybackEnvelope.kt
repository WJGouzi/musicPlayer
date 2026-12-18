package com.xhd2005.puretone.player

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.sqrt

/** Read a bounded sample of decoded frames without consuming or modifying the PCM. */
@OptIn(UnstableApi::class)
internal fun visualLevel(input: ByteBuffer, encoding: Int, channels: Int, sampleBytes: Int): Float {
    val stride = channels * sampleBytes
    val frames = input.remaining() / stride
    if (frames == 0) return 0f
    val count = minOf(frames, 64)
    val measuredChannels = minOf(channels, 2)
    var sum = 0.0
    for (i in 0 until count) {
        val frame = input.position() + (i * frames / count) * stride
        for (channel in 0 until measuredChannels) {
            val offset = frame + channel * sampleBytes
            val value = when (encoding) {
                C.ENCODING_PCM_FLOAT -> input.getFloat(offset).toDouble()
                C.ENCODING_PCM_32BIT -> input.getInt(offset) / 2147483648.0
                C.ENCODING_PCM_24BIT -> input.getShort(offset + 1) / 32768.0
                else -> input.getShort(offset) / 32768.0
            }
            if (value.isFinite()) sum += value * value
        }
    }
    // Compress the RMS range so quieter passages remain visible.
    return sqrt(sqrt(sum / (count * measuredChannels))).toFloat().coerceIn(0f, 1f)
}

// Preserve transients between WebView progress events. The decoder writes
// one compressed RMS sample per buffer without allocating or blocking.
internal class PlaybackEnvelope {
    private val samples = IntArray(16)
    @Volatile private var cursor = 0

    fun add(level: Float) {
        samples[cursor] = (level.coerceIn(0f, 1f) * 255f).toInt()
        cursor = (cursor + 1) % samples.size
    }

    fun read(): IntArray {
        val first = cursor
        return IntArray(samples.size) { samples[(first + it) % samples.size] }
    }

    fun reset() {
        samples.fill(0)
        cursor = 0
    }
}

internal const val USER_PAUSE_MS = 380L

/** Zero slope at both ends, including when resuming an interrupted fade. */
internal fun pauseGain(progress: Float): Float {
    val t = 1f - progress.coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}
