import { expect, describe, it } from 'vitest';
import { sanitizeWaveStyle, visualStyles } from '@/constants/musicVisuals';
import { MusicMotion } from '@/utils/musicMotion';

const silence = new Float32Array(16);
function note(i: number) {
  const bands = silence.slice();
  bands[i] = .44;
  return bands;
}

describe('audio-driven visuals', () => {
  it('persists every unique visual, including legacy choices', () => {
    expect(new Set(visualStyles.map(item => item.id)).size).toBe(16);
    for (const { id } of visualStyles) expect(sanitizeWaveStyle(id)).toBe(id);
    expect(sanitizeWaveStyle('constructor')).toBe('ripple');
    expect(sanitizeWaveStyle(undefined)).toBe('ripple');
  });

  it('isolates bass hits, midrange and treble transients at equal energy', () => {
    const m = new MusicMotion();
    m.step(note(8), 1 / 30);
    expect(m.mid).toBeGreaterThan(.5);
    expect(m.bass + m.treble + m.kick + m.spark).toBe(0);
    m.step(note(14), 1 / 30);
    expect(m.spark).toBeGreaterThan(.5);
    expect(m.beats).toBe(0);
    m.step(note(1), 1 / 30);
    expect(m.kick).toBeGreaterThan(.5);
    for (let i = 0; i < 15; i++) m.step(note(1), 1 / 30);
    expect(m.beats).toBe(1);
    expect(m.kick).toBeLessThan(.1);
    m.step(silence, 1 / 30);
    m.step(note(1), 1 / 30);
    expect(m.beats).toBe(2);
  });

  it.each([60, 90, 120])('fills every %i Hz display frame between audio packets without snapping', hz => {
    const m = new MusicMotion();
    const burst = note(1);
    const frames = [];
    for (let i = 0; i < 5; i++) {
      m.step(burst, 1 / hz);
      frames.push([m.levels[1], m.phase, m.kick]);
    }
    expect(frames[0][0]).toBeLessThan(.35);
    expect(frames[0][2]).toBeLessThan(.4);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i][0]).toBeGreaterThan(frames[i - 1][0]);
      expect(frames[i][1]).toBeGreaterThan(frames[i - 1][1]);
    }
    expect(m.beats).toBe(1);
  });

  it('does not move on a silent clock and settles after sound stops', () => {
    const m = new MusicMotion();
    for (let i = 0; i < 16; i++) m.step(silence, .02);
    expect(m.phase).toBe(0);
    m.step(note(2), .02);
    expect(m.phase).toBeGreaterThan(0);
    for (let i = 0; i < 50; i++) m.step(silence, .02);
    expect(m.peak).toBe(0);
    const phase = m.phase;
    for (let i = 0; i < 30; i++) m.step(silence, .02);
    expect(m.phase).toBe(phase);
  });
});
