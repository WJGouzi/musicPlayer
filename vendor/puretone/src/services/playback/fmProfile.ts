import type { Song } from '@/types/music';
import { filterFreshFmSongs, fmWorkKeys } from './fmRecommendations';
import { normalizeTrackText, splitArtistNames } from './trackUtils';

const DAY = 86_400_000;
export const FM_PROFILE_KEY = 'player.fm.profile.v1';
export const FM_FEEDBACK = { search: 6, replay: 5, dislike: -10, like: 10 } as const;

type Signal = { at: number; points: number; tags: string[] };
type PlayedWork = { at: number; keys: string[] };
export interface FmProfile { played: PlayedWork[]; signals: Signal[] }

export function readProfile(saved?: Partial<FmProfile> | null): FmProfile {
  return {
    played: Array.isArray(saved?.played) ? saved.played.filter(x => Number.isFinite(x?.at) && Array.isArray(x.keys)) : [],
    signals: Array.isArray(saved?.signals) ? saved.signals.filter(x => Number.isFinite(x?.points) && Number.isFinite(x.at) && Array.isArray(x.tags)).slice(-3000) : [],
  };
}

export function fmArtists(song: Song) {
  const names = new Set([...(song.artists || []).map(a => a.name), ...splitArtistNames(song.artist || '')]);
  return [...new Set([...names].map(name => (name || '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')).filter(x => x && !/^(?:未知歌手|群星|variousartists|unknown)$/.test(x)))];
}

export function fmTags(song: Song) {
  const tags = fmArtists(song).map(name => 'artist:' + name);
  if (song.language) tags.push('lang:' + normalizeTrackText(song.language));
  if (song.genre) tags.push('genre:' + normalizeTrackText(song.genre));
  if (song.releaseYear && song.releaseYear >= 1900 && song.releaseYear <= 2100) tags.push('decade:' + Math.floor(song.releaseYear / 10));
  if (song.fm?.collection) tags.push('list:' + song.fm.collection);
  return tags;
}

// Listen time comes from playing ticks, never seek position, buffering, or queued duration.
export function listenPoints(seconds: number, duration: number, manualSkip: boolean) {
  if (duration > 0 && seconds >= duration * 0.9) return 3;
  if (duration > 0 && seconds >= duration * 0.6) return 1;
  if (manualSkip && seconds < 15) return seconds < 5 ? -3 : -2;
  return 0;
}

export function rememberWork(profile: FmProfile, song: Song, now = Date.now()) {
  const keys = fmWorkKeys(song);
  if (!keys.length) return;
  profile.played = profile.played.filter(x => !x.keys.some(k => keys.includes(k)));
  profile.played.push({ keys, at: now });
  profile.played = activeWorks(profile, now);
}

export function activeWorks(profile: FmProfile, now = Date.now()) {
  // Both conditions must expire. Counting distinct works avoids repeat-one erasing the window.
  return profile.played.filter((x, i, all) => i >= all.length - 300 || now - x.at < 30 * DAY);
}

export function addSignal(profile: FmProfile, session: Signal[], song: Song, points: number, now = Date.now()) {
  if (!points) return;
  const signal = { at: now, tags: fmTags(song), points };
  profile.signals.push(signal);
  if (profile.signals.length > 3000) profile.signals.shift();
  session.push(signal);
  if (session.length > 20) session.shift();
}

export type FmSession = Signal[];

// A playlist is weaker evidence than a heart. Do not let large playlists,
// duplicate releases or repeated appearances outweigh explicit feedback.
export function playlistAffinity(samples: Song[], likes: Song[]) {
  const weights = new Map<string, number>();
  if (samples.length) {
    for (const song of filterFreshFmSongs(samples, likes)) {
      for (const tag of fmTags(song)) weights.set(tag, Math.min(0.15, (weights.get(tag) || 0) + 0.05));
    }
  }
  return weights;
}

export function tasteScores(profile: FmProfile, session: FmSession, likes: Song[], recent: Song[], now = Date.now(),
  playlist?: ReadonlyMap<string, number>) {
  const scores = new Map<string, number>();
  function apply(events: Signal[], weight: number) {
    const values = new Map<string, number>();
    for (const { tags, points } of events) {
      for (const tag of tags) values.set(tag, (values.get(tag) || 0) + points);
    }
    for (const [key, sum] of values) scores.set(key, (scores.get(key) || 0) + weight * Math.tanh(sum / 12));
  }
  // Current likes remain positive until removed. Seed cold starts with the pre-upgrade library.
  apply([
    ...likes.map(song => ({ at: now, tags: fmTags(song), points: FM_FEEDBACK.like })),
    ...profile.signals.filter(x => now - x.at < 120 * DAY),
    ...(!profile.signals.length ? recent.slice(0, 30).map(song => ({ at: now, tags: fmTags(song), points: 1 })) : []),
  ], 0.5);
  apply(profile.signals.filter(x => now - x.at < 7 * DAY), 0.3);
  apply(session, 0.2);
  playlist?.forEach((weight, tag) => {
    const score = scores.get(tag) || 0;
    if (score >= 0) scores.set(tag, score + weight);
  });
  return scores;
}
