use std::f64::consts::PI;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;

use super::convolver::{DecodedImpulse, SpatialConvolver};
use super::loudness::{LoudnessProcessor, LoudnessStats};

/// Lock-free atomic mirror of hot DSP parameters & telemetry shared between
/// the real-time WASAPI/cpal callback, the UI commands, and the 600ms loudness ticker.
/// Guarantees that volume/gain/loudness updates NEVER contend with the real-time audio thread,
/// and provides a safe volume+limiter fallback if `dsp.try_lock()` ever yields during IR/EQ swaps.
pub struct DspAtomics {
    volume_bits: AtomicU32,
    output_gain_db_bits: AtomicU32,
    fade_gain_bits: AtomicU32,
    loudness_enabled: AtomicBool,
    loudness_target_bits: AtomicU32,
    loudness_measured_bits: AtomicU32,
    loudness_applied_bits: AtomicU32,
}

impl DspAtomics {
    pub fn new() -> Self {
        Self {
            volume_bits: AtomicU32::new(1.0_f32.to_bits()),
            output_gain_db_bits: AtomicU32::new(0.0_f32.to_bits()),
            fade_gain_bits: AtomicU32::new(1.0_f32.to_bits()),
            loudness_enabled: AtomicBool::new(false),
            loudness_target_bits: AtomicU32::new((-14.0_f32).to_bits()),
            loudness_measured_bits: AtomicU32::new((-23.0_f32).to_bits()),
            loudness_applied_bits: AtomicU32::new(0.0_f32.to_bits()),
        }
    }

    pub fn set_volume(&self, volume: f32) {
        let clean = if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            1.0
        };
        self.volume_bits.store(clean.to_bits(), Ordering::Release);
    }

    #[inline]
    pub fn volume(&self) -> f32 {
        let v = f32::from_bits(self.volume_bits.load(Ordering::Acquire));
        if v.is_finite() {
            v.clamp(0.0, 1.0)
        } else {
            1.0
        }
    }

    pub fn set_output_gain_db(&self, gain_db: f32) {
        let clean = if gain_db.is_finite() {
            gain_db.clamp(-6.0, 12.0)
        } else {
            0.0
        };
        self.output_gain_db_bits
            .store(clean.to_bits(), Ordering::Release);
    }

    #[inline]
    pub fn output_gain_db(&self) -> f32 {
        let db = f32::from_bits(self.output_gain_db_bits.load(Ordering::Acquire));
        if db.is_finite() {
            db.clamp(-6.0, 12.0)
        } else {
            0.0
        }
    }

    #[inline]
    pub fn set_fade_gain(&self, fade: f32) {
        let clean = if fade.is_finite() {
            fade.clamp(0.0, 1.0)
        } else {
            1.0
        };
        self.fade_gain_bits
            .store(clean.to_bits(), Ordering::Release);
    }

    #[inline]
    pub fn fade_gain(&self) -> f32 {
        let f = f32::from_bits(self.fade_gain_bits.load(Ordering::Acquire));
        if f.is_finite() {
            f.clamp(0.0, 1.0)
        } else {
            1.0
        }
    }

    #[inline]
    pub fn fallback_linear_gain(&self) -> f32 {
        let output_linear = 10f32.powf(self.output_gain_db() / 20.0);
        let gain = output_linear * self.volume() * self.fade_gain();
        if gain.is_finite() {
            gain.clamp(0.0, 4.0)
        } else {
            self.volume()
        }
    }

    pub fn store_loudness_stats(&self, stats: &LoudnessStats) {
        self.loudness_enabled
            .store(stats.enabled, Ordering::Relaxed);
        self.loudness_target_bits
            .store(stats.target_lufs.to_bits(), Ordering::Relaxed);
        self.loudness_measured_bits
            .store(stats.measured_lufs.to_bits(), Ordering::Relaxed);
        self.loudness_applied_bits
            .store(stats.applied_gain_db.to_bits(), Ordering::Relaxed);
    }

    pub fn loudness_stats(&self) -> LoudnessStats {
        let target = f32::from_bits(self.loudness_target_bits.load(Ordering::Relaxed));
        let measured = f32::from_bits(self.loudness_measured_bits.load(Ordering::Relaxed));
        let applied = f32::from_bits(self.loudness_applied_bits.load(Ordering::Relaxed));
        LoudnessStats {
            enabled: self.loudness_enabled.load(Ordering::Relaxed),
            target_lufs: if target.is_finite() { target } else { -14.0 },
            measured_lufs: if measured.is_finite() { measured } else { -23.0 },
            applied_gain_db: if applied.is_finite() { applied } else { 0.0 },
        }
    }
}

