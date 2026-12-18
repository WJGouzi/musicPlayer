use std::f64::consts::PI;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessStats {
    pub enabled: bool,
    pub target_lufs: f32,
    pub measured_lufs: f32,
    pub applied_gain_db: f32,
}

#[derive(Debug, Clone, Copy)]
struct KWeightBiquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
}

impl Default for KWeightBiquad {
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

#[derive(Debug, Clone, Copy, Default)]
struct KWeightState {
    z1: f64,
    z2: f64,
}

impl KWeightState {
    #[inline]
    fn process(&mut self, x: f64, c: &KWeightBiquad) -> f64 {
        let y = c.b0 * x + self.z1;
        self.z1 = c.b1 * x - c.a1 * y + self.z2;
        self.z2 = c.b2 * x - c.a2 * y;
        y
    }
}

/// Real-time ITU-R BS.1770-4 K-Weighting LUFS loudness analyzer & smooth bidirectional leveler.
/// Supports both standard playback normalization (-14 LUFS) and night sleep comfort (-18 LUFS).
pub struct LoudnessProcessor {
    sample_rate: f64,
    enabled: bool,
    target_lufs: f32,
    max_boost_db: f32,
    max_cut_db: f32,
    shelf: KWeightBiquad,
    highpass: KWeightBiquad,
    shelf_l: KWeightState,
    shelf_r: KWeightState,
    hp_l: KWeightState,
    hp_r: KWeightState,
    mean_square_ema: f64,
    measured_lufs: f32,
    applied_gain_db: f32,
    current_linear_gain: f32,
}

impl LoudnessProcessor {
    pub fn new(sample_rate: u32) -> Self {
        let mut proc = Self {
            sample_rate: sample_rate.max(8_000) as f64,
            enabled: false,
            target_lufs: -14.0,
            max_boost_db: 6.0,
            max_cut_db: -12.0,
            shelf: KWeightBiquad::default(),
            highpass: KWeightBiquad::default(),
            shelf_l: KWeightState::default(),
            shelf_r: KWeightState::default(),
            hp_l: KWeightState::default(),
            hp_r: KWeightState::default(),
            mean_square_ema: 0.0,
            measured_lufs: -23.0,
            applied_gain_db: 0.0,
            current_linear_gain: 1.0,
        };
        proc.recompute_k_weighting();
        proc
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        let sr = sample_rate.max(8_000) as f64;
        if (sr - self.sample_rate).abs() > 1.0 {
            self.sample_rate = sr;
            self.reset_filters();
            self.recompute_k_weighting();
        }
    }

    pub fn set_config(&mut self, enabled: bool, target_lufs: f32, max_boost_db: f32, max_cut_db: f32) {
        self.enabled = enabled;
        self.target_lufs = if target_lufs.is_finite() {
            target_lufs.clamp(-24.0, -6.0)
        } else {
            -14.0
        };
        self.max_boost_db = if max_boost_db.is_finite() {
            max_boost_db.clamp(0.0, 12.0)
        } else {
            6.0
        };
        self.max_cut_db = if max_cut_db.is_finite() {
            max_cut_db.clamp(-24.0, 0.0)
        } else {
            -12.0
        };
        if !enabled {
            self.applied_gain_db = 0.0;
        }
    }

    pub fn reset_filters(&mut self) {
        self.shelf_l = KWeightState::default();
        self.shelf_r = KWeightState::default();
        self.hp_l = KWeightState::default();
        self.hp_r = KWeightState::default();
    }

    pub fn reset_for_new_track(&mut self) {
        self.reset_filters();
        // Gently bias initial estimate toward target so new tracks start naturally without abrupt jumps
        let target_ms = 10f64.powf((self.target_lufs as f64 + 0.691) / 10.0) * 0.5;
        self.mean_square_ema = target_ms.clamp(1e-7, 1.0);
        self.measured_lufs = self.target_lufs;
    }

    pub fn stats(&self) -> LoudnessStats {
        LoudnessStats {
            enabled: self.enabled,
            target_lufs: self.target_lufs,
            measured_lufs: self.measured_lufs,
            applied_gain_db: if self.enabled {
                self.applied_gain_db
            } else {
                0.0
            },
        }
    }

    fn recompute_k_weighting(&mut self) {
        let fs = self.sample_rate;
        // Stage 1: ITU-R BS.1770 acoustic head-effect high-shelf (+4 dB around 1681.97 Hz)
        let db = 3.999843853973347_f64;
        let f0 = 1681.974450955533_f64;
        let q = 0.7071752369554196_f64;
        let k = (PI * f0 / fs).tan();
        let vh = 10f64.powf(db / 20.0);
        let vb = vh.powf(0.4996667741545416);
        let a0 = 1.0 + k / q + k * k;
        self.shelf = KWeightBiquad {
            b0: (vh + vb * k / q + k * k) / a0,
            b1: 2.0 * (k * k - vh) / a0,
            b2: (vh - vb * k / q + k * k) / a0,
            a1: 2.0 * (k * k - 1.0) / a0,
            a2: (1.0 - k / q + k * k) / a0,
        };

        // Stage 2: RLB High-pass weighting (~38.13 Hz)
        let f_hp = 38.13547087602444_f64;
        let q_hp = 0.5003270373238773_f64;
        let k2 = (PI * f_hp / fs).tan();
        let a0_hp = 1.0 + k2 / q_hp + k2 * k2;
        self.highpass = KWeightBiquad {
            b0: 1.0 / a0_hp,
            b1: -2.0 / a0_hp,
            b2: 1.0 / a0_hp,
            a1: 2.0 * (k2 * k2 - 1.0) / a0_hp,
            a2: (1.0 - k2 / q_hp + k2 * k2) / a0_hp,
        };
    }

