import type { FmLane, FmSource, Song } from '@/types/music';
import { fmArtists, fmTags } from './fmProfile';
import { fmWorkKeys, getFmSongKeys } from './fmRecommendations';
import { normalizeTrackText } from './trackUtils';

export const FM_LANES: Record<FmLane, number> = { taste: 9, style: 6, explore: 5 };
export const FM_SOURCES: Record<FmSource, number> = { kugou: 8, netease: 6, qq: 4, qishui: 2 };
export const PERSONAL_SOURCES: Record<FmSource, number> = { kugou: 6, netease: 10, qq: 3, qishui: 1 };
export const POOL_LANES = ['taste', 'style', 'explore'] as const;

function describe(song: Song) {
  const artists = fmArtists(song);
  const album = normalizeTrackText(song.album);
  return {
    song, artists, tags: fmTags(song), album: album === '未知专辑' ? '' : album,
    lane: song.fm?.lane, source: song.fm?.source, collection: song.fm?.collection,
    genre: normalizeTrackText(song.genre || ''),
    keys: [...getFmSongKeys(song), ...fmWorkKeys(song).map(key => 'work:' + key)],
  };
}

export interface MixOptions {
  personalized?: boolean;
  scores?: ReadonlyMap<string, number>;
  avoid?: ReadonlySet<string>;
  avoidLane?: FmLane;
}

// Pick locally from the remaining pool after every placement. Deficits are based on
// actual order including preceding batches. Missing providers cannot stall the queue.
export function mixFmSongs(candidates: Song[], preceding: Song[], limit: number, options: MixOptions = {}): Song[] {
  const targets = options.personalized ? PERSONAL_SOURCES : FM_SOURCES;
  const history = preceding.slice(-19).map(describe);
  const used = new Set(history.flatMap(x => x.keys));
  const pending = candidates.map(describe);
  const chosen: Song[] = [];
  while (pending.length && chosen.length < limit) {
    const lanes = { taste: 0, style: 0, explore: 0 };
    const sources = { kugou: 0, netease: 0, qq: 0, qishui: 0 };
    let count = 0;
    for (const h of history) {
      if (h.lane) { lanes[h.lane]++; count++; }
      if (h.source) sources[h.source]++;
    }
    let best = -1;
    let high = -Infinity;
    for (let i = 0; i < pending.length; i++) {
      const c = pending[i];
      if (c.keys.some(key => used.has(key))) continue;
      let score = 0;
      if (c.lane) score += 12 * (FM_LANES[c.lane] * (count + 1) / 20 - lanes[c.lane]);
      // Source balance is secondary: when only one source can provide a lane, an
      // unfillable source deficit must never keep pushing unrelated chart songs.
      if (c.source) {
        const deficit = targets[c.source] * (count + 1) / 20 - sources[c.source];
        score += 5 * deficit / (1 + Math.abs(deficit));
        if (!sources[c.source] && count >= 6) score += 1;
      }
      const affinity = c.tags.reduce((sum, tag) => sum + (options.scores?.get(tag) || 0), 0);
      score += 4 * Math.max(-1, Math.min(1, affinity));
      if (c.lane === 'explore' && !c.artists.some(a => options.scores?.has('artist:' + a))) score += 1;
      if (c.tags.some(t => options.avoid?.has(t))) score -= 180;
      if (c.lane && c.lane === options.avoidLane) score -= 80;
      let repeatedArtist = 0;
      let sameList = 0;
      for (let j = history.length - 1; j >= 0; j--) {
        const h = history[j];
        const gap = history.length - j;
        if (c.artists.some(a => h.artists.includes(a))) {
          if (gap < 5) score -= gap === 1 ? 1500 : 550;
          if (++repeatedArtist === 2) score -= 300;
        }
        if (gap < 15 && c.album && c.album === h.album) score -= 240;
        if (gap < 10 && c.collection && c.collection === h.collection && ++sameList === 2) score -= 160;
      }
      if (c.genre && history.length >= 3 && history.slice(-3).every(x => x.genre === c.genre)) score -= 200;
      if (score > high) { high = score; best = i; }
    }
    if (best < 0) break;
    const picked = pending.splice(best, 1)[0];
    chosen.push(picked.song);
    picked.keys.forEach(key => used.add(key));
    history.push(picked);
    if (history.length > 19) history.shift();
  }
  return chosen;
}