impl Default for DspAtomics {
    fn default() -> Self {
        Self::new()
    }
}

pub const EQ_BAND_FREQUENCIES: [f64; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

pub fn preset_bands(preset: &str) -> [f32; 10] {
    match preset {
        "pop" => [3.0, 3.0, 2.3, 0.7, -1.4, -4.0, -4.0, -3.2, -1.2, 3.0],
        "rock" => [5.0, 5.0, 4.3, 3.4, 0.8, -1.0, -1.0, -0.6, 1.2, 5.0],
        "classical" => [4.0, 4.0, 3.3, 2.4, 1.3, 0.0, 0.0, 0.4, 1.4, 4.0],
        "jazz" => [3.0, 3.0, 2.3, 1.4, 1.7, -1.0, -1.0, -0.6, 0.4, 3.0],
        "electronic" => [6.0, 6.0, 5.3, 1.8, -1.4, -4.0, -1.5, 0.8, 2.8, 6.0],
        "metal" => [4.0, 4.1, 5.4, 4.7, 1.1, -2.0, -0.7, 0.8, 3.2, 4.0],
        "folk" => [2.0, 2.0, 1.3, 0.4, 0.7, 2.0, 2.0, 1.6, 0.6, 2.0],
        "vocal" => [-3.0, -2.5, -1.5, -0.5, 1.5, 3.6, 4.0, 4.2, 2.0, 1.5],
        "bass" => [6.8, 6.0, 4.5, 2.5, 0.0, -1.5, -0.5, 0.4, 1.0, 1.2],
        "night" => [1.5, 2.0, 1.5, 0.5, -0.5, -1.2, -3.2, -5.5, -9.5, -11.5],
        "live" => [4.0, 3.5, 1.0, -2.0, -2.0, 0.8, 2.0, 3.6, 4.5, 5.0],
        _ => [0.0; 10],
    }
}

#[derive(Debug, Clone, Copy)]
struct BiquadCoeffs {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
}

impl Default for BiquadCoeffs {
    fn default() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        }
    }
}

impl BiquadCoeffs {
    fn peaking_eq(sample_rate: f64, freq_hz: f64, q: f64, gain_db: f64) -> Self {
        if gain_db.abs() < 0.01 || freq_hz >= sample_rate * 0.48 {
            return Self::default();
        }
        let a = 10f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq_hz / sample_rate;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q);

        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos_w0;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha / a;

