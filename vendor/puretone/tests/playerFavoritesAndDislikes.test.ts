import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { h, nextTick } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { PlayerErrorEvent, PlayerStateEvent } from '@/native/echoPlayer';
import type { Song } from '@/types/music';

const mocks = vi.hoisted(() => ({
  feedback: vi.fn(),
  resolve: vi.fn(),
  onError: vi.fn(async (_callback: (event: PlayerErrorEvent) => void) => {}),
  onStateChange: vi.fn(async (_callback: (event: PlayerStateEvent) => void) => {}),
  load: vi.fn(async () => {}),
  pause: vi.fn(async () => {}),
  favorite: vi.fn(async () => {}),
  write: vi.fn(async () => {}),
  toast: vi.fn(),
}));
vi.mock('@/native/echoHttp', () => ({
  nativeHttpRequest: vi.fn(async () => ({ status: 206, body: btoa('ID3audio'), headers: { 'content-type': 'audio/mpeg' } })),
}));
vi.mock('@/native/echoPlayer', () => ({
  echoPlayer: new Proxy({
    load: mocks.load, pause: mocks.pause, setFavoriteState: mocks.favorite,
    onError: mocks.onError, onStateChange: mocks.onStateChange,
  }, { get: (target, key) => key in target ? target[key as keyof typeof target] : vi.fn(async () => ({})) }),
}));
vi.mock('@/native/echoSystem', () => ({
  echoSystem: {
    haptic: vi.fn(), kvSetJson: mocks.write, kvGetJson: vi.fn(async (_key, fallback) => fallback),
    checkNotificationPermission: vi.fn(async () => ({ granted: true })),
  },
}));
vi.mock('@/services/kugou/kugouEngine', () => ({
  cleanSongTitleAndArtist: (title: string, artist: string) => ({ title, artist }),
  getActiveKugouSessionSnapshot: () => ({}),
  kugouApi: new Proxy({ getPersonalFm: mocks.feedback }, {
    get: (target, key) => key in target ? target[key as keyof typeof target] : vi.fn(async () => ({})),
  }),
}));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ quality: '320', songEffectId: 'off', syncEqToNative: vi.fn(), getLyricOffset: () => 0 }),
}));
vi.mock('@/stores/accounts', () => ({
  useAccountsStore: () => ({ isLoggedIn: false, sessionExpired: false, activeAccount: null }),
}));
vi.mock('@/stores/stats', () => ({ useStatsStore: () => ({ recordSongPlay: vi.fn() }) }));
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ showToast: mocks.toast }) }));
vi.mock('@/stores/network', () => ({ useNetworkStore: () => ({ isOnline: true }) }));
vi.mock('@/services/plugins/pluginRuntime', () => ({
  pluginRuntime: { hasAudioResolvers: () => false, notifyTrackChange: vi.fn() },
}));
vi.mock('@/services/playback/urlResolver', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/playback/urlResolver')>(),
  resolvePlayableStream: mocks.resolve,
}));
vi.mock('@/stores/plugins', () => ({ usePluginsStore: () => ({}) }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'local-favorites' }, query: { name: '我喜欢的' } }),
  useRouter: () => ({}),
}));
vi.mock('@/services/playback/krcParser', () => ({
  fetchLyricsForSong: vi.fn(async () => ({ lines: [], plainText: '' })),
}));
vi.mock('@/services/playback/coverPalette', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/playback/coverPalette')>(),
  extractPaletteFromCoverUrl: vi.fn(async () => null),
}));
import { usePlayerStore } from '@/stores/player';
import { echoSystem } from '@/native/echoSystem';
import { useRankList, useSongList } from '@/composables/useSongList';
import HomeFavorites from '@/components/HomeFavorites.vue';
import MiniPlayerPill from '@/components/MiniPlayerPill.vue';
import PlaylistDetailView from '@/views/PlaylistDetailView.vue';

const song = (hash: string, title = hash): Song => ({
  id: hash, hash, title, artist: 'Singer', album: '', coverUrl: '',
  duration: 180, mixSongId: hash === 'first' ? 42 : undefined,
  resolvedUrl: `https://music/${hash}.mp3`,
});

