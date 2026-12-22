import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import type { FmProfile } from '@/services/playback/fmProfile';
import { NETEASE_ID, neteaseAccount } from '@/services/playback/neteaseUsage';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from '@/native/echoHttp';
import { echoPlayer } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi } from '@/services/kugou/kugouEngine';
import * as resolver from '@/services/playback/urlResolver';
import { clearDeferredSources, probeSong } from '@/services/playback/playability';
import { useBlockedArtistsStore } from '@/stores/blockedArtists';
import { useSongList } from '@/composables/useSongList';
import { useNetworkStore } from '@/stores/network';
import { usePlayerStore } from '@/stores/player';
import { useStatsStore } from '@/stores/stats';
import { useUiStore } from '@/stores/ui';
import type { Song } from '@/types/music';

function deferred<T>() {
  let resolve!: (item: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const song = (id: string): Song => ({
  id, hash: id, title: id, artist: '测试歌手', album: '', coverUrl: '', duration: 180,
});
// Unrelated pagination and prefetch fixtures need enough distinct performers
// to fill the requested window under the personal FM artist limits.
const diverse = (id: string): Song => ({ ...song(id), artist: '歌手' + id });
const stream = (id: string) => ({
  url: 'https://example.invalid/' + id, sourceTag: 'test', quality: '320' as const, isUnblocked: false,
});
const never = () => new Promise<never>(() => {});
const audio: http.NativeHttpResponse = {
  status: 206, body: btoa('ID3audio'), bodyEncoding: 'base64', headers: { 'content-type': 'audio/mpeg' },
  setCookies: [], url: 'https://example.invalid/audio',
};

describe('Personal FM startup and queue ownership', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(http, 'nativeHttpRequest').mockResolvedValue(audio);
    clearDeferredSources();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'haptic').mockImplementation(() => {});
    vi.spyOn(echoPlayer, 'onTimeUpdate').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onStateChange').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onError').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onPlaybackRecovery').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'onTrackAutoAdvanced').mockResolvedValue(() => {});
    vi.spyOn(echoPlayer, 'load').mockResolvedValue(undefined);
    vi.spyOn(echoPlayer, 'pause').mockResolvedValue(undefined);
    vi.spyOn(kugouApi, 'getPersonalFm').mockImplementation(never);
    vi.spyOn(kugouApi, 'getRelatedSongs').mockImplementation(never);
    vi.spyOn(resolver, 'resolvePlayableStream').mockImplementation(async item => stream(item.id));
    vi.spyOn(useUiStore(), 'showToast');
    await usePlayerStore().hydrate();
  });

  afterEach(() => {
    neteaseAccount.value = null;
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const artist = { id: '23', name: '海 风' };
  const duet = { ...song('duet'), artist: '甲 feat. 海　风' };

  it('filters cached and incoming recommendations by catalogue ID or exact credit without hiding manual lists', async () => {
    const blocks = useBlockedArtistsStore();
    const daily = useSongList('recommendations');
    const manual = useSongList();
    const tracks: Song[] = [
      duet,
      { ...song('partial'), artist: '甲、海 风', artists: [{ id: '2', name: '甲' }] },
      { ...song('alias'), artists: [{ id: '2', name: '甲' }, { ...artist, name: '曾用名' }] },
      { ...song('namesake'), artist: artist.name, artists: [{ ...artist, id: '9' }] },
      { ...song('longer'), artist: artist.name + '乐队' },
      { ...song('external'), artist: artist.name, sourcePluginId: NETEASE_ID, artists: [{ ...artist, id: '9' }] },
    ];
    manual.value = daily.value = tracks;
    await blocks.toggle(artist);
    expect(daily.value.map(s => s.id)).toEqual(['namesake', 'longer']);
    expect(manual.value).toEqual(tracks);
    daily.value = [duet, song('new')];
    expect(daily.value.map(s => s.id)).toEqual(['new']);
    await blocks.toggle(artist);
    expect(daily.value.map(s => s.id)).toEqual(['duet', 'new']);
  });

  it('checks FM picks before resolving and again when a late stream becomes playable', async () => {
    const player = usePlayerStore();
    const blocks = useBlockedArtistsStore();
    const slow = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id === 'duet' ? slow.promise : stream(item.id));
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: [song('first'), duet, song('other')], markList: 'next',
    });
    const opened = player.playPersonalFm({ mode: 'small' });
    await vi.advanceTimersByTimeAsync(0);
    await opened;
    expect(player.currentSong?.id).toBe('first');
    await blocks.toggle(artist);
    slow.resolve(stream('duet'));
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue.map(s => s.id)).toEqual(['first', 'other']);
    vi.spyOn(kugouApi, 'getFmStationSongs').mockResolvedValue([duet, song('station')]);
    await player.playPersonalFm({ mode: 'radio', station: { fmid: '1', fmtype: 2, name: '电台' } });
    expect(player.currentSong?.id).toBe('station');
    expect(vi.mocked(resolver.resolvePlayableStream).mock.calls.filter(([s]) => s.id === 'duet')).toHaveLength(1);
  });

  it('prunes a live queue and native preload without dropping manual picks or restarting the stream', async () => {
    const player = usePlayerStore();
    const catalog = vi.spyOn(echoPlayer, 'syncFullQueueCatalog').mockResolvedValue(undefined);
    const upcoming = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    await player.playQueue([{ ...duet, id: 'before' }, song('current'), duet,
      { ...song('manual'), artist: artist.name, queuedByUser: true }, song('allowed')], 1, 'fm');
    const queue = player.queue;
    await useBlockedArtistsStore().toggle(artist);
    expect(player.queue).toBe(queue);
    expect(player.currentIndex).toBe(0);
    expect(queue.map(s => s.id)).toEqual(['current', 'manual', 'allowed']);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    expect(upcoming).toHaveBeenCalledWith([], expect.any(Number));
    expect(catalog.mock.lastCall?.[2]).toEqual(expect.arrayContaining(['artist-id:23', 'artist-name:海 风']));
    expect(player.dislikedKeys.size).toBe(0);
    await useBlockedArtistsStore().toggle(artist);
    expect(catalog.mock.lastCall?.[2]).not.toContain('artist-id:23');
  });

  it.each([true, false])('skips the blocked daily pick while preserving play state (playing=%s)', async playing => {
    const player = usePlayerStore();
    await player.playQueue([duet, song('allowed')], 0, 'sequence', { source: 'daily', autoPlay: playing });
    await useBlockedArtistsStore().toggle(artist);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['allowed']);
    expect(echoPlayer.load).toHaveBeenLastCalledWith(expect.objectContaining({ songId: 'allowed', autoPlay: playing }));
    await player.playQueue([duet], 0, undefined, { source: 'daily' });
    expect(player.currentSong?.id).toBe('allowed');
    await player.playQueue([duet], 0, undefined, { source: 'search' });
    expect(player.currentSong?.id).toBe('duet');
  });

  it('restores the block before a saved FM queue, keeping the playhead and explicit next pick', async () => {
    setActivePinia(createPinia());
    const manual = { ...song('requested'), queuedByUser: true, artist: artist.name };
    const saved = { queue: [duet, song('playing'), manual, { ...duet, id: 'later' }],
      currentIndex: 1, source: 'fm', playMode: 'shuffle', positionMs: 35000 };
    vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) => {
      if (key === 'local.blockedArtists.v1') return [artist];
      if (key === 'player.queue.v1') return saved;
      return fallback;
    });
    const player = usePlayerStore();
    await player.hydrate();
    expect(player.queue.map(s => s.id)).toEqual(['playing', 'requested']);
    expect(player.currentSong?.id).toBe('playing');
    expect(player.currentTimeMs).toBe(35000);
  });

  it('refills when a block removes the current FM singer and the entire tail', async () => {
    const player = usePlayerStore();
    player.queue = [duet, { ...song('solo'), artist: artist.name }];
    player.queueSource = 'fm';
    player.currentIndex = 0;
    player.isPlaying = true;
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({ songs: [duet, song('fresh')], markList: '' });
    await useBlockedArtistsStore().toggle(artist);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.currentSong?.id).toBe('fresh');
    expect(player.queue.map(s => s.id)).toEqual(['fresh']);
    expect(player.isPlaying).toBe(true);
  });

  it('filters automatic additions to a manual queue including new-song fallback', async () => {
    const player = usePlayerStore();
    player.queue = [{ ...song('picked'), artist: artist.name, mixSongId: 123 }];
    player.currentIndex = 0;
    await useBlockedArtistsStore().toggle(artist);
    vi.mocked(kugouApi.getRelatedSongs).mockResolvedValueOnce([duet, song('ok')]);
    vi.spyOn(kugouApi, 'getNewSongs').mockResolvedValueOnce([{ ...song('fallback'), artist: artist.name }]);
    await player.fillShortQueue();
    expect(player.queue.map(s => s.id)).toEqual(['picked', 'ok']);
    await useBlockedArtistsStore().toggle({ id: '9', name: '测试歌手' });
    expect(player.queue.map(s => s.id)).toEqual(['picked']);
  });

  it('counts one play at 3000 active milliseconds, ignoring skips, seek position and duplicate events', async () => {
    const player = usePlayerStore(), stats = useStatsStore();
    const tick = vi.mocked(echoPlayer.onTimeUpdate).mock.calls[0][0];
    const advance = vi.mocked(echoPlayer.onTrackAutoAdvanced).mock.calls[0][0];
    await player.playQueue([song('first'), song('second'), song('last')], 0, 'fm');
    const seq = vi.mocked(echoPlayer.load).mock.lastCall![0].trackSeq;
    const sample = (trackSeq: number, playedMs: number) => tick({ trackSeq, playedMs,
      sampledAt: Date.now(), currentTimeMs: 123000, durationMs: 180000, isPlaying: true });
    sample(seq, 2999);
    expect(stats.todayPlays).toBe(0);
    advance({ queueIndex: 1, trackSeq: seq + 1 });
    sample(seq, 4000);
    sample(seq + 1, 1);
    expect(stats.todayPlays).toBe(0);
    sample(seq + 1, 3000);
    expect(stats.todayPlays).toBe(1);
    sample(seq + 1, 3500);
    advance({ queueIndex: 1, trackSeq: seq + 2, isRecovery: true });
    sample(seq + 2, 4500);
    expect(stats.totalPlays).toBe(1);
    advance({ queueIndex: 2, trackSeq: seq + 3 });
    sample(seq + 3, 3000);
    expect(stats.todayPlays).toBe(2);
  });

  it('accumulates active intervals on non-native players without paused, stalled or buffering gaps', async () => {
    const player = usePlayerStore(), stats = useStatsStore();
    await player.playQueue([song('a')], 0, 'sequence');
    const trackSeq = vi.mocked(echoPlayer.load).mock.lastCall![0].trackSeq;
    const state = (isPlaying: boolean, isBuffering = false) =>
      vi.mocked(echoPlayer.onStateChange).mock.calls[0][0]({ trackSeq, isPlaying, isBuffering, ended: false });
    const tick = (ms: number, currentTimeMs: number) => vi.mocked(echoPlayer.onTimeUpdate).mock.calls[0][0]({
      trackSeq, currentTimeMs, sampledAt: Date.now() + ms, durationMs: 180000, isPlaying: true });
    state(true);
    tick(0, 0);
    tick(1000, 1000);
    state(false);
    state(true);
    tick(4000, 1000);
    tick(5000, 2000);
    state(true, true);
    tick(6000, 2000);
    state(true);
    tick(7000, 2000);
    tick(8000, 2000);
    tick(8999, 2999);
    expect(stats.todayPlays).toBe(0);
    tick(9000, 3000);
    tick(10000, 4000);
    expect(stats.todayPlays).toBe(1);
  });

  it('opens synchronously, coalesces taps and ignores a cancelled response', async () => {
    const player = usePlayerStore();
    const ui = useUiStore();
    const fm = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(fm.promise);
    const pending = Promise.all([player.openPersonalFmPlayer(), player.openPersonalFmPlayer()]);
    expect(ui.nowPlayingOpen).toBe(true);
    expect(player.fmOpening).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(kugouApi.getPersonalFm).toHaveBeenCalledTimes(1);
    expect(ui.showToast).not.toHaveBeenCalled();
    player.cancelFmOpening();
    expect(ui.nowPlayingOpen).toBe(false);
    await pending;
    fm.resolve({ songs: [song('cancelled')], markList: 'old' });
    await vi.advanceTimersByTimeAsync(0);
    expect(echoPlayer.load).not.toHaveBeenCalled();
    expect(player.queue).toEqual([]);
  });

  it('plays and skips while a probe is still pending without requesting alternate versions', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [{ ...song('seed'), mixSongId: 123 }];
    const tail = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'stuck') return never();
      if (item.id === 'later') return tail.promise;
      return stream(item.id);
    });
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['stuck', 'ready', 'later'].map(song), markList: 'm',
    });
    const pending = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
    expect(player.currentSong?.id).toBe('ready');
    expect(player.fmOpening).toBe(false);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    await pending;
    const skips = Promise.all([player.next(), player.next()]);
    tail.resolve(stream('later'));
    await vi.advanceTimersByTimeAsync(0);
    expect(player.currentSong?.id).toBe('later');
    await skips;
    expect(kugouApi.getPersonalFm).toHaveBeenCalledTimes(1);
    expect(echoPlayer.load).toHaveBeenCalledTimes(2);
    expect(useUiStore().showToast).not.toHaveBeenCalled();
  });

  it('honors a pause during a slow resume instead of playing the previous stream', async () => {
    const player = usePlayerStore();
    player.queue = [song('restored')];
    player.currentIndex = 0;
    player.queueSource = 'fm';
    const resolving = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockReturnValueOnce(resolving.promise);
    const opened = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.isResolving).toBe(true);
    expect(player.playbackRequested).toBe(true);
    await player.togglePlay();
    expect(player.playbackRequested).toBe(false);
    resolving.resolve(stream('restored'));
    await opened;
    expect(echoPlayer.load).toHaveBeenCalledWith(expect.objectContaining({ autoPlay: false, songId: 'restored' }));
    expect(player.isPlaying).toBe(false);
  });

  it('never publishes slow candidates into a replacement playlist', async () => {
    const player = usePlayerStore();
    const late = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id === 'fmTail' ? late.promise : stream(item.id));
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['fmStart', 'fmTail'].map(song), markList: '1',
    });
    await player.openPersonalFmPlayer();
    await player.playQueue([song('outside')], 0, undefined, { source: 'daily' });
    late.resolve(stream('fmTail'));
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(t => t.id)).toEqual(['outside']);
    expect(player.queueSource).toBe('daily');
  });

  it('prevents an unfinished recommendation from replacing a manually selected song', async () => {
    const player = usePlayerStore();
    const slow = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(slow.promise);
    const pending = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    await player.playSong(song('manual'));
    slow.resolve({ songs: [song('lateStart')], markList: 'old' });
    await pending;
    await vi.advanceTimersByTimeAsync(0);
    expect(player.currentSong?.id).toBe('manual');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    expect(useUiStore().nowPlayingOpen).toBe(false);
  });

  it('takes delayed independent picks without recommending likes or asking for alternate versions', async () => {
    const player = usePlayerStore();
    const liked = { ...diverse('seed2'), mixSongId: 234 };
    player.guestFavoriteSongs = [liked];
    const style = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => {
      if (opts?.songPoolId === 1 && opts.action === 'login') return style.promise;
      if (opts?.songPoolId === 0 && opts.action === 'login') {
        return { songs: ['main1', 'main2', 'main3', 'main4', 'main5'].map(diverse), markList: 'm' };
      }
      return { songs: [], markList: '' };
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue).toHaveLength(5);
    style.resolve({ songs: [liked, diverse('main1'), diverse('extra')], markList: 'style' });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(track => track.id)).toEqual(['main1', 'main2', 'main3', 'main4', 'main5', 'extra']);
    expect(player.queue.at(-1)?.fm?.lane).toBe('style');
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
  });

  it('keeps the old queue and dismisses the pending sheet when no recommendation works', async () => {
    const player = usePlayerStore();
    player.queue = [song('saved')];
    player.currentIndex = 0;
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [
      song('saved'), { ...song('short'), duration: 14 }, song('trial'),
    ], markList: 'cursor' });
    vi.mocked(resolver.resolvePlayableStream).mockResolvedValue({ ...stream('trial'), sourceTag: '试听片段' });
    await player.openPersonalFmPlayer();
    expect(vi.mocked(kugouApi.getPersonalFm).mock.calls.map(([p]) => p?.songPoolId)).toEqual([0, 0, 1, 2, 0, 1, 2]);
    expect(kugouApi.getPersonalFm).toHaveBeenLastCalledWith(expect.objectContaining({ markList: 'cursor', action: 'play' }));
    expect(player.currentSong?.id).toBe('saved');
    expect(useUiStore().nowPlayingOpen).toBe(false);
    expect(player.fmOpening).toBe(false);
    expect(useUiStore().showToast).toHaveBeenCalledTimes(1);
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });
  it('shares the Home primer with a tap without changing the queue before the tap', async () => {
    const player = usePlayerStore();
    const pending = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(pending.promise);
    player.warmPersonalFm();
    player.warmPersonalFm();
    expect(echoPlayer.load).not.toHaveBeenCalled();
    expect(player.queue).toEqual([]);
    const open = player.openPersonalFmPlayer();
    pending.resolve({ songs: [song('primed')], markList: 'primer' });
    await open;
    const calls = vi.mocked(kugouApi.getPersonalFm).mock.calls.map(([params]) => params);
    expect(calls).toEqual([
      expect.objectContaining({ action: 'login', markList: '' }),
      expect.objectContaining({ action: 'play', hash: 'primed', markList: 'primer' }),
      expect.objectContaining({ action: 'login', songPoolId: 1, markList: '' }),
      expect.objectContaining({ action: 'login', songPoolId: 2, markList: '' }),
    ]);
    expect(player.currentSong?.id).toBe('primed');
  });

  it('tries later songs if all four initial resolvers stall', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['hang1','hang2','hang3','hang4','fast5'].map(song), markList: 'blocked',
    });
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id.startsWith('hang') ? never() : stream(item.id));
    const open = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(950);
    expect(player.currentSong?.id).toBe('fast5');
    expect(player.fmOpening).toBe(false);
    await open;
  });

  it('bounds an unresponsive feed and ignores its eventual result', async () => {
    const player = usePlayerStore();
    const pending = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValue(pending.promise);
    const open = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(10_100);
    await open;
    expect(player.fmOpening).toBe(false);
    pending.resolve({ songs: [song('tooLate')], markList: 'late' });
    await vi.advanceTimersByTimeAsync(0);
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });

  it('does not let a pending next undo a pause', async () => {
    const player = usePlayerStore();
    const pending = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValue(pending.promise);
    player.queueSource = 'fm';
    player.queue = [song('pauseHere')];
    player.currentIndex = 0;
    player.isPlaying = true;
    const skip = player.next();
    expect(player.fmWaitingNext).toBe(true);
    await player.next();
    await player.togglePlay(false);
    expect(player.fmWaitingNext).toBe(false);
    pending.resolve({ songs: [song('forLater')], markList: 'wait' });
    await skip;
    expect(player.currentSong?.id).toBe('pauseHere');
    expect(player.isPlaying).toBe(false);
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });

  it.each([false, true])('stages a late FM upgrade only while the next slot still belongs to that song (skip=%s)', async skip => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    neteaseAccount.value = { session: 'test', uid: '42', likes: [] };
    const later = deferred<ReturnType<typeof stream>>();
    const compare = vi.spyOn(pluginRuntime, 'resolveFallbackAudio').mockReturnValue(later.promise);
    const next: Song = { ...song('early'), fm: { source: 'kugou', lane: 'taste' } };
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => ({
      ...stream(item.id), quality: '128',
    }));
    await player.playQueue([song('now'), next], 0, 'fm');
    await vi.advanceTimersByTimeAsync(210);
    expect(sync.mock.lastCall?.[0][0].url).toBe(stream('early').url);
    if (skip) await player.next();
    const calls = sync.mock.calls.length;
    later.resolve({ ...stream('better'), sourceTag: '网易云账号源' });
    await vi.advanceTimersByTimeAsync(400);
    expect(compare).toHaveBeenCalledTimes(1);
    if (skip) {
      expect(player.currentSong?.id).toBe('early');
      expect(sync.mock.calls.slice(calls).flatMap(([tracks]) => tracks).map(t => t.url)).not.toContain(stream('better').url);
    } else {
      expect(player.currentSong?.id).toBe('now');
      expect(sync.mock.lastCall?.[0][0]).toMatchObject({ url: stream('better').url, cacheKey: expect.stringContaining(':320:netease') });
      expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps filling a partial FM batch to 30 without opening the queue or skipping', async () => {
    const player = usePlayerStore();
    const group = (start: number, n: number) => Array.from({ length: n }, (_, i) => diverse('retry' + (start + i)));
    let available = false;
    const page = vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId !== 0 ? [] : opts.action === 'login' ? group(1, 10) : available ? group(11, 25) : [],
      markList: 'a',
    }));
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(500);
    expect(player.queue).toHaveLength(10);
    expect(player.fmFilling).toBe(false);
    const current = player.currentSong;
    available = true;
    await vi.advanceTimersByTimeAsync(1500);
    expect(player.currentSong).toBe(current);
    expect(player.queue.length - player.currentIndex - 1).toBe(30);
    const requests = page.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page).toHaveBeenCalledTimes(requests);
    await player.next();
    await vi.advanceTimersByTimeAsync(300);
    expect(player.currentIndex).toBe(1);
    expect(player.queue).toHaveLength(32);
    // One new slot can be satisfied from the reserve, with the same audio check.
    expect(page).toHaveBeenCalledTimes(requests);
    expect(http.nativeHttpRequest).toHaveBeenCalledWith(expect.objectContaining({
      audioProbe: true, url: stream(player.queue[31].id).url,
    }));
  });

  it('replaces a failed prefetch at 29 ahead even if another prefetch is still pending', async () => {
    const player = usePlayerStore();
    const tracks = Array.from({ length: 31 }, (_, i) => diverse('drop' + i));
    const slow = deferred<http.NativeHttpResponse>();
    vi.mocked(http.nativeHttpRequest).mockImplementation(async ({ url }) => {
      if (url.endsWith('/drop2') || url.endsWith('/brokenReplacement')) return { ...audio, status: 403 };
      if (url.endsWith('/drop3')) return slow.promise;
      return audio;
    });
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId === 0 ? ['brokenReplacement', 'freshReplacement'].map(diverse) : [],
      markList: 'more',
    }));
    await player.playQueue(tracks, 0, 'fm');
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue).toHaveLength(30);
    expect(player.queue.map(item => item.id)).not.toContain('drop2');
    await vi.advanceTimersByTimeAsync(500);
    expect(player.queue).toHaveLength(31);
    expect(player.queue[30].id).toBe('freshReplacement');
    slow.resolve(audio);
    await vi.advanceTimersByTimeAsync(500);
    expect(player.queue).toHaveLength(31);
  });

  it('backs off empty batches, wakes on reconnect and cancels retries outside FM', async () => {
    const player = usePlayerStore();
    const network = useNetworkStore();
    const page = vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [], markList: '' });
    await player.playQueue([diverse('head'), diverse('second')], 0, 'fm');
    await vi.advanceTimersByTimeAsync(500);
    const requests = page.mock.calls.length;
    expect(requests).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(page).toHaveBeenCalledTimes(requests);
    await vi.advanceTimersByTimeAsync(1000);
    expect(page).toHaveBeenCalledTimes(requests * 2);
    network.setOnline(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page).toHaveBeenCalledTimes(requests * 2);
    network.setOnline(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(page).toHaveBeenCalledTimes(requests * 3);
    await player.playQueue([song('outside')], 0, 'sequence', { source: 'favorites' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page).toHaveBeenCalledTimes(requests * 3);
  });

  it('dispatches six concurrent preparations and stages twelve tracks in order across rapid skips', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const firstSix = Array.from({ length: 6 }, () => deferred<ReturnType<typeof stream>>());
    const songs = Array.from({ length: 13 }, (_, i) => diverse('window' + i));
    const waiting = new Map(firstSix.map((task, i) => [songs[i + 1].id, task]));
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => waiting.get(item.id)?.promise ?? stream(item.id));
    await player.playQueue(songs, 0, 'fm');
    await vi.advanceTimersByTimeAsync(0);
    expect(resolver.resolvePlayableStream).toHaveBeenCalledTimes(7);
    for (const i of [5, 3, 1, 2, 4]) firstSix[i].resolve(stream(songs[i + 1].id));
    await vi.advanceTimersByTimeAsync(0);
    expect(sync).not.toHaveBeenCalled();
    firstSix[0].resolve(stream(songs[1].id));
    await vi.advanceTimersByTimeAsync(0);
    const staged = () => sync.mock.lastCall?.[0].map(item => item.songId);
    expect(staged()).toEqual(songs.slice(1).map(item => item.id));
    for (const step of [1, 2]) {
      await player.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(staged()).toHaveLength(12 - step);
      expect(kugouApi.getPersonalFm).not.toHaveBeenCalled();
    }
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['refillA','refillB','refillC'].map(diverse), markList: 'more',
    });
    await player.next();
    await vi.advanceTimersByTimeAsync(350);
    expect(kugouApi.getPersonalFm).toHaveBeenCalledWith(expect.objectContaining({ action: 'play', remainSongcnt: 4 }));
    expect(staged()).toHaveLength(12);
    expect(new Set(staged()).size).toBe(12);
    expect(player.currentSong?.id).toBe('window3');
  });

  it('filters variants of likes and of the 100th recent song without blocking other songs', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [{ ...song('fav'), title: '海岸' }];
    player.recentPlays = Array.from({ length: 100 }, (_, i) => song('heard' + i));
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({ songs: [
      { ...song('cover'), title: '海岸 (翻唱版)', artist: '歌手乙' },
      { ...song('remix'), title: 'heard99 - Remix', artist: '歌手丙' },
      { ...song('fresh'), title: '新的歌' },
      { ...song('duplicate'), title: '《新的歌》二创', artist: '歌手丁' },
    ], markList: 'fresh' });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['fresh']);
    expect(player.guestFavoriteSongs).toHaveLength(1);
  });

  it('keeps stalled startup peers and future URL lookups out of the queue', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm)
      .mockResolvedValueOnce({ songs: [song('verified'), song('waiting')], markList: 'first' })
      .mockResolvedValueOnce({ songs: Array.from({ length: 30 }, (_, i) => song('planned' + i)), markList: 'next' });
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id === 'verified' ? stream(item.id) : never());
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.queue.map(item => item.id)).toEqual(['verified']);
    const prepared = vi.mocked(resolver.resolvePlayableStream).mock.calls.map(([s]) => s.id);
    expect(prepared).toContain('waiting');
    expect(prepared.some(id => id.startsWith('planned'))).toBe(true);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('checks audio even beyond the prefetch window, replacing unreadable FM picks with verified songs', async () => {
    const player = usePlayerStore();
    const bad = ['fm403', 'fmEmpty', 'fmPage', 'fmBusy', 'fmTimeout'];
    const good = Array.from({ length: 32 }, (_, i) => 'verifiedTail' + i);
    const httpRead = vi.mocked(http.nativeHttpRequest);
    httpRead.mockImplementation(async ({ url }) => {
      if (url.endsWith('/fm403')) return { ...audio, status: 403 };
      if (url.endsWith('/fmEmpty')) return { ...audio, body: '' };
      if (url.endsWith('/fmPage')) return { ...audio, body: btoa('<html>login</html>') };
      if (url.endsWith('/fmBusy')) return { ...audio, status: 503 };
      if (url.endsWith('/fmTimeout')) throw new Error('timeout');
      return audio;
    });
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => {
      const ids = opts?.action === 'login' ? [...good.slice(0, 12), ...bad] : good.slice(12);
      return { songs: ids.map(song), markList: 'ok' };
    });
    await player.playPersonalFm({ mode: 'small' });
    await vi.advanceTimersByTimeAsync(500);
    const reads = httpRead.mock.calls.filter(([opt]) => opt.audioProbe).map(([opt]) => opt.url.split('/').pop());
    expect(reads).toEqual(expect.arrayContaining(bad));
    expect(player.queue).toHaveLength(31);
    for (const item of player.queue) {
      expect(good).toContain(item.id);
      expect(reads).toContain(item.id);
    }
  });

  it('never publishes a late audio response to a replacement queue', async () => {
    const player = usePlayerStore();
    const pending = deferred<http.NativeHttpResponse>();
    const read = vi.mocked(http.nativeHttpRequest);
    read.mockImplementation(async ({ url }) => url.endsWith('/fmHold') ? pending.promise : audio);
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['fmFast', 'fmHold', 'fmReady'].map(song), markList: 'first',
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(400);
    expect(player.queue.map(s => s.id)).toEqual(['fmFast', 'fmReady']);
    await player.playQueue([song('outside')], 0, 'sequence', { source: 'favorites' });
    pending.resolve(audio);
    await vi.advanceTimersByTimeAsync(400);
    expect(player.queue.map(s => s.id)).toEqual(['outside']);
  });

  it('withholds trial-only FM picks and timed out responses from the queue', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm)
      .mockResolvedValueOnce({ songs: [song('head-ok')], markList: 'first' })
      .mockResolvedValueOnce({ songs: [song('only-trial'), song('offline'),
        ...Array.from({ length: 5 }, (_, i) => song('playable' + i))], markList: 'next' });
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'only-trial') return { ...stream(item.id), sourceTag: '试听片段' };
      if (item.id === 'offline') throw new Error('timeout');
      return stream(item.id);
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(2000);
    expect(player.queue.some(item => item.id === 'only-trial')).toBe(false);
    expect(player.queue.some(item => item.id === 'offline')).toBe(false);
    expect(player.currentSong?.id).toBe('head-ok');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('filters a translated title, a drama edit and an alternate soundtrack credit across sources', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({ songs: [
      { ...diverse('original'), title: '竈門炭治郎のうた (灶门炭治郎之歌)' },
      { ...diverse('edit'), title: '(剧情版) 竈門炭治郎のうた / 灶门炭治郎之歌' },
      { ...diverse('credit'), title: '竈門炭治郎のうた《鬼灭之刃》插曲' },
      { ...diverse('another'), title: '另一首歌' },
    ], markList: '1' });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue.map(s => s.id)).toEqual(['original', 'another']);
  });

  it('builds a 30-song lookahead from successive FM pages without restarting the first song', async () => {
    const player = usePlayerStore();
    let page = 0;
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async () => {
      const id = ++page;
      return { songs: Array.from({ length: 7 }, (_, i) => diverse('fresh' + id + 'track' + i)), markList: 'page' + id };
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue).toHaveLength(31);
    expect(page).toBe(5);
    expect(player.currentSong?.id).toBe('fresh1track0');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('keeps a slow four-song page feeding even when the cursor is missing or repeats', async () => {
    const player = usePlayerStore();
    let page = 0;
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async () => {
      const n = ++page;
      await new Promise(done => setTimeout(done, 1900));
      return { songs: Array.from({ length: 4 }, (_, i) => diverse('slow' + n + 'row' + i)), markList: n < 3 ? '' : 'fixed' };
    });
    const opening = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(2000);
    await opening;
    expect(player.queue).toHaveLength(4);
    expect(player.fmFilling).toBe(true);
    await vi.advanceTimersByTimeAsync(15500);
    expect(player.queue).toHaveLength(31);
    expect(player.fmFilling).toBe(false);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('tops up repeated FM pages from exploration with a separate cursor and excludes likes', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [diverse('liked')];
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId === 2
        ? [diverse('liked'), ...Array.from({ length: 30 }, (_, i) => diverse('explore' + i))]
        : ['one','two','three','four'].map(diverse),
      markList: 'same',
    }));
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue).toHaveLength(31);
    expect(player.queue.some(s => s.id === 'liked')).toBe(false);
    expect(player.fmPoolId).toBe(0);
  });

  it('switches the live FM stream into a favorites-only queue even on the same track', async () => {
    const player = usePlayerStore();
    const stale = deferred<{ songs: Song[]; markList: string }>();
    player.guestFavoriteSongs = [song('likedA'), song('likedB')];
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(stale.promise);
    await player.playQueue([song('likedA'), song('other')], 0, 'fm');
    player.isPlaying = true;
    await player.playQueue(player.guestFavoriteSongs, 0, undefined, { source: 'favorites' });
    stale.resolve({ songs: [song('unrelated')], markList: '' });
    await player.fillShortQueue();
    await vi.advanceTimersByTimeAsync(500);
    expect(player.queueSource).toBe('favorites');
    expect(player.queue.map(s => s.id)).toEqual(['likedA', 'likedB']);
    expect(player.currentSong?.id).toBe('likedA');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
  });

  it('never expands a one-song favorite queue with recommendations', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getRelatedSongs).mockResolvedValue([song('unwanted')]);
    await player.playQueue([{ ...song('only'), mixSongId: 732 }], 0, 'sequence', { source: 'favorites' });
    await player.fillShortQueue();
    expect(player.queue.map(s => s.id)).toEqual(['only']);
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
  });

  it('inserts user picks next once, ignoring aliases and short tracks, without reloading', async () => {
    const player = usePlayerStore();
    player.queue = [song('cur'), song('next')];
    player.currentIndex = 0;
    player.queueSource = 'fm';
    player.guestFavoriteSongs = [song('picked')];
    const picks = [song('picked'), { ...song('alias'), hash: 'PICKED' }, song('next'),
      { ...song('clip'), duration: 20 }, song('last')];
    expect(player.appendToQueue(picks)).toBe(2);
    expect(player.appendToQueue(picks)).toBe(0);
    expect(player.queue.map(s => s.id)).toEqual(['cur', 'picked', 'last', 'next']);
    expect(player.queue[2].queuedByUser).toBe(true);
    player.addToQueueNext(song('later'));
    expect(player.upcomingNextSong?.id).toBe('later');
    expect(player.currentIndex).toBe(0);
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });

  it.each(['shuffle', 'sequence'] as const)('plays user picks next in %s before returning to the normal mode', async mode => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const catalog = vi.spyOn(echoPlayer, 'syncFullQueueCatalog').mockResolvedValue(undefined);
    await player.playQueue(['old', 'playing', 'other', 'extra'].map(song), 1, mode);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.appendToQueue([song('first'), song('second')])).toBe(2);
    expect(player.currentSong?.id).toBe('playing');
    expect(player.upcomingNextSong?.id).toBe('first');
    expect(catalog.mock.lastCall?.[0][2].queuedByUser).toBe(true);
    expect(sync.mock.lastCall?.[0]).toEqual([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.mock.lastCall?.[0].slice(0, 2).map(t => t.songId)).toEqual(['first', 'second']);
    await player.next();
    expect(player.currentSong?.id).toBe('first');
    expect(player.currentSong?.queuedByUser).toBeFalsy();
    expect(player.upcomingNextSong?.id).toBe('second');
    await player.next({ autoAdvance: true });
    expect(player.currentSong?.id).toBe('second');
    expect(player.playMode).toBe(mode);
    if (mode === 'sequence') expect(player.upcomingNextSong?.id).toBe('other');
  });

  it('keeps liked tracks in daily recommendations and ranks recent recordings later across sources', () => {
    const player = usePlayerStore();
    const daily = useSongList('daily');
    const liked = song('favorite');
    player.guestFavoriteSongs = [liked];
    player.recentPlays = [{ ...liked, id: 'ncm_other', hash: '', sourcePluginId: NETEASE_ID }, song('older')];
    const raw = [liked, song('older'), song('fresh')];
    daily.value = raw;
    expect(daily.value.map(s => s.id)).toEqual(['fresh', 'older', 'favorite']);
    expect(raw[0]).toBe(liked);
    player.recentPlays.unshift(song('fresh'));
    expect(daily.value[0].id).toBe('fresh');
    daily.value = raw;
    expect(daily.value.map(s => s.id)).toEqual(['older', 'favorite', 'fresh']);
  });

  it('chooses discoveries over favorites even after a long gap and across providers', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = ['likedRecent', 'likedA', 'likedB'].map(song);
    player.recentPlays = Array.from({ length: 110 }, (_, i) => song('other' + i));
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId === 2 ? [song('fresh')] : player.guestFavoriteSongs, markList: 'cursor',
    }));
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(300);
    expect(player.queue.map(s => s.id)).toEqual(['fresh']);
    expect(player.guestFavoriteSongs).toHaveLength(3);
    expect(vi.mocked(resolver.resolvePlayableStream).mock.calls.some(([s]) => s.id.startsWith('liked'))).toBe(false);
  });

  it.each([20, 99, 100])('uses at most one favorite as a last resort after %i other tracks', async count => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = ['old', 'likedA', 'likedB'].map(song);
    player.recentPlays = [...Array.from({ length: count }, (_, i) => song('other' + i)), song('old')];
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: player.guestFavoriteSongs, markList: 'same' });
    await player.playPersonalFm({ mode: 'small' });
    await vi.advanceTimersByTimeAsync(300);
    expect(player.queue.map(s => s.id)).toEqual(count === 100 ? ['likedA'] : []);
  });

  it('prevents repeat covers of skipped FM picks on reopening without blocking manual playback', async () => {
    const player = usePlayerStore();
    const skipped = { ...song('kugou'), title: '红色高跟鞋', artist: '蔡健雅' };
    const cover = { ...song('ncm_other'), title: '红色高跟鞋 (Live)', artist: '另一歌手' };
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [song('first'), skipped], markList: 'one' });
    await player.playPersonalFm({ mode: 'small' });
    await vi.advanceTimersByTimeAsync(300);
    expect(player.queue.map(s => s.id)).toContain('kugou');
    await player.playQueue([song('between')], 0, 'sequence', { source: 'search' });
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [cover, song('fresh')], markList: 'two' });
    await player.playPersonalFm({ mode: 'small' });
    expect(player.currentSong?.id).toBe('fresh');
    await player.playQueue([cover], 0, 'sequence', { source: 'favorites' });
    expect(player.currentSong?.id).toBe('ncm_other');
  });

  it('keeps pending FM picks on restore but excludes their works and full cloud likes from new batches', async () => {
    setActivePinia(createPinia());
    const fm = { source: 'kugou', lane: 'taste' };
    const current = { ...song('current'), fm };
    const pending = { ...song('pending'), fm };
    const saved = { queue: [current, pending], currentIndex: 0, source: 'fm', playMode: 'shuffle', positionMs: 32000 };
    vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) => {
      if (key === 'player.queue.v1') return saved;
      if (key === 'player.fm.recommendedWorks.v1') return ['pending', '讲不出再见'];
      return fallback;
    });
    const catalog = vi.spyOn(echoPlayer, 'syncFullQueueCatalog').mockResolvedValue(undefined);
    const player = usePlayerStore();
    await player.hydrate();
    expect(player.queue.map(s => s.id)).toEqual(['current']);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['current', 'pending']);
    await player.syncFavoritesFromPlaylist('cloud', [...Array.from({ length: 260 }, (_, i) => song('cloud' + i)),
      { ...song('heart'), title: '成全', hashFlac: 'lossless' }]);
    await vi.advanceTimersByTimeAsync(200);
    expect(catalog.mock.lastCall?.[2]).toEqual(expect.arrayContaining(['成全', 'record:hash:lossless', '讲不出再见']));
    await player.playQueue([song('between')], 0, 'sequence', { source: 'search' });
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [
      { ...song('other'), title: '讲不出再见 (Live)' }, { ...song('cover'), title: '成全', artist: '乙' },
      { ...song('alt'), title: 'pending (Remix)' }, song('new')], markList: 'cursor' });
    await player.playPersonalFm({ mode: 'small' });
    expect(player.currentSong?.id).toBe('new');
  });

  it('rechecks late synced likes in the pending FM queue and leaves manual choices in place', async () => {
    const player = usePlayerStore();
    const liked = { ...song('ncm_fav'), hash: '', sourcePluginId: NETEASE_ID };
    const other = { ...song('ncm_other'), hash: '', sourcePluginId: NETEASE_ID };
    await player.playQueue([song('current'), liked, song('available')], 0, 'fm');
    player.addToQueueNext(other);
    neteaseAccount.value = { session: 'test', uid: '1', likes: [liked, other] };
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['current', 'ncm_other', 'available']);
    expect(player.currentSong?.id).toBe('current');
    expect(player.upcomingNextSong?.id).toBe('ncm_other');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('revalidates the entire saved FM tail without losing the current song, position or explicit next pick', async () => {
    setActivePinia(createPinia());
    const fm = { source: 'kugou', lane: 'taste' };
    const saved = {
      queue: [diverse('resume'), { ...diverse('explicit'), queuedByUser: true },
        ...Array.from({ length: 12 }, (_, i) => ({ ...diverse('saved' + i), fm }))],
      currentIndex: 0, source: 'fm', playMode: 'shuffle', positionMs: 49000,
    };
    vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) =>
      key === 'player.queue.v1' ? saved : fallback);
    const read = vi.mocked(http.nativeHttpRequest);
    read.mockImplementation(async ({ url }) => url.endsWith('/saved11') ? { ...audio, status: 404 } : audio);
    const player = usePlayerStore();
    await player.hydrate();
    expect(player.queue.map(s => s.id)).toEqual(['resume', 'explicit']);
    await vi.advanceTimersByTimeAsync(100);
    expect(player.currentTimeMs).toBe(49000);
    expect(player.queue.map(s => s.id)).not.toContain('saved11');
    expect(player.queue).toHaveLength(13);
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });

  it('keeps all original songs if the whole prefetch window times out', async () => {
    const player = usePlayerStore();
    const tracks = ['coldHead', 'coldA', 'coldB'].map(song);
    vi.mocked(http.nativeHttpRequest).mockRejectedValue(new Error('timeout'));
    await player.playQueue(tracks, 0, 'sequence', { source: 'playlist:test' });
    await vi.advanceTimersByTimeAsync(200);
    expect(player.queue.map(s => s.id)).toEqual(tracks.map(s => s.id));
  });

  it('removes a dead audio URL when Next races a pending read, without changing the original playlist', async () => {
    const player = usePlayerStore();
    const tracks = ['pHead', 'pExpired', 'pPlayable'].map(song);
    const pending = deferred<http.NativeHttpResponse>();
    const read = vi.mocked(http.nativeHttpRequest);
    read.mockImplementation(async ({ url }) => url.endsWith('/pExpired') ? pending.promise : audio);
    await player.playQueue(tracks, 0, 'sequence', { source: 'playlist:test' });
    await vi.advanceTimersByTimeAsync(0);
    const advancing = player.next();
    await vi.advanceTimersByTimeAsync(0);
    pending.resolve({ ...audio, status: 403 });
    await advancing;
    expect(player.currentSong?.id).toBe('pPlayable');
    expect(player.queue.map(s => s.id)).toEqual(['pHead', 'pPlayable']);
    expect(tracks.map(s => s.id)).toEqual(['pHead', 'pExpired', 'pPlayable']);
    expect(read.mock.calls.filter(([opt]) => opt.url.endsWith('/pExpired'))).toHaveLength(1);
  });

  it('prunes a late playlist failure past the native preload window only for the matching source', async () => {
    const player = usePlayerStore();
    const tracks = Array.from({ length: 15 }, (_, i) => song('playlistLate' + i));
    await player.playQueue(tracks, 0, 'sequence', { source: 'playlist:late' });
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(http.nativeHttpRequest).mockResolvedValueOnce({ ...audio, status: 403 });
    expect(await probeSong(tracks[14])).toBe(false);
    player.pruneUnavailablePlaylist('playlist:other');
    expect(player.queue).toHaveLength(15);
    player.pruneUnavailablePlaylist('playlist:late');
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(tracks.slice(0, 14).map(s => s.id));
    expect(tracks).toHaveLength(15);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('shares a failed playlist probe with automatic queue creation for three minutes only', async () => {
    const player = usePlayerStore();
    const missing = song('missing-from-preflight');
    vi.mocked(resolver.resolvePlayableStream).mockRejectedValueOnce(new resolver.NoPlayableSourceError());
    expect(await probeSong(missing, '320')).toBe(false);
    await player.playQueue([song('head'), missing, song('next')], 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['head', 'next']);
    expect(player.queueCandidates([missing])).toEqual([]);
    vi.setSystemTime(Date.now() + 180001);
    expect(player.queueCandidates([missing])).toEqual([missing]);
  });

  it('plays every distinct favorite once per shuffle round, including native transitions and refills', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const tracks = Array.from({ length: 27 }, (_, i) => song('favorite-' + i));
    tracks.push({ ...tracks[2], id: 'ncm_copy', hash: '', sourcePluginId: NETEASE_ID });
    player.guestFavoriteSongs = tracks;
    await player.playQueue(tracks, 2, 'shuffle', { source: 'favorites' });
    const nativeAdvance = vi.mocked(echoPlayer.onTrackAutoAdvanced).mock.calls[0][0];
    const played: string[] = [];
    for (let i = 0; i < 54; i++) {
      await vi.advanceTimersByTimeAsync(0);
      played.push(player.currentSong!.title);
      const next = player.upcomingNextSong!;
      const [window, seq] = sync.mock.lastCall!;
      expect(window[0].songId).toBe(next.id);
      if (i % 3 === 2) nativeAdvance({ queueIndex: window[0].queueIndex!, trackSeq: seq! + 1 });
      else await player.next();
      expect(player.currentSong?.id).toBe(next.id);
    }
    expect(new Set(played.slice(0, 27)).size).toBe(27);
    expect(new Set(played.slice(27)).size).toBe(27);
    expect(played.slice(18, 27)).not.toContain(played[27]);
    expect(player.queue).toHaveLength(tracks.length);
    expect(player.guestFavoriteSongs).toEqual(tracks);
  });

  it('drops exhausted tracks before and after the playing row without changing a NetEase playlist', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const catalog = vi.spyOn(echoPlayer, 'syncFullQueueCatalog').mockResolvedValue(undefined);
    const tracks = ['ncm_dead', 'ncm_current', 'ncm_trial', 'ncm_ready'].map(id => ({
      ...song(id), hash: '', sourcePluginId: NETEASE_ID,
    }));
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'ncm_dead') throw new resolver.NoPlayableSourceError();
      if (item.id === 'ncm_trial') return { ...stream(item.id), sourceTag: '试听片段' };
      return stream(item.id);
    });
    await player.playQueue(tracks, 1, 'shuffle', { source: 'ne-test' });
    await vi.advanceTimersByTimeAsync(0);
    await player.fillShortQueue();
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
    expect(tracks).toHaveLength(4);
    expect(player.queue.map(s => s.id)).toEqual(['ncm_current', 'ncm_ready']);
    expect(player.currentIndex).toBe(0);
    expect(catalog.mock.lastCall?.[1]).toBe(0);
    expect(player.upcomingNextSong?.id).toBe('ncm_ready');
    expect(sync.mock.lastCall?.[0].map(t => [t.songId, t.queueIndex])).toEqual([['ncm_ready', 1]]);
    await player.next();
    expect(player.currentSong?.id).toBe('ncm_ready');
    expect(player.playbackStalledReason).toBe('');
    await player.playQueue(tracks, 1, 'sequence', { source: 'ne-test' });
    expect(player.queue.map(s => s.id)).toEqual(['ncm_current', 'ncm_ready']);
  });

  it('stages a working successor before an unrelated slow probe finishes', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const pending = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'badFirst') throw new resolver.NoPlayableSourceError();
      if (item.id === 'slowLast') return pending.promise;
      return stream(item.id);
    });
    await player.playQueue(['head', 'badFirst', 'ready', 'slowLast'].map(song), 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    expect(player.upcomingNextSong?.id).toBe('ready');
    expect(player.queue.map(s => s.id)).toEqual(['head', 'ready', 'slowLast']);
    expect(sync.mock.lastCall?.[0][0].songId).toBe('ready');
    pending.resolve(stream('slowLast'));
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['head', 'ready', 'slowLast']);
    expect(sync.mock.lastCall?.[0][0].queueIndex).toBe(1);
  });

  it('removes an isolated timeout from this queue and keeps the original playlist retryable', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'timeout') throw new Error('timeout');
      return stream(item.id);
    });
    const original = ['current', 'timeout', 'available'].map(song);
    await player.playQueue(original, 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    expect(original).toHaveLength(3);
    expect(player.queue.map(s => s.id)).toEqual(['current', 'available']);
    expect(player.upcomingNextSong?.id).toBe('available');
    expect(sync.mock.lastCall?.[0][0].queueIndex).toBe(1);
    await player.next();
    expect(player.currentSong?.id).toBe('available');
  });

  it('reuses a pending lookup and skips an exhausted song when Next beats prefetch', async () => {
    const player = usePlayerStore();
    const pending = deferred<void>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id === 'dead') {
        await pending.promise;
        throw new resolver.NoPlayableSourceError();
      }
      return stream(item.id);
    });
    await player.playQueue(['current', 'dead', 'available'].map(song), 0, 'sequence');
    const advancing = player.next();
    pending.resolve();
    await advancing;
    expect(vi.mocked(resolver.resolvePlayableStream).mock.calls.filter(([s]) => s.id === 'dead')).toHaveLength(1);
    expect(player.currentSong?.id).toBe('available');
    expect(player.queue.map(s => s.id)).toEqual(['current', 'available']);
    expect(player.playbackStalledReason).toBe('');
  });

  it('does not drain a playlist offline, and distinguishes a direct missing source from a lost connection', async () => {
    const player = usePlayerStore();
    useNetworkStore().isOnline = false;
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => {
      if (item.id !== 'cached') throw new resolver.NoPlayableSourceError();
      return stream(item.id);
    });
    await player.playQueue(['cached', 'missing', 'other'].map(song), 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue).toHaveLength(3);
    await player.next();
    expect(player.currentSong?.id).toBe('missing');
    expect(player.playbackStalledReason).toBe('offline');
    useNetworkStore().isOnline = true;
    await player.playQueueItem(2);
    expect(player.playbackStalledReason).toBe('unavailable');
  });

  it('skips a failed FM start but keeps mid-song interruptions resumable', async () => {
    const player = usePlayerStore();
    await player.playQueue(['terminalHead', 'terminalNext', 'terminalEnd'].map(song), 0, 'fm');
    await vi.advanceTimersByTimeAsync(0);
    const error = vi.mocked(echoPlayer.onError).mock.calls[0][0];
    error({ trackSeq: 1, code: 'io', message: '404' });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['terminalNext', 'terminalEnd']);
    expect(player.currentSong?.id).toBe('terminalNext');
    player.currentTimeMs = 35000;
    error({ trackSeq: 2, code: 'io', message: 'timeout' });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.currentSong?.id).toBe('terminalNext');
    expect(player.currentTimeMs).toBe(35000);
  });

  it('isolates the exact failed native preload and ignores stale events after reordering', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    await player.playQueue(['head', 'bad-url', 'tail'].map(song), 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    const [window, seq] = sync.mock.lastCall!;
    const notify = vi.mocked(echoPlayer.onPlaybackRecovery).mock.calls[0][0];
    const dropped = { reason: 'upcoming_dropped' as const, trackSeq: seq!, positionMs: 0,
      errorCode: 'ERROR_CODE_IO_BAD_HTTP_STATUS', message: '404' };
    await notify({ ...dropped, failedMediaId: window[0].mediaId });
    await vi.advanceTimersByTimeAsync(0);
    await notify({ ...dropped, failedMediaId: window[1].mediaId });
    expect(player.queue.map(s => s.id)).toEqual(['head', 'tail']);
    expect(player.currentSong?.id).toBe('head');
    expect(player.upcomingNextSong?.id).toBe('tail');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('ignores a delayed prefetch from before a user request', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const pending = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id === 'obsolete' ? pending.promise : stream(item.id));
    await player.playQueue(['start', 'obsolete', 'third'].map(song), 0, 'sequence');
    await vi.advanceTimersByTimeAsync(0);
    player.appendToQueue([song('requested')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.mock.lastCall?.[0][0].songId).toBe('requested');
    pending.resolve(stream('obsolete'));
    await vi.advanceTimersByTimeAsync(0);
    expect(sync.mock.calls.every(([tracks]) => !tracks.length || tracks[0].songId === 'requested')).toBe(true);
    expect(player.currentSong?.id).toBe('start');
  });

  it('keeps an ongoing FM refill alive when picking and reordering queue items', async () => {
    const player = usePlayerStore();
    player.queue = [diverse('start'), diverse('pick'), diverse('other')];
    player.queueSource = 'fm';
    player.playMode = 'fm';
    player.currentIndex = 0;
    const current = player.queue;
    const page = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(page.promise);
    const filling = player.fillShortQueue();
    await player.playQueueItem(1);
    player.reorderQueueItem(1, 2);
    page.resolve({ songs: [diverse('tail')], markList: '' });
    await filling;
    expect(player.queue).toBe(current);
    expect(player.currentSong?.id).toBe('pick');
    expect(player.queueSource).toBe('fm');
    expect(player.queue.map(s => s.id)).toEqual(['start', 'other', 'pick', 'tail']);
  });

  it('fills a short queue with verified recommendations and drops a stale result', async () => {
    const player = usePlayerStore();
    player.queue = [{ ...song('cur'), mixSongId: 147 }];
    player.currentIndex = 0;
    player.playMode = 'sequence';
    const pending = deferred<Song[]>();
    vi.mocked(kugouApi.getRelatedSongs).mockReturnValueOnce(pending.promise);
    const filling = player.fillShortQueue();
    player.queue = [{ ...song('other'), mixSongId: 321 }];
    pending.resolve([song('stale')]);
    await filling;
    expect(player.queue.map(s => s.id)).toEqual(['other']);
    vi.mocked(kugouApi.getRelatedSongs).mockResolvedValueOnce(Array.from({ length: 30 }, (_, i) => song('similar' + i)));
    await player.fillShortQueue();
    expect(player.queue).toHaveLength(30);
    expect(player.currentSong?.id).toBe('other');
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });
  it.each([false, true])('ranks songs by a merged NetEase favorite and filters the original work (liked=%s)', async liked => {
    const player = usePlayerStore();
    const favorite = { ...song('ncm_101'), title: '海风来信', artist: '甲歌手', hash: '', sourcePluginId: NETEASE_ID };
    neteaseAccount.value = { session: 'test', uid: '42', likes: liked ? [favorite] : [] };
    vi.spyOn(pluginRuntime, 'listSearchProviders').mockReturnValue([]);
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => {
      if (opts?.action !== 'login') return { songs: [], markList: '' };
      const songs = opts.songPoolId === 0 ? [
        { ...song('intro'), artist: '开场' }, { ...song('next'), artist: '第二位' },
      ] : opts.songPoolId === 1 ? [
        { ...song('unrelated'), artist: '乙歌手' },
        { ...song('related'), artist: '甲歌手' },
        { ...song('same'), artist: '丙歌手', title: '海风来信' },
      ] : [];
      return { songs, markList: 'ok' };
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(400);
    const ids = player.queue.map(s => s.id);
    expect(ids.slice(2, 4)).toEqual(liked ? ['related', 'unrelated'] : ['unrelated', 'related']);
    expect(ids.includes('same')).toBe(!liked);
  });

  it('mixes real provider identities with all three independent pools and excludes liked alternate works', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [{ ...song('liked'), title: '海岸' }];
    const ids = ['melune-netease-cloud','melune-qq-music','melune-qishui-music'];
    vi.spyOn(pluginRuntime, 'listSearchProviders').mockReturnValue(ids.map(id => ({ id, pluginId:id, label:id })));
    vi.spyOn(pluginRuntime, 'discoverFm').mockImplementation(async id => {
      const prefix = ['ncm_', 'qqm_', 'qishui_'][ids.indexOf(id)];
      return { songs: Array.from({length: 16}, (_,i) => ({
        ...song(prefix + i), artist: prefix + 'singer' + i, hash: '', title: i === 0 ? '海岸·合唱版' : prefix + i,
      })), collection: 'chart' };
    });
    vi.spyOn(pluginRuntime, 'searchViaProvider').mockResolvedValue({ songs: [], total: 0 });
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => {
      const prefix = 'kg' + opts?.songPoolId + opts?.action;
      const songs = Array.from({length:12}, (_,i) => ({...song(prefix + i), artist: prefix + 'artist' + i}));
      return { songs, markList: prefix };
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(400);
    expect(player.queue).toHaveLength(31);
    expect(new Set(player.queue.map(t => t.fm?.source))).toEqual(new Set(['kugou','netease','qq','qishui']));
    expect(player.queue.some(t => t.title.includes('海岸'))).toBe(false);
    expect(player.queue.slice(0,20).filter(t => t.fm?.lane === 'taste')).toHaveLength(9);
    expect(player.queue.slice(0,20).filter(t => t.fm?.lane === 'style')).toHaveLength(6);
    expect(player.queue.slice(0,20).filter(t => t.fm?.lane === 'explore')).toHaveLength(5);
    expect(kugouApi.getRelatedSongs).not.toHaveBeenCalled();
  });

  it('keeps the feed open while the only available provider is checking its stream', async () => {
    const player = usePlayerStore();
    const toast = useUiStore().showToast;
    const id = 'melune-netease-cloud';
    const probe = deferred<ReturnType<typeof stream>>();
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValue({ songs: [], markList: '' });
    vi.spyOn(pluginRuntime, 'listSearchProviders').mockReturnValue([{ id, pluginId: id, label: id }]);
    vi.spyOn(pluginRuntime, 'discoverFm').mockResolvedValue({ songs: [{ ...song('ncm_delayed'), hash: '' }] });
    vi.mocked(resolver.resolvePlayableStream).mockReturnValue(probe.promise);
    const opening = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(450);
    expect(player.fmOpening).toBe(true);
    probe.resolve(stream('ncm_delayed'));
    await vi.advanceTimersByTimeAsync(0);
    await opening;
    expect(player.currentSong?.fm?.source).toBe('netease');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
  });

  it('opens exploration even if the first taste page is entirely blocked', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [song('blocked')];
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId === 2 ? [song('explore')] : [song('blocked')], markList: 'm',
    }));
    await player.openPersonalFmPlayer();
    expect(player.currentSong?.id).toBe('explore');
    expect(player.currentSong?.fm?.lane).toBe('explore');
  });

  it('sends twenty successive FM skips to the player while account checks are still in flight', async () => {
    const player = usePlayerStore();
    neteaseAccount.value = {uid:'12',session:'active',likes:[]};
    const stalled = deferred<null>();
    const compare = vi.spyOn(pluginRuntime,'resolveFallbackAudio').mockImplementation(()=>stalled.promise);
    const list: Song[] = Array.from({length:35},(_,i)=>({
      ...song('fast'+i), artist:'artist'+i, fm:{lane:'taste',source:'kugou'},
    }));
    const prepared = new Map(list.map(s=>[s.id,stream(s.id)]));
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async s=>prepared.get(s.id)!);
    await player.playQueue(list,0,'fm');
    const start=Date.now();
    for (let n=1;n<=20;n++) {
      void player.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.mocked(echoPlayer.load).mock.lastCall![0].url).toBe(stream('fast'+n).url);
    }
    expect(Date.now()).toBe(start);
    expect(compare.mock.calls.length).toBeGreaterThan(0);
    expect(compare.mock.calls.length).toBeLessThanOrEqual(4);
    stalled.resolve(null);
    await vi.advanceTimersByTimeAsync(1900);
    expect(player.currentSong?.id).toBe('fast20');
    expect(echoPlayer.load).toHaveBeenCalledTimes(21);
  });

  it('reranks after three actual early skips and does not move a manual pick', async () => {
    const player = usePlayerStore();
    const list: Song[] = Array.from({length: 14}, (_, i) => ({
      ...song('other' + i), hash: '', artist:'artist' + i, genre: i >= 6 ? '爵士' : '流行',
      fm: {lane:i >= 6 ? 'style' : 'taste',source:'qq'}, queuedByUser: i === 5,
    }));
    await player.playQueue(list,0,'fm');
    const save = vi.spyOn(echoSystem, 'kvSetJson');
    for (let i = 0; i < 3; i++) {
      const seq = vi.mocked(echoPlayer.load).mock.lastCall![0].trackSeq;
      vi.mocked(echoPlayer.onStateChange).mock.calls[0][0]({trackSeq:seq, isBuffering:false, isPlaying:true, ended:false});
      vi.mocked(echoPlayer.onTimeUpdate).mock.calls[0][0]({trackSeq:seq, sampledAt: Date.now(), currentTimeMs:500, durationMs:180000, isPlaying:true});
      await player.next();
    }
    await vi.advanceTimersByTimeAsync(301);
    expect(player.currentSong?.genre).toBe('爵士');
    expect(player.queue[5].id).toBe('other5');
    expect(player.recentPlays).toHaveLength(4);
    const saved = save.mock.calls.find(([key]) => key === 'player.fm.profile.v1')?.[1] as FmProfile;
    expect(saved.signals.map(s => s.points)).toEqual([-3,-3,-3]);
    expect(saved.played).toHaveLength(3);
  });

  it('releases a verified successor on Next while a different singer fails and further pages stall', async () => {
    const player = usePlayerStore();
    const failed = deferred<ReturnType<typeof stream>>();
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async s => s.id === 'b' ? failed.promise : stream(s.id));
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({ songs: [song('a1'), song('a2'), diverse('b')], markList: '1' });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(30);
    const skip = player.next();
    await vi.advanceTimersByTimeAsync(350);
    expect(player.currentSong?.id).toBe('a2');
    await skip;
    failed.resolve({ ...stream('b'), url: '' });
    await vi.advanceTimersByTimeAsync(500);
    expect(player.queue.some(s => s.id === 'b')).toBe(false);
  });

  it('keeps excess same-artist candidates private when no other source responds', async () => {
    const player = usePlayerStore();
    const list = Array.from({length: 18}, (_, i) => song('only' + i));
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({songs: list, markList:'1'});
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(600);
    expect(player.queue).toHaveLength(2);
    await player.next();
    await vi.advanceTimersByTimeAsync(600);
    expect(player.currentIndex).toBe(1);
    expect(player.queue).toHaveLength(3);
  });

  it('does not fill an early page with repeats while other singers are arriving', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async cfg => {
      if (cfg?.songPoolId === 1) {
        await new Promise(done => setTimeout(done, 200));
        return {songs: [diverse('b'), diverse('c')], markList:'x'};
      }
      if (cfg?.songPoolId !== 0) return {songs: [], markList:''};
      return {songs:cfg.action === 'login' ? [song('head')] : [song('a2'), song('a3')], markList:'x'};
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(140);
    expect(player.queue).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(800);
    expect(player.queue.slice(1,3).map(s => s.id).sort()).toEqual(['b','c']);
  });

  it('drops Live before work deduplication and fills with other singers across pages', async () => {
    const player = usePlayerStore();
    const group = Array.from({length: 14}, (_, i) => song('mono' + i));
    let page = 0;
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async cfg => {
      if (cfg?.songPoolId !== 0) return { songs: [], markList: '' };
      return { songs: cfg.action === 'login' ? [
        { ...song('badLive'), title:'mono0 (Live)' }, ...group,
      ] : Array.from({length: 12}, () => diverse('other' + ++page)), markList:'x'};
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.currentSong?.id).toBe('mono0');
    expect(player.queue).toHaveLength(31);
    for (const [width, max] of [[5,1],[10,2],[20,3]]) {
      for (let i = 0; i <= player.queue.length - width; i++) {
        expect(player.queue.slice(i,i+width).filter(s => s.artist === '测试歌手').length).toBeLessThanOrEqual(max);
      }
    }
  });

  it('keeps explicit stations separate from the default discovery providers', async () => {
    const station = vi.spyOn(kugouApi, 'getFmStationSongs').mockResolvedValue([song('station-song')]);
    const discover = vi.spyOn(pluginRuntime,'discoverFm');
    await usePlayerStore().playPersonalFm({ mode:'radio', station:{fmid:'42', fmtype:2, name:'电台'} });
    expect(station).toHaveBeenCalled();
    expect(kugouApi.getPersonalFm).not.toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();
  });

});
