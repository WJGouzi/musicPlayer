package com.xhd2005.puretone.player

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaDataSource
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.SystemClock

/** Decode to PCM only. No audio output, playback session, scrobble or audio focus. */
internal object IntroDecoder {
    const val MIN_US = 2_000_000L

    fun durationUs(source: MediaDataSource): Long {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(source)
            val track = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            } ?: return 0
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: return 0
            val codec = MediaCodec.createDecoderByType(mime)
            try {
                codec.configure(format, null, null, 0)
                codec.start()
                return decode(extractor, codec, format)
            } finally {
                codec.release()
            }
        } finally {
            extractor.release()
        }
    }

    private fun decode(extractor: MediaExtractor, codec: MediaCodec, format: MediaFormat): Long {
        val info = MediaCodec.BufferInfo()
        val deadline = SystemClock.elapsedRealtime() + 2500
        var inputDone = false
        var decodedUs = 0L
        var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        var frameBytes = 2 * format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        // Count output frames, never a metadata duration or a jump in sample timestamps.
        while (decodedUs < MIN_US && SystemClock.elapsedRealtime() < deadline &&
            !Thread.currentThread().isInterrupted) {
            if (!inputDone) {
                val index = codec.dequeueInputBuffer(1000)
                if (index >= 0) {
                    val buffer = codec.getInputBuffer(index) ?: return 0
                    val count = extractor.readSampleData(buffer, 0)
                    if (count <= 0) {
                        codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                        inputDone = true
                    } else {
                        codec.queueInputBuffer(index, 0, count, extractor.sampleTime.coerceAtLeast(0), 0)
                        extractor.advance()
                    }
                }
            }
            val out = codec.dequeueOutputBuffer(info, 1000)
            if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val pcm = codec.outputFormat
                rate = pcm.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                val encoding = if (pcm.containsKey(MediaFormat.KEY_PCM_ENCODING))
                    pcm.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
                val bytes = when (encoding) {
                    AudioFormat.ENCODING_PCM_8BIT -> 1
                    AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3
                    AudioFormat.ENCODING_PCM_FLOAT, AudioFormat.ENCODING_PCM_32BIT -> 4
                    else -> 2
                }
                frameBytes = bytes * pcm.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            } else if (out >= 0) {
                if (rate <= 0 || frameBytes <= 0) return 0
                if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    decodedUs += (info.size / frameBytes) * 1_000_000L / rate
                }
                codec.releaseOutputBuffer(out, false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
            }
        }
        return decodedUs
    }
}
