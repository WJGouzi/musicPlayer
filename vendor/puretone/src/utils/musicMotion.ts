// One instance per live canvas. All motion is driven by changes in audio,
// including the short attack/release tails following a percussion hit.
export class MusicMotion {
  readonly levels = new Float32Array(16);
  private readonly previous = new Float32Array(16);
  private readonly envelope = new Float32Array(16);
  private reference = .52;
  private velocity = 0;
  private drift = 0;
  private lowPulse = 0;
  private highPulse = 0;
  bass = 0;
  mid = 0;
  treble = 0;
  peak = 0;
  phase = 0;
  kick = 0;
  spark = 0;
  beats = 0;
  private refractory = 0;

  step(raw: ArrayLike<number>, dt: number, still = false) {
    let maximum = 0;
    for (let i = 0; i < 16; i++) maximum = Math.max(maximum, raw[i] || 0);
    this.reference = Math.max(.21, maximum, this.reference * Math.exp(-dt * .56));
    // Two cascaded, time-based filters bridge the lower spectrum sampling
    // cadence and the display clock. Raw transients still drive onset detection.
    const attack = still ? 1 : 1 - Math.exp(-dt * 51);
    const release = still ? 1 : 1 - Math.exp(-dt * 15);
    const blend = still ? 1 : 1 - Math.exp(-dt * 46);
    let low = 0, body = 0, top = 0, lowRise = 0, highRise = 0, flux = 0;
    for (let i = 0; i < 16; i++) {
      const x = Math.max(0, Math.min(1, ((raw[i] || 0) - .025) / this.reference));
      const delta = x - this.previous[i];
      this.previous[i] = x;
      flux += Math.abs(delta);
      const gap = x - this.envelope[i];
      this.envelope[i] += gap * (gap > 0 ? attack : release);
      const y = this.levels[i] += (this.envelope[i] - this.levels[i]) * blend;
      if (i < 4) {
        low = Math.max(low, y);
        lowRise = Math.max(lowRise, delta);
      } else if (i < 11) {
        body = Math.max(body, y);
      } else {
        top = Math.max(top, y);
        highRise = Math.max(highRise, delta);
      }
    }
    this.bass = low;
    this.mid = body;
    this.treble = top;
    this.peak = Math.max(low, body, top);
    this.refractory -= dt;
    this.lowPulse *= Math.exp(-dt * 9);
    if (lowRise > .13 && this.refractory <= 0) {
      this.lowPulse = Math.min(1, .2 + lowRise * 2);
      this.beats++;
      this.refractory = .135;
    }
    this.highPulse = Math.max(this.highPulse * Math.exp(-dt * 15), Math.min(1, highRise * 2.5));
    this.kick += (this.lowPulse - this.kick) * (1 - Math.exp(-dt * 26));
    this.spark += (this.highPulse - this.spark) * blend;
    this.velocity *= Math.exp(-dt * 6);
    if (maximum > .025) this.velocity = Math.min(2.8, this.velocity + flux * .23);
    const speed = this.velocity + this.kick * 1.35 + this.spark * .45;
    this.drift += (speed - this.drift) * (1 - Math.exp(-dt * 10));
    if (this.peak < .005 && maximum <= .025 && this.drift < .02) {
      this.drift = this.velocity = this.lowPulse = this.highPulse = 0;
      this.peak = this.bass = this.mid = this.treble = this.spark = this.kick = 0;
      this.envelope.fill(0);
      this.levels.fill(0);
    }
    if (!still) this.phase += dt * this.drift;
  }
}
