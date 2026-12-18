package com.xhd2005.puretone.player

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure Kotlin Uniformly Partitioned Overlap-Add (UPOLA) FFT stereo convolution engine.
 *
 * Parses standard RIFF WAVE `.irs` / `.wav` impulse responses (16/24/32-bit PCM & 32-bit Float),
 * automatically resamples to the active playback rate, normalizes RMS energy, and time-aligns
 * the dry path (512 samples) so wet/dry mixing never introduces comb filtering. Zero JNI dependencies.
 */
internal class ConvolverDsp {

    data class ParsedWavImpulse(
        val sampleRateHz: Int,
        val left: DoubleArray,
        val right: DoubleArray,
        val leftCross: DoubleArray? = null,
        val rightCross: DoubleArray? = null,
    )

    private class PreparedKernel(
        val effectId: String,
        val sampleRateHz: Int,
        val numPartitions: Int,
        val isTrueStereo: Boolean,
        val irLeftRe: Array<DoubleArray>,
        val irLeftIm: Array<DoubleArray>,
        val irRightRe: Array<DoubleArray>,
        val irRightIm: Array<DoubleArray>,
        val irLRRe: Array<DoubleArray>? = null,
        val irLRIm: Array<DoubleArray>? = null,
        val irRLRe: Array<DoubleArray>? = null,
        val irRLIm: Array<DoubleArray>? = null,
    )

    @Volatile
    private var preparedKernel: PreparedKernel? = null

    @Volatile
    private var targetWetMix: Double = 0.0

    private var currentWetMix: Double = 0.0
    private var wetStepPerSample: Double = 1.0 / (44100.0 * 0.035)
    private var activeSampleRateHz: Double = 44100.0

    // Block accumulation & Overlap-Add buffers (BLOCK_SIZE = 512)
    private var blockWritePos = 0
    private var activeKernelRef: PreparedKernel? = null

    private val inBlockL = DoubleArray(BLOCK_SIZE)
    private val inBlockR = DoubleArray(BLOCK_SIZE)
    private val outBlockL = DoubleArray(BLOCK_SIZE)
    private val outBlockR = DoubleArray(BLOCK_SIZE)
    private val dryDelayL = DoubleArray(BLOCK_SIZE)
    private val dryDelayR = DoubleArray(BLOCK_SIZE)
    private val overlapTailL = DoubleArray(BLOCK_SIZE)
    private val overlapTailR = DoubleArray(BLOCK_SIZE)

    private val fftRe = DoubleArray(FFT_SIZE)
    private val fftIm = DoubleArray(FFT_SIZE)
    private val accLeftRe = DoubleArray(FFT_SIZE)
    private val accLeftIm = DoubleArray(FFT_SIZE)
    private val accRightRe = DoubleArray(FFT_SIZE)
    private val accRightIm = DoubleArray(FFT_SIZE)

    private var fdlLeftRe: Array<DoubleArray> = emptyArray()
    private var fdlLeftIm: Array<DoubleArray> = emptyArray()
    private var fdlRightRe: Array<DoubleArray> = emptyArray()
    private var fdlRightIm: Array<DoubleArray> = emptyArray()
    private var fdlPos = 0

    // Raw WAV cache so if playback sampleRate changes mid-session we can re-prepare cleanly off-thread
    @Volatile
    private var lastEffectId: String = ""

    @Volatile
    private var lastParsedWav: ParsedWavImpulse? = null

    fun isActive(): Boolean {
        return preparedKernel != null && (targetWetMix > 1e-4 || currentWetMix > 1e-4)
    }

    fun getActiveEffectId(): String = if (preparedKernel != null) lastEffectId else ""

    fun configureSampleRate(sampleRateHz: Double) {
        val sr = sampleRateHz.coerceIn(8000.0, 192000.0)
        if (abs(sr - activeSampleRateHz) < 1.0) return
        activeSampleRateHz = sr
        wetStepPerSample = 1.0 / (sr * 0.035).coerceAtLeast(128.0)
        val wav = lastParsedWav
        if (wav != null && lastEffectId.isNotEmpty()) {
            preparedKernel = buildPreparedKernel(lastEffectId, wav, sr.roundToInt())
        }
        reset()
    }

