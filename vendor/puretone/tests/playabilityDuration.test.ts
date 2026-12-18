import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  read: vi.fn(async () => ({})),
}));
vi.mock('@/native/echoSystem', () => ({
  echoSystem: { kvGetJson: mocks.read, kvSetJson: vi.fn(async () => {}) },
}));
vi.mock('@/services/playback/urlResolver', () => ({
  isDirectAudioUri: (url: string) => url.startsWith('https://'),
  isLocalAudioUri: (url: string) => url.startsWith('file://'),
  isLanNasAudioUri: (url: string) => url.startsWith('http://nas/'),
  resolvePlayableStream: mocks.resolve,
}));
import {
  createPlayabilityRefiner, filterPlayableSongs, filterUnplayableSongs,
  getCachedPlayability, probeSong,
} from '@/services/playback/playability';

const song = (duration: number, resolvedUrl = 'https://music/full.mp3'): Song => ({
  id: `${duration}-${resolvedUrl}`, hash: `${duration}-${resolvedUrl}`,
  title: 'Song', artist: 'Singer', album: '', coverUrl: '', duration, resolvedUrl,
});

describe('Minimum song duration in lists and queues', () => {
  beforeEach(() => mocks.resolve.mockClear());

  it('removes known durations below 60 seconds but retains the boundary and full songs', () => {
    expect(filterUnplayableSongs([song(1), song(30), song(59.99), song(60), song(180)])
      .map(s => s.duration)).toEqual([60, 180]);
  });

  it('retains unknown durations instead of treating them as short audio', () => {
    expect(filterUnplayableSongs([song(0), song(-1), song(NaN)]).length).toBe(3);
  });

  it('does not bypass the duration rule for local, NAS or direct audio', async () => {
    const short = ['file://short.mp3', 'http://nas/short.mp3', 'https://short.mp3'].map(url => song(30, url));
    expect(filterUnplayableSongs(short)).toEqual([]);
    expect(await filterPlayableSongs(short)).toEqual([]);
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it('rejects a short track before probing the network', async () => {
    expect(await probeSong(song(59, ''))).toBe(false);
    expect(getCachedPlayability(song(59, ''))).toBe(false);
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it('filters the initial playlist render as well as the asynchronous refinement', async () => {
    const apply = vi.fn();
    createPlayabilityRefiner()([song(20), song(60), song(180)], apply);
    expect(apply.mock.calls[0][0].map((s: Song) => s.duration)).toEqual([60, 180]);
    await vi.waitFor(() => expect(apply.mock.calls.length).toBeGreaterThan(1));
    expect(apply.mock.lastCall?.[0].map((s: Song) => s.duration)).toEqual([60, 180]);
  });

  it('does not mutate saved favorites when filtering the visible list', () => {
    const favorites = [song(20), song(180)];
    expect(filterUnplayableSongs(favorites)).toHaveLength(1);
    expect(favorites).toHaveLength(2);
  });
});
