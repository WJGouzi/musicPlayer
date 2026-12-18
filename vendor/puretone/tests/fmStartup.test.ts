import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { echoPlayer } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi } from '@/services/kugou/kugouEngine';
import * as resolver from '@/services/playback/urlResolver';
import { usePlayerStore } from '@/stores/player';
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
const stream = (id: string) => ({
  url: 'https://example.invalid/' + id, sourceTag: 'test', quality: '320' as const, isUnblocked: false,
});
const never = () => new Promise<never>(() => {});

describe('Personal FM startup and queue ownership', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'haptic').mockImplementation(() => {});
    vi.spyOn(echoPlayer, 'load').mockResolvedValue(undefined);
    vi.spyOn(echoPlayer, 'pause').mockResolvedValue(undefined);
    vi.spyOn(kugouApi, 'getPersonalFm').mockImplementation(never);
    vi.spyOn(kugouApi, 'getRelatedSongs').mockImplementation(never);
    vi.spyOn(resolver, 'resolvePlayableStream').mockImplementation(async item => stream(item.id));
    vi.spyOn(useUiStore(), 'showToast');
    await usePlayerStore().hydrate();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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

  it('plays and skips while another probe and related recommendations are still pending', async () => {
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
    expect(kugouApi.getRelatedSongs).toHaveBeenCalled();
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

  it('adds optional related songs behind native picks without replaying liked tracks', async () => {
    const player = usePlayerStore();
    const liked = { ...song('seed2'), mixSongId: 234 };
    player.guestFavoriteSongs = [liked];
    const related = deferred<Song[]>();
    vi.mocked(kugouApi.getRelatedSongs).mockReturnValueOnce(related.promise);
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['main1', 'main2', 'main3', 'main4', 'main5'].map(song), markList: 'm',
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue).toHaveLength(5);
    related.resolve([liked, song('main1'), song('extra')]);
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(track => track.id)).toEqual(['main1', 'main2', 'main3', 'main4', 'main5', 'extra']);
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
    expect(kugouApi.getPersonalFm).toHaveBeenCalledTimes(3);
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

  it('dispatches four concurrent preparations and stages eight tracks in order, refilling after three skips', async () => {
    const player = usePlayerStore();
    const sync = vi.spyOn(echoPlayer, 'syncUpcomingTracks').mockResolvedValue(undefined);
    const firstFour = Array.from({ length: 4 }, () => deferred<ReturnType<typeof stream>>());
    const songs = Array.from({ length: 9 }, (_, i) => song('window' + i));
    const waiting = new Map(firstFour.map((task, i) => [songs[i + 1].id, task]));
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item => waiting.get(item.id)?.promise ?? stream(item.id));
    await player.playQueue(songs, 0, 'fm');
    await vi.advanceTimersByTimeAsync(0);
    expect(resolver.resolvePlayableStream).toHaveBeenCalledTimes(5);
    for (const i of [3, 1, 2]) firstFour[i].resolve(stream(songs[i + 1].id));
    await vi.advanceTimersByTimeAsync(0);
    expect(sync).not.toHaveBeenCalled();
    firstFour[0].resolve(stream(songs[1].id));
    await vi.advanceTimersByTimeAsync(0);
    const staged = () => sync.mock.lastCall?.[0].map(item => item.songId);
    expect(staged()).toEqual(songs.slice(1).map(item => item.id));
    for (const step of [1, 2]) {
      await player.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(staged()).toHaveLength(8 - step);
      expect(kugouApi.getPersonalFm).not.toHaveBeenCalled();
    }
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({
      songs: ['refillA','refillB','refillC'].map(song), markList: 'more',
    });
    await player.next();
    await vi.advanceTimersByTimeAsync(200);
    expect(kugouApi.getPersonalFm).toHaveBeenCalledWith(expect.objectContaining({ action: 'play', remainSongcnt: 4 }));
    expect(staged()).toHaveLength(8);
    expect(new Set(staged()).size).toBe(8);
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

  it('fills the list while both startup peers and future URL lookups are stalled', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm)
      .mockResolvedValueOnce({ songs: [song('verified'), song('waiting')], markList: 'first' })
      .mockResolvedValueOnce({ songs: Array.from({ length: 30 }, (_, i) => song('planned' + i)), markList: 'next' });
    vi.mocked(resolver.resolvePlayableStream).mockImplementation(async item =>
      item.id === 'verified' ? stream(item.id) : never());
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.queue).toHaveLength(25);
    expect(player.currentSong?.id).toBe('verified');
    const prepared = vi.mocked(resolver.resolvePlayableStream).mock.calls.map(([s]) => s.id);
    expect(prepared).toContain(player.queue[1].id);
    expect(prepared).not.toContain(player.queue[24].id);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('removes trial-only FM picks during lookahead but keeps temporary network failures', async () => {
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
    expect(player.queue.some(item => item.id === 'offline')).toBe(true);
    expect(player.currentSong?.id).toBe('head-ok');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('filters a translated title, a drama edit and an alternate soundtrack credit across sources', async () => {
    const player = usePlayerStore();
    vi.mocked(kugouApi.getPersonalFm).mockResolvedValueOnce({ songs: [
      { ...song('original'), title: '竈門炭治郎のうた (灶门炭治郎之歌)' },
      { ...song('edit'), title: '(剧情版) 竈門炭治郎のうた / 灶门炭治郎之歌' },
      { ...song('credit'), title: '竈門炭治郎のうた《鬼灭之刃》插曲' },
      { ...song('another'), title: '另一首歌' },
    ], markList: '1' });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.queue.map(s => s.id)).toEqual(['original', 'another']);
  });

  it('builds a 24-song lookahead from successive FM pages without restarting the first song', async () => {
    const player = usePlayerStore();
    let page = 0;
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async () => {
      const id = ++page;
      return { songs: Array.from({ length: 7 }, (_, i) => song('fresh' + id + 'track' + i)), markList: 'page' + id };
    });
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue).toHaveLength(25);
    expect(page).toBe(4);
    expect(player.currentSong?.id).toBe('fresh1track0');
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('keeps a slow four-song page feeding even when the cursor is missing or repeats', async () => {
    const player = usePlayerStore();
    let page = 0;
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async () => {
      const n = ++page;
      await new Promise(done => setTimeout(done, 1900));
      return { songs: Array.from({ length: 4 }, (_, i) => song('slow' + n + 'row' + i)), markList: n < 3 ? '' : 'fixed' };
    });
    const opening = player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(2000);
    await opening;
    expect(player.queue).toHaveLength(4);
    expect(player.fmFilling).toBe(true);
    await vi.advanceTimersByTimeAsync(12500);
    expect(player.queue).toHaveLength(25);
    expect(player.fmFilling).toBe(false);
    expect(echoPlayer.load).toHaveBeenCalledTimes(1);
  });

  it('tops up repeated FM pages from exploration with a separate cursor and excludes likes', async () => {
    const player = usePlayerStore();
    player.guestFavoriteSongs = [song('liked')];
    vi.mocked(kugouApi.getPersonalFm).mockImplementation(async opts => ({
      songs: opts?.songPoolId === 2
        ? [song('liked'), ...Array.from({ length: 25 }, (_, i) => song('explore' + i))]
        : ['one','two','three','four'].map(song),
      markList: 'same',
    }));
    await player.openPersonalFmPlayer();
    await vi.advanceTimersByTimeAsync(100);
    expect(player.queue).toHaveLength(25);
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
    player.queue = [song('start'), song('pick'), song('other')];
    player.queueSource = 'fm';
    player.playMode = 'fm';
    player.currentIndex = 0;
    const current = player.queue;
    const page = deferred<{ songs: Song[]; markList: string }>();
    vi.mocked(kugouApi.getPersonalFm).mockReturnValueOnce(page.promise);
    const filling = player.fillShortQueue();
    await player.playQueueItem(1);
    player.reorderQueueItem(1, 2);
    page.resolve({ songs: [song('tail')], markList: '' });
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
    expect(player.queue).toHaveLength(24);
    expect(player.currentSong?.id).toBe('other');
    expect(echoPlayer.load).not.toHaveBeenCalled();
  });
});