    fun setWetMix(wetMix: Double) {
        targetWetMix = if (wetMix.isFinite()) wetMix.coerceIn(0.0, 1.0) else 0.0
    }

    fun loadImpulseBytes(effectId: String, wavBytes: ByteArray?, wetMix: Double): Boolean {
        if (wavBytes == null || wavBytes.isEmpty()) {
            clearImpulse()
            return true
        }
        val parsed = parseWavImpulse(wavBytes) ?: return false
        lastEffectId = effectId
        lastParsedWav = parsed
        preparedKernel = buildPreparedKernel(effectId, parsed, activeSampleRateHz.roundToInt())
        targetWetMix = if (wetMix.isFinite()) wetMix.coerceIn(0.0, 1.0) else 0.85
        return true
    }

    fun clearImpulse() {
        lastEffectId = ""
        lastParsedWav = null
        preparedKernel = null
        targetWetMix = 0.0
        currentWetMix = 0.0
        reset()
    }

    fun reset() {
        blockWritePos = 0
        fdlPos = 0
        inBlockL.fill(0.0)
        inBlockR.fill(0.0)
        outBlockL.fill(0.0)
        outBlockR.fill(0.0)
        dryDelayL.fill(0.0)
        dryDelayR.fill(0.0)
        overlapTailL.fill(0.0)
        overlapTailR.fill(0.0)
        for (arr in fdlLeftRe) arr.fill(0.0)
        for (arr in fdlLeftIm) arr.fill(0.0)
        for (arr in fdlRightRe) arr.fill(0.0)
        for (arr in fdlRightIm) arr.fill(0.0)
    }

    fun processStereoSample(inL: Double, inR: Double, outPair: DoubleArray) {
        val safeL = if (inL.isFinite()) inL else 0.0
        val safeR = if (inR.isFinite()) inR else 0.0

        val target = if (preparedKernel != null) targetWetMix else 0.0
        if (currentWetMix < target) {
            currentWetMix = (currentWetMix + wetStepPerSample).coerceAtMost(target)
        } else if (currentWetMix > target) {
            currentWetMix = (currentWetMix - wetStepPerSample).coerceAtLeast(target)
        }

        val kernel = preparedKernel
        if (kernel == null || (currentWetMix <= 1e-6 && target <= 1e-6)) {
            outPair[0] = safeL
            outPair[1] = safeR
            return
        }

        if (activeKernelRef !== kernel || fdlLeftRe.size != kernel.numPartitions) {
            allocateFdl(kernel.numPartitions)
            activeKernelRef = kernel
            reset()
        }

        val idx = blockWritePos
        val dryAlignedL = dryDelayL[idx]
        val dryAlignedR = dryDelayR[idx]
        val wetL = outBlockL[idx]
        val wetR = outBlockR[idx]

        dryDelayL[idx] = safeL
        dryDelayR[idx] = safeR
        inBlockL[idx] = safeL
        inBlockR[idx] = safeR

        val mix = currentWetMix
        val outL = dryAlignedL * (1.0 - mix) + wetL * mix
        val outR = dryAlignedR * (1.0 - mix) + wetR * mix
        outPair[0] = if (outL.isFinite()) outL else dryAlignedL
        outPair[1] = if (outR.isFinite()) outR else dryAlignedR

        blockWritePos = idx + 1
        if (blockWritePos >= BLOCK_SIZE) {
            blockWritePos = 0
            convolveNextBlock(kernel)
        }
    }

    private fun allocateFdl(partitions: Int) {
        fdlLeftRe = Array(partitions) { DoubleArray(FFT_SIZE) }
        fdlLeftIm = Array(partitions) { DoubleArray(FFT_SIZE) }
        fdlRightRe = Array(partitions) { DoubleArray(FFT_SIZE) }
        fdlRightIm = Array(partitions) { DoubleArray(FFT_SIZE) }
        fdlPos = 0
    }

