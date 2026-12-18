import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(), verify: vi.fn(), kvSetJson: vi.fn(), kvGetJson: vi.fn(),
}));
vi.mock('@/native/echoSystem', () => ({ echoSystem: mocks }));
vi.mock('@/services/kugou/kugouEngine', () => ({ kugouApi: { getRankSongs: mocks.fetch } }));
vi.mock('@/services/playback/rankPlayability', () => ({ verifyRankSong: mocks.verify }));
vi.mock('@/services/playback/urlResolver', () => ({ resolvePlayableStream: vi.fn() }));
const chart = () => import('@/services/playback/hotRank');
const songs: Song[] = Array.from({ length: 20 }, (_, i) => ({
  id: String(i), hash: String(i), title: String(i), album: '', artist: 'A', coverUrl: '', duration: 120,
  resolvedUrl: 'signed-stream', resolvedHeaders: { Authorization: 'temporary' },
}));

describe('Electronic rank warmup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    mocks.kvGetJson.mockResolvedValue(null);
    mocks.fetch.mockResolvedValue({ songs, total: 100 });
    mocks.verify.mockImplementation(async s => s.id !== '1');
  });

  it('shares one page request and stores only verified metadata that is still allowed', async () => {
    const { warmElectronicRank, hotRankPage, readHotRankPreview, ELECTRONIC_RANK_ID: id } = await chart();
    const allowed = (s: Song) => s.id !== '0';
    await Promise.all([warmElectronicRank(id, allowed), warmElectronicRank(id, allowed), hotRankPage(id)]);
    await hotRankPage(id);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.verify).toHaveBeenCalledTimes(19);
    expect(mocks.kvSetJson).toHaveBeenCalledOnce();
    const preview = await readHotRankPreview(id);
    expect(preview?.songs.map(s => s.id)).toEqual(songs.slice(2).map(s => s.id));
    expect(JSON.stringify(mocks.kvSetJson.mock.calls)).not.toMatch(/temporary|signed-stream/);
  });

  it('does not replace a complete snapshot with a late or partial warmup', async () => {
    const { saveHotRankPreview, warmElectronicRank, readHotRankPreview, ELECTRONIC_RANK_ID: id } = await chart();
    await warmElectronicRank(id, () => true);
    await saveHotRankPreview(id, songs, songs.length);
    await saveHotRankPreview(id, songs.slice(0, 17), songs.length, false);
    await saveHotRankPreview(id, songs.slice(0, 2), songs.length, false);
    expect((await readHotRankPreview(id))?.songs).toHaveLength(20);
    expect(mocks.kvSetJson).toHaveBeenCalledTimes(2);
  });

  it('keeps a larger verified page across a cold launch, even if home warms first', async () => {
    const { saveHotRankPreview, ELECTRONIC_RANK_ID: id } = await chart();
    await saveHotRankPreview(id, songs, 100);
    mocks.kvGetJson.mockResolvedValue(mocks.kvSetJson.mock.calls[0][1]);
    vi.resetModules();
    const next = await chart();
    await next.warmElectronicRank(id, () => true);
    await next.warmElectronicRank(id, () => true);
    expect((await next.readHotRankPreview(id))?.songs).toHaveLength(20);
    expect(mocks.kvSetJson).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('continues past unavailable candidates and limits background verification', async () => {
    const { warmElectronicRank, readHotRankPreview, ELECTRONIC_RANK_ID: id } = await chart();
    const list = Array.from({ length: 100 }, (_, i) => ({ ...songs[0], id: String(i) }));
    mocks.fetch.mockResolvedValue({ songs: list, total: 100 });
    mocks.verify.mockImplementation(async song => Number(song.id) >= 8);
    await warmElectronicRank(id, () => true);
    expect((await readHotRankPreview(id))!.songs.length).toBeGreaterThanOrEqual(16);
    expect(mocks.verify.mock.calls.length).toBeLessThanOrEqual(32);
  });

  it('separates rank snapshots, shares overlapping requests and expires complete lists after 30 minutes', async () => {
    const { hotRankPage, readHotRankPreview, saveHotRankPreview, isFreshRank } = await chart();
    await Promise.all([hotRankPage(77), hotRankPage(22), hotRankPage(77)]);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    await saveHotRankPreview(77, songs, 20);
    await saveHotRankPreview(22, songs.slice(0, 17), 30, false);
    const full = (await readHotRankPreview(77))!;
    const partial = (await readHotRankPreview(22))!;
    expect(full.songs).toHaveLength(20);
    expect(partial.songs).toHaveLength(17);
    expect(isFreshRank(full)).toBe(true);
    expect(isFreshRank(partial)).toBe(false);
    expect(isFreshRank({ ...full, at: Date.now() - 1800000 })).toBe(false);
    await saveHotRankPreview('shortvideo', songs, 20, true, 900);
    const video = (await readHotRankPreview('shortvideo'))!;
    expect(isFreshRank(video, 900)).toBe(true);
    expect(isFreshRank(video, 999)).toBe(false);
  });

  it('restores a verified preview on cold start, tolerates offline refresh and ignores stale or unrelated data', async () => {
    const { warmElectronicRank, ELECTRONIC_RANK_ID: id } = await chart();
    await warmElectronicRank(id, () => true);
    const snapshot = mocks.kvSetJson.mock.calls[0][1];
    vi.resetModules();
    mocks.kvGetJson.mockResolvedValue(snapshot);
    mocks.fetch.mockRejectedValue(new Error('offline'));
    const restarted = await chart();
    await restarted.warmElectronicRank(id, () => true);
    expect(await restarted.readHotRankPreview(id)).toEqual(snapshot);
    expect(await restarted.readHotRankPreview(id + 1)).toBeNull();
    mocks.kvGetJson.mockResolvedValue({ ...snapshot, at: Date.now() - 13 * 3600000 });
    expect(await restarted.readHotRankPreview(id)).toBeNull();
    expect(mocks.kvSetJson).toHaveBeenCalledOnce();
  });
});
