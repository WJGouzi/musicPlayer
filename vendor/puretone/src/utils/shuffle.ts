// Deterministic Fisher-Yates shuffle keyed by a numeric seed.
// Seed 0 returns the original order unchanged so initial load stays stable.
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  if (!seed || items.length <= 1) return items.slice();
  const out = items.slice();
  let state = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