        Self {
            b0: b0 / a0,
            b1: b1 / a0,
            b2: b2 / a0,
            a1: a1 / a0,
            a2: a2 / a0,
        }
    }

    fn magnitude_sq_at(&self, sample_rate: f64, freq_hz: f64) -> f64 {
        let w = 2.0 * PI * freq_hz / sample_rate;
        let cos_w = w.cos();
        let sin_w = w.sin();
        let cos_2w = (2.0 * w).cos();
        let sin_2w = (2.0 * w).sin();

        let num_re = self.b0 + self.b1 * cos_w + self.b2 * cos_2w;
        let num_im = -(self.b1 * sin_w + self.b2 * sin_2w);
        let den_re = 1.0 + self.a1 * cos_w + self.a2 * cos_2w;
        let den_im = -(self.a1 * sin_w + self.a2 * sin_2w);

        let num_sq = num_re * num_re + num_im * num_im;
        let den_sq = (den_re * den_re + den_im * den_im).max(1e-18);
        num_sq / den_sq
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct BiquadState {
    z1: f64,
    z2: f64,
}

impl BiquadState {
    #[inline]
    fn process(&mut self, x: f64, c: &BiquadCoeffs) -> f64 {
        let y = c.b0 * x + self.z1;
        self.z1 = c.b1 * x - c.a1 * y + self.z2;
        self.z2 = c.b2 * x - c.a2 * y;
        y
    }
}

/// Flagship 32-bit Float DSP Processor (100% feature parity with Android `PureToneDspAudioProcessor`):
/// - 10-band Peaking Biquad EQ (31Hz .. 16kHz) + 512-point logarithmic headroom guard
/// - Real-time Uniformly Partitioned FFT Spatial Convolver (.irs / .wav / KuGou IR plaza)
/// - Real-time ITU-R BS.1770-4 K-Weighted LUFS Loudness Leveler (Normal & Night Sleep Comfort)
/// - Smooth cosine S-curve fade-in/out + output gain (dB) + volume + tanh soft limiter
pub struct MeluneDspProcessor {
    sample_rate: f64,
    eq_bands_db: [f32; 10],
    eq_active: bool,
    coeffs: [BiquadCoeffs; 10],
    states_l: [BiquadState; 10],
    states_r: [BiquadState; 10],
    headroom_linear: f32,
    output_gain_db: f32,
    volume: f32,
    smoothed_base_gain: f32,
    fade_start: f32,
    fade_target: f32,
    fade_progress: f32,
    fade_step_per_frame: f32,
    fade_gain: f32,
    convolver: SpatialConvolver,
    loudness: LoudnessProcessor,
    atomics: Arc<DspAtomics>,
}

impl MeluneDspProcessor {
    pub fn new(sample_rate: u32) -> Self {
        Self::with_atomics(sample_rate, Arc::new(DspAtomics::new()))
    }

    pub fn with_atomics(sample_rate: u32, atomics: Arc<DspAtomics>) -> Self {
        let sr = sample_rate.max(8_000);
        let init_vol = atomics.volume();
        let init_gain_db = atomics.output_gain_db();
        let init_base_gain = (10f32.powf(init_gain_db / 20.0) * init_vol).clamp(0.0, 4.0);
        let mut dsp = Self {
            sample_rate: sr as f64,
            eq_bands_db: [0.0; 10],
            eq_active: false,
            coeffs: [BiquadCoeffs::default(); 10],
            states_l: [BiquadState::default(); 10],
            states_r: [BiquadState::default(); 10],
            headroom_linear: 1.0,
            output_gain_db: init_gain_db,
            volume: init_vol,
            smoothed_base_gain: init_base_gain,
            fade_start: 1.0,
            fade_target: 1.0,
            fade_progress: 1.0,
            fade_step_per_frame: 0.0,
            fade_gain: 1.0,
            convolver: SpatialConvolver::new(sr),
            loudness: LoudnessProcessor::new(sr),
            atomics,
        };
        dsp.recompute_filters();
        dsp
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let sr_u32 = sample_rate.max(8_000);
        let sr = sr_u32 as f64;
        if (sr - self.sample_rate).abs() > 1.0 {
            self.sample_rate = sr;
            self.reset_states();
            self.recompute_filters();
            self.convolver.set_sample_rate(sr_u32);
            self.loudness.set_sample_rate(sr_u32);
        }
    }

    pub fn reset_states(&mut self) {
        self.states_l = [BiquadState::default(); 10];
        self.states_r = [BiquadState::default(); 10];
        self.convolver.reset_states();
        self.loudness.reset_filters();
    }

    pub fn reset_for_new_track(&mut self) {
        self.loudness.reset_for_new_track();
    }

    pub fn set_eq_bands(&mut self, bands: &[f32]) {
        for i in 0..10 {
            let v = bands.get(i).copied().unwrap_or(0.0);
            self.eq_bands_db[i] = if v.is_finite() { v.clamp(-12.0, 12.0) } else { 0.0 };
        }
        self.recompute_filters();
    }

    pub fn set_output_gain_db(&mut self, gain_db: f32) {
        self.output_gain_db = if gain_db.is_finite() {
            gain_db.clamp(-6.0, 12.0)
        } else {
            0.0
        };
        self.atomics.set_output_gain_db(self.output_gain_db);
    }

    pub fn set_volume(&mut self, volume: f32) {
        self.volume = if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            1.0
        };
        self.atomics.set_volume(self.volume);
    }

    pub fn set_loudness_config(
        &mut self,
        enabled: bool,
        target_lufs: f32,
        max_boost_db: f32,
        max_cut_db: f32,
    ) {
        self.loudness
            .set_config(enabled, target_lufs, max_boost_db, max_cut_db);
        self.atomics.store_loudness_stats(&self.loudness.stats());
    }

    pub fn loudness_stats(&self) -> LoudnessStats {
        self.loudness.stats()
    }

    pub fn apply_spatial_impulse(
        &mut self,
        id: String,
        name: String,
        impulse: DecodedImpulse,
        wet_mix: f32,
    ) {
        self.convolver.load_impulse(id, name, impulse, wet_mix);
    }

    pub fn set_spatial_wet_mix(&mut self, wet_mix: f32) {
        self.convolver.set_wet_mix(wet_mix);
    }

    pub fn clear_spatial(&mut self) {
        self.convolver.clear();
    }

    pub fn spatial_info(&self) -> (Option<String>, Option<String>, f32) {
        self.convolver.active_info()
    }

    /// Smooth cosine S-curve fade (`0.5 - 0.5 * cos(π * t)`).
    pub fn start_fade(&mut self, target: f32, duration_ms: u32) {
        let clamped = target.clamp(0.0, 1.0);
        self.fade_start = self.fade_gain;
        self.fade_target = clamped;
        if duration_ms == 0 {
            self.fade_gain = clamped;
            self.fade_progress = 1.0;
            self.fade_step_per_frame = 0.0;
            self.atomics.set_fade_gain(clamped);
        } else {
            let frames = ((self.sample_rate * duration_ms as f64) / 1000.0).max(1.0) as f32;
            self.fade_progress = 0.0;
            self.fade_step_per_frame = 1.0 / frames;
        }
    }

    pub fn headroom_db(&self) -> f32 {
        if self.headroom_linear <= 0.0 {
            -24.0
        } else {
            20.0 * self.headroom_linear.log10()
        }
    }

    fn recompute_filters(&mut self) {
        self.eq_active = self.eq_bands_db.iter().any(|b| b.abs() >= 0.05);
        for (i, &freq) in EQ_BAND_FREQUENCIES.iter().enumerate() {
            self.coeffs[i] =
                BiquadCoeffs::peaking_eq(self.sample_rate, freq, 1.41, self.eq_bands_db[i] as f64);
        }

        if !self.eq_active {
            self.headroom_linear = 1.0;
            return;
        }

        let f_min = 20.0_f64;
        let f_max = (self.sample_rate * 0.47).max(4000.0);
        let log_min = f_min.ln();
        let log_max = f_max.ln();
        let mut max_gain_sq = 1.0_f64;

        for step in 0..512 {
            let t = step as f64 / 511.0;
            let freq = (log_min + t * (log_max - log_min)).exp();
            let mut total_sq = 1.0_f64;
            for c in &self.coeffs {
                total_sq *= c.magnitude_sq_at(self.sample_rate, freq);
            }
            if total_sq > max_gain_sq {
                max_gain_sq = total_sq;
            }
        }

        let peak_linear = max_gain_sq.sqrt().max(1.0);
        self.headroom_linear = (1.0 / (peak_linear * 1.06)).clamp(0.12, 1.0) as f32;
    }

    #[inline]
    pub fn soft_limit(sample: f32) -> f32 {
        if !sample.is_finite() {
            return 0.0;
        }
        let abs_s = sample.abs();
        if abs_s <= 0.92 {
            sample
        } else {
            let sign = sample.signum();
            let excess = (abs_s - 0.92) / 0.08;
            sign * (0.92 + 0.075 * excess.tanh())
        }
    }

    /// Process interleaved stereo f32 samples in-place across the full audiophile DSP chain:
    /// 1. NaN/Inf guard + 10-band Peaking Biquad EQ + 512-pt headroom protection
    /// 2. Uniformly Partitioned FFT Spatial Convolver
    /// 3. ITU-R BS.1770-4 LUFS Loudness Leveler (mirrors stats lock-free)
    /// 4. Per-sample smoothed output gain + volume + cosine S-curve fade + tanh soft limiter
    pub fn process_stereo_interleaved(&mut self, samples: &mut [f32]) {
        // Stage 0: Sanitize any corrupted decoder NaN/Inf samples before IIR/FFT states can poison
        for s in samples.iter_mut() {
            if !s.is_finite() {
                *s = 0.0;
            }
        }

        // Sync lock-free atomic volume & output gain so UI slider drags never block the audio thread
        self.volume = self.atomics.volume();
        self.output_gain_db = self.atomics.output_gain_db();

        // Stage 1: 10-band Biquad EQ (in double precision)
        if self.eq_active {
            let hr = self.headroom_linear as f64;
            for frame in samples.chunks_exact_mut(2) {
                let mut l = frame[0] as f64;
                let mut r = frame[1] as f64;
                for i in 0..10 {
                    l = self.states_l[i].process(l, &self.coeffs[i]);
                    r = self.states_r[i].process(r, &self.coeffs[i]);
                }
                frame[0] = (l * hr) as f32;
                frame[1] = (r * hr) as f32;
            }
        }

        // Stage 2: Partitioned FFT Spatial Convolver
        self.convolver.process_stereo_interleaved(samples);

        // Stage 3: ITU-R BS.1770-4 LUFS Loudness Leveler
        self.loudness.process_stereo_interleaved(samples);
        self.atomics.store_loudness_stats(&self.loudness.stats());

        // Stage 4: Per-sample smoothed output gain + volume + cosine S-curve fade + soft limiter
        let output_linear = 10f32.powf(self.output_gain_db / 20.0);
        let target_base_gain = (output_linear * self.volume).clamp(0.0, 4.0);
        // ~8ms exponential slew eliminates zipper crackling during volume/gain drags
        let gain_slew = (1.0 - (-1.0 / (self.sample_rate * 0.008)).exp()) as f32;

        for frame in samples.chunks_exact_mut(2) {
            let diff = target_base_gain - self.smoothed_base_gain;
            if diff.abs() < 1e-5 {
                self.smoothed_base_gain = target_base_gain;
            } else {
                self.smoothed_base_gain += diff * gain_slew;
            }

            if self.fade_step_per_frame > 0.0 {
                self.fade_progress += self.fade_step_per_frame;
                if self.fade_progress >= 1.0 {
                    self.fade_progress = 1.0;
                    self.fade_gain = self.fade_target;
                    self.fade_step_per_frame = 0.0;
                } else {
                    let s = 0.5 - 0.5 * (std::f32::consts::PI * self.fade_progress).cos();
                    self.fade_gain = self.fade_start + (self.fade_target - self.fade_start) * s;
                }
            }
            let gain = self.smoothed_base_gain * self.fade_gain;
            frame[0] = Self::soft_limit(frame[0] * gain);
            frame[1] = Self::soft_limit(frame[1] * gain);
        }
        self.atomics.set_fade_gain(self.fade_gain);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_eq_preserves_unity_headroom_and_signal() {
        let mut dsp = MeluneDspProcessor::new(48_000);
        assert!((dsp.headroom_linear - 1.0).abs() < 1e-5);
        let mut buf = [0.25_f32, -0.5_f32, 0.1_f32, 0.4_f32];
        dsp.process_stereo_interleaved(&mut buf);
        assert!((buf[0] - 0.25).abs() < 1e-4);
        assert!((buf[1] + 0.5).abs() < 1e-4);
    }

    #[test]
    fn boosted_eq_applies_512pt_headroom_protection_against_clipping() {
        let mut dsp = MeluneDspProcessor::new(48_000);
        dsp.set_eq_bands(&preset_bands("bass"));
        assert!(dsp.headroom_db() < -5.0, "bass boost must reduce headroom");
        let mut buf = [0.95_f32; 256];
        dsp.process_stereo_interleaved(&mut buf);
        for s in buf {
            assert!(s.abs() <= 1.0, "output sample clipped: {s}");
        }
    }

    #[test]
    fn cosine_fade_reaches_target_smoothly() {
        let mut dsp = MeluneDspProcessor::new(48_000);
        dsp.start_fade(0.0, 0);
        dsp.start_fade(1.0, 10); // 480 frames
        let mut buf = vec![0.5_f32; 500 * 2];
        dsp.process_stereo_interleaved(&mut buf);
        assert!(buf[0].abs() < 0.02);
        assert!((buf[240 * 2] - 0.25).abs() < 0.04);
        assert!((buf[495 * 2] - 0.5).abs() < 0.01);
    }

    #[test]
    fn soft_limit_sanitizes_nan_and_inf_and_caps_peaks() {
        assert_eq!(MeluneDspProcessor::soft_limit(f32::NAN), 0.0);
        assert_eq!(MeluneDspProcessor::soft_limit(f32::INFINITY), 0.0);
        assert_eq!(MeluneDspProcessor::soft_limit(f32::NEG_INFINITY), 0.0);
        let limited = MeluneDspProcessor::soft_limit(5.0);
        assert!(limited.is_finite() && limited <= 1.0 && limited > 0.92);
    }

    #[test]
    fn volume_slew_ramps_smoothly_without_step_discontinuity() {
        let atomics = Arc::new(DspAtomics::new());
        let mut dsp = MeluneDspProcessor::with_atomics(48_000, atomics.clone());
        // Change volume lock-free from 1.0 -> 0.2
        atomics.set_volume(0.2);
        let mut buf = vec![0.5_f32; 2048 * 2];
        dsp.process_stereo_interleaved(&mut buf);
        // First frame must start near 0.5 (smoothly slewing down, no abrupt cliff)
        assert!(buf[0] > 0.45 && buf[0] <= 0.5, "first frame was {}", buf[0]);
        // Max adjacent sample delta must stay tiny (no zipper click)
        let mut max_delta = 0.0_f32;
        for f in 1..2048 {
            let d = (buf[f * 2] - buf[(f - 1) * 2]).abs();
            if d > max_delta {
                max_delta = d;
            }
        }
        assert!(max_delta < 0.01, "volume slew had discontinuity {max_delta}");
        // End of 2048 frames (~42ms) should settle cleanly at 0.5 * 0.2 = 0.1
        assert!((buf[2047 * 2] - 0.1).abs() < 0.01, "tail was {}", buf[2047 * 2]);
    }
}