    private fun convolveNextBlock(kernel: PreparedKernel) {
        val pCount = kernel.numPartitions
        if (pCount <= 0) return

        // 1. Forward FFT left input block -> store in FDL[fdlPos]
        fftRe.fill(0.0)
        fftIm.fill(0.0)
        System.arraycopy(inBlockL, 0, fftRe, 0, BLOCK_SIZE)
        fft(fftRe, fftIm, inverse = false)
        System.arraycopy(fftRe, 0, fdlLeftRe[fdlPos], 0, FFT_SIZE)
        System.arraycopy(fftIm, 0, fdlLeftIm[fdlPos], 0, FFT_SIZE)

        // 2. Forward FFT right input block -> store in FDL[fdlPos]
        fftRe.fill(0.0)
        fftIm.fill(0.0)
        System.arraycopy(inBlockR, 0, fftRe, 0, BLOCK_SIZE)
        fft(fftRe, fftIm, inverse = false)
        System.arraycopy(fftRe, 0, fdlRightRe[fdlPos], 0, FFT_SIZE)
        System.arraycopy(fftIm, 0, fdlRightIm[fdlPos], 0, FFT_SIZE)

        // 3. Complex frequency-domain MAC across partitions
        accLeftRe.fill(0.0)
        accLeftIm.fill(0.0)
        accRightRe.fill(0.0)
        accRightIm.fill(0.0)

        for (p in 0 until pCount) {
            var histIdx = fdlPos - p
            if (histIdx < 0) histIdx += pCount
            val xLRe = fdlLeftRe[histIdx]
            val xLIm = fdlLeftIm[histIdx]
            val xRRe = fdlRightRe[histIdx]
            val xRIm = fdlRightIm[histIdx]
            val hLRe = kernel.irLeftRe[p]
            val hLIm = kernel.irLeftIm[p]
            val hRRe = kernel.irRightRe[p]
            val hRIm = kernel.irRightIm[p]
            val hLRRe = kernel.irLRRe?.get(p)
            val hLRIm = kernel.irLRIm?.get(p)
            val hRLRe = kernel.irRLRe?.get(p)
            val hRLIm = kernel.irRLIm?.get(p)
            for (k in 0 until FFT_SIZE) {
                val xrL = xLRe[k]
                val xiL = xLIm[k]
                val hrL = hLRe[k]
                val hiL = hLIm[k]
                accLeftRe[k] += xrL * hrL - xiL * hiL
                accLeftIm[k] += xrL * hiL + xiL * hrL

                val xrR = xRRe[k]
                val xiR = xRIm[k]
                val hrR = hRRe[k]
                val hiR = hRIm[k]
                accRightRe[k] += xrR * hrR - xiR * hiR
                accRightIm[k] += xrR * hiR + xiR * hrR

                if (hLRRe != null && hLRIm != null && hRLRe != null && hRLIm != null) {
                    // 4-channel True-Stereo cross-coupling: L += R*hRL, R += L*hLR
                    accLeftRe[k] += xrR * hRLRe[k] - xiR * hRLIm[k]
                    accLeftIm[k] += xrR * hRLIm[k] + xiR * hRLRe[k]
                    accRightRe[k] += xrL * hLRRe[k] - xiL * hLRIm[k]
                    accRightIm[k] += xrL * hLRIm[k] + xiL * hLRRe[k]
                }
            }
        }

        // 4. Inverse FFT Left + Overlap-Add
        fft(accLeftRe, accLeftIm, inverse = true)
        for (i in 0 until BLOCK_SIZE) {
            outBlockL[i] = accLeftRe[i] + overlapTailL[i]
            overlapTailL[i] = accLeftRe[BLOCK_SIZE + i]
        }

        // 5. Inverse FFT Right + Overlap-Add
        fft(accRightRe, accRightIm, inverse = true)
        for (i in 0 until BLOCK_SIZE) {
            outBlockR[i] = accRightRe[i] + overlapTailR[i]
            overlapTailR[i] = accRightRe[BLOCK_SIZE + i]
        }

        fdlPos = (fdlPos + 1) % pCount
    }

