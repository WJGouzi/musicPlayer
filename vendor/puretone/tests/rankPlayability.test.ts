import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';
import { createRankRefiner, rankPreview, verifyRankSong } from '@/services/playback/rankPlayability';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), http: vi.fn(), clear: vi.fn() }));
vi.mock('@/native/echoHttp', () => ({ nativeHttpRequest: mocks.http }));
vi.mock('@/native/echoSystem', () => ({ echoSystem: { kvSetJson: vi.fn(async () => {}) } }));
vi.mock('@/services/playback/urlResolver', () => ({
  resolvePlayableStream: mocks.resolve,
  clearCachedResolvedStream: mocks.clear,
  isLocalAudioUri: () => false, isLanNasAudioUri: () => false, isDirectAudioUri: () => false,
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ quality: '320', audioSourcePriority: ['kugou'] }) }));

const song = (hash: string): Song => ({ id: hash, hash, title: hash, artist: 'Artist', duration: 200, album: '', coverUrl: '' });
const url = (hash: string) => ({ url: 'https://example.invalid/' + hash, sourceTag: 'audio', quality: '320' });
const ok = { status: 206, headers: { 'content-type': 'audio/mpeg' }, body: btoa('ID3audio') };

describe('Verified ranking pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolve.mockImplementation(async (s: Song) => url(s.hash));
    mocks.http.mockResolvedValue(ok);
  });

  it('fills a home chart with the first three playable unique songs in order, then stops', async () => {
    mocks.http.mockImplementation(async ({ url }) => url.endsWith('/previewBad') ? { status: 403 } : ok);
    const publish = vi.fn();
    const songs = ['previewA', 'previewA', 'previewBad', 'previewB', 'previewC', 'unused'].map(song);
    await rankPreview(songs, () => true, publish);
    expect(publish.mock.calls.map(([rows]) => rows.map((s: Song) => s.hash))).toEqual([
      ['previewA'], ['previewA', 'previewB'], ['previewA', 'previewB', 'previewC'],
    ]);
    expect(mocks.http).toHaveBeenCalledTimes(4);
  });

  it('displays fast results while a slow probe is pending and replaces a new dislike', async () => {
    let finish!: (result: typeof ok) => void;
    const waiting = new Promise<typeof ok>(resolve => { finish = resolve; });
    mocks.http.mockImplementation(async ({ url }) => url.endsWith('/delay') ? waiting : ok);
    const publish = vi.fn();
    let blocked = '';
    const run = rankPreview(['delay', 'fastA', 'fastB', 'fill'].map(song), () => true, publish, s => s.hash !== blocked);
    await vi.waitFor(() => expect(publish.mock.lastCall?.[0]).toEqual([song('fastA'), song('fastB')]));
    blocked = 'delay';
    finish(ok);
    await run;
    expect(publish.mock.lastCall?.[0]).toEqual([song('fastA'), song('fastB'), song('fill')]);
  });

  it('stops a superseded home chart and never publishes late results', async () => {
    const publish = vi.fn();
    let active = true;
    const run = rankPreview(['leavingA', 'leavingB', 'leavingC', 'extra'].map(song), () => active, publish);
    active = false;
    await run;
    expect(publish).not.toHaveBeenCalled();
    expect(mocks.http).toHaveBeenCalledTimes(3);
  });

  it('never emits unverified rows and preserves rank when the first source is slow', async () => {
    let finish!: (data: typeof ok) => void;
    const waiting = new Promise<typeof ok>(resolve => { finish = resolve; });
    mocks.http.mockImplementation(async ({ url }) => url.endsWith('/slowRank') ? waiting : ok);
    const apply = vi.fn();
    const run = createRankRefiner()([song('slowRank'),song('fastRank')],apply);
    expect(apply).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith([song('fastRank')]));
    finish(ok);
    await run;
    expect(apply.mock.lastCall?.[0]).toEqual([song('slowRank'),song('fastRank')]);
    expect(mocks.http).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET', audioProbe: true, headers: { Range: 'bytes=0-511' },
    }));
  });

  it('publishes the electronic chart in ordered batches, including the final partial batch', async () => {
    const rows = Array.from({ length: 23 }, (_, i) => song('batch' + i));
    const publish = vi.fn();
    await createRankRefiner()(rows, publish, () => true, 10);
    expect(publish.mock.calls.map(([list]) => list)).toEqual([rows.slice(0, 10), rows.slice(0, 20), rows]);
  });

  it('does not publish two verified songs just because the slow-network timer elapsed', async () => {
    vi.useFakeTimers();
    try {
      let resume!: (value: typeof ok) => void;
      const slow = new Promise<typeof ok>(resolve => { resume = resolve; });
      const rows = Array.from({ length: 18 }, (_, i) => song('cold' + i));
      mocks.http.mockImplementation(async ({ url }) => /cold[01]$/.test(url) ? ok : slow);
      const publish = vi.fn();
      const request = createRankRefiner()(rows, publish, () => true, 16);
      await vi.advanceTimersByTimeAsync(3000);
      expect(publish).not.toHaveBeenCalled();
      resume(ok);
      await request;
      expect(publish.mock.calls.map(([list]) => list.length)).toEqual([16, 18]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('omits unavailable links, trial clips, short songs, empty bytes and error pages', async () => {
    mocks.resolve.mockImplementation(async ({hash}) => {
      if (hash === 'failed') throw Error('network');
      if (hash === 'trial') return { ...url(hash), sourceTag: '试听片段' };
      return url(hash);
    });
    mocks.http.mockImplementation(async ({url}) => {
      if (url.endsWith('/empty')) return { ...ok, body: '' };
      if (url.endsWith('/expired')) return { ...ok, status: 403 };
      if (url.endsWith('/html')) return { ...ok, body: btoa('<html>') };
      if (url.endsWith('/denied')) return { ...ok, body: btoa('Access denied') };
      return ok;
    });
    const apply = vi.fn();
    await createRankRefiner()([{...song('short'), duration: 30}, ...['failed','empty','trial','expired','html','denied','valid'].map(song)], apply);
    for (const [list] of apply.mock.calls) expect(list).toEqual([song('valid')]);
    expect(mocks.http).toHaveBeenCalledTimes(5);
    expect(mocks.clear).toHaveBeenCalledWith(song('expired'));
  });

  it('does not poison the next request on timeout, and shares concurrent probes', async () => {
    mocks.http.mockRejectedValueOnce(new Error('timeout'));
    const track = song('retryRank');
    expect(await Promise.all([verifyRankSong(track),verifyRankSong(track)])).toEqual([false,false]);
    expect(mocks.http).toHaveBeenCalledTimes(1);
    expect(await verifyRankSong(track)).toBe(true);
    expect(await verifyRankSong(track)).toBe(true);
    expect(mocks.http).toHaveBeenCalledTimes(2);
  });

  it('discards results from a superseded rank', async () => {
    const refine = createRankRefiner();
    const previous = vi.fn();
    const current = vi.fn();
    await Promise.all([refine([song('oldRank')], previous), refine([song('newRank')], current)]);
    expect(previous).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledWith([song('newRank')]);
  });
});
