import type { Song } from '@/types/music';
import { getTrackKey, normalizeTrackText } from './trackUtils';

// The same recording can be in both the local and NetEase likes lists.
export function shuffleKey(song: Song) {
  const artist = normalizeTrackText(song.artist);
  const title = normalizeTrackText(song.originalTitle || song.title);
  return artist && title ? `meta:${artist}:${title}` : getTrackKey(song);
}

// Keep the provider's order for unheard tracks, followed by least recently
// heard first. This never removes a favorite or changes the underlying list.
export function preferUnheard<T extends Song>(songs: T[], recent: Song[]) {
  const rank = new Map(recent.map((song, i) => [shuffleKey(song), i]));
  return songs.map(song => ({ song, rank: rank.get(shuffleKey(song)) ?? recent.length }))
    .sort((a, b) => b.rank - a.rank).map(row => row.song);
}

export class ShufflePlayback {
  private played = new Set<string>();

  remember(song: Song) {
    this.played.add(shuffleKey(song));
  }

  reset(recent: Song[]) {
    this.played = new Set(recent.map(shuffleKey));
  }

  // Planning and re-planning never consume a pick. Only actual track changes
  // count, including a quick skip or a native transition while the screen is off.
  picks(queue: Song[], current: number, count: number, preferred: number[], recent: Song[]) {
    const picks: number[] = [];
    const seen = new Set<string>();
    if (queue[current]) seen.add(shuffleKey(queue[current]));
    const add = (i: number) => {
      picks.push(i);
      seen.add(shuffleKey(queue[i]));
    };
    for (let i = current + 1; picks.length < count && queue[i]?.queuedByUser; i++) add(i);
    if (picks.length >= count) return picks;

    const candidates = new Map<string, number>();
    for (let i = 0; i < queue.length; i++) {
      const key = shuffleKey(queue[i]);
      if (!seen.has(key) && !candidates.has(key)) candidates.set(key, i);
    }
    if (!candidates.size) {
      if (!picks.length && queue.length > 1) picks.push((current + 1) % queue.length);
      return picks;
    }
    const fresh = [...candidates.keys()].filter(key => !this.played.has(key));
    if (!fresh.length && picks.length) return picks;
    if (!fresh.length) {
      // Start a new round away from the end of the previous one.
      this.played.clear();
      fresh.push(...candidates.keys());
    }
    const pool = new Set(fresh);
    for (const i of preferred) {
      if (picks.length >= count) return picks;
      if (queue[i] && pool.delete(shuffleKey(queue[i]))) add(i);
    }
    const last = new Set(recent.slice(0, 1 + Math.ceil(candidates.size / 3)).map(shuffleKey));
    const early: number[] = [];
    const late: number[] = [];
    for (const key of pool) (last.has(key) ? late : early).push(candidates.get(key)!);
    for (const group of [early, late]) {
      while (group.length && picks.length < count) {
        const j = Math.floor(Math.random() * group.length);
        picks.push(group[j]);
        group[j] = group[group.length - 1];
        group.pop();
      }
    }
    return picks;
  }
}