    companion object {
        const val BLOCK_SIZE = 512
        const val FFT_SIZE = 1024
        private const val MAX_IMPULSE_SECONDS = 1.2

        /**
         * Parses standard RIFF WAVE (.irs / .wav) files:
         * supports PCM 16-bit, 24-bit, 32-bit, and IEEE Float 32-bit (mono or stereo).
         */
        fun parseWavImpulse(bytes: ByteArray): ParsedWavImpulse? {
            if (bytes.size < 44) return null
            if (bytes[0] != 'R'.code.toByte() ||
                bytes[1] != 'I'.code.toByte() ||
                bytes[2] != 'F'.code.toByte() ||
                bytes[3] != 'F'.code.toByte()
            ) {
                return null
            }
            if (bytes[8] != 'W'.code.toByte() ||
                bytes[9] != 'A'.code.toByte() ||
                bytes[10] != 'V'.code.toByte() ||
                bytes[11] != 'E'.code.toByte()
            ) {
                return null
            }

            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            var pos = 12
            var audioFmt = 0
            var channels = 0
            var sampleRate = 0
            var bitsPerSample = 0
            var dataStart = -1
            var dataSize = 0

            while (pos + 8 <= bytes.size) {
                val id0 = bytes[pos].toInt().toChar()
                val id1 = bytes[pos + 1].toInt().toChar()
                val id2 = bytes[pos + 2].toInt().toChar()
                val id3 = bytes[pos + 3].toInt().toChar()
                val chunkId = "$id0$id1$id2$id3"
                val chunkSize = buf.getInt(pos + 4).coerceAtLeast(0)
                val bodyPos = pos + 8
                if (bodyPos + chunkSize > bytes.size) break

                if (chunkId == "fmt " && chunkSize >= 16) {
                    audioFmt = buf.getShort(bodyPos).toInt() and 0xFFFF
                    channels = buf.getShort(bodyPos + 2).toInt() and 0xFFFF
                    sampleRate = buf.getInt(bodyPos + 4)
                    bitsPerSample = buf.getShort(bodyPos + 14).toInt() and 0xFFFF
                } else if (chunkId == "data" && chunkSize > 0) {
                    dataStart = bodyPos
                    dataSize = chunkSize
                    break
                }

                // RIFF chunks are 2-byte word aligned
                pos = bodyPos + chunkSize + (chunkSize and 1)
            }

            if (dataStart < 0 || (channels != 1 && channels != 2 && channels != 4) || sampleRate !in 8000..192000) {
                return null
            }
            if (audioFmt != 1 && audioFmt != 3) return null
            val bytesPerSample = bitsPerSample / 8
            if (bytesPerSample !in intArrayOf(2, 3, 4)) return null
            val frameBytes = channels * bytesPerSample
            val totalFrames = (dataSize / frameBytes).coerceAtMost((sampleRate * MAX_IMPULSE_SECONDS).roundToInt())
            if (totalFrames <= 0) return null

            val left = DoubleArray(totalFrames)
            val right = DoubleArray(totalFrames)
            val leftCross = if (channels == 4) DoubleArray(totalFrames) else null
            val rightCross = if (channels == 4) DoubleArray(totalFrames) else null
            buf.position(dataStart)

            for (f in 0 until totalFrames) {
                if (channels == 4 && leftCross != null && rightCross != null) {
                    val ll = readNormalizedSample(buf, audioFmt, bitsPerSample)
                    val lr = readNormalizedSample(buf, audioFmt, bitsPerSample)
                    val rl = readNormalizedSample(buf, audioFmt, bitsPerSample)
                    val rr = readNormalizedSample(buf, audioFmt, bitsPerSample)
                    left[f] = if (ll.isFinite()) ll else 0.0
                    leftCross[f] = if (lr.isFinite()) lr else 0.0
                    rightCross[f] = if (rl.isFinite()) rl else 0.0
                    right[f] = if (rr.isFinite()) rr else 0.0
                } else {
                    val l = readNormalizedSample(buf, audioFmt, bitsPerSample)
                    val r = if (channels == 2) readNormalizedSample(buf, audioFmt, bitsPerSample) else l
                    left[f] = if (l.isFinite()) l else 0.0
                    right[f] = if (r.isFinite()) r else 0.0
                }
            }

            return ParsedWavImpulse(
                sampleRateHz = sampleRate,
                left = left,
                right = right,
                leftCross = leftCross,
                rightCross = rightCross,
            )
        }

        private fun readNormalizedSample(buf: ByteBuffer, audioFmt: Int, bitsPerSample: Int): Double {
            if (audioFmt == 3 && bitsPerSample == 32) {
                return buf.getFloat().toDouble()
            }
            return when (bitsPerSample) {
                16 -> buf.getShort().toDouble() / 32768.0
                24 -> {
                    val b0 = buf.get().toInt() and 0xFF
                    val b1 = buf.get().toInt() and 0xFF
                    val b2 = buf.get().toInt()
                    (b0 or (b1 shl 8) or (b2 shl 16)).toDouble() / 8388608.0
                }
                32 -> buf.getInt().toDouble() / 2147483648.0
                else -> 0.0
            }
        }

        /**
         * EchoMusic-aligned IR silence trimmer: removes excessive leading silence (>50ms before onset)
         * and trailing digital noise so dry/wet mixing stays phase-coherent without comb filtering.
         */
        internal fun trimImpulseRange(
            channels: List<DoubleArray>,
            sampleRate: Int,
        ): IntRange {
            val frames = channels.minOfOrNull { it.size } ?: 0
            if (frames <= 0) return 0 until 0
            var overallPeak = 0.0
            for (ch in channels) {
                for (i in 0 until frames) {
                    val a = abs(ch[i])
                    if (a.isFinite() && a > overallPeak) overallPeak = a
                }
            }
            if (overallPeak < 1e-8) return 0 until frames
            val trimThresh = maxOf(overallPeak * 1e-5, 1e-8)
            val onsetThresh = maxOf(overallPeak * 1e-3, trimThresh)
            var firstSig = -1
            var lastActive = frames - 1
            for (f in 0 until frames) {
                var framePeak = 0.0
                for (ch in channels) {
                    val a = abs(ch[f])
                    if (a > framePeak) framePeak = a
                }
                if (framePeak >= trimThresh) lastActive = f
                if (firstSig < 0 && framePeak >= onsetThresh) firstSig = f
            }
            val maxLead = (sampleRate * 0.05).roundToInt().coerceAtLeast(0)
            val start = if (firstSig > maxLead) firstSig - maxLead else 0
            val end = lastActive.coerceAtLeast(start)
            return start..end
        }

        private fun computePeakFrequencyGain(channels: List<DoubleArray>): Double {
            val maxLen = channels.maxOfOrNull { it.size } ?: 0
            if (maxLen <= 0) return 1.0
            var fftSize = 1024
            while (fftSize < maxLen && fftSize < 16384) fftSize = fftSize shl 1
            val re = DoubleArray(fftSize)
            val im = DoubleArray(fftSize)
            var peak = 0.0
            for (ch in channels) {
                re.fill(0.0)
                im.fill(0.0)
                val copyLen = ch.size.coerceAtMost(fftSize)
                System.arraycopy(ch, 0, re, 0, copyLen)
                fft(re, im, inverse = false)
                for (k in 0..(fftSize / 2)) {
                    val mag = sqrt(re[k] * re[k] + im[k] * im[k])
                    if (mag.isFinite() && mag > peak) peak = mag
                }
            }
            return peak.coerceAtLeast(1e-6)
        }

        private fun buildPreparedKernel(
            effectId: String,
            wav: ParsedWavImpulse,
            targetSampleRate: Int,
        ): PreparedKernel {
            val rawL = resampleLinear(wav.left, wav.sampleRateHz, targetSampleRate)
            val rawR = resampleLinear(wav.right, wav.sampleRateHz, targetSampleRate)
            val rawLR = wav.leftCross?.let { resampleLinear(it, wav.sampleRateHz, targetSampleRate) }
            val rawRL = wav.rightCross?.let { resampleLinear(it, wav.sampleRateHz, targetSampleRate) }
            val isTrueStereo = rawLR != null && rawRL != null

            val chList = if (isTrueStereo) listOf(rawL, rawR, rawLR!!, rawRL!!) else listOf(rawL, rawR)
            val trimRange = trimImpulseRange(chList, targetSampleRate)
            val trimmedStart = trimRange.first.coerceAtLeast(0)
            val maxSamples = (targetSampleRate * MAX_IMPULSE_SECONDS).roundToInt().coerceAtLeast(BLOCK_SIZE)
            val usedLen = (trimRange.last - trimmedStart + 1).coerceIn(1, maxSamples)

            val resampledL = rawL.copyOfRange(trimmedStart, (trimmedStart + usedLen).coerceAtMost(rawL.size))
            val resampledR = rawR.copyOfRange(trimmedStart, (trimmedStart + usedLen).coerceAtMost(rawR.size))
            val resampledLR = rawLR?.copyOfRange(trimmedStart, (trimmedStart + usedLen).coerceAtMost(rawLR.size))
            val resampledRL = rawRL?.copyOfRange(trimmedStart, (trimmedStart + usedLen).coerceAtMost(rawRL.size))

            // Dual safety normalization: RMS energy alignment + FFT frequency-domain peak guard (EchoMusic-aligned)
            var energySumL = 0.0
            var energySumR = 0.0
            for (i in resampledL.indices) {
                energySumL += resampledL[i] * resampledL[i]
                energySumR += resampledR[i] * resampledR[i]
                if (resampledLR != null && resampledRL != null && i < resampledLR.size && i < resampledRL.size) {
                    energySumL += resampledRL[i] * resampledRL[i]
                    energySumR += resampledLR[i] * resampledLR[i]
                }
            }
            val rmsEnergy = sqrt(0.5 * (energySumL + energySumR)).coerceAtLeast(1e-6)
            val rmsGain = (1.0 / rmsEnergy).coerceIn(0.15, 2.5)
            val peakFreqGain = computePeakFrequencyGain(
                if (resampledLR != null && resampledRL != null) {
                    listOf(resampledL, resampledR, resampledLR, resampledRL)
                } else {
                    listOf(resampledL, resampledR)
                },
            )
            // Cap peak frequency resonance to <= +6 dB (~2.0x) so resonant .irs files never saturate downstream DSP
            val peakGuardGain = if (peakFreqGain > 2.0) 2.0 / peakFreqGain else 1.0
            val normGain = minOf(rmsGain, rmsGain * peakGuardGain).coerceIn(0.08, 2.5)

            val numPartitions = ((resampledL.size + BLOCK_SIZE - 1) / BLOCK_SIZE).coerceAtLeast(1)
            val irLRe = Array(numPartitions) { DoubleArray(FFT_SIZE) }
            val irLIm = Array(numPartitions) { DoubleArray(FFT_SIZE) }
            val irRRe = Array(numPartitions) { DoubleArray(FFT_SIZE) }
            val irRIm = Array(numPartitions) { DoubleArray(FFT_SIZE) }
            val irLRRe = if (isTrueStereo) Array(numPartitions) { DoubleArray(FFT_SIZE) } else null
            val irLRIm = if (isTrueStereo) Array(numPartitions) { DoubleArray(FFT_SIZE) } else null
            val irRLRe = if (isTrueStereo) Array(numPartitions) { DoubleArray(FFT_SIZE) } else null
            val irRLIm = if (isTrueStereo) Array(numPartitions) { DoubleArray(FFT_SIZE) } else null

            for (p in 0 until numPartitions) {
                val start = p * BLOCK_SIZE
                val end = (start + BLOCK_SIZE).coerceAtMost(resampledL.size)
                val lRe = irLRe[p]
                val lIm = irLIm[p]
                val rRe = irRRe[p]
                val rIm = irRIm[p]
                for (i in start until end) {
                    lRe[i - start] = resampledL[i] * normGain
                    rRe[i - start] = resampledR[i] * normGain
                }
                fft(lRe, lIm, inverse = false)
                fft(rRe, rIm, inverse = false)

                if (isTrueStereo && resampledLR != null && resampledRL != null &&
                    irLRRe != null && irLRIm != null && irRLRe != null && irRLIm != null
                ) {
                    val lrRe = irLRRe[p]
                    val lrIm = irLRIm[p]
                    val rlRe = irRLRe[p]
                    val rlIm = irRLIm[p]
                    val crossEnd = end.coerceAtMost(minOf(resampledLR.size, resampledRL.size))
                    for (i in start until crossEnd) {
                        lrRe[i - start] = resampledLR[i] * normGain
                        rlRe[i - start] = resampledRL[i] * normGain
                    }
                    fft(lrRe, lrIm, inverse = false)
                    fft(rlRe, rlIm, inverse = false)
                }
            }

            return PreparedKernel(
                effectId = effectId,
                sampleRateHz = targetSampleRate,
                numPartitions = numPartitions,
                isTrueStereo = isTrueStereo,
                irLeftRe = irLRe,
                irLeftIm = irLIm,
                irRightRe = irRRe,
                irRightIm = irRIm,
                irLRRe = irLRRe,
                irLRIm = irLRIm,
                irRLRe = irRLRe,
                irRLIm = irRLIm,
            )
        }

        internal fun resampleLinear(samples: DoubleArray, srcRate: Int, dstRate: Int): DoubleArray {
            if (samples.isEmpty() || srcRate <= 0 || dstRate <= 0 || srcRate == dstRate) {
                return samples
            }
            val ratio = dstRate.toDouble() / srcRate.toDouble()
            val outLen = (samples.size * ratio).roundToInt().coerceAtLeast(1)
            val out = DoubleArray(outLen)
            val step = srcRate.toDouble() / dstRate.toDouble()
            for (i in 0 until outLen) {
                val srcPos = i * step
                val i0 = srcPos.toInt().coerceIn(0, samples.lastIndex)
                val i1 = (i0 + 1).coerceIn(0, samples.lastIndex)
                val frac = srcPos - i0
                out[i] = samples[i0] * (1.0 - frac) + samples[i1] * frac
            }
            return out
        }

        /**
         * Iterative in-place power-of-2 Radix-2 Cooley-Tukey FFT.
         */
        internal fun fft(re: DoubleArray, im: DoubleArray, inverse: Boolean) {
            val n = re.size
            var j = 0
            for (i in 1 until n) {
                var bit = n shr 1
                while ((j and bit) != 0) {
                    j = j xor bit
                    bit = bit shr 1
                }
                j = j xor bit
                if (i < j) {
                    val tr = re[i]
                    re[i] = re[j]
                    re[j] = tr
                    val ti = im[i]
                    im[i] = im[j]
                    im[j] = ti
                }
            }

            var len = 2
            val angleSign = if (inverse) 2.0 else -2.0
            while (len <= n) {
                val half = len shr 1
                val theta = angleSign * PI / len.toDouble()
                val wStepRe = cos(theta)
                val wStepIm = sin(theta)
                var i = 0
                while (i < n) {
                    var wRe = 1.0
                    var wIm = 0.0
                    for (k in 0 until half) {
                        val even = i + k
                        val odd = even + half
                        val oRe = re[odd]
                        val oIm = im[odd]
                        val tRe = oRe * wRe - oIm * wIm
                        val tIm = oRe * wIm + oIm * wRe
                        re[odd] = re[even] - tRe
                        im[odd] = im[even] - tIm
                        re[even] += tRe
                        im[even] += tIm
                        val nextWRe = wRe * wStepRe - wIm * wStepIm
                        wIm = wRe * wStepIm + wIm * wStepRe
                        wRe = nextWRe
                    }
                    i += len
                }
                len = len shl 1
            }

            if (inverse) {
                val invN = 1.0 / n.toDouble()
                for (i in 0 until n) {
                    re[i] *= invN
                    im[i] *= invN
                }
            }
        }
    }
}
