import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';
import {
  loadMoreShortVideoHot, loadShortVideoHot, shortVideoHotSnapshot, SHORT_VIDEO_HOT_TTL,
} from '@/services/kugou/shortVideoHot';

const api = vi.hoisted(() => ({ getRankList: vi.fn(), getRankSongs: vi.fn() }));
vi.mock('@/services/kugou/kugouEngine', () => ({ kugouApi: api }));
vi.mock('@/services/playback/urlResolver', () => ({ resolvePlayableStream: vi.fn() }));
vi.mock('@/native/echoSystem', () => ({
  echoSystem: { kvGetJson: vi.fn(async () => null), kvSetJson: vi.fn(async () => {}) },
}));

const song = (id: string): Song => ({ title: id, artist: 'Artist', hash: id, id, duration: 200, coverUrl: '', album: '' });
const result = (prefix: string, size: number) => ({
  songs: Array.from({ length: size }, (_, i) => song(prefix + i)), total: size,
});
const charts = [{ name: '抖音热歌榜', rankId: 5 }, { name: '快手热歌榜', rankId: 6 }];

describe('Short-video hot songs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    shortVideoHotSnapshot.value = null;
    api.getRankList.mockResolvedValue(charts);
    api.getRankSongs.mockImplementation(async (id: number) => result(String(id) + '-', 50));
  });
  afterEach(() => vi.useRealTimers());

  it('shares concurrent refreshes, interleaves sources, pages without duplicates and honours the TTL', async () => {
    const [first, card] = await Promise.all([loadShortVideoHot(), loadShortVideoHot()]);
    expect(first).toBe(card);
    expect(api.getRankList).toHaveBeenCalledTimes(1);
    expect(api.getRankSongs).toHaveBeenCalledTimes(2);
    expect(first!.songs.slice(0, 4).map(s => s.id)).toEqual(['5-0', '6-0', '5-1', '6-1']);
    const more = await loadMoreShortVideoHot();
    expect(new Set(more!.songs.map(s => s.id)).size).toBe(100);
    expect(more!.hasMore).toBe(false);
    vi.advanceTimersByTime(SHORT_VIDEO_HOT_TTL - 1);
    expect(await loadShortVideoHot()).toBe(more);
    expect(api.getRankSongs).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    const next = await loadShortVideoHot();
    expect(api.getRankSongs).toHaveBeenCalledTimes(4);
    expect(next!.songs[0].id).not.toBe(first!.songs[0].id);
    expect(next!.updatedAt).toBeGreaterThan(first!.updatedAt);
  });

  it('promotes new releases on manual refresh and keeps the last successful data offline', async () => {
    await loadShortVideoHot();
    api.getRankSongs.mockResolvedValue({ songs: [song('5-0'), song('new')], total: 2 });
    const next = await loadShortVideoHot({ force: true });
    expect(next!.songs.map(s => s.id)).toEqual(['new', '5-0']);
    api.getRankSongs.mockRejectedValue(new Error('offline'));
    expect(await loadShortVideoHot({ force: true })).toBe(next);
    expect(shortVideoHotSnapshot.value).toBe(next);
  });

  it('can use one provider when the other fails and retries only the unavailable page', async () => {
    api.getRankSongs.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(result('other', 10));
    const first = await loadShortVideoHot();
    expect(first?.songs).toHaveLength(10);
    expect(first?.hasMore).toBe(true);
    const second = await loadMoreShortVideoHot();
    expect(second?.songs).toHaveLength(60);
    expect(api.getRankSongs).toHaveBeenCalledTimes(3);
    expect(api.getRankSongs).toHaveBeenLastCalledWith(5, 1, 50);
  });
});