    /// Analyze K-weighted stereo energy and smoothly apply loudness normalization in-place.
    pub fn process_stereo_interleaved(&mut self, samples: &mut [f32]) {
        let frames = samples.len() / 2;
        if frames == 0 {
            return;
        }

        let mut energy_sum = 0.0_f64;
        for frame in samples.chunks_exact(2) {
            let l1 = self.shelf_l.process(frame[0] as f64, &self.shelf);
            let r1 = self.shelf_r.process(frame[1] as f64, &self.shelf);
            let l2 = self.hp_l.process(l1, &self.highpass);
            let r2 = self.hp_r.process(r1, &self.highpass);
            energy_sum += l2 * l2 + r2 * r2;
        }

        let block_mean_sq = energy_sum / (frames as f64);
        // Gate silent/very quiet passages below -60 LUFS so noise floors are never boosted
        if block_mean_sq > 1e-6 {
            let block_sec = (frames as f64) / self.sample_rate;
            let tau_sec = if block_mean_sq > self.mean_square_ema {
                0.45 // Faster attack to tame loud bursts
            } else {
                2.20 // Slower release to preserve musical dynamics
            };
            let alpha = 1.0 - (-block_sec / tau_sec).exp();
            if self.mean_square_ema <= 1e-8 {
                self.mean_square_ema = block_mean_sq;
            } else {
                self.mean_square_ema += alpha * (block_mean_sq - self.mean_square_ema);
            }
            let lufs = (-0.691 + 10.0 * self.mean_square_ema.max(1e-10).log10()) as f32;
            self.measured_lufs = lufs.clamp(-60.0, 0.0);
        }

        let desired_gain_db = if self.enabled && self.measured_lufs > -55.0 {
            (self.target_lufs - self.measured_lufs).clamp(self.max_cut_db, self.max_boost_db)
        } else {
            0.0
        };

        let target_linear = 10f32.powf(desired_gain_db / 20.0);
        // Smooth per-frame gain slewing avoids zipper noise
        let slew = if target_linear < self.current_linear_gain {
            0.0025_f32
        } else {
            0.0006_f32
        };

        if !self.enabled && (self.current_linear_gain - 1.0).abs() < 1e-4 {
            self.current_linear_gain = 1.0;
            self.applied_gain_db = 0.0;
            return;
        }

        for frame in samples.chunks_exact_mut(2) {
            self.current_linear_gain += (target_linear - self.current_linear_gain) * slew;
            frame[0] *= self.current_linear_gain;
            frame[1] *= self.current_linear_gain;
        }
        self.applied_gain_db = 20.0 * self.current_linear_gain.max(1e-4).log10();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gen_sine_stereo(sample_rate: u32, freq_hz: f32, amp: f32, frames: usize) -> Vec<f32> {
        let mut out = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let v = (2.0 * std::f32::consts::PI * freq_hz * (i as f32) / (sample_rate as f32)).sin() * amp;
            out.push(v);
            out.push(v);
        }
        out
    }

    #[test]
    fn loudness_disabled_passes_signal_unmodified() {
        let mut proc = LoudnessProcessor::new(48_000);
        let original = gen_sine_stereo(48_000, 1000.0, 0.4, 2048);
        let mut buf = original.clone();
        proc.process_stereo_interleaved(&mut buf);
        for (a, b) in original.iter().zip(buf.iter()) {
            assert!((a - b).abs() < 1e-5);
        }
        assert_eq!(proc.stats().applied_gain_db, 0.0);
    }

    #[test]
    fn loudness_attenuates_hot_signal_toward_minus_14_lufs() {
        let mut proc = LoudnessProcessor::new(48_000);
        proc.set_config(true, -14.0, 6.0, -12.0);
        // 0.85 amplitude stereo 1kHz sine is roughly -1.4 LUFS — way louder than -14 LUFS
        for _ in 0..25 {
            let mut block = gen_sine_stereo(48_000, 1000.0, 0.85, 2048);
            proc.process_stereo_interleaved(&mut block);
        }
        let st = proc.stats();
        assert!(st.measured_lufs > -6.0, "expected hot signal > -6 LUFS, got {}", st.measured_lufs);
        assert!(st.applied_gain_db < -6.0, "expected strong attenuation, got {} dB", st.applied_gain_db);
    }

    #[test]
    fn loudness_boosts_quiet_signal_within_max_boost_limit() {
        let mut proc = LoudnessProcessor::new(48_000);
        proc.set_config(true, -14.0, 5.0, -12.0);
        for _ in 0..40 {
            let mut block = gen_sine_stereo(48_000, 1000.0, 0.04, 2048);
            proc.process_stereo_interleaved(&mut block);
        }
        let st = proc.stats();
        assert!(st.applied_gain_db > 1.0, "expected positive boost, got {} dB", st.applied_gain_db);
        assert!(st.applied_gain_db <= 5.2, "boost must honor max_boost_db=5, got {}", st.applied_gain_db);
    }
}