describe('Immediate anonymous favorite and dislike actions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    setActivePinia(createPinia());
    mocks.feedback.mockImplementation(() => new Promise(() => {}));
    mocks.resolve.mockImplementation(async (track: Song) => ({
      url: track.resolvedUrl, sourceTag: 'test', quality: '320',
    }));
  });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('updates favorite state, visible collection, persistence and native state without login', async () => {
    const player = usePlayerStore();
    player.queue = [song('first')];
    player.currentIndex = 0;
    await player.toggleFavorite(player.currentSong!);
    expect(player.isCurrentFavorite).toBe(true);
    expect(player.deviceFavoriteSongs.map(s => s.hash)).toEqual(['first']);
    expect(mocks.write).toHaveBeenCalledWith('player.guestLikes.v1', expect.any(Array));
    expect(mocks.favorite).toHaveBeenCalledWith(true);
    expect(mocks.toast).not.toHaveBeenCalled();
    await player.toggleFavorite(player.currentSong!);
    expect(player.deviceFavoriteSongs).toEqual([]);
    expect(player.isCurrentFavorite).toBe(false);
  });

  it('shows like and dislike in the mini player and hides dislike only while liked', async () => {
    const player = usePlayerStore();
    player.queue = [song('pill')];
    player.currentIndex = 0;
    const render = () => renderToString(h(MiniPlayerPill));
    const initial = await render();
    expect(initial).toContain('data-mini-dislike');
    expect(initial).toContain('data-mini-like');
    expect(initial).toContain('data-mini-play');
    expect(initial).not.toContain('aria-label="下一首"');
    await player.toggleFavorite(player.currentSong!);
    const liked = await render();
    expect(liked).not.toContain('data-mini-dislike');
    expect(liked).toContain('aria-label="取消喜欢"');
    await player.toggleFavorite(player.currentSong!);
    expect(await render()).toContain('data-mini-dislike');
  });

  it('renders one synced line, holds it when paused and respects loading and instrumental fallbacks', async () => {
    const player = usePlayerStore();
    player.queue = [song('pill')];
    player.currentIndex = 0;
    player.lyrics.lines = [
      { startMs: 1000, endMs: 4000, text: 'First line' },
      { startMs: 4000, endMs: 7000, text: 'Second line' },
    ];
    const render = () => renderToString(h(MiniPlayerPill));
    player.isPlaying = true;
    expect(await render()).toContain('Singer');
    player.currentTimeMs = 3950;
    const playing = await render();
    expect(playing).toContain('Second line');
    expect(playing).not.toContain('First line');
    player.isPlaying = false;
    expect(await render()).toContain('Second line');
    player.currentTimeMs = 1500;
    expect(await render()).toContain('First line');
    player.lyrics.lines = [{ startMs: 0, endMs: 7000, text: '纯音乐，请欣赏' }];
    expect(await render()).toContain('Singer');
    player.lyrics.lines = [];
    expect(await render()).toContain('Singer');
    player.playbackStalledReason = 'timeout';
    expect(await render()).toContain('重试加载');
  });

  it('renders liked online and local songs without fetching cloud data or probing audio', async () => {
    const player = usePlayerStore();
    await player.toggleFavorite(song('first', '收藏的在线曲目'));
    await player.toggleFavorite({ ...song('local_1', '收藏的本地曲目'), resolvedUrl: 'file:///music/test.mp3' });
    const html = await renderToString(h(PlaylistDetailView));
    expect(html).toContain('收藏的在线曲目');
    expect(html).toContain('收藏的本地曲目');
    expect(html).toContain('data-playlist-search-btn');
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('shares the entry shuffle across both views without changing saved likes or playback', async () => {
    const saved = [song('first', '甲曲'), song('second', '乙曲'), song('third', '丙曲')];
    const read = vi.mocked(echoSystem.kvGetJson).mockImplementation(async (key, fallback) => {
      if (key === 'player.guestLikes.v1') return saved;
      if (key === 'player.favoriteLead.v1') return 'hash:first';
      return fallback;
    });
    const rng = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    try {
      const player = usePlayerStore();
      await player.hydrate();
      player.queue = [...saved];
      const titles = () => player.deviceFavoriteSongs.map(item => item.title);
      expect(titles()).toEqual(['丙曲', '乙曲', '甲曲']);
      for (const component of [HomeFavorites, PlaylistDetailView]) {
        const html = await renderToString(h(component));
        expect(html.indexOf('丙曲')).toBeGreaterThan(-1);
        expect(html.indexOf('丙曲')).toBeLessThan(html.indexOf('乙曲'));
        expect(html.indexOf('乙曲')).toBeLessThan(html.indexOf('甲曲'));
      }
      player.shuffleFavorites();
      expect(titles()[0]).not.toBe('丙曲');
      expect(titles().sort()).toEqual(saved.map(s => s.title).sort());
      expect(player.guestFavoriteSongs).toEqual(saved);
      expect(player.queue).toEqual(saved);
      expect(mocks.write).toHaveBeenCalledWith('player.favoriteLead.v1', 'hash:third');
    } finally {
      rng.mockRestore();
      read.mockImplementation(async (_key, fallback) => fallback);
    }
  });

  it('recognizes another source for an already liked song and removes it consistently', async () => {
    const player = usePlayerStore();
    await player.toggleFavorite(song('first', 'Same Song'));
    const alternate = song('another-source', 'Same Song');
    expect(player.isSongFavorite(alternate)).toBe(true);
    await player.toggleFavorite(alternate);
    expect(player.deviceFavoriteSongs).toEqual([]);
  });

  it('ignores a stale cloud heart and removes all saved copies of the same recording', async () => {
    const player = usePlayerStore();
    player.favoriteHashes = new Set(['first']);
    expect(player.isSongFavorite(song('first'))).toBe(false);
    player.guestFavoriteSongs = [song('first'), song('duplicate', 'first'), song('other')];
    await player.toggleFavorite(song('first'));
    expect(player.isSongFavorite(song('first'))).toBe(false);
    expect(player.deviceFavoriteSongs.map(item => item.hash)).toEqual(['other']);
  });

  it('advances immediately despite stalled feedback, reports the rejected song and shows no toast', async () => {
    const player = usePlayerStore();
    player.queue = [song('first'), song('second'), song('third')];
    player.currentIndex = 0;
    player.queueSource = 'fm';
    player.isPlaying = true;
    await player.toggleFavorite(player.currentSong!);
    const action = player.dislikeCurrentTrack();
    expect(player.currentSong?.hash).toBe('second');
    expect(mocks.pause).toHaveBeenCalled();
    expect(player.isSongDisliked(song('first'))).toBe(true);
    expect(player.isSongFavorite(song('first'))).toBe(false);
    expect(mocks.feedback).toHaveBeenCalledWith(expect.objectContaining({
      action: 'garbage', hash: 'first', songid: '42',
    }));
    const repeated = player.dislikeCurrentTrack();
    await Promise.all([action, repeated]);
    expect(player.currentSong?.hash).toBe('second');
    expect(player.isSongDisliked(song('second'))).toBe(false);
    // The player advances immediately. Coalesce the two queue mutations before paging.
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.feedback.mock.calls.map(([request]) => [request.songPoolId, request.action])).toEqual([
      [0, 'garbage'], [0, 'play'], [1, 'login'], [2, 'login'],
    ]);
    expect(mocks.load).toHaveBeenCalledWith(expect.objectContaining({ hash: 'second', autoPlay: true }));
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(player.queue.some(s => s.hash === 'first')).toBe(false);
  });

  it('lets the user skip the new song while it is resolving and ignores its late result', async () => {
    const player = usePlayerStore();
    player.queue = [song('first'), song('second'), song('third')];
    player.playMode = 'sequence';
    player.currentIndex = 0;
    let finish!: () => void;
    mocks.resolve.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ url: 'late', sourceTag: 'test', quality: '320' });
    }));
    const first = player.dislikeCurrentTrack();
    await nextTick();
    expect(player.isDisliking).toBe(false);
    await player.dislikeCurrentTrack();
    finish();
    await first;
    expect(player.currentSong?.hash).toBe('third');
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(mocks.load).toHaveBeenCalledWith(expect.objectContaining({ hash: 'third', queueIndex: 0 }));
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('skips rejected copies even in repeat-one mode and silently passes an unavailable successor', async () => {
    const player = usePlayerStore();
    player.playMode = 'repeat-one';
    player.queue = [song('first'), song('copy', 'first'), song('broken'), song('good')];
    player.currentIndex = 0;
    mocks.resolve.mockRejectedValueOnce(new Error('timeout'));
    await player.dislikeCurrentTrack();
    expect(player.currentSong?.hash).toBe('good');
    expect(mocks.load).toHaveBeenCalledWith(expect.objectContaining({ hash: 'good' }));
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('stops the final FM song immediately and plays a fresh one even if feedback never returns', async () => {
    const player = usePlayerStore();
    player.queueSource = 'fm';
    player.queue = [song('first')];
    player.currentIndex = 0;
    player.isPlaying = true;
    mocks.feedback.mockImplementation(({ action }) => action === 'garbage'
      ? new Promise(() => {})
      : Promise.resolve({ songs: [song('first'), song('next')], markList: 'page-2' }));
    const skip = player.dislikeCurrentTrack();
    expect(mocks.pause).toHaveBeenCalledTimes(1);
    expect(player.isPlaying).toBe(false);
    await skip;
    expect(player.currentSong?.hash).toBe('next');
    expect(player.isPlaying).toBe(true);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('does not let a late FM refill change a different playlist', async () => {
    const player = usePlayerStore();
    player.queueSource = 'fm';
    player.queue = [song('first')];
    player.currentIndex = 0;
    let finish!: () => void;
    mocks.feedback.mockImplementation(({ action }) => new Promise(resolve => {
      if (action === 'play') finish = () => resolve({ songs: [song('late')], markList: '' });
    }));
    const skip = player.dislikeCurrentTrack();
    await player.playQueue([song('chosen'), song('first'), song('kept')], 0, 'sequence');
    finish();
    await skip;
    expect(player.queue.map(item => item.hash)).toEqual(['chosen', 'kept']);
    expect(player.currentSong?.hash).toBe('chosen');
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('liking a previously disliked song clears the rejection and synchronizes the heart', async () => {
    const player = usePlayerStore();
    player.dislikedKeys = new Set(['hash:first']);
    await player.toggleFavorite(song('first'));
    await nextTick();
    expect(player.isSongDisliked(song('first'))).toBe(false);
    expect(player.isSongFavorite(song('first'))).toBe(true);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('hides a dislike from open lists, late results, aliases, previews and queue entry points', async () => {
    const player = usePlayerStore();
    const songs = useSongList();
    const charts = useRankList();
    const denied = song('first', '已拒绝');
    const copy = song('copy', '已拒绝（无损）');
    const other = { ...song('other', '已拒绝'), artist: 'Another artist' };
    const list = [denied, copy, other, song('chosen')];
    songs.value = list;
    player.recentPlays = list;
    charts.value = [{ name: 'Top', rankId: 1, intro: '', coverUrl: '', zone: '', updateFrequency: '',
      previewSongs: list.map(({ title, artist }) => ({ title, artist })) }];
    player.queue = list.slice();
    player.currentIndex = 0;
    const skip = player.dislikeCurrentTrack();
    expect(songs.value).toEqual(list.slice(2));
    // Shuffle may have moved either surviving song to the front of history.
    expect(player.visibleRecentPlays.map(track => track.id).sort()).toEqual(['chosen', 'other']);
    expect(charts.value[0].previewSongs.map(s => s.artist)).toEqual(['Another artist', 'Singer']);
    await skip;
    songs.value = [...list, { ...song('alias'), hashFlac: 'FIRST' }];
    expect(songs.value).toEqual(list.slice(2));
    await player.playQueue(list, 3, 'sequence');
    expect(player.queue).toEqual(list.slice(2));
    expect(player.currentIndex).toBe(1);
    player.addToQueueNext(copy);
    await player.playSong(copy);
    expect(player.queue).toEqual(list.slice(2));
    expect(player.currentSong?.hash).toBe('chosen');
    player.clearDislikes();
    expect(songs.value).toHaveLength(5);
    expect(player.visibleRecentPlays.some(s => s.hash === 'first')).toBe(true);
    expect(list).toHaveLength(4);
  });

  it('restores a queue without rejected entries and remaps the saved index', async () => {
    const list = [song('old'), song('keep'), song('chosen')];
    const read = vi.mocked(echoSystem.kvGetJson).mockImplementation(async (key, fallback) => {
      if (key === 'player.dislikes.v1') return ['hash:old'];
      if (key === 'player.guestLikes.v1' || key === 'player.recent.v1') return list;
      if (key === 'player.queue.v1') return { queue: list, currentIndex: 2, positionMs: 2300, playMode: 'sequence' };
      return fallback;
    });
    try {
      const player = usePlayerStore();
      await player.hydrate();
      expect(player.currentIndex).toBe(1);
      expect(player.currentSong?.hash).toBe('chosen');
      for (const items of [player.queue, player.deviceFavoriteSongs, player.visibleRecentPlays]) {
        expect(items.map(s => s.hash).sort()).toEqual(['chosen', 'keep']);
      }
    } finally {
      read.mockImplementation(async (_key, fallback) => fallback);
    }
  });

  it('stops a rejected singleton rather than replaying it or showing a message', async () => {
    const player = usePlayerStore();
    player.queue = [song('first')];
    player.currentIndex = 0;
    player.isPlaying = true;
    await player.dislikeCurrentTrack();
    expect(player.queue).toHaveLength(0);
    expect(player.currentSong).toBeNull();
    expect(mocks.pause).toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(player.isPlaying).toBe(false);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('keeps native startup failures silent only until the next track starts playing', async () => {
    const player = usePlayerStore();
    await player.hydrate();
    player.queue = [song('first'), song('second')];
    player.currentIndex = 0;
    await player.dislikeCurrentTrack();
    const error = { trackSeq: 1, code: 'io', message: 'timeout' };
    const [onError] = mocks.onError.mock.calls[0];
    const [onStateChange] = mocks.onStateChange.mock.calls[0];
    onError(error);
    expect(mocks.toast).not.toHaveBeenCalled();
    onStateChange({ trackSeq: 1, isPlaying: true, isBuffering: false, ended: false });
    onError(error);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });
});
