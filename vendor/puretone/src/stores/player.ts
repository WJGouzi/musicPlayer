import { preferUnheard, ShufflePlayback, shuffleKey } from '@/services/playback/shufflePlayback';
import { shuffleOrder } from '@/utils/shuffleOrder';
import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, triggerRef, watch } from 'vue';
import type { AudioQuality, CoverPalette, ParsedLyrics, PlayMode, SleepTimerMode, Song, SongClimaxRange, UnblockCandidate } from '@/types/music';
import {
  echoPlayer,
  type AudioStreamSpecEvent,
  type LoudnessStatsEvent,
  type NativeCatalogTrackPayload,
  type UpcomingNativeTrack,
} from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import {
  cleanSongTitleAndArtist,
  getActiveKugouSessionSnapshot,
  kugouApi,
  type PersonalFmMode,
  type PersonalFmPoolId,
} from '@/services/kugou/kugouEngine';
import {
  clearCachedResolvedStream,
  getCachedResolvedStream,
  fmNativeStream,
  buildAudioCacheKey,
  extractAvailableQualities,
  extractQualityHashesFromPrivilege,
  formatQualityShortName,
  isDirectAudioUri,
  isLanNasAudioUri,
  isLocalAudioUri,
  qualitiesUpTo,
  NoPlayableSourceError,
  resolvePlayableStream,
  type ResolvedStream,
} from '@/services/playback/urlResolver';
import {
  getSongEffectLabel,
  sanitizeSongEffectId,
  type SongEffectId,
} from '@/constants/songEffects';
import { decidePlaybackRecovery, MAX_STREAM_RECOVERY_ATTEMPTS } from '@/services/playback/playbackRecovery';
import { autoAlignPlaybackLyrics, fetchLyricsForSong } from '@/services/playback/krcParser';
import { DEFAULT_APPLE_PALETTE, extractPaletteFromCoverUrl, resolveAccentForeground } from '@/services/playback/coverPalette';
import { getTrackKey } from '@/services/playback/trackUtils';
import { hasReadableStream, invalidateStreamProbe, probeIntro } from '@/services/playback/streamProbe';
import { createRankRefiner } from '@/services/playback/rankPlayability';
import { PRELOAD_SIZE, REFILL_AT, MAX_PREPARATIONS, preparationPool, prepareStream, withDeadline } from '@/services/playback/streamPreparation';
import { FmRecommendationHistory, filterFreshFmSongs, getFmSongKeys, filterFmVersions, fmWorkKeys } from '@/services/playback/fmRecommendations';
import {
  clearDeferredSources,
  deferSource,
  sourceDeferred,
  visitPlayableSongs,
  filterUnplayableSongs,
  getCachedPlayability,
  isShortSong,
} from '@/services/playback/playability';
import { addSignal, activeWorks, FM_FEEDBACK, FM_PROFILE_KEY, fmArtists, fmTags, listenPoints, playlistAffinity, readProfile, rememberWork, tasteScores, type FmProfile, type FmSession } from '@/services/playback/fmProfile';
import { useMusicLists } from '@/stores/musicLists';
import { fmWindowTier, mixFmSongs, POOL_LANES, type MixOptions } from '@/services/playback/fmMixer';
import { availableFmSources, externalFmRequests, fmSourceAvailable, isNonStandardFmVersion } from '@/services/playback/fmDiscovery';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import {
  prependSongsToPlaylistSnapshot,
  readPlaylistSnapshot,
  removeSongsFromPlaylistSnapshot,
  stampPlaylistSnapshotVersion,
} from '@/services/playback/playlistSnapshotCache';
import { useSettingsStore } from './settings';
import { useStatsStore } from './stats';
import { useVipHistoryStore } from './vipHistory';
import { NETEASE_ID, neteaseAccount, type PlaybackCheck } from '@/services/playback/neteaseUsage';
import { mergeFavorites, sameRecording } from '@/services/playback/neteaseFavorites';
import { useUiStore } from './ui';
import { useNetworkStore } from './network';
import { useAccountsStore } from './accounts';
import { useBlockedArtistsStore } from './blockedArtists';
import { isAndroidRuntime } from '@/platform/runtime';

const RECENT_KEY = 'player.recent.v1';
const QUEUE_KEY = 'player.queue.v1';
const MODE_PREF_KEY = 'player.preferredMode.v1';
type PreferredMode = Exclude<PlayMode, 'fm'>;

function isPreferredMode(mode: unknown): mode is PreferredMode {
  return mode === 'shuffle' || mode === 'sequence' || mode === 'repeat-one';
}
export const QUEUE_TARGET = 30;
const FM_CONFIG_KEY = 'player.fm.config.v1';
const HIDDEN_NCM_KEY = 'player.hiddenNeteaseLikes.v1';
const LOCAL_FAVORITES_KEY = 'local.favorites.v1';
const DISLIKED_KEY = 'player.dislikes.v1';
// 本机收藏参与偏好评分，并在 FM 中排除同一作品。
const FAVORITE_LEAD_KEY = 'player.favoriteLead.v1';
const GUEST_LIKES_KEY = 'player.guestLikes.v1';
// 保留旧存储键，升级后兼容原 hash 历史；现在记录整个 FM 的歌曲级推荐历史。
const FM_SIMILAR_SEEN_KEY = 'player.fm.similarSeen.v1';
const FM_SEEN_WORKS_KEY = 'player.fm.recommendedWorks.v1';

export function isLocalTrackSong(song?: Partial<Song> | null): boolean {
  if (!song) return false;
  if (isLocalAudioUri(song.resolvedUrl)) return true;
  if (song.localFilePath) return true;
  const rawHash = String(song.hash || '').trim().toLowerCase();
  const rawId = String(song.id || '').trim().toLowerCase();
  if (rawHash.startsWith('local_') || rawHash.startsWith('local:') || rawId.startsWith('local_') || rawId.startsWith('local:')) {
    return true;
  }
  return !rawHash && Boolean(song.resolvedUrl);
}

export function getLocalFavoriteKey(song?: Partial<Song> | null): string {
  if (!song) return '';
  const uri = String(song.resolvedUrl || '').trim();
  if (uri && isLocalAudioUri(uri)) return `uri:${uri}`;
  const path = String(song.localFilePath || '').trim();
  if (path) return `path:${path.toLowerCase()}`;
  const h = String(song.hash || '').trim().toLowerCase();
  if (h) return `hash:${h}`;
  const id = String(song.id || '').trim().toLowerCase();
  if (id) return `id:${id}`;
  return `meta:${String(song.artist || '').trim().toLowerCase()}::${String(song.title || '').trim().toLowerCase()}`;
}

/**
 * 判断两首歌是否指向同一首（优先按 hash，其次按 id）。
 * 用于「正在播放的歌曲被再次点击」时避免重新加载、从头重放。
 */
export function isSameSongRef(a?: Partial<Song> | null, b?: Partial<Song> | null): boolean {
  if (!a || !b) return false;
  const ah = String(a.hash || '').trim().toLowerCase();
  const bh = String(b.hash || '').trim().toLowerCase();
  if (ah && bh) return ah === bh;
  const ai = String(a.id || '').trim().toLowerCase();
  const bi = String(b.id || '').trim().toLowerCase();
  return Boolean(ai && bi && ai === bi);
}

export interface FmStationSelection {
  fmid: string;
  fmtype: number;
  name: string;
  coverUrl?: string;
}

export interface LastFmSongSummary {
  title: string;
  artist: string;
  coverUrl: string;
}

interface PersistedFmConfig {
  mode: PersonalFmMode;
  poolId: PersonalFmPoolId;
  station: FmStationSelection | null;
  lastSong?: LastFmSongSummary | null;
}

interface PersistedQueue {
  queue: Song[];
  currentIndex: number;
  playMode: PlayMode;
  positionMs: number;
  /** 当前队列所属来源（fm/daily/shortvideo/''），用于重启后恢复各卡片播放状态联动 */
  source?: string;
}

export function reorderQueueWithCurrentIndex<T>(
  items: readonly T[],
  currentIdx: number,
  fromIndex: number,
  toIndex: number,
): { queue: T[]; currentIndex: number } {
  const nextQueue = [...items];
  if (
    fromIndex < 0 ||
    fromIndex >= nextQueue.length ||
    toIndex < 0 ||
    toIndex >= nextQueue.length ||
    fromIndex === toIndex
  ) {
    return { queue: nextQueue, currentIndex: currentIdx };
  }
  const [moved] = nextQueue.splice(fromIndex, 1);
  nextQueue.splice(toIndex, 0, moved);
  let nextCurrent = currentIdx;
  if (currentIdx === fromIndex) {
    nextCurrent = toIndex;
  } else if (fromIndex < currentIdx && toIndex >= currentIdx) {
    nextCurrent = currentIdx - 1;
  } else if (fromIndex > currentIdx && toIndex <= currentIdx) {
    nextCurrent = currentIdx + 1;
  }
  return { queue: nextQueue, currentIndex: nextCurrent };
}

export function buildCenteredNativeCatalogWindow<T>(
  items: readonly T[],
  currentIdx: number,
  maxSize = 1200,
): { tracks: T[]; mappedIndex: number; startOffset: number } {
  const cap = Math.max(1, Math.floor(maxSize));
  if (items.length <= cap) {
    const safeIdx = currentIdx >= 0 && currentIdx < items.length ? currentIdx : items.length > 0 ? 0 : -1;
    return { tracks: [...items], mappedIndex: safeIdx, startOffset: 0 };
  }
  const clampedCur = currentIdx >= 0 && currentIdx < items.length ? currentIdx : 0;
  const backSpan = Math.floor(cap * 0.25);
  const maxStart = Math.max(0, items.length - cap);
  const startOffset = Math.max(0, Math.min(maxStart, clampedCur - backSpan));
  const tracks = items.slice(startOffset, startOffset + cap);
  return {
    tracks,
    mappedIndex: clampedCur - startOffset,
    startOffset,
  };
}

export const usePlayerStore = defineStore('player', () => {
  const blockedArtists = useBlockedArtistsStore();
  const queue = ref<Song[]>([]);
  const currentIndex = ref<number>(-1);
  let preferredMode: PreferredMode = 'shuffle';
  const playMode = ref<PlayMode>(preferredMode);

  function rememberPlayMode(mode: PreferredMode) {
    preferredMode = mode;
    return echoSystem.kvSetJson(MODE_PREF_KEY, mode);
  }
  // 当前队列来源标记（daily / shortvideo / new-songs / fm / ''），用于首页卡片等展示「播放中」状态。
  const queueSource = ref<string>('');
  const fmMode = ref<PersonalFmMode>('normal');
  const fmPoolId = ref<PersonalFmPoolId>(0);
  const fmStation = ref<FmStationSelection | null>(null);
  const lastFmSong = ref<LastFmSongSummary | null>(null);
  const activeFmMode = ref<PersonalFmMode | ''>('');
  const activeFmPoolId = ref<PersonalFmPoolId | -1>(-1);
  const activeFmStationId = ref<string>('');
  const isPlaying = ref(false);
  const isBuffering = ref(false);
  const isResolving = ref(false);
  const playAfterResolve = ref(false);
  const playbackRequested = computed(() => isResolving.value ? playAfterResolve.value : isPlaying.value);
  const isResolvingSlow = ref(false);
  const isBufferingSlow = ref(false);
  const playbackStalledReason = ref<'offline' | 'timeout' | 'unavailable' | 'error' | ''>('');
  const currentTimeMs = ref(0);
  const durationMs = ref(0);
  const audioEnergy = ref(0);
  const audioEnvelope = shallowRef<number[]>([]);
  const audioSpectrum = ref<number[]>(Array.from({ length: 16 }, () => 0));
  const playbackSpeed = ref<number>(1);
  const sourceTag = ref('');
  const availableQualities = ref<AudioQuality[]>([]);
  const activeStreamQuality = ref<AudioQuality | null>(null);
  const qualityCapReason = ref('');
  const activeSongEffectId = ref<SongEffectId>('off');
  const activeSongEffectLabel = ref<string>('');
  const songEffectSwitching = ref<boolean>(false);
  const songEffectSlow = ref<boolean>(false);
  const songEffectFallbackForCurrent = ref<boolean>(false);
  const palette = ref<CoverPalette>(DEFAULT_APPLE_PALETTE);

  const lyrics = ref<ParsedLyrics>({
    lines: [],
    hasWordTiming: false,
    hasTranslation: false,
    source: 'none',
  });
  const lyricsLoading = ref(false);
  const switchingLyrics = ref(false);
  let lyricRequest = 0;
  let lyricNeteaseId = '';

  const dislikedKeys = ref<Set<string>>(new Set());
  const recentPlays = ref<Song[]>([]);
  const visibleRecentPlays = computed(() => filterDislikedSongs(recentPlays.value));
  const localFavorites = ref<Song[]>([]);
  const localFavoriteKeys = computed<Set<string>>(() => {
    const out = new Set<string>();
    for (const s of localFavorites.value) {
      const k = getLocalFavoriteKey(s);
      if (k) out.add(k);
    }
    return out;
  });
  const favoriteHashes = ref<Set<string>>(new Set());
  // 本机收藏的云端歌曲。
  const guestFavoriteSongs = ref<Song[]>([]);
  // 最近进入 FM 队列的录音标识，与实际收听的作品历史分开存储。
  const fmHistory = new FmRecommendationHistory();
  // 私人 FM 推荐游标：上一响应 data.mark_list。服务端按游标推进推荐批次，
  // 不回传游标会反复返回同一批歌（表现为队列只有两首来回循环）。
  let fmMarkList = '';
  const guestFavoriteKeys = computed<Set<string>>(() => {
    const out = new Set<string>();
    for (const s of guestFavoriteSongs.value) {
      getFmSongKeys(s).forEach(key => out.add(key));
    }
    return out;
  });
  // 网络探测失败不应让已收藏的歌消失。本地文件按文件身份保留。
  const hiddenNetease = ref(new Set<string>());
  const neteaseLikes = computed(() => {
    const account = neteaseAccount.value;
    return account ? account.likes.filter(song => !hiddenNetease.value.has(account.uid + ':' + song.id)) : [];
  });
  const neteaseLikeIds = computed(() => new Set(neteaseLikes.value.map(s => s.id)));
  const favoriteMerge = computed(() => {
    const device = filterDislikedSongs([...filterFreshFmSongs(guestFavoriteSongs.value), ...localFavorites.value])
      .filter(song => !isShortSong(song));
    const remote = filterDislikedSongs(neteaseLikes.value).filter(song => !isShortSong(song));
    const songs = mergeFavorites(device, remote);
    const added = songs.length - device.length;
    return { songs, added, duplicates: remote.length - added };
  });
  const favoriteCandidates = computed(() => favoriteMerge.value.songs);
  const neteaseSummary = computed(() => {
    const account = neteaseAccount.value;
    if (!account) return null;
    const { added, duplicates } = favoriteMerge.value;
    const { state, checked, total } = account.progress || { state: 'checking', checked: 0, total: 0 };
    const other = Math.max(0, total - added - duplicates);
    return { state, checked, total, added, duplicates, other };
  });
  // Only the view order changes. Keep the playback queue, FM seeds and saved likes intact.
  const favoriteRanks = shallowRef(new Map<string, number>());
  const deviceFavoriteSongs = computed(() => {
    const ranks = favoriteRanks.value;
    return favoriteCandidates.value
      .map(song => ({ song, rank: ranks.get(getLocalFavoriteKey(song)) ?? -1 }))
      .sort((a, b) => a.rank - b.rank)
      .map(item => item.song);
  });
  // Also remember the visible lead if the user likes or unlikes a track before closing.
  watch(() => getLocalFavoriteKey(deviceFavoriteSongs.value[0]), lead => {
    if (lead) void echoSystem.kvSetJson(FAVORITE_LEAD_KEY, lead).catch(() => {});
  });

  function shuffleFavorites(previousLead = getLocalFavoriteKey(deviceFavoriteSongs.value[0])) {
    // Keep recently heard tracks available, but move them away from the
    // beginning when the user reshuffles Favorites or reopens the app.
    const songs = favoriteCandidates.value;
    const recent = new Set(recentPlays.value.slice(0, Math.floor(songs.length / 3)).map(shuffleKey));
    const later = new Set(songs.filter(song => recent.has(shuffleKey(song))).map(getLocalFavoriteKey));
    const keys = shuffleOrder(songs.map(getLocalFavoriteKey), previousLead)
      .sort((a, b) => Number(later.has(a)) - Number(later.has(b)));
    favoriteRanks.value = new Map(keys.map((key, i) => [key, i]));
  }

  const favoriteFileIds = ref<Map<string, number>>(new Map());
  const favoriteListId = ref<string>('');
  const favoriteGlobalId = ref<string>('');

  const pendingDislike = shallowRef<Song | null>(null);
  const isDisliking = computed(() => pendingDislike.value !== null);

  // Sleep timer & bedtime comfort state (wall-clock deadline + native Android service backup — zero drift in Doze/background)
  const sleepTimerMode = ref<SleepTimerMode>('off');
  const sleepRemainingSec = ref<number>(0);
  const sleepGuardActive = ref(false);
  let sleepDeadlineAtMs = 0;
  let sleepInterval: ReturnType<typeof setInterval> | null = null;
  let sleepVisibilityBound = false;

  // Real-time ITU-R BS.1770 loudness telemetry streamed from PureToneDspAudioProcessor / Rust DSP
  const loudnessTelemetry = ref<LoudnessStatsEvent>({
    measuredLufs: -11,
    targetLufs: -11,
    appliedGainDb: 0,
    integratedLufs: -70,
    levelingEnabled: false,
  });

  // Honest real-time Symphonia decoded audio stream specification (codec, sampleRate, bitDepth, bitrateKbps)
  const activeAudioSpec = ref<AudioStreamSpecEvent | null>(null);

  // High-frequency monotonic sub-millisecond interpolation anchor for 120Hz KRC karaoke
  const lastSampleTimeMs = ref(0);
  const lastSampleAt = ref(0);
  const monotonicNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  let trackSeq = 0;
  // 仅静默处理“不喜欢”触发的起播和重试，正常播放后恢复错误提示。
  let silentStartSeq = -1;
  let fmSwitchSeq = 0;
  let songEffectOpSeq = 0;
  let songEffectSlowTimer: ReturnType<typeof setTimeout> | null = null;
  let resolvingSlowTimer: ReturnType<typeof setTimeout> | null = null;
  let bufferingSlowTimer: ReturnType<typeof setTimeout> | null = null;
  let listenersBound = false;

  function clearSongEffectTimers() {
    if (songEffectSlowTimer !== null) {
      clearTimeout(songEffectSlowTimer);
      songEffectSlowTimer = null;
    }
  }

  function clearResolvingSlowTimer() {
    if (resolvingSlowTimer !== null) {
      clearTimeout(resolvingSlowTimer);
      resolvingSlowTimer = null;
    }
    isResolvingSlow.value = false;
  }

  function armResolvingSlowTimer(expectedSeq: number) {
    clearResolvingSlowTimer();
    resolvingSlowTimer = setTimeout(() => {
      resolvingSlowTimer = null;
      if (expectedSeq === trackSeq && isResolving.value) {
        isResolvingSlow.value = true;
      }
    }, 2500);
  }

  function clearBufferingSlowTimer() {
    if (bufferingSlowTimer !== null) {
      clearTimeout(bufferingSlowTimer);
      bufferingSlowTimer = null;
    }
    isBufferingSlow.value = false;
  }

  function armBufferingSlowTimer(expectedSeq: number) {
    clearBufferingSlowTimer();
    bufferingSlowTimer = setTimeout(() => {
      bufferingSlowTimer = null;
      if (expectedSeq === trackSeq && isBuffering.value && !isResolving.value) {
        isBufferingSlow.value = true;
      }
    }, 2500);
  }
  watch([isBufferingSlow, isResolvingSlow], ([buffering, resolving]) => {
    preparationPool().playbackSlow = buffering || resolving;
  });
  let notifPromptedThisSession = false;
  let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
  let upcomingPreloadSeq = 0;
  let preparedWindow: Song[] = [];
  let preparedFor: Song[] | undefined;
  let preparedMode: PlayMode | undefined;
  const preparedNext = shallowRef<Song>();
  const shufflePlayback = new ShufflePlayback();
  let shuffleNextIndexCache = -1;
  const shuffleNextIndexRef = ref(-1);
  function setShuffleNextIndex(idx: number) {
    if (idx < 0) preparedNext.value = undefined;
    shuffleNextIndexCache = idx;
    shuffleNextIndexRef.value = idx;
  }
  let lastLiveLyricSent = '';
  let lastDesktopLyricKey = '';
  let lastStatSampleAt = 0;
  let lastStatPositionMs = 0;
  let playStat = { seq: 0, counted: false, fallbackMs: 0 };

  function beginPlaybackStats(seq: number, recovery = false) {
    vipHistory.begin(seq, recovery);
    if (seq === playStat.seq) return;
    playStat = {
      seq,
      counted: recovery && playStat.counted,
      fallbackMs: recovery ? playStat.fallbackMs : 0,
    };
    lastStatSampleAt = 0;
    if (!recovery) listening = undefined;
  }

  function countPlayedSong(seq: number, playedMs = playStat.fallbackMs, songId?: string) {
    const song = currentSong.value;
    if (!song || (songId && song.id !== songId) || playStat.seq !== seq || playStat.counted) return;
    if (!Number.isFinite(playedMs) || playedMs < 3000) return;
    playStat.counted = true;
    statsStore.recordSongPlay(song);
    checkPlayingLyrics();
  }
  let activeTrackCacheKey = '';
  let activeTrackIsUnblocked = false;
  let activeSongEffectUrl = '';
  let lastOriginalSourceTag = '';
  const upcomingTrackMeta = new Map<
    number,
    {
      mediaId: string;
      song: Song;
      lyricNeteaseId?: string;
      sourceTag: string;
      quality: AudioQuality;
      availableQualities?: AudioQuality[];
      qualityCapReason?: string;
      effectId: SongEffectId;
      effectLabel: string;
      effectUrl: string;
      effectFallback: boolean;
    }
  >();
  let recoveryAttemptsForCurrentTrack = 0;
  let recoveryInFlight = false;
  let needsRecoveryResumeOnPlay = false;
  let pendingSeekTargetMs = -1;
  let pendingSeekGuardUntil = 0;
  let lastHandledEndedSeq = -1;
  let autoSkipStreak = 0;
  const MAX_AUTO_SKIP_STREAK = 5;
  let reconcileInFlight = false;
  let nativeCatalogSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let nativeCatalogOffset = 0;

  function toNativeCatalogIndex(fullIdx: number): number {
    if (fullIdx < 0) return -1;
    const rel = fullIdx - nativeCatalogOffset;
    return rel >= 0 ? rel : fullIdx;
  }

  function fromNativeCatalogIndex(nativeIdx: number): number {
    if (nativeIdx < 0) return -1;
    const full = nativeIdx + nativeCatalogOffset;
    return full >= 0 && full < queue.value.length ? full : -1;
  }

  const settingsStore = useSettingsStore();
  const statsStore = useStatsStore();
  const vipHistory = useVipHistoryStore();
  const accountsStore = useAccountsStore();
  const usesDeviceFavorites = computed(() =>
    isAndroidRuntime() || !accountsStore.isLoggedIn || accountsStore.sessionExpired,
  );

  const currentSong = computed<Song | null>(() => {
    if (currentIndex.value < 0 || currentIndex.value >= queue.value.length) return null;
    return queue.value[currentIndex.value] || null;
  });
  const currentUsesVip = computed(() => Boolean(currentSong.value && vipHistory.confirmedSong === currentSong.value &&
    activeSongEffectId.value === 'off'));

  // 同一帧的重复点击只处理一次。新歌显示后不必等音源解析完才能再点。
  watch(currentSong, (song) => {
    // Explicit requests take priority only until the track becomes current.
    if (song?.queuedByUser) delete song.queuedByUser;
    if (pendingDislike.value !== song) pendingDislike.value = null;
  });

  /** Exact next track that `next()` will advance to (honors Shuffle cache, Repeat-One, and Sequence). */
  const upcomingNextSong = computed<Song | null>(() => {
    const len = queue.value.length;
    if (len <= 1 || currentIndex.value < 0) return null;
    if (playMode.value === 'repeat-one') {
      return queue.value[currentIndex.value] || null;
    }
    if (preparedNext.value && queue.value.includes(preparedNext.value)) return preparedNext.value;
    if (isFmQueue() || queue.value[currentIndex.value + 1]?.queuedByUser) return queue.value[currentIndex.value + 1] || null;
    if (playMode.value === 'shuffle') {
      const cached = shuffleNextIndexRef.value;
      if (cached >= 0 && cached < len && cached !== currentIndex.value) {
        return queue.value[cached] || null;
      }
      // Deterministically pre-pick and cache the next shuffle track so swipe preview matches `next()` 100%!
      const nextIdx = pickUpcomingIndex();
      return nextIdx >= 0 ? queue.value[nextIdx] || null : null;
    }
    return queue.value[(currentIndex.value + 1) % len] || null;
  });

  const fmSummaryLabel = computed(() => {
    if (fmMode.value === 'radio') {
      return fmStation.value?.name || '风格电台';
    }
    if (fmMode.value === 'normal' && fmPoolId.value === 0) return '口味 · 风格 · 探索';
    const modeName =
      fmMode.value === 'small' ? '小众 Radio' : fmMode.value === 'peak' ? '速览 Radio' : '红心 Radio';
    const poolName = fmPoolId.value === 1 ? '风格' : fmPoolId.value === 2 ? '探索' : '口味';
    return `${modeName} · ${poolName}`;
  });

  async function persistFmConfig() {
    await echoSystem.kvSetJson(FM_CONFIG_KEY, {
      mode: fmMode.value,
      poolId: fmPoolId.value,
      station: fmStation.value,
      lastSong: lastFmSong.value,
    });
  }

  function recordLastFmSong(song: Song | null) {
    if (!song?.coverUrl) return;
    const prev = lastFmSong.value;
    if (prev && prev.coverUrl === song.coverUrl && prev.title === song.title && prev.artist === song.artist) {
      return;
    }
    lastFmSong.value = {
      title: song.title || '',
      artist: song.artist || '',
      coverUrl: song.coverUrl,
    };
    void persistFmConfig();
  }

  function setPersonalFmPreferences(partial: {
    mode?: PersonalFmMode;
    poolId?: PersonalFmPoolId;
    station?: PersistedFmConfig['station'];
  }) {
    if (partial.mode) fmMode.value = partial.mode;
    if (partial.poolId !== undefined) fmPoolId.value = partial.poolId;
    if (partial.station !== undefined) fmStation.value = partial.station;
    // 切换推荐源/模式时重置推荐游标，从新一轮推荐开始。
    fmMarkList = '';
    void persistFmConfig();
  }

  function isSongDisliked(song?: Partial<Song> | null): boolean {
    if (!song || !dislikedKeys.value.size) return false;
    return getFmSongKeys(song as Song).some(key => dislikedKeys.value.has(key)) ||
      dislikedKeys.value.has(getTrackKey({ hash: song.hash || '', id: song.id || '', title: song.title || '', artist: song.artist || '' }));
  }

  function filterDislikedSongs<T extends Partial<Song>>(list: T[]): T[] {
    if (!dislikedKeys.value.size) return list;
    return list.filter((song) => !isSongDisliked(song));
  }

  function filterRecommendedSongs<T extends Partial<Song>>(list: T[]): T[] {
    const songs = filterDislikedSongs(list);
    return blockedArtists.keys.size ? songs.filter(song => !blockedArtists.blocks(song)) : songs;
  }

  function isRecommendationSource(source: string) {
    return source === 'fm' || source === 'daily' || source === 'new-songs' ||
      source === 'similar' || source === 'shortvideo' || source.startsWith('rank:');
  }

  function isBlockedPick(song: Song, source: string) {
    return !song.queuedByUser && (song.autoRecommended ?? isRecommendationSource(source)) && blockedArtists.blocks(song);
  }

  // An automatic addition can later be chosen explicitly from history or a playlist.
  function resetRecommendationFlag(song: Song) {
    if (song.autoRecommended === undefined) return song;
    const { autoRecommended, ...item } = song;
    return item;
  }

  // Prepare a few candidates on Home without taking over audio or marking songs as played.
  type FmResponse = Awaited<ReturnType<typeof kugouApi.getPersonalFm>>;
  let primer: { expires: number; request: Promise<FmResponse> } | undefined;
  function warmPersonalFm() {
    if (isFmQueue() || feed || fmOpening.value || (primer && primer.expires > Date.now())) return;
    const warm = {
      expires: Date.now() + 120_000,
      request: withDeadline(kugouApi.getPersonalFm({
        mode: 'normal', songPoolId: 0, action: 'login', markList: '', remainSongcnt: 0,
      }), 4500),
    };
    primer = warm;
    void warm.request.then(({ songs }) => {
      if (primer !== warm || !songs.length) {
        if (primer === warm) primer = undefined;
        return;
      }
      return visitPlayableSongs(filterFmDiscoveries(songs).slice(0, 3),
        () => primer === warm && !isFmQueue(), () => {});
    }).catch(() => { if (primer === warm) primer = undefined; });
  }

  async function fetchFmBatch(
    action: 'login' | 'play',
    feed: FmFeed,
    active: () => boolean,
    publish: (song: Song, verified?: boolean) => void,
  ) {
    const ready = (song: Song) => publish(song, true);
    if (fmMode.value === 'radio' && fmStation.value?.fmid) {
      const list = await withDeadline(kugouApi.getFmStationSongs(fmStation.value.fmid, fmStation.value.fmtype || 2, 30), 4500);
      if (active()) await visitPlayableSongs(filterFmDiscoveries(list, feed), active, ready);
      return;
    }
    const cur = currentSong.value;
    const warm = action === 'login' && fmMode.value === 'normal' && fmPoolId.value === 0 &&
      primer && primer.expires > Date.now() ? primer.request : undefined;
    primer = undefined;
    const { songs, markList } = await (warm ?? withDeadline(kugouApi.getPersonalFm({
      mode: fmMode.value === 'small' || fmMode.value === 'peak' ? fmMode.value : 'normal',
      songPoolId: fmPoolId.value,
      action,
      hash: action !== 'login' ? cur?.hash : undefined,
      songid: action !== 'login' && cur?.mixSongId ? String(cur.mixSongId) : undefined,
      markList: fmMarkList,
      // Report the ready-to-play buffer (the feed issues another page only at <= 4).
      remainSongcnt: action === 'login' ? 0 : Math.min(4, Math.max(0, queue.value.length - currentIndex.value - 2)),
    }), 4500));
    if (!active()) return;
    if (markList) fmMarkList = markList;
    const batch = filterFmDiscoveries(songs.map((song): Song =>
      ({ ...song, fm: { lane: POOL_LANES[fmPoolId.value], source: 'kugou' } })), feed).slice(0, QUEUE_TARGET + 4);
    if (!batch.length) return;

    if (playMode.value === 'shuffle' && action === 'play') shuffleFmTail(batch, 0);
    // The first verified song can start immediately. Remaining candidates
    // still pass through the feed's bounded verification workers.
    if (feed.target) {
      filterUnplayableSongs(batch).forEach(song => publish(song));
      return;
    }
    if (mixedFm() && recentPlays.value.some(s => s.fm)) {
      const ranked = mixFmSongs(batch, fmContext([]), batch.length, fmMixOptions());
      batch.splice(0, batch.length, ...ranked);
    }
    const head = batch.splice(0, MAX_PREPARATIONS);
    let resumePaging!: () => void;
    const started = new Promise<void>(resolve => { resumePaging = resolve; });
    const probes = visitPlayableSongs(head, active, song => {
      const first = !feed.target;
      ready(song);
      if (first && feed.target) {
        filterUnplayableSongs(batch).forEach(song => publish(song));
        // Give the other fast startup probes priority over the next page.
        setTimeout(resumePaging, 180);
      }
    });
    await Promise.race([probes, started]);
    if (!feed.target && active()) await visitPlayableSongs(batch, active, ready);
  }

  const fmProfile = shallowRef(readProfile());
  const musicLists = useMusicLists();
  const playlistScores = computed(() => {
    const uid = neteaseAccount.value?.uid;
    if (!uid) return undefined;
    const samples = filterDislikedSongs(musicLists.neteaseSamples)
      .filter(s => !isShortSong(s) && !hiddenNetease.value.has(uid + ':' + s.id));
    return playlistAffinity(samples, favoriteCandidates.value);
  });
  const fmSession: FmSession = [];
  let fmQuickSkips: Song[] = [];
  let fmAvoid: MixOptions = {};
  let avoidRemaining = 0;
  let listening: { song: Song; seconds: number; credited: number; started: boolean } | undefined;
  let pendingIntent: { key: string; points: number } | undefined;
  let profileTimer: ReturnType<typeof setTimeout> | undefined;
  function saveProfile() {
    if (profileTimer) return;
    profileTimer = setTimeout(() => {
      profileTimer = undefined;
      void echoSystem.kvSetJson(FM_PROFILE_KEY, fmProfile.value).catch(() => {});
    }, 300);
  }
  function signal(song: Song, points: number) {
    addSignal(fmProfile.value, fmSession, song, points);
    saveProfile();
  }
  function fmMixOptions(): MixOptions {
    return {
      personalized: Boolean(neteaseAccount.value),
      scores: tasteScores(fmProfile.value, fmSession, favoriteCandidates.value, recentPlays.value, Date.now(), playlistScores.value),
      ...(avoidRemaining > 0 ? fmAvoid : {}),
    };
  }
  function sampleListening(seconds: number) {
    const song = currentSong.value;
    if (!song || isResolving.value || isBuffering.value) return;
    if (listening?.song !== song) listening = { song, seconds: 0, credited: 0, started: false };
    if (!listening.started) {
      listening.started = true;
      rememberWork(fmProfile.value, song);
      triggerRef(fmProfile);
      if (pendingIntent?.key === getTrackKey(song)) signal(song, pendingIntent.points);
      pendingIntent = undefined;
      if (isFmQueue() && avoidRemaining) avoidRemaining--;
      saveProfile();
    }
    listening.seconds += seconds;
    const points = listenPoints(listening.seconds, durationMs.value / 1000 || song.duration, false);
    if (points > listening.credited) {
      // Upgrade the 60% signal to 90%, never count both tiers in full.
      signal(song, points - listening.credited);
      listening.credited = points;
    }
    if (listening.seconds >= 15) fmQuickSkips = [];
  }
  function manualSkip() {
    const song = currentSong.value;
    if (!song || song !== listening?.song || !listening.started || isBuffering.value || isResolving.value) return;
    const points = listenPoints(listening.seconds, durationMs.value / 1000 || song.duration, true);
    listening = undefined;
    if (points >= 0) return;
    signal(song, points);
    if (!isFmQueue() || fmMode.value !== 'normal' || fmPoolId.value !== 0) return;
    fmQuickSkips = [...fmQuickSkips, song].slice(-3);
    if (fmQuickSkips.length < 3) return;
    const sameLane = song.fm?.lane && fmQuickSkips.every(s => s.fm?.lane === song.fm?.lane);
    const tags = fmQuickSkips.map(fmTags);
    const common = tags[0].filter(t => tags.every(group => group.includes(t)));
    if (!sameLane && !common.length) return;
    fmAvoid = { avoid: new Set(common), avoidLane: sameLane ? song.fm?.lane : undefined };
    avoidRemaining = 6;
    fmQuickSkips = [];
    const target = queue.value;
    const from = currentIndex.value + 1;
    const tail = target.slice(from);
    const readyReserve = filterFmDiscoveries(fmReserve).filter(song =>
      hasReadableStream(getCachedResolvedStream(song, settingsStore.quality)));
    const choices = [...tail.filter(s => !s.queuedByUser), ...readyReserve];
    const slots = tail.filter(s => !s.queuedByUser).length;
    const options = fmMixOptions();
    const selection: Song[] = [];
    const history = fmContext(target.slice(0, from));
    // Respect manually pinned rows when counting the preceding credits.
    for (const row of tail) {
      if (row.queuedByUser) { history.push(row); continue; }
      const pick = mixFmSongs(choices, history, 1, options)[0];
      if (!pick) return;
      choices.splice(choices.indexOf(pick), 1);
      history.push(pick);
      selection.push(pick);
    }
    if (selection.length !== slots) return;
    const keep = new Set(selection);
    let cursor = 0;
    for (let i = from; i < target.length; i++) {
      if (target[i].queuedByUser) continue;
      const pick = selection[cursor++];
      target[i] = pick;
      fmHistory.remember(pick);
    }
    fmReserve = fmReserve.filter(s => !keep.has(s));
    scheduleFmHistorySave();
    preparedWindow = [];
    preparedNext.value = undefined;
    upcomingPreloadSeq++;
    void persistQueue();
    syncNativeContextAndCatalog(true);
  }

  const cloudFavorites = shallowRef<Song[]>([]);
  const fmFavorites = computed(() => {
    const favorites = [...guestFavoriteSongs.value, ...localFavorites.value, ...neteaseLikes.value, ...cloudFavorites.value];
    return { recordings: new Set(favorites.flatMap(getFmSongKeys)), works: new Set(favorites.flatMap(fmWorkKeys)) };
  });
  const excludedFmWorks = computed(() => new Set([
    ...recentPlays.value.flatMap(fmWorkKeys),
    ...activeWorks(fmProfile.value).flatMap(x => x.keys),
    ...[...dislikedKeys.value].filter(k => k.startsWith('fmwork:')).map(k => k.slice(7)),
  ]));

  function isFmFavorite(song: Song) {
    return favoriteHashes.value.has(String(song.hash || '').trim().toLowerCase()) ||
      getFmSongKeys(song).some(key => fmFavorites.value.recordings.has(key));
  }

  // A favorite is only a last resort when every source ran out of new
  // suggestions. Keep the usual work and recording cooldowns as well.
  const FM_FAVORITE_GAP = 100;
  const favoriteGapReached = computed(() => recentPlays.value.length >= FM_FAVORITE_GAP &&
    !recentPlays.value.slice(0, FM_FAVORITE_GAP).some(isFmFavorite));

  function eligibleFmWork(song: Song, allowFavorite = false) {
    const keys = fmWorkKeys(song);
    if (keys.some(key => excludedFmWorks.value.has(key))) return false;
    if (isFmFavorite(song)) return allowFavorite && favoriteGapReached.value;
    return !keys.some(key => fmFavorites.value.works.has(key));
  }

  function mixedFm() {
    return fmMode.value === 'normal' && fmPoolId.value === 0;
  }

  // On a fresh station, carry recent FM credits across the session boundary.
  // Already queued/history rows take precedence and must not count twice.
  function fmContext(rows: Song[]) {
    if (rows.length >= 19) return rows.slice(-19);
    const seen = new Set(rows.map(s => getTrackKey(s)));
    const prior = recentPlays.value.filter(s => s.fm && !s.queuedByUser && !seen.has(getTrackKey(s)));
    return [...prior.slice(0, 19 - rows.length).reverse(), ...rows];
  }

  function standardFmSong(song: Song) {
    return !mixedFm() || !isNonStandardFmVersion(song.title);
  }

  function filterFmDiscoveries(list: Song[], batch?: FmFeed): Song[] {
    const blocked = [...queue.value, ...recentPlays.value];
    const eligible = filterRecommendedSongs(list).filter(song => standardFmSong(song) && !isShortSong(song) &&
      !sourceDeferred(song) && !fmHistory.has(song) && eligibleFmWork(song, Boolean(batch)));
    const fresh = filterFmVersions(filterFreshFmSongs(eligible, blocked), blocked);
    if (!batch) return fresh;
    return fresh.filter(song => {
      if (!isFmFavorite(song)) return true;
      // Do not race a known favorite against the first playable discovery.
      batch.spareFavorite ??= song;
      return false;
    });
  }

  function persistFmSimilarSeen() {
    void echoSystem.kvSetJson(FM_SIMILAR_SEEN_KEY, Array.from(fmHistory.recordings));
    void echoSystem.kvSetJson(FM_SEEN_WORKS_KEY, Array.from(fmHistory.works));
  }

  function isFmQueue() {
    return playMode.value === 'fm' || queueSource.value === 'fm';
  }

  function freshFmSongs(list: Song[], existing: Song[], restoring = false) {
    const blocked = [...existing, ...recentPlays.value];
    // A saved queue already owns its history entries. An incoming native
    // batch must pass the full history check before joining that queue.
    const eligible = filterRecommendedSongs(list).filter(song => standardFmSong(song) && !sourceDeferred(song) &&
      !isShortSong(song) && eligibleFmWork(song) && (restoring || !fmHistory.has(song)));
    return filterFmVersions(filterFreshFmSongs(eligible, blocked), blocked);
  }

  // Likes can arrive after queue restoration or after native staging.
  // Keep current playback and explicit choices, then refill with discoveries.
  watch([fmFavorites, favoriteHashes], () => {
    if (!isFmQueue() || !currentSong.value) return;
    const target = queue.value;
    const kept = target.filter((song, i) => i <= currentIndex.value || song.queuedByUser ||
      (!isFmFavorite(song) && !fmWorkKeys(song).some(k => fmFavorites.value.works.has(k))));
    if (kept.length !== target.length) {
      target.splice(0, target.length, ...kept);
      queueEdited(true);
    } else syncNativeContextAndCatalog();
  });

  // All callers waiting at the end of the queue share the same probes. Wake
  // them as soon as one usable song is published, not after the entire batch.
  function createFmFeed(target: Song[] | null) {
    cancelFmRefill();
    const session = fmSwitchSeq;
    const initialLength = target?.length ?? 0;
    const waiters = new Set<() => void>();
    let done = false;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    // Bound startup independently from filling the tail. A slow first page
    // must not consume the whole background budget.
    let deadline = setTimeout(finish, target ? 45_000 : 10_000);
    fmFilling.value = true;
    function finish() {
      if (done) return;
      clearTimeout(deadline);
      clearTimeout(releaseTimer);
      done = true;
      if (session === fmSwitchSeq) {
        fmFilling.value = false;
        // Also runs on the hard deadline, even if a provider never settles.
        if (target && target === queue.value && needsFmRefill.value) {
          emptyFmRounds = target.length > initialLength ? 0 : Math.min(5, emptyFmRounds + 1);
          scheduleFmRefill(Math.min(30_000, 1000 * 2 ** emptyFmRounds));
        }
      }
      notify();
    }
    function notify() {
      for (const resolve of waiters) resolve();
      waiters.clear();
    }
    return {
      get target() { return target; },
      spareFavorite: undefined as Song | undefined,
      reconsider: undefined as (() => void) | undefined,
      // A page or another intro probe may stall. Do not reset the grace period
      // on successive results, and never release a song into a replaced feed.
      armRelease(release: () => void) {
        if (done || releaseTimer !== undefined) return;
        releaseTimer = setTimeout(() => {
          releaseTimer = undefined;
          if (this.active()) release();
        }, 350);
      },
      active() {
        return !done && session === fmSwitchSeq &&
          (!this.target || (this.target === queue.value && isFmQueue()));
      },
      nextReady() {
        if (done) return Promise.resolve();
        return new Promise<void>(resolve => {
          // Manual skips never wait for the full background deadline.
          const ready = () => { clearTimeout(timer); waiters.delete(ready); resolve(); };
          const timer = setTimeout(ready, 10_000);
          waiters.add(ready);
        });
      },
      attach(queue: Song[]) {
        target = queue;
        clearTimeout(deadline);
        deadline = setTimeout(finish, 45_000);
      },
      notify,
      finish,
    };
  }

  type FmFeed = ReturnType<typeof createFmFeed>;
  let feed: FmFeed | null = null;
  const fmFilling = ref(false);
  const restoringPlayer = ref(false);
  const networkStore = useNetworkStore();
  const fmDepth = computed(() => queue.value.length - currentIndex.value - 1);
  const needsFmRefill = computed(() => isFmQueue() && !!currentSong.value &&
    !restoringPlayer.value && networkStore.isOnline && playMode.value !== 'repeat-one' &&
    fmDepth.value < QUEUE_TARGET);
  let fmRefillTimer: ReturnType<typeof setTimeout> | undefined;
  let emptyFmRounds = 0;

  function cancelFmRefill() {
    clearTimeout(fmRefillTimer);
    fmRefillTimer = undefined;
  }

  function scheduleFmRefill(delay = 100) {
    if (!needsFmRefill.value || feed?.active()) return;
    cancelFmRefill();
    const owner = queue.value;
    const session = fmSwitchSeq;
    fmRefillTimer = setTimeout(() => {
      fmRefillTimer = undefined;
      if (owner === queue.value && session === fmSwitchSeq && needsFmRefill.value) void refillFmQueue();
    }, delay);
  }

  // Track the unplayed tail independently of the visible list and the native
  // staging window. A splice from a failed prefetch counts immediately, even
  // while other prefetch workers are still running.
  watch([queue, fmDepth, needsFmRefill], ([owner, depth, needed], [prior, previous, wasNeeded]) => {
    if (feed?.target && (feed.target !== owner || !isFmQueue() || !networkStore.isOnline)) stopFmFeed();
    if (!needed) {
      cancelFmRefill();
      emptyFmRounds = 0;
    } else if (!wasNeeded || prior !== owner || depth < previous) {
      emptyFmRounds = 0;
      scheduleFmRefill();
    }
  });

  function stopFmFeed() {
    cancelFmRefill();
    emptyFmRounds = 0;
    if (!feed) return;
    fmSwitchSeq++;
    feed.finish();
    feed = null;
    fmFilling.value = false;
  }
  onScopeDispose(stopFmFeed);

  function refillFmQueue() {
    if (!isFmQueue() || !networkStore.isOnline || !currentSong.value) return Promise.resolve();
    if (feed?.active()) {
      feed.reconsider?.();
      if (!feed.target || currentIndex.value + 1 < queue.value.length) return Promise.resolve();
      return feed.nextReady();
    }
    const batch = createFmFeed(queue.value);
    feed = batch;
    const ready = batch.nextReady();
    void fetchFmBatchResilient(batch);
    return ready;
  }

  // Only the default personal station mixes pools. An explicitly selected station
  // retains its own catalogue, cursor and order.
  let fmReserve: Song[] = [];
  let fmRound = Math.floor(Math.random() * 600);
  const extraCursors = new Map<PersonalFmPoolId, string>();

  function appendReadyFmSong(target: Song[], song: Song) {
    target.push(song);
    if (trackSeq > 0 && target.length - currentIndex.value - 1 <= PRELOAD_SIZE && !isResolving.value) {
      scheduleNextTrackPrefetch(trackSeq, 100);
    }
    syncNativeContextAndCatalog();
    void persistQueue();
  }

  // Old queue snapshots contain suggestions with no proof of a working URL.
  // Leave a live Android session alone. On cold start only restore the playhead,
  // past tracks and explicit requests synchronously.
  function verifyRestoredFmTail() {
    if (trackSeq > 0 || !isFmQueue() || !useNetworkStore().isOnline || !currentSong.value) return;
    const target = queue.value;
    const from = currentIndex.value + 1;
    const tail = target.slice(from);
    const candidates = tail.filter(s => !s.queuedByUser);
    if (!candidates.length) return;
    target.splice(from, tail.length, ...tail.filter(s => s.queuedByUser));
    const session = fmSwitchSeq;
    const active = () => target === queue.value && session === fmSwitchSeq && isFmQueue() &&
      target.length - currentIndex.value - 1 < QUEUE_TARGET;
    const verified: Song[] = [];
    function publishRestored(exhausted: boolean) {
      while (active() && verified.length) {
        const depth = target.length - currentIndex.value - 1;
        const pick = mixedFm() ? mixFmSongs(verified, fmContext(target), 1, {
          ...fmMixOptions(), maxTier: exhausted && depth === 0 ? 4 : 0,
        })[0] : verified[0];
        if (!pick) return;
        verified.splice(verified.indexOf(pick), 1);
        if (!freshFmSongs([pick], target, true).length) continue;
        appendReadyFmSong(target, pick);
      }
    }
    void visitPlayableSongs(candidates, active, song => {
      if (!freshFmSongs([song], target, true).length) return;
      verified.push(song);
      publishRestored(false);
    }).finally(() => {
      publishRestored(true);
      if (active()) void persistQueue();
    });
  }

  async function fetchFmBatchResilient(batch: FmFeed, start?: (song: Song) => void) {
    const mixed = mixedFm();
    const free = () => batch.target ? QUEUE_TARGET - (batch.target.length - currentIndex.value - 1) : QUEUE_TARGET + 1;
    const active = () => batch.active() && free() > 0;
    const works = new Set<string>();
    const backlog: Song[] = [];
    const verifiedPool: Song[] = [];
    const overflow: Song[] = [];
    const pending = new Set<string>();
    const needsFallback = () => !works.size && !verifiedPool.length && (!batch.target || currentIndex.value + 1 >= batch.target.length);
    const emit = (song: Song) => {
      const fallback = song === batch.spareFavorite && needsFallback();
      if (!active() || sourceDeferred(song) || blockedArtists.blocks(song) || isSongDisliked(song) ||
          !eligibleFmWork(song, fallback) || fmHistory.has(song) || (batch.target && isInQueue(song))) return false;
      const aliases = fmWorkKeys(song);
      if (aliases.some(key => works.has(key))) return false;
      aliases.forEach(key => works.add(key));
      if (!batch.target && start) {
        start(song);
        batch.attach(queue.value);
      } else if (batch.target) {
        appendReadyFmSong(batch.target, song);
      } else return false;
      fmHistory.remember(song);
      scheduleFmHistorySave();
      batch.notify();
      return true;
    };
    // Score against the real tail. Hold excess titles privately, even after
    // a page ends. A shortage may unlock a single successor, never a whole page.
    const drainVerified = (mode: 'normal' | 'urgent' | 'exhausted' = 'normal') => {
      if (!batch.target || !mixed || !active()) return;
      while (active() && verifiedPool.length) {
        const eligible = verifiedPool.filter(song => !sourceDeferred(song) &&
          !blockedArtists.blocks(song) && !isSongDisliked(song) && eligibleFmWork(song) &&
          !fmHistory.has(song) && !isInQueue(song) && !fmWorkKeys(song).some(key => works.has(key)));
        verifiedPool.splice(0, verifiedPool.length, ...eligible);
        if (!eligible.length) return;
        const depth = batch.target.length - currentIndex.value - 1;
        let maxTier = 0;
        if (depth === 0 && mode !== 'normal') maxTier = 4;
        else if (mode === 'exhausted' && depth < 6) maxTier = 3;
        else if (mode === 'exhausted' && depth < 9) maxTier = 1;
        const picked = mixFmSongs(eligible, fmContext(batch.target), 1, { ...fmMixOptions(), maxTier })[0];
        if (!picked) {
          if (depth === 0 && mode === 'normal') batch.armRelease(() => drainVerified('urgent'));
          return;
        }
        verifiedPool.splice(verifiedPool.indexOf(picked), 1);
        emit(picked);
      }
    };
    batch.reconsider = () => drainVerified(fmWaitingNext.value ? 'urgent' : 'normal');
    const publish = (song: Song) => {
      const fallback = song === batch.spareFavorite && needsFallback();
      if (!active() || sourceDeferred(song) || blockedArtists.blocks(song) || isSongDisliked(song) ||
          !eligibleFmWork(song, fallback) || fmHistory.has(song) || (batch.target && isInQueue(song))) return;
      const aliases = fmWorkKeys(song);
      if (aliases.some(key => works.has(key))) return;
      if (!batch.target || !mixed || fallback) {
        emit(song);
        return;
      }
      if (!verifiedPool.some(s => getTrackKey(s) === getTrackKey(song))) verifiedPool.push(song);
      drainVerified(fmWaitingNext.value ? 'urgent' : 'normal');
    };
    // Mixed pages, the remainder of the login page and the reserve used to
    // bypass URL resolution. Keep selected candidates private until a real
    // audio read succeeds. A slow worker does not hold up the next result.
    const waiting: Song[] = [];
    const selected = new Set<Song>();
    const workers = new Set<Promise<void>>();
    function verify(picks: Song[]) {
      for (const song of picks) {
        if (selected.has(song) || selected.size >= free()) continue;
        selected.add(song);
        waiting.push(song);
      }
      const worker = async () => {
        while (active() && waiting.length) {
          const song = waiting.shift()!;
          try {
            await visitPlayableSongs([song], active, publish);
          } finally {
            selected.delete(song);
            if (verifiedPool.length && !waiting.length && !selected.size) batch.reconsider?.();
          }
        }
      };
      while (workers.size < MAX_PREPARATIONS && active() && waiting.length) {
        const task = worker().finally(() => {
          workers.delete(task);
          if (waiting.length && active()) verify([]);
        });
        workers.add(task);
      }
    }
    async function drain() {
      while (workers.size && active()) await Promise.allSettled([...workers]);
    }
    const offer = (song: Song, checked = false) => {
      if (!active() || blockedArtists.blocks(song)) return;
      if (!batch.target || !mixed) return checked ? publish(song) : verify([song]);
      const id = getTrackKey(song);
      if (pending.has(id)) return;
      pending.add(id);
      if (checked) return publish(song);
      backlog.push(song);
      // Keep a skip available even when a second provider is slow.
      if (free() === QUEUE_TARGET && !selected.size && backlog.length === 1 && (fmWaitingNext.value ||
          song.artist !== currentSong.value?.artist || !start)) flush(1);
    };
    function flush(limit = free()) {
      const slots = Math.min(limit, free() - selected.size);
      if (slots <= 0 || !active() || !batch.target || !backlog.length) return;
      const playable = filterUnplayableSongs(filterFmDiscoveries(backlog));
      // Do not spend all six decoders on a singer whose tracks are already
      // waiting for a gap. Give later pages room to contribute other artists.
      const held = new Map<string, number>();
      for (const song of verifiedPool) {
        for (const name of fmArtists(song)) held.set(name, (held.get(name) || 0) + 1);
      }
      const candidates = playable.filter(song => {
        if (!fmArtists(song).some(name => (held.get(name) || 0) >= 3)) return true;
        if (overflow.length < 100) overflow.push(song);
        return false;
      });
      const picks = mixFmSongs(candidates, fmContext([...batch.target, ...selected]), slots, fmMixOptions());
      verify(picks);
      const picked = new Set(picks);
      backlog.splice(0, backlog.length, ...candidates.filter(s => !picked.has(s)));
    }
    const ready = (song: Song) => offer(song, true);
    const extraPage = async (pool: 1 | 2) => {
      const markList = extraCursors.get(pool);
      const result = await withDeadline(kugouApi.getPersonalFm({
        mode: 'normal', songPoolId: pool, action: markList === undefined ? 'login' : 'play',
        markList: markList || '', remainSongcnt: 0,
        hash: markList === undefined ? undefined : currentSong.value?.hash,
      }), 4000);
      if (!active()) return;
      extraCursors.set(pool, result.markList || markList || '');
      const songs = filterUnplayableSongs(filterFmDiscoveries(result.songs.map((s): Song =>
        ({ ...s, fm: { lane: POOL_LANES[pool], source: 'kugou' } })), batch));
      if (!batch.target) await visitPlayableSongs(songs.slice(0, 6), active, ready);
      else songs.slice(0, 26).forEach(song => offer(song));
    };
    let early: ReturnType<typeof setTimeout> | undefined;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    try {
      if (batch.target && mixed) {
        filterFmDiscoveries(fmReserve.filter(s => fmSourceAvailable(s.fm?.source))).forEach(song => offer(song));
        fmReserve = [];
        // A single advance usually needs just one verified reserve track.
        // Try that before requesting another page from every provider.
        if (backlog.length >= free()) {
          flush();
          await drain();
        }
      }
      if (start) {
        try { await fetchFmBatch('login', batch, active, offer); } catch { /* try another pool */ }
        if (!active()) return;
      }
      let stagnant = 0;
      for (let page = 0; page < 10 && active() && stagnant < 2; page++) {
        const size = pending.size + works.size;
        const jobs: Promise<unknown>[] = [];
        if (!mixed || backlog.length < free() * 2) jobs.push(fetchFmBatch('play', batch, active, offer));
        if (mixed && page < 4) {
          // After the initial three pools, allow one primary page to
          // fill a small shortfall before fetching another pair of pools.
          if (page === 0 || !backlog.length || (page > 1 && backlog.length < free())) {
            jobs.push(extraPage(1), extraPage(2));
          }
          if (page === 0 && backlog.length < 50) {
            const seeds = [...(batch.target || []).slice(-8), ...backlog].filter(s => s.fm?.source === 'kugou' && !blockedArtists.blocks(s));
            jobs.push(...externalFmRequests(fmRound++, seeds, fmMixOptions().scores!, songs => {
              if (!active()) return;
              const group = filterUnplayableSongs(filterFmDiscoveries(songs, batch));
              shuffleFmTail(group, 0);
              if (!batch.target) return visitPlayableSongs(group.slice(0, 4), active, ready);
              group.slice(0, 16).forEach(song => offer(song));
            }));
          }
          // Do not wait for a missing provider before extending the ready window.
          early = setTimeout(() => flush(Math.max(0, free() - (QUEUE_TARGET - PRELOAD_SIZE))), 95);
          fallback = setTimeout(() => flush(), availableFmSources().length ? 2400 : 780);
        }
        await Promise.allSettled(jobs);
        clearTimeout(early);
        clearTimeout(fallback);
        if (!active()) break;
        if (pending.size + works.size === size) stagnant++;
        else stagnant = 0;
        if (mixed && (backlog.length >= free() || page > 0 || !jobs.length)) flush();
        else if (mixed) flush(Math.max(0, free() - (QUEUE_TARGET - PRELOAD_SIZE)));
        await drain();
        if (mixed) drainVerified();
      }
      while (active() && backlog.length && batch.target) {
        const before = backlog.length;
        flush();
        await drain();
        if (mixed) drainVerified();
        if (backlog.length >= before) break;
      }
      await drain();
      if (mixed) drainVerified('exhausted');
      if (active() && needsFallback() && batch.spareFavorite) {
        await visitPlayableSongs(filterUnplayableSongs([batch.spareFavorite]), active, publish);
      }
    } finally {
      clearTimeout(early);
      clearTimeout(fallback);
      if (mixed && batch.active() && batch.target) {
        fmReserve = [...verifiedPool, ...backlog, ...overflow].slice(0, 100);
      }
      batch.finish();
      if (feed === batch) feed = null;
    }
  }

  let fmHistoryTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleFmHistorySave() {
    if (fmHistoryTimer) return;
    fmHistoryTimer = setTimeout(() => {
      fmHistoryTimer = undefined;
      persistFmSimilarSeen();
    }, 300);
  }

  function shuffleFmTail(songs: Song[], start: number) {
    for (let i = songs.length - 1; i > start; i--) {
      const j = start + Math.floor(Math.random() * (i - start + 1));
      [songs[i], songs[j]] = [songs[j], songs[i]];
    }
  }

  function songToNativeCatalogTrack(song: Song): NativeCatalogTrackPayload {
    return {
      id: song.id,
      hash: song.hash || '',
      hash320: song.hash320 || '',
      hashFlac: song.hashFlac || '',
      hashHigh: song.hashHigh || '',
      title: song.title || '未知歌曲',
      artist: song.artist || '未知歌手',
      album: song.album || '',
      coverUrl: song.coverUrl || '',
      durationMs: Math.max(0, Math.round((song.duration || 0) * 1000)),
      albumId: song.albumId || '',
      mixSongId: song.mixSongId || 0,
      resolvedUrl: song.resolvedUrl || '',
      originalTitle: song.originalTitle,
      fmLane: song.fm?.lane,
      queuedByUser: song.queuedByUser,
      ...(song.fm ? fmNativeStream(song, settingsStore.quality, settingsStore.audioSourcePriority) : {}),
    };
  }

  function nativeCatalogTrackToSong(raw: NativeCatalogTrackPayload): Song {
    const cleaned = cleanSongTitleAndArtist(raw.title || '未知歌曲', raw.artist || '未知歌手');
    return {
      id: raw.id || raw.hash,
      originalTitle: raw.originalTitle,
      fm: { source: 'kugou', lane: raw.fmLane === 'style' || raw.fmLane === 'explore' ? raw.fmLane : 'taste' },
      hash: raw.hash || '',
      hash320: raw.hash320 || undefined,
      hashFlac: raw.hashFlac || undefined,
      hashHigh: raw.hashHigh || undefined,
      title: cleaned.title,
      artist: cleaned.artist,
      artists: raw.artists,
      album: raw.album || '',
      coverUrl: raw.coverUrl || '',
      duration: Math.max(0, Math.round((raw.durationMs || 0) / 1000)),
      albumId: raw.albumId || undefined,
      mixSongId: raw.mixSongId || undefined,
    };
  }

  let cachedLocalTracksForCar: Song[] = [];

  function syncCarBrowseCollections(favoritesOverride?: Song[], localOverride?: Song[]) {
    if (Array.isArray(favoritesOverride)) {
      cloudFavorites.value = favoritesOverride.slice();
    }
    if (Array.isArray(localOverride)) {
      cachedLocalTracksForCar = localOverride.slice(0, 260);
    }
    const mergedFavs: Song[] = [];
    const seen = new Set<string>();
    const cloudSongs = usesDeviceFavorites.value ? [] : cloudFavorites.value.slice(0, 260);
    for (const s of [...deviceFavoriteSongs.value, ...cloudSongs]) {
      if (isShortSong(s) || isSongDisliked(s)) continue;
      const key = (s.hash || s.id || `${s.title}|${s.artist}`).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      mergedFavs.push(s);
      if (mergedFavs.length >= 260) break;
    }
    const favPayload = mergedFavs.map(songToNativeCatalogTrack);
    const localPayload = filterDislikedSongs(cachedLocalTracksForCar).filter(song => !isShortSong(song)).map(songToNativeCatalogTrack);
    void echoPlayer.syncCarBrowseCollections?.(favPayload, localPayload);
  }

  function syncNativeContextAndCatalog(immediate = false) {
    const pushNow = () => {
      nativeCatalogSyncTimer = null;
      const sess = getActiveKugouSessionSnapshot();
      const activeAcc = accountsStore.activeAccount;
      const effectiveFmMode = activeFmMode.value || fmMode.value;
      const effectiveFmPoolId = activeFmPoolId.value >= 0 ? activeFmPoolId.value : fmPoolId.value;
      const effectiveFmStationId =
        effectiveFmMode === 'radio' ? activeFmStationId.value || fmStation.value?.fmid || '' : fmStation.value?.fmid || '';
      void echoPlayer.syncNativePlaybackContext({
        dfid: sess.dfid,
        mid: sess.mid,
        userid: sess.userid || activeAcc?.userid || '',
        token: sess.token || activeAcc?.token || '',
        vipToken: sess.vipToken || activeAcc?.vipToken || '',
        vipType: activeAcc?.vipType || 0,
        quality: settingsStore.quality,
        fmMode: effectiveFmMode,
        fmPoolId: effectiveFmPoolId,
        fmStationId: effectiveFmStationId,
        fmStationType: fmStation.value?.fmtype || 2,
      });
      const win = buildCenteredNativeCatalogWindow(queue.value, currentIndex.value, 1200);
      nativeCatalogOffset = win.startOffset;
      const catalog = win.tracks.map(songToNativeCatalogTrack);
      const exclusions = isFmQueue() ? [
        ...excludedFmWorks.value,
        ...fmFavorites.value.works,
        ...blockedArtists.keys,
        ...fmHistory.works,
        ...[...dislikedKeys.value, ...fmHistory.recordings, ...fmFavorites.value.recordings].map(k => 'record:' + k),
      ] : undefined;
      void echoPlayer.syncFullQueueCatalog(catalog, win.mappedIndex, exclusions);
    };
    if (nativeCatalogSyncTimer !== null) {
      clearTimeout(nativeCatalogSyncTimer);
      nativeCatalogSyncTimer = null;
    }
    if (immediate) {
      pushNow();
    } else {
      nativeCatalogSyncTimer = setTimeout(pushNow, 150);
    }
  }

  async function reconcileNativeStateFromService(forcePrefetch = false) {
    if (reconcileInFlight) return;
    reconcileInFlight = true;
    try {
      const snap = await echoPlayer.getState().catch(() => null);
      if (!snap || snap.trackSeq <= 0 || snap.trackSeq < trackSeq) return;

      if (snap.hasNativeAppendedFmTracks) {
        const owner = queue.value;
        const appended = await echoPlayer.drainNativeAppendedFmTracks();
        if (snap.trackSeq < trackSeq || owner !== queue.value) return;
        if (appended.length > 0 && isFmQueue()) {
          const freshSongs = freshFmSongs(appended.map(nativeCatalogTrackToSong), queue.value);
          if (freshSongs.length > 0) {
            queue.value.push(...freshSongs);
            freshSongs.forEach(song => fmHistory.remember(song));
            persistFmSimilarSeen();
            void persistQueue();
          }
          if (freshSongs.length < appended.length) syncNativeContextAndCatalog(true);
        }
      }

      if (snap.trackSeq > trackSeq) {
        trackSeq = snap.trackSeq;
        beginPlaybackStats(trackSeq, snap.isRecovery && snap.currentSongId === currentSong.value?.id);
        let matchedIdx = -1;
        if (snap.currentSongId) {
          matchedIdx = queue.value.findIndex((s) => s.id === snap.currentSongId);
        }
        if (
          matchedIdx < 0 &&
          typeof snap.currentQueueIndex === 'number' &&
          snap.currentQueueIndex >= 0
        ) {
          matchedIdx = fromNativeCatalogIndex(snap.currentQueueIndex);
        }
        if (matchedIdx >= 0 && matchedIdx !== currentIndex.value) {
          currentIndex.value = matchedIdx;
        }
        isPlaying.value = snap.isPlaying;
        isBuffering.value = snap.isBuffering;
        currentTimeMs.value = snap.currentTimeMs;
        if (snap.durationMs > 0) durationMs.value = snap.durationMs;
        lastSampleTimeMs.value = snap.currentTimeMs;
        lastSampleAt.value = monotonicNow();
        recoveryAttemptsForCurrentTrack = 0;
        needsRecoveryResumeOnPlay = false;
        playbackStalledReason.value = '';
        autoSkipStreak = 0;

        const song = currentSong.value;
        if (song) {
          if (!snap.durationMs) durationMs.value = (song.duration || 0) * 1000;
          void refreshCoverPalette(song.coverUrl);
          void loadLyrics(song);
          pushRecent(song);
          countPlayedSong(trackSeq, snap.playedMs, snap.currentSongId);
          void persistQueue();
          void echoPlayer.setFavoriteState(isCurrentFavorite.value);
        }
        syncNativeContextAndCatalog(true);
        if (snap.isPlaying) {
          scheduleNextTrackPrefetch(trackSeq, 0);
        }
        return;
      }

      countPlayedSong(trackSeq, snap.playedMs, snap.currentSongId);
      isPlaying.value = snap.isPlaying;
      isBuffering.value = snap.isBuffering;
      if (snap.currentTimeMs > 0) {
        currentTimeMs.value = snap.currentTimeMs;
        lastSampleTimeMs.value = snap.currentTimeMs;
        lastSampleAt.value = monotonicNow();
      }
      if (snap.durationMs > 0) durationMs.value = snap.durationMs;
      if (forcePrefetch && snap.isPlaying && currentSong.value && trackSeq > 0) {
        scheduleNextTrackPrefetch(trackSeq, 0);
      }
    } finally {
      reconcileInFlight = false;
    }
  }

  function isSongFavorite(song?: Partial<Song> | null): boolean {
    if (!song) return false;
    if (song.id && neteaseLikeIds.value.has(song.id)) return true;
    if (song.sourcePluginId === NETEASE_ID && song.id) {
      return guestFavoriteSongs.value.some(item => sameRecording(song as Song, item));
    }
    if (isLocalTrackSong(song)) {
      const lk = getLocalFavoriteKey(song);
      return Boolean(lk && localFavoriteKeys.value.has(lk));
    }
    const h = song.hash?.toLowerCase();
    if (getFmSongKeys(song as Song).some(key => guestFavoriteKeys.value.has(key))) return true;
    return Boolean(!usesDeviceFavorites.value && h && favoriteHashes.value.has(h));
  }

  const isCurrentFavorite = computed(() => isSongFavorite(currentSong.value));

  const sleepTimerBadge = computed(() => {
    if (sleepTimerMode.value === 'off') return '';
    if (sleepTimerMode.value === 'track') return '本曲后停';
    const sec = Math.max(0, sleepRemainingSec.value);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  });

  function applyPaletteToCss(p: CoverPalette) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const mode = settingsStore.accentMode;
    let lightHex = p.accentLight;
    let darkHex = p.accentDark;
    if (mode === 'classic-red') {
      lightHex = '#fa2d48';
      darkHex = '#ff4d6d';
    } else if (mode === 'apple-red') {
      lightHex = DEFAULT_APPLE_PALETTE.accentLight;
      darkHex = DEFAULT_APPLE_PALETTE.accentDark;
    }
    root.style.setProperty('--accent-light', lightHex);
    root.style.setProperty('--accent-dark', darkHex);
    root.style.setProperty('--accent-fg-light', resolveAccentForeground(lightHex));
    root.style.setProperty('--accent-fg-dark', resolveAccentForeground(darkHex));
    root.style.setProperty('--fluid-1', p.fluidColors[0]);
    root.style.setProperty('--fluid-2', p.fluidColors[1]);
    root.style.setProperty('--fluid-3', p.fluidColors[2]);
    root.style.setProperty('--fluid-4', p.fluidColors[3]);
  }

  // Shared Chorus / Climax range for both Desktop & Mobile scrubbers
  const climaxRange = ref<SongClimaxRange | null>(null);
  let climaxSeq = 0;
  let climaxRetryTimer: ReturnType<typeof setTimeout> | null = null;

  function clearClimaxTimer() {
    if (climaxRetryTimer) {
      clearTimeout(climaxRetryTimer);
      climaxRetryTimer = null;
    }
  }

  async function tryAcousticClimaxFallback(seq: number): Promise<boolean> {
    if (typeof echoPlayer?.getTrackAcousticProfile !== 'function') return false;
    const profile = await echoPlayer.getTrackAcousticProfile().catch(() => null);
    if (seq !== climaxSeq) return true;
    if (
      profile?.found &&
      Number.isFinite(profile.climaxStartMs) &&
      Number.isFinite(profile.climaxEndMs) &&
      Number(profile.climaxEndMs) > Number(profile.climaxStartMs) + 5000
    ) {
      climaxRange.value = {
        startMs: Number(profile.climaxStartMs),
        endMs: Number(profile.climaxEndMs),
      };
      return true;
    }
    return false;
  }

  function estimateChorusRangeFromLyrics(
    lines: Array<{ startMs: number; text: string }>,
    durMs: number,
  ): SongClimaxRange | null {
    const safeDur = Math.max(0, Math.round(durMs));
    if (safeDur < 45_000) return null;

    // 1. Detect repeated chorus hook lines inside 18%..82% of the song
    if (Array.isArray(lines) && lines.length >= 6) {
      const normalizeLine = (txt: string) =>
        String(txt || '')
          .toLowerCase()
          .replace(/[\s\p{P}\p{S}]+/gu, '')
          .trim();
      const seen = new Map<string, number[]>();
      const minStart = Math.round(safeDur * 0.16);
      const maxStart = Math.round(safeDur * 0.84);
      for (const ln of lines) {
        if (!Number.isFinite(ln.startMs) || ln.startMs < minStart || ln.startMs > maxStart) continue;
        const norm = normalizeLine(ln.text);
        if (norm.length < 4) continue;
        const list = seen.get(norm) || [];
        list.push(ln.startMs);
        seen.set(norm, list);
      }
      let bestStart = -1;
      for (const timestamps of seen.values()) {
        if (timestamps.length >= 2 && timestamps[timestamps.length - 1] - timestamps[0] >= 18_000) {
          const candidate = timestamps[0];
          if (bestStart < 0 || candidate < bestStart) {
            bestStart = candidate;
          }
        }
      }
      if (bestStart >= minStart) {
        const span = Math.min(40_000, Math.max(22_000, Math.round(safeDur * 0.18)));
        const endMs = Math.min(safeDur - 4000, bestStart + span);
        if (endMs > bestStart + 8000) {
          return { startMs: bestStart, endMs };
        }
      }
    }

    // 2. Golden chorus window fallback (30%–48%) for classic/foreign tracks >= 90s
    if (safeDur >= 90_000) {
      const startMs = Math.round(safeDur * 0.30);
      const endMs = Math.min(safeDur - 5000, Math.round(safeDur * 0.48));
      if (endMs > startMs + 10_000) {
        return { startMs, endMs };
      }
    }
    return null;
  }

  function applyLyricOrGoldenClimaxFallback(song: Song | null, seq: number): boolean {
    if (!song || seq !== climaxSeq || climaxRange.value) return false;
    const durMs = durationMs.value || (song.duration ? song.duration * 1000 : 0);
    const est = estimateChorusRangeFromLyrics(lyrics.value.lines, durMs);
    if (est) {
      climaxRange.value = est;
      return true;
    }
    return false;
  }

  async function refreshSongClimax(song: Song | null) {
    clearClimaxTimer();
    const seq = ++climaxSeq;
    climaxRange.value = null;
    if (!song) return;
    const durMs = durationMs.value || (song.duration ? song.duration * 1000 : 0);
    const hash = song.hash ? String(song.hash) : '';
    const clx = hash ? await kugouApi.getSongClimax(hash, durMs).catch(() => null) : null;
    if (seq !== climaxSeq) return;
    if (clx && clx.endMs > clx.startMs + 2000) {
      climaxRange.value = clx;
      return;
    }
    const foundNative = await tryAcousticClimaxFallback(seq);
    if (!foundNative && seq === climaxSeq) {
      applyLyricOrGoldenClimaxFallback(song, seq);
      climaxRetryTimer = setTimeout(() => {
        climaxRetryTimer = null;
        if (seq === climaxSeq) {
          void tryAcousticClimaxFallback(seq).then((ok) => {
            if (!ok) applyLyricOrGoldenClimaxFallback(song, seq);
          });
        }
      }, 1800);
    }
  }

  function jumpToClimax(): boolean {
    let clx = climaxRange.value;
    if (!clx && currentSong.value) {
      applyLyricOrGoldenClimaxFallback(currentSong.value, climaxSeq);
      clx = climaxRange.value;
    }
    if (!clx) return false;
    echoSystem.haptic('medium');
    void seek(clx.startMs, { autoResume: true });
    return true;
  }

  watch(
    () => [currentSong.value?.id, currentSong.value?.hash] as const,
    () => {
      void refreshSongClimax(currentSong.value);
    },
    { immediate: true },
  );

  watch(
    () => lyrics.value.lines.length,
    () => {
      if (currentSong.value && !climaxRange.value) {
        applyLyricOrGoldenClimaxFallback(currentSong.value, climaxSeq);
      }
    },
  );

  watch([palette, () => settingsStore.accentMode], ([p]) => applyPaletteToCss(p), { immediate: true });
  watch(isCurrentFavorite, (fav) => {
    void echoPlayer.setFavoriteState(fav);
  });
  const nativeMode = computed(() => isFmQueue() && playMode.value !== 'repeat-one' ? 'fm' : playMode.value);
  watch(nativeMode, (mode) => {
    void echoPlayer.setPlayModeState(mode);
    syncNativeContextAndCatalog();
  });
  watch([fmMode, fmPoolId, fmStation, () => settingsStore.quality], () => {
    syncNativeContextAndCatalog();
  });

  const QUALITY_RANK_MAP: Record<AudioQuality, number> = {
    '128': 1,
    '320': 2,
    flac: 3,
    high: 4,
  };

  function inferQualityFromAudioSpec(spec: AudioStreamSpecEvent): { quality: AudioQuality; label: string } | null {
    const codec = String(spec?.codec || '').trim().toUpperCase();
    if (!codec) return null;
    if (codec.startsWith('DSD')) {
      return { quality: 'high', label: codec };
    }
    const isLossless = codec === 'FLAC' || codec === 'ALAC' || codec === 'WAV' || codec === 'PCM';
    if (isLossless) {
      if ((spec.bitDepth || 0) >= 24 || (spec.sampleRate || 0) >= 88200 || (spec.bitrateKbps || 0) >= 1100) {
        return { quality: 'high', label: 'Hi-Res' };
      }
      return { quality: 'flac', label: codec === 'FLAC' ? '无损 FLAC' : `无损 ${codec}` };
    }
    if ((spec.bitrateKbps || 0) >= 256) {
      return { quality: '320', label: codec === 'OGG' || codec === 'OPUS' ? `${codec} 320k` : '高品 320k' };
    }
    if ((spec.bitrateKbps || 0) > 0) {
      return { quality: '128', label: codec === 'OGG' || codec === 'OPUS' ? `${codec} 128k` : '标准 128k' };
    }
    return null;
  }

  function isPlainOfficialQualityTag(tag: string): boolean {
    const clean = String(tag || '').trim();
    return (
      !clean ||
      /^(?:Hi-Res|无损\s*(?:FLAC|WAV|ALAC|PCM)|高品\s*320k|标准\s*128k|OGG\s*(?:128|320)k|OPUS\s*(?:128|320)k)$/i.test(
        clean,
      )
    );
  }

  let qualitySwitchSuppressWatch = false;

  function triggerLiveQualityReload(nextQ: AudioQuality) {
    const song = currentSong.value;
    if (!song || trackSeq <= 0 || isResolving.value) return;
    if (activeSongEffectId.value !== 'off') {
      useUiStore().showToast(`已设为优先${formatQualityShortName(nextQ)}（切回原声后生效）`);
      return;
    }
    clearCachedResolvedStream(song);
    const resumePos = currentTimeMs.value;
    const keepPlaying = isPlaying.value;
    void loadAndPlayCurrent(keepPlaying, undefined, {
      startPositionMs: resumePos,
      bypassCache: true,
      overrideQuality: nextQ,
      isRecovery: true,
    }).then((ok) => {
      if (!ok) return;
      const actualQ = activeStreamQuality.value || nextQ;
      const actualRank = QUALITY_RANK_MAP[actualQ] || 1;
      const targetRank = QUALITY_RANK_MAP[nextQ] || 1;
      if (actualRank < targetRank) {
        useUiStore().showToast(
          qualityCapReason.value ||
            `偏好已设为${formatQualityShortName(nextQ)}，当前实播${sourceTag.value || formatQualityShortName(actualQ)}`,
          3400,
        );
      } else {
        useUiStore().showToast(`已切换音质：${sourceTag.value || formatQualityShortName(nextQ)}`);
      }
    });
  }

  function selectQualityForCurrentTrack(nextQ: AudioQuality) {
    const avail = availableQualities.value;
    if (currentSong.value && avail.length > 0 && !avail.includes(nextQ)) {
      useUiStore().showToast(
        qualityCapReason.value || `当前曲目/音源不支持${formatQualityShortName(nextQ)}`,
        2600,
      );
      return false;
    }
    const prevQ = settingsStore.quality;
    if (prevQ !== nextQ) {
      qualitySwitchSuppressWatch = true;
      settingsStore.quality = nextQ;
      qualitySwitchSuppressWatch = false;
      triggerLiveQualityReload(nextQ);
      return true;
    }
    // Same preference tapped while actual stream is lower -> force re-resolve for current track!
    if (currentSong.value && activeStreamQuality.value && activeStreamQuality.value !== nextQ) {
      triggerLiveQualityReload(nextQ);
      return true;
    }
    return true;
  }

  // Live quality switching: reload active track in-place at exact playback position
  watch(
    () => settingsStore.quality,
    (nextQ, prevQ) => {
      if (qualitySwitchSuppressWatch || !prevQ || nextQ === prevQ) return;
      triggerLiveQualityReload(nextQ);
    },
  );

  let persistQueueTimer: ReturnType<typeof setTimeout> | null = null;

  async function flushPersistQueueNow() {
    // Persist up to 200 items centered around currentIndex for fast startup
    const total = queue.value.length;
    const effectiveSource = playMode.value === 'fm' ? 'fm' : queueSource.value;
    if (total <= 200) {
      await echoSystem.kvSetJson(QUEUE_KEY, {
        queue: queue.value,
        currentIndex: currentIndex.value,
        playMode: playMode.value,
        positionMs: Math.max(0, Math.round(currentTimeMs.value)),
        source: effectiveSource,
      });
      return;
    }
    const start = Math.max(0, currentIndex.value - 50);
    const sliced = queue.value.slice(start, start + 200);
    await echoSystem.kvSetJson(QUEUE_KEY, {
      queue: sliced,
      currentIndex: Math.max(0, currentIndex.value - start),
      playMode: playMode.value,
      positionMs: Math.max(0, Math.round(currentTimeMs.value)),
      source: effectiveSource,
    });
  }

  function persistQueue(): Promise<void> {
    if (persistQueueTimer) {
      clearTimeout(persistQueueTimer);
    }
    persistQueueTimer = setTimeout(() => {
      persistQueueTimer = null;
      void flushPersistQueueNow();
    }, 320);
    return Promise.resolve();
  }

  function pushRecent(song: Song) {
    shufflePlayback.remember(song);
    const cleaned = cleanSongTitleAndArtist(song.title, song.artist);
    const clean: Song = {
      ...song,
      title: cleaned.title,
      artist: cleaned.artist,
    };
    const filtered = recentPlays.value.filter(s => !isSameSongRef(s, clean));
    recentPlays.value = [clean, ...filtered].slice(0, 120);
    void echoSystem.kvSetJson(RECENT_KEY, recentPlays.value);
  }

  function clearRecentPlays() {
    recentPlays.value = [];
    shufflePlayback.reset([]);
    fmProfile.value = readProfile();
    fmSession.length = 0;
    saveProfile();
    void echoSystem.kvSetJson(RECENT_KEY, []);
  }

  function syncLiveLyricLine(posMs: number) {
    if (!isPlaying.value) return;
    if (!settingsStore.showLockScreenLyrics && !settingsStore.desktopLyricsEnabled) return;
    const song = currentSong.value;
    if (song) posMs += settingsStore.getLyricOffset(song.hash?.toLowerCase() || song.id);
    const lines = lyrics.value.lines;
    if (!lines.length) {
      if (lastLiveLyricSent !== '') {
        lastLiveLyricSent = '';
        void echoPlayer.setLiveLyric('');
      }
      if (lastDesktopLyricKey !== '') {
        lastDesktopLyricKey = '';
        void echoPlayer.setDesktopLyricsLines?.('', '', '');
      }
      return;
    }
    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].startMs <= posMs + 120) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const activeLine = ans >= 0 ? lines[ans] : lines[0];
    const currentText = activeLine?.text.trim() || '';
    const nextText = ans >= 0 ? lines[ans + 1]?.text.trim() || '' : lines[1]?.text.trim() || '';
    const translationText = settingsStore.showTranslation ? activeLine?.translation?.trim() || '' : '';
    if (settingsStore.desktopLyricsEnabled) {
      const pairKey = `${currentText}\n${nextText}\n${translationText}`;
      if (pairKey !== lastDesktopLyricKey) {
        lastDesktopLyricKey = pairKey;
        void echoPlayer.setDesktopLyricsLines?.(currentText, nextText, translationText);
      }
    }
    if (settingsStore.showLockScreenLyrics && currentText && currentText !== lastLiveLyricSent) {
      lastLiveLyricSent = currentText;
      void echoPlayer.setLiveLyric(currentText);
    }
  }

  function clearSleepTimer(restoreAudio = true, syncNative = true) {
    if (sleepInterval) {
      clearInterval(sleepInterval);
      sleepInterval = null;
    }
    sleepDeadlineAtMs = 0;
    sleepTimerMode.value = 'off';
    sleepRemainingSec.value = 0;
    if (syncNative) {
      void echoPlayer.clearSleepTimer?.();
    }
    if (sleepGuardActive.value) {
      sleepGuardActive.value = false;
      if (restoreAudio) {
        settingsStore.pushLoudnessConfigToNative();
        settingsStore.pushTransitionConfigToNative();
      }
    }
  }

  function tickSleepTimerFromWallClock() {
    if (sleepTimerMode.value === 'off' || sleepTimerMode.value === 'track' || sleepDeadlineAtMs <= 0) {
      return;
    }
    const remainingMs = sleepDeadlineAtMs - Date.now();
    if (remainingMs <= 0) {
      if (isPlaying.value) {
        void echoPlayer.fadeOutAndPause(3000);
        isPlaying.value = false;
      }
      clearSleepTimer(true);
      useUiStore().showToast('睡眠定时已到，晚安');
      return;
    }
    sleepRemainingSec.value = Math.max(1, Math.ceil(remainingMs / 1000));
  }

  function applySleepComfortIfNeeded() {
    if (!settingsStore.sleepComfortEnabled) return;
    sleepGuardActive.value = true;
    const nightTargetLufs = Math.min(settingsStore.volumeTargetLufs, -18);
    if (typeof echoPlayer.setLoudnessConfig === 'function') {
      void echoPlayer.setLoudnessConfig({
        enabled: true,
        targetLufs: nightTargetLufs,
      }).then((stats) => {
        loudnessTelemetry.value = stats;
      });
    } else {
      void echoPlayer.setVolumeLeveling?.(true);
    }
    if (typeof echoPlayer.setTransitionConfig === 'function') {
      void echoPlayer.setTransitionConfig({
        mode: settingsStore.transitionMode,
        durationMs: settingsStore.transitionDurationMs,
        beatSync: settingsStore.transitionBeatSync,
        fadeInEnabled: true,
        fadeInMs: Math.max(settingsStore.playbackFadeInMs, 1000),
      });
    }
  }

  function setSleepTimer(mode: SleepTimerMode) {
    clearSleepTimer(mode === 'off', mode === 'off');
    sleepTimerMode.value = mode;
    echoSystem.haptic('selection');
    const ui = useUiStore();
    if (mode === 'off') {
      ui.showToast('已关闭睡眠定时');
      return;
    }
    applySleepComfortIfNeeded();
    if (mode === 'track') {
      void echoPlayer.setSleepTimer?.('track', 0);
      ui.showToast(
        settingsStore.sleepComfortEnabled
          ? '已设定：本曲后停止 · 夜间 -18 LUFS 护耳已开启'
          : '已设定：播完当前曲目后柔和停止',
      );
      return;
    }
    const mins = Number(mode);
    const durationMs = Math.max(1, mins) * 60 * 1000;
    sleepDeadlineAtMs = Date.now() + durationMs;
    sleepRemainingSec.value = Math.ceil(durationMs / 1000);
    void echoPlayer.setSleepTimer?.('countdown', durationMs);
    ui.showToast(
      settingsStore.sleepComfortEnabled
        ? `睡眠定时 ${mins} 分钟 · 已开启 -18 LUFS 柔和防炸耳`
        : `睡眠定时已开启：${mins} 分钟后柔和淡出暂停`,
    );
    if (!sleepVisibilityBound && typeof document !== 'undefined') {
      sleepVisibilityBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          tickSleepTimerFromWallClock();
        }
      });
    }
    sleepInterval = setInterval(tickSleepTimerFromWallClock, 1000);
  }

  async function ensureNotificationReadyForMedia() {
    if (notifPromptedThisSession) return;
    notifPromptedThisSession = true;
    try {
      const check = await echoSystem.checkNotificationPermission();
      if (!check.granted) {
        await echoSystem.requestNotificationPermission();
      }
    } catch {
      // non-fatal
    }
  }

  function pickUpcomingIndex(): number {
    if (queue.value.length <= 1) return -1;
    if (playMode.value === 'repeat-one') return currentIndex.value;
    if (queue.value[currentIndex.value + 1]?.queuedByUser) return currentIndex.value + 1;
    if (playMode.value === 'shuffle') {
      if (
        shuffleNextIndexCache >= 0 &&
        shuffleNextIndexCache < queue.value.length &&
        shuffleNextIndexCache !== currentIndex.value
      ) {
        return shuffleNextIndexCache;
      }
      return pickUpcomingIndices(1)[0] ?? -1;
    }
    return (currentIndex.value + 1) % queue.value.length;
  }

  function pickUpcomingIndices(count: number, preferred: number[] = []) {
    const size = queue.value.length;
    if (size <= 1 || playMode.value === 'repeat-one') return [];
    if (isFmQueue()) {
      return Array.from({ length: Math.min(count, size - currentIndex.value - 1) },
        (_, n) => currentIndex.value + n + 1);
    }
    if (playMode.value === 'shuffle') {
      const picks = shufflePlayback.picks(queue.value, currentIndex.value, count,
        [...preferred, shuffleNextIndexCache], recentPlays.value);
      setShuffleNextIndex(picks[0] ?? -1);
      return picks;
    }
    return Array.from({ length: Math.min(count, size - 1) }, (_, n) => (currentIndex.value + n + 1) % size);
  }

  // Reuse the remaining window for two advances. On the third, top it back up
  // to twelve, retaining the already staged order (including shuffle mode).
  function planUpcomingIndices() {
    const consumed = currentSong.value && preparedFor === queue.value && preparedMode === nativeMode.value
      ? preparedWindow.indexOf(currentSong.value) : -1;
    preparedFor = queue.value;
    preparedMode = nativeMode.value;
    const rest = consumed < 0 ? [] : preparedWindow.slice(consumed + 1);
    let indices = rest.map(song => queue.value.indexOf(song));
    if (indices.some(i => i < 0) || playMode.value === 'repeat-one') indices = [];
    if (isFmQueue() || playMode.value !== 'shuffle') {
      const next = pickUpcomingIndices(PRELOAD_SIZE);
      if (indices.length <= REFILL_AT || indices.some((i, n) => next[n] !== i)) indices = next;
    } else {
      if (queue.value[currentIndex.value + 1]?.queuedByUser) {
        indices = pickUpcomingIndices(PRELOAD_SIZE);
      } else if (indices.length <= REFILL_AT) {
        indices = pickUpcomingIndices(PRELOAD_SIZE, indices);
      }
      setShuffleNextIndex(indices[0] ?? -1);
    }
    preparedWindow = indices.map(i => queue.value[i]);
    return indices;
  }

  async function runUpcomingPrefetch(expectedSeq: number, options?: { bypassCache?: boolean }) {
    if (expectedSeq !== trackSeq) return;
    const generation = ++upcomingPreloadSeq;
    preparedNext.value = undefined;
    const target = queue.value;
    const mode = nativeMode.value;
    const active = () => expectedSeq === trackSeq && generation === upcomingPreloadSeq &&
      target === queue.value && mode === nativeMode.value;
    if (playMode.value === 'repeat-one') {
      preparedWindow = [];
      await echoPlayer.clearNext();
      return;
    }

    if (isFmQueue() && fmDepth.value === 0 && fmRefillTimer === undefined) {
      await refillFmQueue();
      if (!active()) return;
    }

    const upcomingIndices = planUpcomingIndices();
    if (!upcomingIndices.length) {
      upcomingTrackMeta.clear();
      await echoPlayer.clearNext();
      return;
    }

    const desiredEffect = sanitizeSongEffectId(settingsStore.songEffectId);
    upcomingTrackMeta.clear();

    const plannedSongs = upcomingIndices.map(i => target[i]);
    const resolvedTracks: (UpcomingNativeTrack | undefined)[] = new Array(upcomingIndices.length);
    const temporary = new Set<number>();
    let dropped = 0;
    // Prune a failed row as soon as its verdict arrives. Another resolver can
    // still be pending when the listener advances, invalidating this generation.
    function drop(slot: number) {
      const index = upcomingIndices[slot];
      const song = plannedSongs[slot];
      if (!active() || !useNetworkStore().isOnline || target[index] !== song || index === currentIndex.value) return;
      if (!sourceDeferred(song)) deferSource(song);
      target.splice(index, 1);
      if (currentIndex.value > index) currentIndex.value--;
      upcomingIndices[slot] = -1;
      dropped++;
      const meta = new Map(upcomingTrackMeta);
      upcomingTrackMeta.clear();
      for (const [i, item] of meta) {
        if (i !== index) upcomingTrackMeta.set(i > index ? i - 1 : i, item);
      }
      syncNativeContextAndCatalog(true);
      upcomingIndices.forEach((i, n) => {
        if (i > index) upcomingIndices[n]--;
        const track = resolvedTracks[n];
        if (track) track.queueIndex = toNativeCatalogIndex(upcomingIndices[n]);
      });
      void persistQueue();
    }
    let pushedInitialCount = 0;
    const settled = new Set<number>();
    const pool = preparationPool();
    await Promise.all(plannedSongs.map((nextSong, slot) => pool.run(async () => {
      const valid = () => active() && target[upcomingIndices[slot]] === nextSong;
      if (!valid() || !nextSong) return;
      try {
        if (sourceDeferred(nextSong) || isShortSong(nextSong)) {
          drop(slot);
          return;
        }
        let effectId: SongEffectId = 'off';
        let effectLabel = '';
        let effectFallback = false;
        let audioTrackIndex = -1;
        let prepared: ResolvedStream | undefined;
        const stage = async (stream: ResolvedStream) => {
          if (!valid()) return false;
          if (prepared === stream) return true;
          if (!isDirectAudioUri(stream.url) && !await probeIntro(stream, options?.bypassCache)) {
            if (!prepared && valid() && useNetworkStore().isOnline) drop(slot);
            return false;
          }
          if (!valid()) return false;
          prepared = stream;
          const qIdx = upcomingIndices[slot];
          const mediaId = `pt_${expectedSeq}_${generation}_${qIdx}_${nextSong.id}`;
          upcomingTrackMeta.set(qIdx, {
            mediaId, song: nextSong,
            lyricNeteaseId: stream.sourcePlatform === 'netease' ? stream.externalId : undefined,
            sourceTag: stream.sourceTag,
            quality: stream.quality,
            availableQualities: stream.availableQualities,
            qualityCapReason: stream.qualityCapReason,
            effectId, effectLabel, effectFallback,
            effectUrl: effectId !== 'off' ? stream.url : '',
          });
          const track: UpcomingNativeTrack = {
            vipCheck: !stream.isUnblocked || stream.vipCheck?.version === 'netease' ? stream.vipCheck : undefined,
            mediaId,
            queueIndex: toNativeCatalogIndex(qIdx),
            url: stream.url,
            headers: stream.headers,
            metadata: {
              title: nextSong.title,
              artist: nextSong.artist,
              album: nextSong.album,
              coverUrl: nextSong.coverUrl,
              durationMs: (nextSong.duration || 0) * 1000,
            },
            cacheKey: effectId === 'off'
              ? stream.cacheKey ?? buildAudioCacheKey(nextSong, stream.quality, stream.sourceTag, stream.isUnblocked)
              : undefined,
            variantId: effectId !== 'off' ? effectId : undefined,
            audioTrackIndex: effectId !== 'off' ? audioTrackIndex : undefined,
            resolvedAtMs: Date.now(),
            songId: nextSong.id,
            hash: nextSong.hash || '',
            albumId: nextSong.albumId || '',
            mixSongId: nextSong.mixSongId || 0,
          };
          resolvedTracks[slot] = track;
          if (slot === 0) {
            pushedInitialCount = 1;
            await echoPlayer.syncUpcomingTracks([track], expectedSeq);
          }
          return valid();
        };

        if (desiredEffect !== 'off' && nextSong.hash && !isDirectAudioUri(nextSong.resolvedUrl)) {
          const fx = await withDeadline(kugouApi.resolveSongEffectUrl(nextSong, desiredEffect), 3000).catch(() => null);
          if (!valid()) return;
          if (fx?.url) {
            effectId = desiredEffect;
            audioTrackIndex = fx.audioTrackIndex;
            effectLabel = fx.label;
            await stage({ url: fx.url, quality: settingsStore.quality, isUnblocked: false, sourceTag: `歌曲音效 · ${fx.label}` });
            return;
          }
          effectFallback = true;
        }

        const resolved = await prepareStream(nextSong, settingsStore.quality, {
          enableUnblock: pluginRuntime.hasAudioResolvers(),
          bypassCache: Boolean(options?.bypassCache),
          sourcePriority: settingsStore.audioSourcePriority,
        }, 1800, slot === 0 ? stage : undefined);
        if (!valid()) return;
        if (!resolved.url || resolved.sourceTag === '试听片段') {
          if (!prepared) drop(slot);
          return;
        }
        await stage(resolved);
      } catch (err) {
        if (!resolvedTracks[slot] && valid() && useNetworkStore().isOnline) {
          if (err instanceof NoPlayableSourceError) drop(slot);
          else if (!nextSong.queuedByUser) temporary.add(slot);
        }
      } finally {
        if (!active()) return;
        settled.add(slot);
        // A single timeout alongside working sources should not stay in
        // rotation. If every request times out, keep the queue for reconnect.
        if (temporary.size && resolvedTracks.some(Boolean)) {
          temporary.forEach(drop);
          temporary.clear();
        }
        if (!pushedInitialCount) {
          const first = resolvedTracks.findIndex(Boolean);
          if (first > 0 && plannedSongs.slice(0, first).every((_, i) => settled.has(i))) {
            pushedInitialCount = 1;
            preparedNext.value = plannedSongs[first];
            await echoPlayer.syncUpcomingTracks([resolvedTracks[first]!], expectedSeq);
          }
        }
      }
    }, true)));

    if (!active() || upcomingIndices.some((i, n) => i >= 0 && target[i] !== plannedSongs[n])) return;
    if (isFmQueue() && plannedSongs.some(s => s.fm || s.sourcePluginId)) syncNativeContextAndCatalog();
    if (dropped && repairFmGaps()) {
      queueEdited();
      return;
    }

    preparedWindow = [];
    const ready: UpcomingNativeTrack[] = [];
    resolvedTracks.forEach((track, slot) => {
      if (!track) return;
      const index = upcomingIndices[slot];
      preparedWindow.push(target[index]);
      ready.push({ ...track, queueIndex: toNativeCatalogIndex(index) });
    });
    preparedNext.value = preparedWindow[0];
    if (!isFmQueue() && playMode.value === 'shuffle') {
      setShuffleNextIndex(preparedNext.value ? target.indexOf(preparedNext.value) : -1);
    }
    if (!ready.length) {
      await echoPlayer.clearNext();
      if (active() && target.length > 1 && dropped === PRELOAD_SIZE) {
        scheduleNextTrackPrefetch(expectedSeq, 250);
      }
    } else if (dropped || ready.length > pushedInitialCount) {
      await echoPlayer.syncUpcomingTracks(ready, expectedSeq);
    }
  }

  function scheduleNextTrackPrefetch(expectedSeq: number, delayMs = 0) {
    if (prefetchTimer) {
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
    }
    if (delayMs <= 0) {
      void runUpcomingPrefetch(expectedSeq);
      return;
    }
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      void runUpcomingPrefetch(expectedSeq);
    }, delayMs);
  }

  watch(() => useNetworkStore().lastRecoveredAt, () => {
    clearDeferredSources();
    if (trackSeq > 0 && !isResolving.value) scheduleNextTrackPrefetch(trackSeq, 100);
  });

  watch(() => settingsStore.audioSourcePriority, () => {
    clearDeferredSources();
    if (trackSeq > 0 && !isResolving.value) scheduleNextTrackPrefetch(trackSeq, 100);
  });

  async function bindNativeListeners() {
    if (listenersBound) return;
    listenersBound = true;

    await echoPlayer.onTimeUpdate((ev) => {
      if (ev.trackSeq <= 0 || ev.trackSeq < trackSeq) return;
      if (ev.trackSeq > trackSeq) {
        void reconcileNativeStateFromService(true);
        return;
      }
      const wallNow = ev.sampledAt || Date.now();
      const perfNow = monotonicNow();
      // Ignore stale pre-seek ticks still in flight across the native bridge while ExoPlayer seeks/buffers
      if (pendingSeekTargetMs >= 0 && wallNow < pendingSeekGuardUntil) {
        if (Math.abs(ev.currentTimeMs - pendingSeekTargetMs) > 1500) {
          return;
        }
        pendingSeekTargetMs = -1;
      }
      currentTimeMs.value = ev.currentTimeMs;
      if (ev.durationMs > 0) durationMs.value = ev.durationMs;
      if (typeof ev.energy === 'number' && Number.isFinite(ev.energy)) {
        audioEnergy.value = Math.max(0, Math.min(1, ev.energy));
      } else {
        audioEnergy.value = 0;
      }
      audioEnvelope.value = Array.isArray(ev.envelope) && ev.envelope.length === 16
        ? ev.envelope.map(value => Math.max(0, Math.min(1, Number(value || 0) / 255))) : [];
      if (Array.isArray(ev.spectrum) && ev.spectrum.length === 16) {
        audioSpectrum.value = ev.spectrum.map((v) => Math.max(0, Math.min(1, Number(v || 0) / 255)));
      } else if (!ev.isPlaying) {
        audioSpectrum.value = Array.from({ length: 16 }, () => 0);
      }
      lastSampleTimeMs.value = ev.currentTimeMs;
      lastSampleAt.value = perfNow;

      if (ev.isPlaying) {
        isPlaying.value = true;
        if (ev.currentTimeMs >= 5000) autoSkipStreak = 0;
        if (currentSong.value && ev.currentTimeMs > 0 && !isResolving.value && activeSongEffectId.value === 'off') {
          void vipHistory.observe(ev.trackSeq, currentSong.value);
        }
        const sampling = !isResolving.value && !isBuffering.value;
        if (sampling && lastStatSampleAt > 0 && ev.currentTimeMs > lastStatPositionMs) {
          const deltaMs = wallNow - lastStatSampleAt;
          if (deltaMs > 0 && deltaMs <= 5000) {
            // Desktop/web players have no native clock. Only credit intervals with progress.
            if (ev.playedMs === undefined) playStat.fallbackMs += deltaMs;
            const deltaSec = deltaMs / 1000;
            sampleListening(deltaSec);
            statsStore.addListeningDeltaSec(deltaSec);
          }
        }
        if (!lastStatSampleAt) sampleListening(0);
        lastStatSampleAt = sampling ? wallNow : 0;
        lastStatPositionMs = ev.currentTimeMs;
        syncLiveLyricLine(ev.currentTimeMs);
      } else {
        lastStatSampleAt = 0;
      }
      countPlayedSong(ev.trackSeq, ev.playedMs);
    });

    await echoPlayer.onStateChange((ev) => {
      if (ev.trackSeq < trackSeq) return;
      if (ev.trackSeq > trackSeq) {
        void reconcileNativeStateFromService(true);
        return;
      }
      isPlaying.value = ev.isPlaying;
      isBuffering.value = ev.isBuffering;
      if (!ev.isPlaying || ev.isBuffering) lastStatSampleAt = 0;
      if (ev.isPlaying && !ev.isBuffering) silentStartSeq = -1;
      if (!ev.isPlaying) {
        audioEnergy.value = 0;
        audioEnvelope.value = [];
        audioSpectrum.value = Array.from({ length: 16 }, () => 0);
      }
      if (ev.isBuffering) {
        armBufferingSlowTimer(ev.trackSeq);
      } else {
        clearBufferingSlowTimer();
        if (ev.isPlaying) {
          playbackStalledReason.value = '';
        }
      }
      if (ev.ended) {
        void handleTrackEnded();
      }
    });

    await echoPlayer.onError((ev) => {
      if (ev.trackSeq < trackSeq) return;
      if (ev.trackSeq > trackSeq) {
        void reconcileNativeStateFromService(true);
        return;
      }
      isPlaying.value = false;
      isBuffering.value = false;
      clearBufferingSlowTimer();
      const ui = useUiStore();
      const network = useNetworkStore();
      if (currentSong.value) {
        invalidateStreamProbe(getCachedResolvedStream(currentSong.value, settingsStore.quality));
        clearCachedResolvedStream(currentSong.value);
      }
      if (activeTrackCacheKey) {
        void echoPlayer.removeCachedTrack(activeTrackCacheKey);
      }
      const decision = decidePlaybackRecovery({
        reason: 'stream_error',
        positionMs: currentTimeMs.value,
        attemptsSoFar: MAX_STREAM_RECOVERY_ATTEMPTS,
        enableUnblock: pluginRuntime.hasAudioResolvers(),
        alreadyUnblocked: activeTrackIsUnblocked,
        songTitle: currentSong.value?.title || '当前歌曲',
        errorMessage: ev.message,
        canAutoSkip: network.isOnline && isFmQueue() && !currentSong.value?.queuedByUser &&
          currentIndex.value + 1 < queue.value.length && autoSkipStreak < MAX_AUTO_SKIP_STREAK,
      });
      if (decision.action === 'skip_next' && currentSong.value) {
        const failed = currentSong.value;
        autoSkipStreak++;
        deferSource(failed);
        void advancePastExcluded(item => item === failed, true, true);
        return;
      }
      if (decision.action === 'stop_with_notice') {
        needsRecoveryResumeOnPlay = true;
        playbackStalledReason.value = !network.isOnline ? 'offline' : 'error';
        if (ev.trackSeq !== silentStartSeq) ui.showToast(decision.toastMessage);
      }
    });

    await echoPlayer.onPlaybackRecovery(async (ev) => {
      if (ev.trackSeq < trackSeq) return;
      if (ev.trackSeq > trackSeq) {
        await reconcileNativeStateFromService(true);
        return;
      }
      const song = currentSong.value;
      if (!song) return;

      if (ev.reason === 'upcoming_dropped' || ev.reason === 'upcoming_refresh') {
        // Never redraw a shuffle window to guess which URL failed. A stale
        // event must not evict a different row after a reorder or a new probe.
        if (ev.reason === 'upcoming_dropped' && ev.failedMediaId) {
          const failed = [...upcomingTrackMeta.entries()].find(([, item]) => item.mediaId === ev.failedMediaId);
          if (!failed) return;
          const [index, item] = failed;
          if (index === currentIndex.value || queue.value[index] !== item.song) return;
          invalidateStreamProbe(getCachedResolvedStream(item.song, settingsStore.quality));
          const networkError = /TIMEOUT|NETWORK_CONNECTION_FAILED/i.test(ev.errorCode);
          const readyPeer = preparedWindow.some(s => s !== item.song && s !== song);
          if (!useNetworkStore().isOnline || (networkError && (!readyPeer || item.song.queuedByUser))) {
            clearCachedResolvedStream(item.song);
            preparedNext.value = preparedWindow.find(s => s !== item.song && s !== song);
            return;
          }
          deferSource(item.song);
          queue.value.splice(index, 1);
          if (index < currentIndex.value) currentIndex.value--;
          queueEdited(true);
          return;
        }
        for (const upSong of preparedWindow) clearCachedResolvedStream(upSong);
        if (ev.reason === 'upcoming_refresh') {
          void runUpcomingPrefetch(trackSeq, { bypassCache: true });
        } else {
          scheduleNextTrackPrefetch(trackSeq, 900);
        }
        return;
      }

      if (recoveryInFlight) return;
      recoveryInFlight = true;
      const silent = ev.trackSeq === silentStartSeq;
      const ui = useUiStore();
      const targetPosMs = ev.positionMs || currentTimeMs.value;
      try {
        // Dedicated fast-fail / token-heal branch for PC Lossless NAS LAN streams
        if (isLanNasAudioUri(song.resolvedUrl)) {
          const rawErr = `${ev.errorCode || ''} ${ev.message || ''}`;
          const isAuthFail = /401|unauthorized/i.test(rawErr);
          if (isAuthFail && recoveryAttemptsForCurrentTrack === 0) {
            recoveryAttemptsForCurrentTrack = 1;
            const { useConnectStore } = await import('@/services/sync/meluneConnectService');
            const { useAccountsStore } = await import('@/stores/accounts');
            const connectStore = useConnectStore();
            const accountsStore = useAccountsStore();
            const reconnected = await connectStore.verifyOrReconnectActiveHost(accountsStore.activeAccount?.userid);
            const freshToken = connectStore.activeRemoteHost?.token;
            if (reconnected && freshToken && song.resolvedUrl) {
              try {
                const parsed = new URL(song.resolvedUrl);
                parsed.searchParams.set('token', freshToken);
                song.resolvedUrl = parsed.toString();
                const ok = await loadAndPlayCurrent(true, undefined, {
                  startPositionMs: targetPosMs,
                  bypassCache: true,
                  isRecovery: true,
                  silent,
                });
                if (ok) return;
              } catch {
                // fall through to clean notice
              }
            }
          }
          isPlaying.value = false;
          isBuffering.value = false;
          isResolving.value = false;
          clearBufferingSlowTimer();
          clearResolvingSlowTimer();
          needsRecoveryResumeOnPlay = true;
          playbackStalledReason.value = 'error';
          const nasMsg = /401|unauthorized/i.test(rawErr)
            ? '电脑配对令牌已失效，请在「听屿接力」重新扫码配对'
            : /503/i.test(rawErr)
              ? '电脑端已关闭「听屿接力」插件，请重新开启'
              : /404/i.test(rawErr)
                ? '电脑本地文件已移动或尚未同步索引，请在电脑端刷新本地曲库'
                : '电脑无损 NAS 连接中断，请确认与电脑处于同一 Wi-Fi';
          if (!silent) ui.showToast(nasMsg, 3600);
          return;
        }

        while (currentSong.value?.id === song.id) {
          const canAutoSkip =
            useNetworkStore().isOnline && queue.value.length > 1 && autoSkipStreak < Math.min(MAX_AUTO_SKIP_STREAK, queue.value.length - 1);
          const decision = decidePlaybackRecovery({
            reason: ev.reason,
            positionMs: targetPosMs,
            attemptsSoFar: recoveryAttemptsForCurrentTrack,
            enableUnblock: pluginRuntime.hasAudioResolvers(),
            alreadyUnblocked: activeTrackIsUnblocked,
            songTitle: song.title,
            errorMessage: ev.message,
            canAutoSkip,
          });

          if (
            decision.action === 'reload_same_source' ||
            decision.action === 'reload_force_unblock' ||
            decision.action === 'reload_stable_quality'
          ) {
            recoveryAttemptsForCurrentTrack = decision.attempt;
            clearCachedResolvedStream(song);
            if (activeTrackCacheKey) {
              await echoPlayer.removeCachedTrack(activeTrackCacheKey).catch(() => {});
            }
            const ok = await loadAndPlayCurrent(true, undefined, {
              startPositionMs: decision.positionMs,
              bypassCache: true,
              forceUnblock: decision.action === 'reload_force_unblock',
              overrideQuality: decision.action === 'reload_stable_quality' ? '128' : undefined,
              isRecovery: true,
              silent,
            });
            if (ok) return;
            if (decision.action === 'reload_force_unblock') {
              activeTrackIsUnblocked = true;
            }
            continue;
          }

          if (decision.action === 'skip_next') {
            autoSkipStreak += 1;
            if (!silent) ui.showToast(decision.toastMessage);
            if (isFmQueue() && !song.queuedByUser && useNetworkStore().isOnline && currentIndex.value + 1 < queue.value.length) {
              deferSource(song);
              await advancePastExcluded(item => item === song, true, true);
            } else await next({ autoAdvance: true, silent });
            return;
          }

          if (decision.action === 'stop_with_notice') {
            isPlaying.value = false;
            isBuffering.value = false;
            clearBufferingSlowTimer();
            needsRecoveryResumeOnPlay = true;
            playbackStalledReason.value = !useNetworkStore().isOnline ? 'offline' : 'error';
            if (!silent) ui.showToast(decision.toastMessage);
          }
          return;
        }
      } finally {
        recoveryInFlight = false;
      }
    });

    await echoPlayer.onMediaCommand((ev) => {
      if (ev.command === 'next') void next();
      else if (ev.command === 'previous') void previous(true);
      else if (ev.command === 'play') void togglePlay(true);
      else if (ev.command === 'pause') void togglePlay(false);
      else if (ev.command === 'seek' && typeof ev.positionMs === 'number') void seek(ev.positionMs);
      else if (ev.command === 'toggleFavorite' && currentSong.value) void toggleFavorite(currentSong.value);
      else if (ev.command === 'cyclePlayMode') cyclePlayMode();
      else if (ev.command === 'startPersonalFm') void playPersonalFm();
      else if (ev.command === 'playDailyRecommend') {
        void kugouApi
          .getEverydayRecommend()
          .then((list) => {
            if (list.length) void playQueue(preferUnheard(list, recentPlays.value), 0, undefined, { source: 'daily' });
          })
          .catch(() => {});
      } else if (ev.command === 'playCloudDisk') {
        void kugouApi
          .getCloudSongs(1, 50)
          .then((res) => {
            if (res.songs.length) void playQueue(res.songs, 0);
          })
          .catch(() => {});
      }
      else if (typeof ev.command === 'string' && ev.command.startsWith('playIndex:')) {
        const rawIdx = Number(ev.command.slice('playIndex:'.length));
        const idx = Number.isInteger(rawIdx) ? fromNativeCatalogIndex(rawIdx) : -1;
        if (idx >= 0 && idx < queue.value.length) {
          currentIndex.value = idx;
          void loadAndPlayCurrent(true, undefined, { manualCrossfade: true });
        }
      }
    });

    if (typeof echoPlayer.onLoudnessStats === 'function') {
      await echoPlayer.onLoudnessStats((ev) => {
        loudnessTelemetry.value = ev;
      });
    }

    if (typeof echoPlayer.onSleepTimerEnded === 'function') {
      await echoPlayer.onSleepTimerEnded(() => {
        isPlaying.value = false;
        clearSleepTimer(true, false);
        useUiStore().showToast('睡眠定时已到，晚安');
      });
    }

    if (typeof echoPlayer.onAudioSpec === 'function') {
      await echoPlayer.onAudioSpec((spec) => {
        if (!spec || spec.trackSeq < trackSeq) return;
        activeAudioSpec.value = spec;
        // Reconcile official stream label with real hardware decoded codec/sampleRate/bitDepth/bitrate (Issue #22)
        const inferred = inferQualityFromAudioSpec(spec);
        if (inferred) {
          activeStreamQuality.value = inferred.quality;
          if (activeSongEffectId.value === 'off' && isPlainOfficialQualityTag(sourceTag.value)) {
            sourceTag.value = inferred.label;
            lastOriginalSourceTag = inferred.label;
          }
        }
      });
    }

    await echoPlayer.onTrackAutoAdvanced((ev) => {
      if (ev.trackSeq < trackSeq) return;
      // ExoPlayer seamlessly advanced natively (screen-off or Bluetooth headset skip)
      trackSeq = Math.max(trackSeq, ev.trackSeq);
      const realIdx = fromNativeCatalogIndex(ev.queueIndex);
      beginPlaybackStats(trackSeq, ev.isRecovery && realIdx === currentIndex.value);
      if (realIdx >= 0 && realIdx < queue.value.length) {
        currentIndex.value = realIdx;
      }
      setShuffleNextIndex(-1);
      lastLiveLyricSent = '';
      lastDesktopLyricKey = '';
      recoveryAttemptsForCurrentTrack = 0;
      recoveryInFlight = false;
      needsRecoveryResumeOnPlay = false;
      activeTrackCacheKey = '';
      activeTrackIsUnblocked = false;
      currentTimeMs.value = 0;
      isPlaying.value = true;
      isBuffering.value = false;
      clearBufferingSlowTimer();
      clearResolvingSlowTimer();
      playbackStalledReason.value = '';
      // Invalidate any stale in-flight song-effect switch from the previous track
      songEffectOpSeq += 1;
      clearSongEffectTimers();
      songEffectSwitching.value = false;
      songEffectSlow.value = false;

      const song = currentSong.value;
      const advancedMeta = upcomingTrackMeta.get(realIdx >= 0 ? realIdx : ev.queueIndex);
      if (advancedMeta) {
        sourceTag.value = advancedMeta.sourceTag;
        activeStreamQuality.value = advancedMeta.quality;
        availableQualities.value = advancedMeta.availableQualities ?? [];
        qualityCapReason.value = advancedMeta.qualityCapReason ?? '';
        activeAudioSpec.value = null;
        activeSongEffectId.value = advancedMeta.effectId;
        activeSongEffectLabel.value = advancedMeta.effectLabel;
        activeSongEffectUrl = advancedMeta.effectUrl;
        songEffectFallbackForCurrent.value = advancedMeta.effectFallback;
        if (advancedMeta.effectId === 'off') {
          lastOriginalSourceTag = advancedMeta.sourceTag;
        }
      } else {
        sourceTag.value = '';
        activeStreamQuality.value = null;
        activeSongEffectId.value = 'off';
        activeSongEffectLabel.value = '';
        activeSongEffectUrl = '';
        songEffectFallbackForCurrent.value = false;
        availableQualities.value = [];
        qualityCapReason.value = '';
        activeAudioSpec.value = null;
      }
      if (song) {
        durationMs.value = (song.duration || 0) * 1000;
        void refreshCoverPalette(song.coverUrl);
        void loadLyrics(song, advancedMeta?.lyricNeteaseId);
        if (availableQualities.value.length === 0 && song.hash && !isDirectAudioUri(song.resolvedUrl)) {
          void refreshSongAvailableQualities(song, trackSeq);
        }
        pushRecent(song);
        void persistQueue();
        void echoPlayer.setFavoriteState(isCurrentFavorite.value);
      }

      if (sleepTimerMode.value === 'track') {
        clearSleepTimer();
        void echoPlayer.pause();
        isPlaying.value = false;
        return;
      }

      // Advance the prepared window after a native transition.
      autoSkipStreak = 0;
      syncNativeContextAndCatalog();
      scheduleNextTrackPrefetch(trackSeq, 0);
    });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void reconcileNativeStateFromService(true);
        } else {
          // 切到后台/锁屏前立即落盘，避免被系统杀死后丢失播放模式/队列/进度
          void flushPersistQueueNow();
          if (profileTimer) {
            clearTimeout(profileTimer);
            profileTimer = undefined;
            void echoSystem.kvSetJson(FM_PROFILE_KEY, fmProfile.value).catch(() => {});
          }
        }
      });
    }
  }

  let finishPlayerRestore!: () => void;
  const playerRestored = new Promise<void>((resolve) => { finishPlayerRestore = resolve; });
  async function hydrate() {
    restoringPlayer.value = true;
    // Remove the retired recommendation log without clearing listening history.
    try { localStorage.removeItem('player.fm.decisions.v1'); } catch { /* storage unavailable */ }
    try {
      await restorePlayer();
    } finally {
      restoringPlayer.value = false;
      finishPlayerRestore();
    }
  }

  async function restorePlayer() {
    const [savedRecent, savedQueue, savedFm, savedLocalFavs, savedDislikes, savedGuestLikes, savedFmSimilarSeen, savedFmWorks, savedMode, previousLead, profile] = await Promise.all([
      echoSystem.kvGetJson<Song[]>(RECENT_KEY, []),
      echoSystem.kvGetJson<PersistedQueue>(QUEUE_KEY, { queue: [], currentIndex: -1, playMode: 'shuffle', positionMs: 0, source: '' }),
      echoSystem.kvGetJson<PersistedFmConfig | null>(FM_CONFIG_KEY, null),
      echoSystem.kvGetJson<Song[]>(LOCAL_FAVORITES_KEY, []),
      echoSystem.kvGetJson<string[]>(DISLIKED_KEY, []),
      echoSystem.kvGetJson<Song[]>(GUEST_LIKES_KEY, []),
      echoSystem.kvGetJson<string[]>(FM_SIMILAR_SEEN_KEY, []),
      echoSystem.kvGetJson<string[]>(FM_SEEN_WORKS_KEY, []),
      echoSystem.kvGetJson<unknown>(MODE_PREF_KEY, null),
      echoSystem.kvGetJson<string>(FAVORITE_LEAD_KEY, ''),
      echoSystem.kvGetJson<FmProfile | null>(FM_PROFILE_KEY, null),
      blockedArtists.hydrate(),
    ]);
    fmProfile.value = readProfile(profile);
    fmHistory.restore(Array.isArray(savedFmSimilarSeen) ? savedFmSimilarSeen : [],
      Array.isArray(savedFmWorks) ? savedFmWorks : []);
    if (Array.isArray(savedDislikes)) {
      dislikedKeys.value = new Set(savedDislikes.filter((k) => typeof k === 'string' && k));
    }
    if (Array.isArray(savedLocalFavs)) {
      localFavorites.value = savedLocalFavs.filter((s) => Boolean(s && s.title));
    }
    if (Array.isArray(savedGuestLikes)) {
      guestFavoriteSongs.value = savedGuestLikes.filter((s) => Boolean(s && (s.hash || s.id)));
    }
    const hidden = await echoSystem.kvGetJson<string[]>(HIDDEN_NCM_KEY, []).catch(() => []);
    hiddenNetease.value = new Set(Array.isArray(hidden) ? hidden : []);

    if (savedFm && typeof savedFm === 'object') {
      if (savedFm.mode === 'normal' || savedFm.mode === 'small' || savedFm.mode === 'peak' || savedFm.mode === 'radio') {
        fmMode.value = savedFm.mode;
      }
      if (savedFm.poolId === 0 || savedFm.poolId === 1 || savedFm.poolId === 2) {
        fmPoolId.value = savedFm.poolId;
      }
      if (savedFm.station && savedFm.station.fmid) {
        fmStation.value = savedFm.station;
      }
      if (savedFm.lastSong && savedFm.lastSong.coverUrl) {
        lastFmSong.value = savedFm.lastSong;
      }
    }
    const cleanSong = (s: Song): Song => {
      const cleaned = cleanSongTitleAndArtist(s.title, s.artist);
      return {
        ...s,
        title: cleaned.title,
        artist: cleaned.artist,
      };
    };
    recentPlays.value = Array.isArray(savedRecent) ? savedRecent.map(cleanSong) : [];
    shufflePlayback.reset(recentPlays.value);
    shuffleFavorites(previousLead);
    queue.value = Array.isArray(savedQueue.queue) ? savedQueue.queue.map(cleanSong) : [];
    currentIndex.value =
      savedQueue.currentIndex >= 0 && savedQueue.currentIndex < queue.value.length
        ? savedQueue.currentIndex
        : queue.value.length > 0
          ? 0
          : -1;
    const restoredCurrent = currentSong.value;
    const restoredSource = savedQueue.playMode === 'fm' ? 'fm' : typeof savedQueue.source === 'string' ? savedQueue.source : '';
    queue.value = filterDislikedSongs(queue.value).filter(song => !isShortSong(song) && !isBlockedPick(song, restoredSource));
    const restoredIndex = restoredCurrent ? queue.value.indexOf(restoredCurrent) : -1;
    currentIndex.value = restoredIndex >= 0 ? restoredIndex : queue.value.length ? 0 : -1;
    if (restoredIndex < 0) savedQueue.positionMs = 0;
    preferredMode = isPreferredMode(savedMode) ? savedMode
      : isPreferredMode(savedQueue.playMode) ? savedQueue.playMode : 'shuffle';
    if (!isPreferredMode(savedMode)) await rememberPlayMode(preferredMode);
    playMode.value = savedQueue.playMode === 'fm' && queue.value.length && preferredMode === 'sequence'
      ? 'fm' : preferredMode;
    // 恢复队列来源，保证重启后首页/各页面卡片的播放状态联动不丢失；
    // FM 模式下强制归属 fm 来源（用户可能在 FM 中切换过随机/单曲循环）。
    queueSource.value = restoredSource;
    if (isFmQueue() && currentSong.value) {
      // 清理旧版本保存的重复队列，但保留当前歌曲和续播位置。
      const current = currentSong.value;
      const before = filterFreshFmSongs(queue.value.slice(0, currentIndex.value), [current]);
      // Pre-1.2 automatic picks have no provenance and may come from the versions endpoint.
      const mixed = fmMode.value === 'normal' && fmPoolId.value === 0;
      const tail = filterDislikedSongs(queue.value.slice(currentIndex.value + 1))
        .filter(s => !mixed || s.queuedByUser || s.fm);
      const manual = tail.filter(s => s.queuedByUser);
      const fresh = new Set(freshFmSongs(tail.filter(s => !s.queuedByUser), [current, ...before, ...manual], true));
      const after = tail.filter(s => s.queuedByUser || fresh.has(s));
      queue.value = [...before, current, ...after];
      for (const song of queue.value) if (song.fm && !song.queuedByUser) fmHistory.remember(song);
      scheduleFmHistorySave();
      currentIndex.value = before.length;
    }
    if (isFmQueue() && queue.value.length > 0) {
      activeFmMode.value = fmMode.value;
      activeFmPoolId.value = fmPoolId.value;
      activeFmStationId.value = fmMode.value === 'radio' ? fmStation.value?.fmid || '' : '';
    }

    if (currentSong.value) {
      durationMs.value = (currentSong.value.duration || 0) * 1000;
      const point = await echoPlayer.getResumePoint();
      const song = currentSong.value;
      const sameTrack = point && (point.hash && song.hash
        ? point.hash.toLowerCase() === song.hash.toLowerCase()
        : Boolean(point.songId && point.songId === song.id));
      const savedPos = Number(sameTrack ? point.positionMs : savedQueue.positionMs) || 0;
      if (savedPos > 0 && (!durationMs.value || savedPos < durationMs.value)) {
        currentTimeMs.value = savedPos;
        lastSampleTimeMs.value = savedPos;
      }
      void refreshCoverPalette(currentSong.value.coverUrl);
      void loadLyrics(currentSong.value);
    }
    await bindNativeListeners();
    if (queue.value.length > 0) {
      await reconcileNativeStateFromService();
      verifyRestoredFmTail();
      syncNativeContextAndCatalog(true);
    }
    syncCarBrowseCollections();
  }

  watch(
    () => [currentSong.value?.id || '', currentSong.value?.coverUrl || '', isFmQueue()] as const,
    ([nextId, , fm], prev) => {
      const prevId = prev?.[0] ?? '';
      if (nextId !== prevId) {
        pluginRuntime.notifyTrackChange(currentSong.value);
      }
      if (fm && currentSong.value?.coverUrl) {
        recordLastFmSong(currentSong.value);
      }
    },
    { immediate: true },
  );

  function pushDesktopLyricsTimeline() {
    const song = currentSong.value;
    const offsetKey = song ? (song.hash ? song.hash.toLowerCase() : song.id) : '';
    const offsetMs = offsetKey ? settingsStore.getLyricOffset(offsetKey) : 0;
    const timeline = lyrics.value.lines.map((l) => ({
      startMs: Math.round(l.startMs),
      endMs: l.endMs > l.startMs ? Math.round(l.endMs) : 0,
      text: l.text,
      translation: l.translation || '',
      phonetic: l.romanization || '',
      words:
        l.words && l.words.length > 0
          ? l.words.map((w) => {
              const wStart = Math.round(w.startMs);
              const wEnd = Math.round(w.startMs + Math.max(0, w.durationMs || 0));
              return { startMs: wStart, endMs: wEnd, text: w.text };
            })
          : undefined,
    }));
    void echoPlayer.setDesktopLyricsTimeline?.(timeline, offsetMs, settingsStore.showTranslation);
  }

  watch(
    [
      () => lyrics.value,
      () => currentSong.value?.id || '',
      () => settingsStore.desktopLyricsEnabled,
      () => settingsStore.showTranslation,
      () => {
        const s = currentSong.value;
        const k = s ? (s.hash ? s.hash.toLowerCase() : s.id) : '';
        return k ? settingsStore.getLyricOffset(k) : 0;
      },
    ],
    () => {
      pushDesktopLyricsTimeline();
      syncLiveLyricLine(currentTimeMs.value);
    },
  );

  async function refreshCoverPalette(coverUrl: string) {
    const p = await extractPaletteFromCoverUrl(coverUrl);
    palette.value = p;
  }

  let reviewedLyrics = 0;
  function checkPlayingLyrics() {
    const request = lyricRequest;
    const song = currentSong.value;
    const original = lyrics.value;
    if (!song || !playStat.counted || reviewedLyrics === request || lyricsLoading.value ||
        switchingLyrics.value || original.lines.length < 5) return;
    const valid = () => request === lyricRequest && currentSong.value?.id === song.id &&
      lyrics.value === original && !settingsStore.getLyricOffset(song.hash?.toLowerCase() || song.id);
    if (!valid()) return;
    reviewedLyrics = request;
    void autoAlignPlaybackLyrics(song, original, lyricNeteaseId, valid).then(result => {
      if (valid() && result !== original) lyrics.value = result;
    }).catch(() => {});
  }

  async function loadLyrics(song: Song, neteaseId = '', alternate = false) {
    const request = ++lyricRequest;
    lyricNeteaseId = neteaseId || /^ncm_(\d+)$/.exec(song.id)?.[1] || '';
    switchingLyrics.value = alternate;
    if (alternate) reviewedLyrics = request;
    lyricsLoading.value = !alternate;
    if (!alternate) lyrics.value = { lines: [], hasWordTiming: false, hasTranslation: false, source: 'none' };
    try {
      const parsed = await fetchLyricsForSong(song, { neteaseId: lyricNeteaseId, alternate });
      if (request !== lyricRequest || currentSong.value?.id !== song.id) return;
      if (alternate) {
        const old = lyrics.value;
        const unchanged = parsed.lines.length === old.lines.length && parsed.hasWordTiming === old.hasWordTiming &&
          parsed.lines.every((l, i) => l.startMs === old.lines[i].startMs && l.text === old.lines[i].text);
        if (!parsed.lines.length || unchanged) {
          useUiStore().showToast('暂时没找到更合适的歌词');
          return;
        }
        useUiStore().showToast('已切换歌词');
      }
      lyrics.value = parsed;
    } catch {
      if (alternate && request === lyricRequest) useUiStore().showToast('歌词加载失败，请稍后重试');
    } finally {
      if (request === lyricRequest) {
        lyricsLoading.value = false;
        switchingLyrics.value = false;
        checkPlayingLyrics();
      }
    }
  }

  function changeLyrics() {
    if (!currentSong.value || lyricsLoading.value || switchingLyrics.value) return;
    return loadLyrics(currentSong.value, lyricNeteaseId, true);
  }

  async function refreshSongAvailableQualities(song: Song, expectedSeq: number) {
    if (!song.hash || isDirectAudioUri(song.resolvedUrl)) return;
    try {
      const priv = await kugouApi.getSongPrivilegeLite(song.hash, song.albumId);
      if (expectedSeq !== trackSeq) return;
      const hashes = extractQualityHashesFromPrivilege(priv?.body, song);
      availableQualities.value = extractAvailableQualities(hashes);
    } catch {
      // non-fatal
    }
  }

  async function loadAndPlayCurrent(
    autoPlay = true,
    customStream?: {
      lyricNeteaseId?: string;
      vipCheck?: PlaybackCheck;
      url: string;
      sourceTag: string;
      headers?: Record<string, string>;
      quality?: AudioQuality;
      availableQualities?: AudioQuality[];
      qualityCapReason?: string;
    },
    resumeOptions?: {
      startPositionMs?: number;
      bypassCache?: boolean;
      forceUnblock?: boolean;
      overrideQuality?: AudioQuality;
      isRecovery?: boolean;
      manualCrossfade?: boolean;
      viaNext?: boolean;
      autoAdvance?: boolean;
      silent?: boolean;
      ignoreSongEffect?: boolean;
    },
  ): Promise<boolean> {
    const song = currentSong.value;
    if (!song) return false;
    cancelPendingNext();
    if (prefetchTimer) clearTimeout(prefetchTimer);
    upcomingPreloadSeq++;
    setShuffleNextIndex(-1);

    const isRecovery = Boolean(resumeOptions?.isRecovery);
    const advancing = Boolean(resumeOptions?.autoAdvance || resumeOptions?.viaNext || isFmQueue());
    const resumePosMs = Math.max(0, Math.round(resumeOptions?.startPositionMs || 0));

    // [切歌体验] 手动切歌一律「先停后播」：在解析新流之前立即停掉旧歌，
    // 杜绝上一首的尾音与下一首的开头重叠（用户明确要求手动切歌不得交叠）。
    // 自动连播的淡入淡出由原生双卡座（fade / rhythm）处理，不受此处影响。
    if (!isRecovery && isPlaying.value) {
      void echoPlayer.pause();
    }

    const seq = ++trackSeq;
    beginPlaybackStats(seq, isRecovery);
    silentStartSeq = resumeOptions?.silent ? seq : -1;
    needsRecoveryResumeOnPlay = false;
    playbackStalledReason.value = '';
    playAfterResolve.value = autoPlay;
    isResolving.value = true;
    isBuffering.value = true;
    clearBufferingSlowTimer();
    armResolvingSlowTimer(seq);

    if (!isRecovery) {
      // Unconditionally release any stale song-effect switching lock from the previous track
      songEffectOpSeq += 1;
      clearSongEffectTimers();
      songEffectSwitching.value = false;
      songEffectSlow.value = false;
      recoveryAttemptsForCurrentTrack = 0;
      recoveryInFlight = false;
      lastLiveLyricSent = '';
      lastDesktopLyricKey = '';
      currentTimeMs.value = resumePosMs;
      lastSampleTimeMs.value = resumePosMs;
      lastSampleAt.value = monotonicNow();
      durationMs.value = (song.duration || 0) * 1000;
      sourceTag.value = customStream?.sourceTag || '';
      availableQualities.value = customStream?.availableQualities ?? [];
      activeStreamQuality.value = customStream?.quality ?? null;
      qualityCapReason.value = customStream?.qualityCapReason ?? '';
      activeAudioSpec.value = null;
      songEffectFallbackForCurrent.value = false;

      if (!resumeOptions?.silent) void ensureNotificationReadyForMedia();
      void refreshCoverPalette(song.coverUrl);
      // [音画同步] 立即按新歌清空并加载歌词：标题、封面、歌词在同一切歌瞬间一起切换，
      // 绝不能出现「标题已是新歌、歌词/封面还停在上一首」的串号。
      void loadLyrics(song, customStream?.lyricNeteaseId);
      pushRecent(song);
      void persistQueue();
      void echoPlayer.setFavoriteState(isCurrentFavorite.value);
      void echoPlayer.setPlayModeState(nativeMode.value);
      settingsStore.syncEqToNative?.();
    } else {
      currentTimeMs.value = resumePosMs;
      lastSampleTimeMs.value = resumePosMs;
      lastSampleAt.value = monotonicNow();
    }

    const ui = useUiStore();
    try {
      let playUrl = customStream?.url || '';
      let tag = customStream?.sourceTag || '';
      let headers = customStream?.headers;
      let resolvedQuality = resumeOptions?.overrideQuality || settingsStore.quality;
      let resolvedUnblocked = Boolean(customStream && /解灰|酷狗异版/i.test(customStream.sourceTag || ''));
      let cacheKey: string | undefined;
      let vipCheck: PlaybackCheck | undefined = customStream?.vipCheck;
      let resolvedVariantId = '';
      let resolvedAudioTrackIndex = -1;
      let resolvedEffectId: SongEffectId = 'off';
      let resolvedEffectLabel = '';
      let effectFallback = false;

      const desiredEffect = resumeOptions?.ignoreSongEffect
        ? 'off'
        : sanitizeSongEffectId(settingsStore.songEffectId);

      if (!playUrl && desiredEffect !== 'off' && !resumeOptions?.forceUnblock && song.hash && !isDirectAudioUri(song.resolvedUrl)) {
        const fx = await withDeadline(kugouApi.resolveSongEffectUrl(song, desiredEffect), 3000).catch(() => null);
        if (seq !== trackSeq) return false;
        if (fx?.url) {
          playUrl = fx.url;
          tag = `歌曲音效 · ${fx.label}`;
          resolvedVariantId = desiredEffect;
          resolvedAudioTrackIndex = fx.audioTrackIndex;
          resolvedEffectId = desiredEffect;
          resolvedEffectLabel = fx.label;
          resolvedUnblocked = false;
          cacheKey = undefined;
          void refreshSongAvailableQualities(song, seq);
        } else {
          effectFallback = true;
        }
      }

      if (!playUrl) {
        const resolved = await (advancing ? prepareStream : resolvePlayableStream)(song, resolvedQuality, {
          enableUnblock: pluginRuntime.hasAudioResolvers(),
          bypassCache: resumeOptions?.bypassCache,
          forceUnblock: resumeOptions?.forceUnblock,
          sourcePriority: settingsStore.audioSourcePriority,
        });
        if (seq !== trackSeq) return false;
        if (!resolved.url || (advancing && resolved.sourceTag === '试听片段')) throw new NoPlayableSourceError();
        // A tap on Next can beat the prefetch worker. Join its in-flight read.
        if (advancing && !isRecovery && !isDirectAudioUri(resolved.url) && !await probeIntro(resolved)) {
          throw new NoPlayableSourceError();
        }
        if (seq !== trackSeq) return false;
        playUrl = resolved.url;
        tag = resolved.sourceTag;
        if (resolved.sourcePlatform === 'netease' && resolved.externalId && resolved.externalId !== lyricNeteaseId) {
          void loadLyrics(song, resolved.externalId);
        }
        headers = resolved.headers;
        resolvedQuality = resolved.quality;
        resolvedUnblocked = resolved.isUnblocked;
        if (!resolvedUnblocked || resolved.vipCheck?.version === 'netease') vipCheck = resolved.vipCheck;
        cacheKey = resolved.cacheKey;
        availableQualities.value = resolved.availableQualities ?? [];
        activeStreamQuality.value = resolved.quality;
        qualityCapReason.value = resolved.qualityCapReason ?? '';
        lastOriginalSourceTag = resolved.sourceTag;
      } else if (customStream) {
        if (customStream.quality) {
          resolvedQuality = customStream.quality;
          activeStreamQuality.value = customStream.quality;
        }
        if (customStream.availableQualities) {
          availableQualities.value = customStream.availableQualities;
        }
        if (customStream.qualityCapReason !== undefined) {
          qualityCapReason.value = customStream.qualityCapReason;
        }
      }

      if (!cacheKey && !resolvedVariantId) {
        cacheKey = buildAudioCacheKey(song, resolvedQuality, tag, resolvedUnblocked);
      }
      activeTrackCacheKey = cacheKey || '';
      activeTrackIsUnblocked = resolvedUnblocked;
      activeSongEffectId.value = resolvedEffectId;
      activeSongEffectLabel.value = resolvedEffectLabel;
      activeSongEffectUrl = resolvedEffectId !== 'off' ? playUrl : '';
      songEffectFallbackForCurrent.value = effectFallback;
      sourceTag.value = tag;

      // Sync native session + centered 1200-track catalog IMMEDIATELY before starting ExoPlayer
      // so turning off the screen right after tapping Play NEVER leaves native blind (eliminates 1-song stop).
      syncNativeContextAndCatalog(true);
      const nativeQueueIndex = toNativeCatalogIndex(currentIndex.value);

      await echoPlayer.setRepeatOne(playMode.value === 'repeat-one');
      if (seq !== trackSeq) return false;
      // 手动切歌一律硬切：直接加载新曲替换旧曲（旧曲已在上方暂停），
      // 不再对旧曲做交叉淡入，避免两首歌同时在响。
      const submittedPlay = playAfterResolve.value;
      await echoPlayer.load({
        vipCheck,
        url: playUrl,
        headers,
        metadata: {
          title: song.title,
          artist: song.artist,
          album: song.album,
          coverUrl: song.coverUrl,
          durationMs: (song.duration || 0) * 1000,
        },
        autoPlay: submittedPlay,
        trackSeq: seq,
        cacheKey,
        queueIndex: nativeQueueIndex,
        startPositionMs: resumePosMs,
        isRecovery,
        variantId: resolvedVariantId || undefined,
        audioTrackIndex: resolvedVariantId ? resolvedAudioTrackIndex : undefined,
        resolvedAtMs: Date.now(),
        songId: song.id,
        hash: song.hash || '',
        albumId: song.albumId || '',
        mixSongId: song.mixSongId || 0,
      });
      if (seq === trackSeq) {
        clearDeferredSources(song);
        if (playbackSpeed.value !== 1) {
          void echoPlayer.setSpeed(playbackSpeed.value);
        }
        // A successful load only means the native player accepted the URL.
        // Wait for playback progress before resetting the failure limit.
        if (!advancing) autoSkipStreak = 0;
        // A tap may arrive while the load is crossing the native bridge.
        if (playAfterResolve.value !== submittedPlay) {
          if (playAfterResolve.value) void echoPlayer.play();
          else void echoPlayer.pause();
        }
        isPlaying.value = playAfterResolve.value;
        scheduleNextTrackPrefetch(seq, 0);
        if (
          !isFmQueue() &&
          queueSource.value !== 'favorites' &&
          playMode.value !== 'repeat-one' &&
          !/^(playlist:|ne-|local-|rank:|short-video)/.test(queueSource.value) &&
          queue.value.length < 20 &&
          playAfterResolve.value
        ) {
          void fillShortQueue();
        }
      }
      return true;
    } catch (err: any) {
      if (seq !== trackSeq) return false;
      if (!isRecovery) {
        const exhausted = err instanceof NoPlayableSourceError;
        const online = useNetworkStore().isOnline;
        const remove = exhausted || (isFmQueue() && !song.queuedByUser);
        if (remove && online) deferSource(song);
        const canAutoSkip = online && playAfterResolve.value && advancing &&
          (!isFmQueue() || currentIndex.value + 1 < queue.value.length) && queue.value.length > 1 &&
          autoSkipStreak < (exhausted ? MAX_AUTO_SKIP_STREAK : Math.min(MAX_AUTO_SKIP_STREAK, queue.value.length - 1));
        if (canAutoSkip) {
          autoSkipStreak += 1;
          if (remove) {
            await advancePastExcluded(item => item === song, true, true);
          } else {
            await next({ autoAdvance: true, silent: resumeOptions?.silent });
          }
          return false;
        }
        autoSkipStreak = 0;
        isPlaying.value = false;
        isBuffering.value = false;
        clearBufferingSlowTimer();
        needsRecoveryResumeOnPlay = true;
        const msg = String(err?.message || '');
        const isTimeout = /超时|timeout|abort/i.test(msg);
        playbackStalledReason.value = !online ? 'offline' : exhausted ? 'unavailable' : isTimeout ? 'timeout' : 'error';
        if (resumeOptions?.silent) return false;
        if (song.isGray && accountsStore.isLoggedIn && !isSongFavorite(song) && useNetworkStore().isOnline) {
          ui.showToast('无版权曲目，点击 ❤️ 收藏后可尝试酷狗官方解锁播放', 3200);
        } else {
          ui.showToast(
            !useNetworkStore().isOnline
              ? '当前无网络连接，联网后可一键重试'
              : isTimeout
                ? '网络加载超时，请点击播放条重试'
                : msg || '当前曲目暂无可用音源',
          );
        }
      }
      return false;
    } finally {
      if (seq === trackSeq) {
        isResolving.value = false;
        clearResolvingSlowTimer();
      }
    }
  }

  async function playSong(song: Song, newQueue?: Song[]) {
    if (isShortSong(song) || isSongDisliked(song)) return;
    cancelFmOpening();
    stopFmFeed();
    echoSystem.haptic('light');
    // [反复点击同一首] 正在播放的歌被再次点击：不打断、不重载；暂停中则仅恢复播放。
    if (!newQueue?.length && isSameSongRef(song, currentSong.value)) {
      if (isPlaying.value) return;
      if (trackSeq > 0) {
        await togglePlay(true);
        return;
      }
    }
    if (newQueue && newQueue.length > 0) {
      const eligible = filterDislikedSongs(newQueue).filter(item => !isShortSong(item));
      const playable = filterUnplayableSongs(eligible, eligible.find(item => isSameSongRef(item, song)));
      queue.value = (playable.length ? playable : [song]).map(resetRecommendationFlag);
      const idx = queue.value.findIndex((s) => s.id === song.id && s.hash === song.hash);
      currentIndex.value = idx >= 0 ? idx : 0;
    } else {
      const existingIdx = queue.value.findIndex((s) => s.id === song.id && s.hash === song.hash);
      if (existingIdx >= 0) {
        currentIndex.value = existingIdx;
      } else {
        const insertAt = currentIndex.value >= 0 ? currentIndex.value + 1 : 0;
        queue.value.splice(insertAt, 0, resetRecommendationFlag(song));
        currentIndex.value = insertAt;
      }
    }
    if (playMode.value === 'fm') {
      playMode.value = preferredMode;
      activeFmMode.value = '';
      activeFmPoolId.value = -1;
      activeFmStationId.value = '';
    }
    queueSource.value = '';
    await loadAndPlayCurrent(true, undefined, { manualCrossfade: true });
  }

  let rankRequest = 0;
  // Start on the first verified result, then grow just the queue we created.
  // A navigation, FM tap or newer selection must win over an unfinished chart.
  function playVerifiedRank(raw: Song[], source: string, canStart = () => true): Promise<boolean> {
    const request = ++rankRequest;
    const seq = trackSeq;
    const initialQueue = queue.value;
    let owned: Song[] | undefined;
    let started = false;
    const active = () => request === rankRequest && !fmOpening.value &&
      (started ? owned === queue.value : trackSeq === seq && initialQueue === queue.value && canStart());
    return new Promise(resolve => {
      void createRankRefiner(true)(filterRecommendedSongs(raw), verified => {
        // A dislike may arrive while an audio probe is still in flight.
        const songs = filterRecommendedSongs(verified).filter(s => !sourceDeferred(s));
        if (!songs.length || !active()) return;
        if (!owned) {
          started = true;
          void playQueue(songs, 0, undefined, { source });
          if (queue.value !== initialQueue) owned = queue.value;
          resolve(true);
          return;
        }
        const known = new Set(owned.map(getTrackKey));
        const extra = songs.filter(song => !known.has(getTrackKey(song)));
        if (!extra.length) return;
        const remaining = owned.length - currentIndex.value - 1;
        owned.push(...extra);
        syncNativeContextAndCatalog();
        void persistQueue();
        if (remaining < PRELOAD_SIZE && !isResolving.value) scheduleNextTrackPrefetch(trackSeq, 100);
      }, active).then(() => resolve(!active()), () => resolve(false));
    });
  }

  async function playQueue(
    songs: Song[],
    startIndex = 0,
    mode?: PlayMode,
    options?: {
      startPositionMs?: number;
      autoPlay?: boolean;
      skipCrossfade?: boolean;
      fromHandoff?: boolean;
      source?: string;
    },
  ) {
    if (!songs.length) return;
    const source = mode === 'fm' ? 'fm' : options?.source || '';
    const recommendations = isRecommendationSource(source);
    const requested = songs[Math.max(0, Math.min(startIndex, songs.length - 1))];
    const eligible = filterUnplayableSongs(filterDislikedSongs(songs).filter(song =>
      !(recommendations && !song.queuedByUser && blockedArtists.blocks(song))), recommendations ? undefined : requested);
    if (!eligible.length) return;
    if (mode !== 'fm') {
      cancelFmOpening();
      stopFmFeed();
    }
    echoSystem.haptic('light');
    const target = eligible.includes(requested) ? requested : eligible[0];
    pendingIntent = options?.source === 'search' ? { key: getTrackKey(target), points: FM_FEEDBACK.search }
      : mode !== 'fm' && !options?.fromHandoff && recentPlays.value.some(s => isSameSongRef(s, target))
        ? { key: getTrackKey(target), points: FM_FEEDBACK.replay } : undefined;
    // Tapping the same recording in Favorites still changes the queue owner.
    // Replace staged FM tracks without restarting a playing stream.
    if (options?.source === 'favorites' && isSameSongRef(target, currentSong.value) && !options.startPositionMs) {
      const wasFm = isFmQueue();
      queue.value = eligible.map(resetRecommendationFlag);
      currentIndex.value = eligible.indexOf(target);
      queueSource.value = 'favorites';
      if (wasFm) {
        playMode.value = preferredMode;
        activeFmMode.value = '';
        activeFmPoolId.value = -1;
        activeFmStationId.value = '';
      }
      queueEdited();
    }
    // [反复点击同一首] 目标歌曲正是当前正在播放的歌，且非 FM 主动切换、未指定起始进度：
    // 正在播放 → 保持不打断；暂停中 → 仅恢复播放，不从 0 重放。
    if (mode === 'shuffle' && !options?.fromHandoff) void rememberPlayMode(mode);
    if ((!mode || mode === playMode.value) && mode !== 'fm' && !options?.startPositionMs && isSameSongRef(target, currentSong.value)) {
      if (isPlaying.value) return;
      if (trackSeq > 0) {
        await togglePlay(true);
        return;
      }
      // app 被杀死后重启：当前歌已恢复到内存但未加载到 native，
      // 从上次保存的进度续播，而不是从 0 重新开始。
      const resumePos = currentTimeMs.value > 0 ? currentTimeMs.value : 0;
      await loadAndPlayCurrent(true, undefined, { startPositionMs: resumePos });
      return;
    }
    queue.value = eligible.map(resetRecommendationFlag);
    currentIndex.value = eligible.indexOf(target);
    playMode.value = mode === 'fm' && preferredMode === 'sequence' ? 'fm'
      : isPreferredMode(mode) ? mode : preferredMode;
    queueSource.value = source;
    if (!isFmQueue()) {
      activeFmMode.value = '';
      activeFmPoolId.value = -1;
      activeFmStationId.value = '';
    }
    const startPositionMs = Math.max(0, Math.round(options?.startPositionMs || 0));
    const autoPlay = options?.autoPlay !== false;
    const skipCrossfade = Boolean(options?.skipCrossfade || startPositionMs > 0);
    await loadAndPlayCurrent(autoPlay, undefined, {
      startPositionMs,
      manualCrossfade: !skipCrossfade,
    });
  }

  /**
   * Millisecond-accurate cross-device handoff receiver (zero blind setTimeout seek!).
   * - Freezes precisely at the pushed/pulled millisecond so zero lyrics are skipped.
   * - Reuses the currently loaded stream (0ms seek) when both devices are already on the exact same song.
   * - Strips stale/device-local resolvedUrl from remote queue items while preserving valid PC NAS LAN URLs.
   */
  async function applyHandoffState(payload: {
    queue: Song[];
    currentIndex: number;
    positionMs: number;
    isPlaying: boolean;
    playMode?: PlayMode;
  }): Promise<boolean> {
    if (!Array.isArray(payload.queue) || payload.queue.length === 0) return false;
    const sanitizedQueue: Song[] = payload.queue.map((item) => {
      if (item.resolvedUrl && isLanNasAudioUri(item.resolvedUrl)) {
        return { ...item };
      }
      const copy: Song = { ...item };
      delete copy.resolvedUrl;
      return copy;
    });
    const safeIdx = Math.max(0, Math.min(Math.round(payload.currentIndex || 0), sanitizedQueue.length - 1));
    const targetSong = sanitizedQueue[safeIdx];
    const source = payload.playMode === 'fm' ? 'fm' : '';
    if (isShortSong(targetSong) || isSongDisliked(targetSong) || isBlockedPick(targetSong, source)) return false;
    const eligibleQueue = filterDislikedSongs(sanitizedQueue).filter(song =>
      !isShortSong(song) && !isBlockedPick(song, source));
    const eligibleIndex = eligibleQueue.indexOf(targetSong);
    const rawPos = Math.max(0, Math.round(payload.positionMs || 0));
    const targetDurationMs = Math.max(0, (targetSong?.duration || 0) * 1000);
    const targetPosMs = targetDurationMs > 2000 ? Math.min(rawPos, targetDurationMs - 500) : rawPos;
    const shouldPlay = payload.isPlaying !== false;
    const nextMode = payload.playMode || preferredMode;

    const cur = currentSong.value;
    const sameTrackLoaded =
      Boolean(cur && targetSong) &&
      trackSeq > 0 &&
      !playbackStalledReason.value &&
      getTrackKey(cur!) === getTrackKey(targetSong);

    if (sameTrackLoaded) {
      queue.value = eligibleQueue;
      currentIndex.value = eligibleIndex;
      playMode.value = nextMode;
      await seek(targetPosMs, { autoResume: shouldPlay });
      if (!shouldPlay && isPlaying.value) {
        await togglePlay(false);
      } else if (shouldPlay && !isPlaying.value) {
        await togglePlay(true);
      }
      void persistQueue();
      return true;
    }

    await playQueue(eligibleQueue, eligibleIndex, nextMode, {
      startPositionMs: targetPosMs,
      autoPlay: shouldPlay,
      skipCrossfade: true,
      fromHandoff: true,
    });
    return true;
  }

  const fmWaitingNext = ref(false);
  let nextIntent = 0;
  function cancelPendingNext() {
    nextIntent++;
    fmWaitingNext.value = false;
  }
  async function waitForFmNext() {
    const token = ++nextIntent;
    fmWaitingNext.value = true;
    try {
      await refillFmQueue();
      return token === nextIntent;
    } finally {
      if (token === nextIntent) fmWaitingNext.value = false;
    }
  }

  const fmOpening = ref(false);
  let openingFm: Promise<void> | null = null;

  function cancelFmOpening() {
    if (!fmOpening.value) return;
    fmOpening.value = false;
    openingFm = null;
    if (feed && !feed.target) stopFmFeed();
    useUiStore().nowPlayingOpen = false;
  }

  function openPersonalFmPlayer(): Promise<void> {
    const ui = useUiStore();
    ui.openNowPlaying('cover');
    if (openingFm) return openingFm;
    fmOpening.value = !isFmQueue() || !currentSong.value;
    const request = playerRestored.then(async () => {
      if (openingFm !== request) return;
      if (isFmQueue() && currentSong.value) {
        fmOpening.value = false;
        scheduleFmRefill();
        if (!isPlaying.value && !isResolving.value && !isBuffering.value) await togglePlay(true);
        return;
      }
      await playPersonalFm({ mode: 'normal', poolId: 0, station: null });
    }).finally(() => {
      if (openingFm !== request) return;
      openingFm = null;
      if (fmOpening.value) cancelFmOpening();
    });
    openingFm = request;
    return request;
  }

  async function playPersonalFm(override?: {
    mode?: PersonalFmMode;
    poolId?: PersonalFmPoolId;
    station?: FmStationSelection | null;
  }) {
    echoSystem.haptic('medium');
    const ui = useUiStore();
    if (fmOpening.value && feed && !feed.target) cancelFmOpening();
    feed?.finish();
    const opSeq = ++fmSwitchSeq;
    extraCursors.clear();
    fmReserve = [];
    fmSession.length = 0;
    fmQuickSkips = [];
    avoidRemaining = 0;
    if (override) {
      if (override.mode) fmMode.value = override.mode;
      if (override.poolId !== undefined) fmPoolId.value = override.poolId;
      if (override.station !== undefined) fmStation.value = override.station;
      fmMarkList = '';
      void persistFmConfig();
    }
    const batch = createFmFeed(null);
    feed = batch;
    let started: Promise<void> | undefined;
    const ready = batch.nextReady();
    void fetchFmBatchResilient(batch, song => {
      activeFmMode.value = fmMode.value;
      activeFmPoolId.value = fmPoolId.value;
      activeFmStationId.value = fmMode.value === 'radio' ? fmStation.value?.fmid || '' : '';
      started = playQueue([song], 0, 'fm');
      fmOpening.value = false;
    });
    await ready;
    if (opSeq !== fmSwitchSeq) return;
    if (!started) {
      ui.showToast('私人 FM 暂无推荐歌曲，请稍后重试');
      return;
    }
    try {
      await started;
    } catch {
      if (opSeq === fmSwitchSeq) ui.showToast('加载私人 FM 失败');
    }
  }

  function persistDislikes() {
    void echoSystem.kvSetJson(DISLIKED_KEY, Array.from(dislikedKeys.value)).catch(() => {});
  }

  function updateDeviceFavorites(song: Song, removing: boolean) {
    const account = neteaseAccount.value;
    if (account) {
      const matches = account.likes.filter(item => sameRecording(song, item));
      for (const item of matches) {
        const id = account.uid + ':' + item.id;
        if (removing) hiddenNetease.value.add(id);
        else hiddenNetease.value.delete(id);
      }
      if (matches.length) void echoSystem.kvSetJson(HIDDEN_NCM_KEY, [...hiddenNetease.value]).catch(() => {});
      if (matches.length && removing && song.sourcePluginId === NETEASE_ID &&
          !guestFavoriteSongs.value.some(item => sameRecording(song, item))) {
        syncCarBrowseCollections();
        return;
      }
    }
    if (isLocalTrackSong(song)) {
      const key = getLocalFavoriteKey(song);
      localFavorites.value = removing
        ? localFavorites.value.filter(item => getLocalFavoriteKey(item) !== key)
        : [{ ...song, addedAt: Date.now() }, ...localFavorites.value];
      void echoSystem.kvSetJson(LOCAL_FAVORITES_KEY, localFavorites.value).catch(() => {});
    } else {
      const keys = new Set(getFmSongKeys(song));
      guestFavoriteSongs.value = removing
        ? guestFavoriteSongs.value.filter(item => song.sourcePluginId === NETEASE_ID
          ? !sameRecording(song, item) : !getFmSongKeys(item).some(key => keys.has(key)))
        : [{ ...song, addedAt: Date.now() }, ...guestFavoriteSongs.value].slice(0, 500);
      void echoSystem.kvSetJson(GUEST_LIKES_KEY, guestFavoriteSongs.value).catch(() => {});
    }
    syncCarBrowseCollections();
  }

  async function advancePastExcluded(excluded: (song: Song) => boolean, autoPlay: boolean, failed = false) {
    const fm = isFmQueue();
    const target = queue.value;
    const hasNext = () => target.some((item, i) => (!fm || i > currentIndex.value) && !excluded(item));
    if (!hasNext()) {
      // 取消尚未完成的旧歌加载。FM 补歌期间用户可能已切换队列。
      const seq = ++trackSeq;
      beginPlaybackStats(seq);
      isResolving.value = false;
      isBuffering.value = false;
      clearResolvingSlowTimer();
      clearBufferingSlowTimer();
      needsRecoveryResumeOnPlay = true;
      if (fm && autoPlay && !await waitForFmNext()) return;
      if (seq !== trackSeq || target !== queue.value) return;
      if (!hasNext()) {
        // Never leave a rejected last track available to resume from the mini player.
        clearQueue();
        return;
      }
    }

    // 先确定新索引再加载，让原生目录、持久化和预加载使用同一个队列。
    const preview = !fm && playMode.value === 'shuffle' ? upcomingNextSong.value : null;
    let nextIndex = 0;
    const remaining = target.filter((item, index) => {
      if (excluded(item)) return false;
      if (index < currentIndex.value) nextIndex += 1;
      return true;
    });
    if (preview) {
      const cached = remaining.indexOf(preview);
      nextIndex = cached >= 0 ? cached : Math.floor(Math.random() * remaining.length);
    }
    // 保留正在补歌的 FM 队列引用，防止同一次切换重复请求。
    if (fm) target.splice(0, target.length, ...remaining);
    else queue.value = remaining;
    currentIndex.value = nextIndex % remaining.length;
    if (fm) repairFmGaps();
    if (!failed) autoSkipStreak = 0;
    await loadAndPlayCurrent(autoPlay, undefined, { manualCrossfade: true, autoAdvance: autoPlay, silent: true });
  }

  watch(() => blockedArtists.keys, (keys, previous) => {
    // A new block also applies to already staged tracks and in-flight FM refills.
    if (keys.size <= previous.size) {
      if (isFmQueue()) syncNativeContextAndCatalog(true);
      return;
    }
    const current = currentSong.value;
    if (!current) return;
    const source = isFmQueue() ? 'fm' : queueSource.value;
    const excluded = (song: Song) => isBlockedPick(song, source);
    const skip = excluded(current);
    // Keep the array identity for a running refill. Remove the blocked tail
    // before asking FM for another track so it sees the available slots.
    const kept = queue.value.filter((song, i) => i === currentIndex.value || !excluded(song));
    const changed = kept.length !== queue.value.length;
    if (changed) {
      queue.value.splice(0, queue.value.length, ...kept);
      currentIndex.value = kept.indexOf(current);
    }
    if (changed || skip || isFmQueue()) queueEdited(changed);
    if (skip) {
      const autoPlay = isResolving.value ? playAfterResolve.value : isPlaying.value;
      void echoPlayer.pause().catch(() => {});
      isPlaying.value = false;
      void advancePastExcluded(excluded, autoPlay);
    }
  });

  async function dislikeCurrentTrack() {
    const song = currentSong.value;
    if (!song || isDisliking.value) return;
    pendingDislike.value = song;
    try {
      void echoPlayer.pause().catch(() => {});
      echoSystem.haptic('light');
      isPlaying.value = false;
      upcomingPreloadSeq += 1;
      const fm = isFmQueue();
      const remaining = Math.max(0, queue.value.length - currentIndex.value - 1);
      signal(song, FM_FEEDBACK.dislike);
      dislikedKeys.value = new Set([...dislikedKeys.value, ...getFmSongKeys(song), getTrackKey(song),
        ...fmWorkKeys(song).map(key => 'fmwork:' + key)]);
      if (fm) {
        for (let i = queue.value.length - 1; i > currentIndex.value; i--) {
          const next = queue.value[i];
          if (!next.queuedByUser && fmWorkKeys(next).some(key => dislikedKeys.value.has('fmwork:' + key))) queue.value.splice(i, 1);
        }
      }
      const advance = advancePastExcluded(isSongDisliked, true);
      persistDislikes();
      if (isSongFavorite(song) && (usesDeviceFavorites.value || isLocalTrackSong(song))) {
        updateDeviceFavorites(song, true);
      } else {
        syncCarBrowseCollections();
      }
      if (fm && song.hash && (!song.fm || song.fm.source === 'kugou')) {
        // 反馈始终绑定点击时的歌曲，网络返回不参与切歌。
        void kugouApi.getPersonalFm({
          mode: fmMode.value === 'small' || fmMode.value === 'peak' ? fmMode.value : 'normal',
          songPoolId: song.fm?.lane === 'explore' ? 2 : song.fm?.lane === 'style' ? 1 : fmPoolId.value,
          action: 'garbage',
          hash: song.hash,
          songid: song.mixSongId ? String(song.mixSongId) : undefined,
          markList: song.fm?.lane === 'explore' ? extraCursors.get(2) : song.fm?.lane === 'style' ? extraCursors.get(1) : fmMarkList,
          remainSongcnt: remaining,
        }).catch(() => {});
      }
      await advance;
    } finally {
      if (pendingDislike.value === song) pendingDislike.value = null;
    }
  }

  function clearDislikes() {
    dislikedKeys.value = new Set();
    persistDislikes();
    syncCarBrowseCollections();
  }

  async function togglePlay(forceState?: boolean) {
    cancelPendingNext();
    if (!currentSong.value) return;
    echoSystem.haptic('light');
    // While resolving, the native session may still represent the previous track.
    if (isResolving.value) {
      playAfterResolve.value = forceState ?? !playAfterResolve.value;
      return;
    }
    // 与 native 真实播放状态对齐，避免负一屏/系统通知/耳机键暂停后
    // JS 侧 isPlaying 仍是 stale true，导致点播放按钮反而触发 pause。
    let target = forceState !== undefined ? forceState : !isPlaying.value;
    if (forceState === undefined) {
      const snap = await echoPlayer.getState().catch(() => null);
      if (snap) {
        target = !snap.isPlaying;
        if (snap.trackSeq >= trackSeq) {
          isPlaying.value = snap.isPlaying;
          isBuffering.value = snap.isBuffering;
        }
      }
    }
    if (target) {
      if (trackSeq === 0) {
        await loadAndPlayCurrent(true, undefined, { startPositionMs: currentTimeMs.value });
        return;
      }
      if (needsRecoveryResumeOnPlay) {
        needsRecoveryResumeOnPlay = false;
        recoveryAttemptsForCurrentTrack = 0;
        await loadAndPlayCurrent(true, undefined, {
          startPositionMs: currentTimeMs.value,
          bypassCache: true,
          isRecovery: true,
        });
        return;
      }
      await echoPlayer.play();
      isPlaying.value = true;
    } else {
      await echoPlayer.pause(true);
      isPlaying.value = false;
    }
  }

  async function handleTrackEnded() {
    if (lastHandledEndedSeq === trackSeq) return;
    lastHandledEndedSeq = trackSeq;
    if (sleepTimerMode.value === 'track') {
      clearSleepTimer();
      isPlaying.value = false;
      useUiStore().showToast('当前曲目已播完，晚安');
      return;
    }
    if (playMode.value === 'repeat-one') {
      await seek(0);
      await echoPlayer.play();
      return;
    }
    await next({ autoAdvance: true });
  }

  async function next(options?: { autoAdvance?: boolean; silent?: boolean }) {
    if (!queue.value.length) return;
    const isAutoAdvance = Boolean(options?.autoAdvance);
    if (!isAutoAdvance) {
      manualSkip();
      autoSkipStreak = 0;
      echoSystem.haptic('light');
    }
    const readyIndex = preparedNext.value ? queue.value.indexOf(preparedNext.value) : -1;
    if (readyIndex >= 0 && readyIndex !== currentIndex.value && playMode.value !== 'repeat-one') {
      currentIndex.value = readyIndex;
    } else if (!isFmQueue() && playMode.value === 'shuffle' && queue.value.length > 1) {
      const nextIdx = pickUpcomingIndex();
      currentIndex.value = nextIdx >= 0 ? nextIdx : 0;
      setShuffleNextIndex(-1);
    } else {
      if (isFmQueue() && currentIndex.value + 1 >= queue.value.length) {
        const seq = trackSeq;
        const target = queue.value;
        if (fmWaitingNext.value || !await waitForFmNext()) return;
        if (seq !== trackSeq || target !== queue.value || !isFmQueue()) return;
        if (currentIndex.value + 1 >= queue.value.length) {
          if (!options?.silent) useUiStore().showToast('私人 FM 暂时没有新歌，稍后可再点下一首');
          return;
        }
      }
      currentIndex.value = (currentIndex.value + 1) % queue.value.length;
    }
    await loadAndPlayCurrent(true, undefined, {
      manualCrossfade: !isAutoAdvance,
      viaNext: true,
      autoAdvance: isAutoAdvance,
      silent: options?.silent,
    });
  }

  async function previous(_forcePrevTrack = true) {
    if (!queue.value.length) return;
    echoSystem.haptic('light');
    currentIndex.value = (currentIndex.value - 1 + queue.value.length) % queue.value.length;
    if (currentSong.value) pendingIntent = { key: getTrackKey(currentSong.value), points: FM_FEEDBACK.replay };
    await loadAndPlayCurrent(true, undefined, { manualCrossfade: true });
  }

  async function seek(positionMs: number, options?: { autoResume?: boolean }) {
    lastStatSampleAt = 0;
    const knownDurMs = durationMs.value || (currentSong.value?.duration ? currentSong.value.duration * 1000 : 0);
    const clamped = Math.max(0, knownDurMs > 0 ? Math.min(knownDurMs, positionMs) : positionMs);
    pendingSeekTargetMs = clamped;
    pendingSeekGuardUntil = Date.now() + 1800;
    currentTimeMs.value = clamped;
    lastSampleTimeMs.value = clamped;
    lastSampleAt.value = monotonicNow();
    if (trackSeq === 0 && currentSong.value) {
      await loadAndPlayCurrent(Boolean(options?.autoResume), undefined, {
        startPositionMs: clamped,
      });
      return;
    }
    await echoPlayer.seek(clamped);
    if (options?.autoResume && !isPlaying.value) {
      await togglePlay(true);
    }
  }

  async function setPlaybackSpeed(speed: number) {
    const clamped = Math.max(0.5, Math.min(2.0, Number(speed) || 1));
    playbackSpeed.value = clamped;
    echoSystem.haptic('selection');
    await echoPlayer.setSpeed(clamped);
    useUiStore().showToast(`播放倍速：${clamped}x`);
  }

  function cyclePlayMode() {
    echoSystem.haptic('selection');
    const order: PreferredMode[] = ['sequence', 'shuffle', 'repeat-one'];
    const idx = order.indexOf(playMode.value === 'fm' ? 'sequence' : playMode.value);
    if (playMode.value === 'fm') {
      activeFmMode.value = '';
      activeFmPoolId.value = -1;
      activeFmStationId.value = '';
    }
    const selected = order[(idx + 1) % order.length];
    void rememberPlayMode(selected);
    playMode.value = selected;
    // A controller may have switched native FM to shuffle before sending
    // this command. Keep it in FM even when the computed mode did not change.
    if (isFmQueue()) void echoPlayer.setPlayModeState(nativeMode.value);
    setShuffleNextIndex(-1);
    void echoPlayer.setRepeatOne(playMode.value === 'repeat-one');
    void flushPersistQueueNow();
    if (trackSeq > 0) scheduleNextTrackPrefetch(trackSeq, 400);
  }

  // Seeking within the existing queue must keep its source, FM cursor and any live refill.
  async function playQueueItem(index: number) {
    const song = queue.value[index];
    if (!song || isShortSong(song) || isSongDisliked(song)) return;
    if (index === currentIndex.value) {
      if (!isPlaying.value) await togglePlay(true);
      return;
    }
    autoSkipStreak = 0;
    setShuffleNextIndex(-1);
    if (index < currentIndex.value) pendingIntent = { key: getTrackKey(song), points: FM_FEEDBACK.replay };
    currentIndex.value = index;
    await loadAndPlayCurrent(true, undefined, { manualCrossfade: true });
  }

  const queueKeys = computed(() => new Set(queue.value.flatMap(getFmSongKeys)));

  function isInQueue(song: Song) {
    return getFmSongKeys(song).some(key => queueKeys.value.has(key));
  }

  function queueCandidates(songs: Song[]) {
    const seen = new Set<string>();
    return filterUnplayableSongs(filterDislikedSongs(songs)).filter(song => {
      const keys = getFmSongKeys(song);
      if (!keys.length || keys.some(key => seen.has(key) || queueKeys.value.has(key))) return false;
      keys.forEach(key => seen.add(key));
      return true;
    });
  }

  // A playlist's background checks may finish after playback has started,
  // including rows well beyond the twelve tracks staged by the player.
  function pruneUnavailablePlaylist(source: string) {
    if (source !== queueSource.value || !currentSong.value || !useNetworkStore().isOnline) return;
    const target = queue.value;
    const current = currentIndex.value;
    const keep = (s: Song, i: number) => i === current || s.queuedByUser ||
      (i < current && playMode.value !== 'shuffle') || (!sourceDeferred(s) && getCachedPlayability(s) !== false);
    const kept = target.filter(keep);
    if (kept.length === target.length) return;
    currentIndex.value = target.slice(0, current).filter(keep).length;
    queue.value = kept;
    queueEdited();
  }

  // Removing an unavailable row can bring two credits together. Only move
  // later automatic picks into a conflict, preserving the playhead and pins.
  function repairFmGaps() {
    if (!isFmQueue() || !mixedFm() || currentIndex.value < 0) return false;
    const target = queue.value;
    let changed = false;
    for (let i = currentIndex.value + 1; i < target.length; i++) {
      const song = target[i];
      if (song.queuedByUser || !song.fm) continue;
      const before = target.slice(Math.max(0, i - 19), i);
      const level = fmWindowTier(song, before);
      if (!level) continue;
      const options = target.slice(i + 1).filter(s => s.fm && !s.queuedByUser);
      const pick = mixFmSongs(options, before, 1, { maxTier: level - 1 })[0];
      if (!pick) continue;
      target[target.indexOf(pick, i + 1)] = song;
      target[i] = pick;
      changed = true;
    }
    return changed;
  }

  function queueEdited(repair = false) {
    if (repair) repairFmGaps();
    // Invalidate both an in-flight resolver and the already staged native track.
    upcomingPreloadSeq++;
    preparedNext.value = undefined;
    preparedWindow = [];
    upcomingTrackMeta.clear();
    const next = currentIndex.value + 1;
    setShuffleNextIndex(queue.value[next]?.queuedByUser ? next : -1);
    syncNativeContextAndCatalog(true);
    void persistQueue();
    if (trackSeq > 0) {
      void echoPlayer.syncUpcomingTracks([], trackSeq);
      scheduleNextTrackPrefetch(trackSeq);
    }
  }

  function insertNext(songs: Song[]) {
    queue.value.splice(currentIndex.value + 1, 0, ...songs.map(song => ({ ...song, queuedByUser: true, autoRecommended: false })));
    queueEdited();
  }

  function appendToQueue(songs: Song[]) {
    const additions = queueCandidates(songs);
    if (!additions.length) return 0;
    if (!queue.value.length) {
      void playQueue(additions.map((song, i) => i ? { ...song, queuedByUser: true } : song));
    } else {
      insertNext(additions);
    }
    return additions.length;
  }

  // Keep explicit playlists intact, append only verified tracks to a short
  // queue. Never let a response from a previous queue change a new one.
  let filling: Song[] | undefined;
  async function fillShortQueue() {
    const target = queue.value;
    const seed = currentSong.value;
    if (!seed || filling === target || queueSource.value === 'favorites' || playMode.value === 'repeat-one') return;
    if (isFmQueue()) {
      if (target.length - currentIndex.value - 1 < QUEUE_TARGET) await refillFmQueue();
      return;
    }
    if (/^(playlist:|ne-|local-|rank:|short-video)/.test(queueSource.value) || target.length >= 20 || isLocalTrackSong(seed)) return;
    filling = target;
    const active = () => target === queue.value && !isFmQueue() && target.length > 0 && target.length < QUEUE_TARGET;
    try {
      const addGroup = async (songs: Song[]) => {
        if (!active()) return;
        const candidates = preferUnheard(
          filterFmVersions(filterFreshFmSongs(queueCandidates(filterRecommendedSongs(songs)), target), target),
          recentPlays.value,
        );
        await visitPlayableSongs(candidates, active, song => {
          const songWorks = fmWorkKeys(song);
          if (
            !active() ||
            sourceDeferred(song) ||
            isInQueue(song) ||
            isSongDisliked(song) ||
            blockedArtists.blocks(song) ||
            (songWorks.length > 0 && target.some(item => fmWorkKeys(item).some(key => songWorks.includes(key))))
          ) return;
          target.push({ ...song, autoRecommended: true });
          syncNativeContextAndCatalog();
          void persistQueue();
          if (target.length <= PRELOAD_SIZE + 1 && trackSeq > 0) scheduleNextTrackPrefetch(trackSeq, 120);
        });
      };
      if (seed.mixSongId) {
        await addGroup(await withDeadline(kugouApi.getRelatedSongs(seed.mixSongId, 1, 30), 4000).catch(() => []));
      }
      if (active() && target.length < 20) {
        await addGroup(await withDeadline(kugouApi.getNewSongs(1, 30), 4000));
      }
    } catch {
      // A failed optional refill must not interrupt playback or clear manual picks.
    } finally {
      if (filling === target) filling = undefined;
    }
  }

  function addToQueueNext(song: Song) {
    if (isSongDisliked(song)) return;
    echoSystem.haptic('light');
    const ui = useUiStore();
    if (!filterUnplayableSongs([song]).length) {
      ui.showToast('该曲目暂无可用音源，已跳过');
      return;
    }
    if (!queue.value.length) {
      void playSong(song);
      return;
    }
    const keys = new Set(getFmSongKeys(song));
    const existing = queue.value.findIndex(s => isSameSongRef(s, song) || getFmSongKeys(s).some(key => keys.has(key)));
    if (existing === currentIndex.value) return;
    if (existing >= 0 && existing !== currentIndex.value) {
      queue.value.splice(existing, 1);
      if (existing < currentIndex.value) currentIndex.value -= 1;
    }
    insertNext([song]);
    ui.showToast('已添加到下一首播放');
  }

  function moveQueueItemNext(index: number) {
    if (index < 0 || index >= queue.value.length || index === currentIndex.value) return;
    echoSystem.haptic('selection');
    const [item] = queue.value.splice(index, 1);
    if (index < currentIndex.value) {
      currentIndex.value -= 1;
    }
    insertNext([item]);
    useUiStore().showToast(`已置顶「${item.title}」为下一首`);
  }

  function reorderQueueItem(fromIndex: number, toIndex: number) {
    if (
      fromIndex < 0 ||
      fromIndex >= queue.value.length ||
      toIndex < 0 ||
      toIndex >= queue.value.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const { queue: reordered, currentIndex: nextCurrent } = reorderQueueWithCurrentIndex(
      queue.value,
      currentIndex.value,
      fromIndex,
      toIndex,
    );
    // Keep the array identity while background work is appending to this queue.
    const start = Math.min(fromIndex, toIndex);
    const end = Math.max(fromIndex, toIndex);
    for (let i = start; i <= end; i++) queue.value[i] = reordered[i];
    currentIndex.value = nextCurrent;
    queueEdited();
  }

  function clearQueue() {
    cancelPendingNext();
    cancelFmOpening();
    stopFmFeed();
    echoSystem.haptic('medium');
    queue.value = [];
    queueSource.value = '';
    preparedWindow = [];
    preparedFor = undefined;
    currentIndex.value = -1;
    setShuffleNextIndex(-1);
    isPlaying.value = false;
    activeFmMode.value = '';
    activeFmPoolId.value = -1;
    activeFmStationId.value = '';
    nativeCatalogOffset = 0;
    void echoPlayer.stop();
    void persistQueue();
  }

  function removeFromQueue(index: number) {
    if (index < 0 || index >= queue.value.length) return;
    echoSystem.haptic('selection');
    const removingCurrent = index === currentIndex.value;
    queue.value.splice(index, 1);
    if (queue.value.length === 0) {
      currentIndex.value = -1;
      void echoPlayer.stop();
      isPlaying.value = false;
    } else if (removingCurrent) {
      currentIndex.value = Math.min(index, queue.value.length - 1);
      void loadAndPlayCurrent(isPlaying.value);
    } else {
      if (index < currentIndex.value) currentIndex.value -= 1;
      queueEdited(true);
      return;
    }
    void persistQueue();
  }

  async function applyUnblockCandidate(song: Song, candidate: UnblockCandidate, pin: boolean) {
    const ui = useUiStore();
    const resolved = await pluginRuntime.resolveAudioCandidate(candidate, settingsStore.quality, song.duration);
    if (!resolved?.url) {
      ui.showToast('该候选音源解析失败，请换一个试试');
      return false;
    }
    clearCachedResolvedStream(song);
    if (pin) {
      await pluginRuntime.pinAudioSource(song, candidate, resolved.url, resolved.headers);
    }
    const tag =
      resolved.sourceTag ||
      candidate.channelLabel ||
      (candidate.channel === 'kugou-alt'
        ? '酷狗异版'
        : `扩展 · ${(candidate.sourcePlatform || 'EXT').toUpperCase()}`);

    const isCurrent = currentSong.value && currentSong.value.hash === song.hash && currentSong.value.id === song.id;
    if (isCurrent) {
      const capQ = resolved.quality || '128';
      await loadAndPlayCurrent(true, {
        url: resolved.url,
        lyricNeteaseId: candidate.sourcePlatform === 'netease' ? candidate.externalId : undefined,
        sourceTag: tag,
        vipCheck: resolved.vipCheck,
        headers: resolved.headers,
        quality: capQ,
        availableQualities: qualitiesUpTo(capQ),
        qualityCapReason: `当前为手动切源「${tag}」 · 最高支持 ${formatQualityShortName(capQ)}`,
      });
    } else {
      await playSong(song);
    }
    echoSystem.haptic('success');
    ui.showToast(pin ? `已切换并锁定：${tag}` : `正在试听：${tag}`);
    return true;
  }

  async function syncFavoritesFromPlaylist(listId: string, tracks: Song[], globalId?: string) {
    favoriteListId.value = listId;
    if (globalId) favoriteGlobalId.value = globalId;
    const set = new Set<string>();
    const fidMap = new Map<string, number>();
    for (const s of tracks) {
      if (s.hash) {
        const key = s.hash.toLowerCase();
        set.add(key);
        if (s.fileId) fidMap.set(key, s.fileId);
      }
    }
    favoriteHashes.value = set;
    favoriteFileIds.value = fidMap;
    syncCarBrowseCollections(tracks);
  }

  async function refreshFavoriteFileId(targetHashLower: string) {
    if (!favoriteListId.value) return;
    try {
      const page = await kugouApi.getPlaylistTracksPaged({
        listId: favoriteListId.value,
        globalCollectionId: favoriteGlobalId.value,
        page: 1,
        pagesize: 30,
      });
      for (const s of page.songs) {
        if (s.hash && s.hash.toLowerCase() === targetHashLower && s.fileId) {
          favoriteFileIds.value.set(targetHashLower, s.fileId);
          break;
        }
      }
    } catch {
      // non-fatal
    }
  }

  function syncFavoriteSnapshotVersion(favKey: string) {
    if (!favKey) return;
    void kugouApi
      .getUserPlaylists()
      .then((pls) => {
        const fav = pls.find((p) => p.isFavorite || p.listId === favoriteListId.value);
        if (fav?.totalVer) {
          void stampPlaylistSnapshotVersion(favKey, fav.totalVer, fav.trackCount);
        }
      })
      .catch(() => {});
  }

  async function ensureFavoriteListReady(): Promise<boolean> {
    if (favoriteListId.value) return true;
    const accounts = useAccountsStore();
    if (!accounts.isLoggedIn) return false;
    try {
      const { usePlaylistsStore } = await import('./playlists');
      const playlistsStore = usePlaylistsStore();
      let fav = playlistsStore.favoritePlaylist;
      if (!fav?.listId) {
        const list = await playlistsStore.fetchPlaylists(true);
        fav = list.find((p) => p.isFavorite) || playlistsStore.favoritePlaylist;
      }
      if (fav?.listId) {
        favoriteListId.value = fav.listId;
        if (fav.globalCollectionId) favoriteGlobalId.value = fav.globalCollectionId;
        const favKey = fav.globalCollectionId || fav.listId;
        const snap = await readPlaylistSnapshot(favKey).catch(() => null);
        if (snap?.songs?.length && favoriteHashes.value.size === 0) {
          await syncFavoritesFromPlaylist(fav.listId, snap.songs, fav.globalCollectionId);
        }
        return true;
      }
    } catch {
      // non-fatal
    }
    return Boolean(favoriteListId.value);
  }

  async function toggleFavorite(song: Song) {
    const ui = useUiStore();
    const accounts = useAccountsStore();
    const removing = isSongFavorite(song);
    if (!removing && (isSongDisliked(song) || fmWorkKeys(song).some(key => dislikedKeys.value.has('fmwork:' + key)))) {
      const keys = new Set(getFmSongKeys(song));
      keys.add(getTrackKey(song));
      fmWorkKeys(song).forEach(key => keys.add('fmwork:' + key));
      dislikedKeys.value = new Set([...dislikedKeys.value].filter(key => !keys.has(key)));
      persistDislikes();
    }

    if (isLocalTrackSong(song) || usesDeviceFavorites.value) {
      echoSystem.haptic(removing ? 'selection' : 'success');
      updateDeviceFavorites(song, removing);
      return;
    }

    const key = song.hash?.toLowerCase();
    if (!key) return;
    if (!favoriteListId.value) {
      await ensureFavoriteListReady();
    }
    if (accounts.sessionExpired) {
      ui.showToast('登录状态已过期，请重新登录后再收藏', 2600);
      ui.loginModalOpen = true;
      return;
    }
    if (!favoriteListId.value) {
      ui.showToast('“我喜欢”歌单暂未同步成功，请稍后重试');
      return;
    }
    const favSnapKey = favoriteGlobalId.value || favoriteListId.value;

    if (favoriteHashes.value.has(key)) {
      echoSystem.haptic('selection');
      let fileId = song.fileId || favoriteFileIds.value.get(key);
      if (!fileId) {
        await refreshFavoriteFileId(key);
        fileId = favoriteFileIds.value.get(key);
      }
      try {
        if (fileId) {
          const res = await kugouApi.removeTracksFromPlaylist(favoriteListId.value, [fileId]);
          if (accounts.sessionExpired || Number(res?.body?.status ?? 1) === 0) {
            ui.showToast(accounts.sessionExpired ? '登录状态已过期，请重新登录' : '取消收藏失败，请稍后重试');
            if (accounts.sessionExpired) ui.loginModalOpen = true;
            return;
          }
        }
        cloudFavorites.value = cloudFavorites.value.filter(item => item.hash?.toLowerCase() !== key);
        favoriteHashes.value.delete(key);
        favoriteFileIds.value.delete(key);
        favoriteHashes.value = new Set(favoriteHashes.value);
        await removeSongsFromPlaylistSnapshot(favSnapKey, [{ ...song, fileId }]);
        syncFavoriteSnapshotVersion(favSnapKey);
      } catch {
        ui.showToast('取消收藏失败，请检查网络');
      }
      return;
    }

    echoSystem.haptic('success');
    try {
      const res = await kugouApi.addTracksToPlaylist(favoriteListId.value, [song]);
      if (accounts.sessionExpired) {
        ui.showToast('登录状态已过期，请重新登录后再收藏', 2600);
        ui.loginModalOpen = true;
        return;
      }
      const b = res?.body;
      if (b && Number(b.status ?? 1) === 0 && Number(b.error_code ?? b.errcode ?? 0) !== 0) {
        ui.showToast(String(b.error || b.errmsg || '收藏失败，请检查登录状态'));
        return;
      }
      cloudFavorites.value = [song, ...cloudFavorites.value];
      favoriteHashes.value.add(key);
      favoriteHashes.value = new Set(favoriteHashes.value);
      await prependSongsToPlaylistSnapshot(favSnapKey, [song]);
      clearCachedResolvedStream(song);
      void refreshFavoriteFileId(key);
      syncFavoriteSnapshotVersion(favSnapKey);

      // Respectful KuGou Concept Favorite-to-Unlock: if this gray/trial/stalled track is active, immediately re-resolve!
      const isCurrentTarget =
        currentSong.value &&
        ((currentSong.value.hash && currentSong.value.hash.toLowerCase() === key) ||
          currentSong.value.id === song.id);
      const shouldRetryUnlock =
        isCurrentTarget &&
        (Boolean(song.isGray) ||
          sourceTag.value === '试听片段' ||
          playbackStalledReason.value === 'error' || playbackStalledReason.value === 'unavailable' ||
          needsRecoveryResumeOnPlay);
      if (shouldRetryUnlock) {
        void loadAndPlayCurrent(true, undefined, { bypassCache: true });
      }
    } catch {
      ui.showToast('收藏失败，请检查网络或登录状态');
    }
  }

  function cancelSongEffectSwitch() {
    songEffectOpSeq += 1;
    clearSongEffectTimers();
    songEffectSwitching.value = false;
    songEffectSlow.value = false;
    settingsStore.songEffectId = activeSongEffectId.value;
  }

  async function retryCurrentPlayback(): Promise<boolean> {
    if (!currentSong.value) return false;
    needsRecoveryResumeOnPlay = false;
    playbackStalledReason.value = '';
    recoveryAttemptsForCurrentTrack = 0;
    return loadAndPlayCurrent(true, undefined, {
      startPositionMs: currentTimeMs.value,
      bypassCache: true,
      isRecovery: currentTimeMs.value > 0,
    });
  }

  function recoverOnNetworkRestored() {
    // Release any stuck slow/switching states immediately when network returns
    if (songEffectSwitching.value && songEffectSlow.value) {
      cancelSongEffectSwitch();
    }
    if (isResolvingSlow.value) {
      clearResolvingSlowTimer();
    }
    if (isBufferingSlow.value && !isPlaying.value) {
      clearBufferingSlowTimer();
    }
    // If playback had stopped specifically due to offline/timeout while waiting to resume, auto-retry cleanly
    if (currentSong.value && needsRecoveryResumeOnPlay && (playbackStalledReason.value === 'offline' || playbackStalledReason.value === 'timeout')) {
      void retryCurrentPlayback();
    }
  }

  async function applySongEffect(rawEffectId: SongEffectId): Promise<boolean> {
    const effectId = sanitizeSongEffectId(rawEffectId);
    const ui = useUiStore();
    settingsStore.songEffectId = effectId;
    echoSystem.haptic('selection');

    const song = currentSong.value;
    if (!song || trackSeq <= 0) {
      songEffectOpSeq += 1;
      clearSongEffectTimers();
      songEffectSwitching.value = false;
      songEffectSlow.value = false;
      activeSongEffectId.value = 'off';
      activeSongEffectLabel.value = '';
      activeSongEffectUrl = '';
      songEffectFallbackForCurrent.value = false;
      return true;
    }

    if (effectId !== 'off' && (!song.hash || isDirectAudioUri(song.resolvedUrl))) {
      songEffectOpSeq += 1;
      clearSongEffectTimers();
      songEffectSwitching.value = false;
      songEffectSlow.value = false;
      activeSongEffectId.value = 'off';
      activeSongEffectLabel.value = '';
      activeSongEffectUrl = '';
      songEffectFallbackForCurrent.value = true;
      ui.showToast('本地音频暂不支持云端歌曲音效');
      return false;
    }

    // Independent monotonic opSeq (decoupled from trackSeq!) so inner loadAndPlayCurrent()
    // or preemption by a newer user tap can NEVER leave songEffectSwitching stuck at true.
    const opSeq = ++songEffectOpSeq;
    const reqSongKey = song.hash || song.id;
    clearSongEffectTimers();
    songEffectSwitching.value = true;
    songEffectSlow.value = false;
    songEffectSlowTimer = setTimeout(() => {
      songEffectSlowTimer = null;
      if (opSeq === songEffectOpSeq && songEffectSwitching.value) {
        songEffectSlow.value = true;
      }
    }, 2500);

    const isStale = () => opSeq !== songEffectOpSeq || (currentSong.value?.hash || currentSong.value?.id) !== reqSongKey;
    const runWithEffectTimeout = <T>(p: Promise<T>, timeoutMs = 12000): Promise<T | null> => {
      let t: ReturnType<typeof setTimeout> | null = null;
      return Promise.race<T | null>([
        p,
        new Promise<null>((resolve) => {
          t = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]).finally(() => {
        if (t !== null) clearTimeout(t);
      });
    };

    try {
      if (effectId === 'off') {
        const hadVariant = activeSongEffectId.value !== 'off';
        const restored = hadVariant
          ? Boolean(await runWithEffectTimeout(echoPlayer.restoreOriginalTrackStream(), 8000))
          : true;
        if (isStale()) return false;
        if (restored) {
          activeSongEffectId.value = 'off';
          activeSongEffectLabel.value = '';
          activeSongEffectUrl = '';
          songEffectFallbackForCurrent.value = false;
          if (lastOriginalSourceTag) sourceTag.value = lastOriginalSourceTag;
          scheduleNextTrackPrefetch(trackSeq, 0);
          return true;
        }
        // Track was loaded directly as a variant stream (e.g. after track switch) — reload original in-place
        const reloaded = await runWithEffectTimeout(
          loadAndPlayCurrent(isPlaying.value, undefined, {
            startPositionMs: currentTimeMs.value,
            isRecovery: true,
            ignoreSongEffect: true,
          }),
          12000,
        );
        return Boolean(reloaded);
      }

      // Fast 0ms in-place MKV track switch between 伴奏 (Track 0) <-> 人声 (Track 1)
      if (
        (effectId === 'accompany' || effectId === 'vocal') &&
        (activeSongEffectId.value === 'accompany' || activeSongEffectId.value === 'vocal') &&
        activeSongEffectUrl
      ) {
        const nextIdx = effectId === 'accompany' ? 0 : 1;
        const ok = Boolean(
          await runWithEffectTimeout(
            echoPlayer.selectVariantAudioTrack({ audioTrackIndex: nextIdx, variantId: effectId }),
            6000,
          ),
        );
        if (isStale()) return false;
        if (ok) {
          const label = getSongEffectLabel(effectId);
          activeSongEffectId.value = effectId;
          activeSongEffectLabel.value = label;
          songEffectFallbackForCurrent.value = false;
          sourceTag.value = `歌曲音效 · ${label}`;
          scheduleNextTrackPrefetch(trackSeq, 0);
          return true;
        }
      }

      const fx = await runWithEffectTimeout(kugouApi.resolveSongEffectUrl(song, effectId).catch(() => null), 12000);
      if (isStale()) return false;
      if (!fx?.url) {
        const isOffline = !useNetworkStore().isOnline;
        if (isOffline) {
          settingsStore.songEffectId = activeSongEffectId.value;
          ui.showToast('当前无网络连接，请联网后重试切换音效');
          return false;
        }
        songEffectFallbackForCurrent.value = true;
        const label = getSongEffectLabel(effectId);
        if (activeSongEffectId.value !== 'off') {
          const restored = Boolean(await runWithEffectTimeout(echoPlayer.restoreOriginalTrackStream(), 8000));
          if (isStale()) return false;
          if (!restored) {
            await runWithEffectTimeout(
              loadAndPlayCurrent(isPlaying.value, undefined, {
                startPositionMs: currentTimeMs.value,
                isRecovery: true,
                ignoreSongEffect: true,
              }),
              12000,
            );
          } else {
            activeSongEffectId.value = 'off';
            activeSongEffectLabel.value = '';
            activeSongEffectUrl = '';
            if (lastOriginalSourceTag) sourceTag.value = lastOriginalSourceTag;
          }
        }
        scheduleNextTrackPrefetch(trackSeq, 0);
        ui.showToast(`当前歌曲暂不支持「${label}」或网络超时，已保留原声`);
        return false;
      }

      const swapped = await runWithEffectTimeout(
        echoPlayer.swapTrackVariantStream({
          url: fx.url,
          variantId: effectId,
          audioTrackIndex: fx.audioTrackIndex,
        }),
        12000,
      );
      if (isStale()) return false;
      if (swapped?.ok) {
        activeSongEffectId.value = effectId;
        activeSongEffectLabel.value = fx.label;
        activeSongEffectUrl = fx.url;
        songEffectFallbackForCurrent.value = false;
        sourceTag.value = `歌曲音效 · ${fx.label}`;
        scheduleNextTrackPrefetch(trackSeq, 0);
        return true;
      }

      // Fallback for non-native preview or unavailable swap
      const fallbackOk = await runWithEffectTimeout(
        loadAndPlayCurrent(isPlaying.value, undefined, {
          startPositionMs: currentTimeMs.value,
          isRecovery: true,
        }),
        12000,
      );
      return Boolean(fallbackOk);
    } finally {
      if (opSeq === songEffectOpSeq) {
        clearSongEffectTimers();
        songEffectSwitching.value = false;
        songEffectSlow.value = false;
      }
    }
  }

  async function resetAllAudioEffects(): Promise<void> {
    echoSystem.haptic('selection');
    settingsStore.resetEq();
    settingsStore.clearSpatialEffectState();
    if (settingsStore.songEffectId !== 'off' || activeSongEffectId.value !== 'off') {
      await applySongEffect('off');
    }
    useUiStore().showToast('已恢复纯音原声');
  }

  function getInterpolatedTimeMs(): number {
    if (!isPlaying.value || isBuffering.value) return currentTimeMs.value;
    if (lastSampleAt.value <= 0) return currentTimeMs.value;
    const elapsed = Math.max(0, Math.min(450, monotonicNow() - lastSampleAt.value));
    return currentTimeMs.value + elapsed * (playbackSpeed.value || 1);
  }

  return {
    queue,
    currentIndex,
    currentSong,
    upcomingNextSong,
    playMode,
    queueSource,
    fmMode,
    fmPoolId,
    fmStation,
    lastFmSong,
    activeFmMode,
    activeFmPoolId,
    activeFmStationId,
    fmSummaryLabel,
    currentUsesVip,
    currentVipGrant: computed(() => vipHistory.activeGrant),
    isPlaying,
    playbackRequested,
    isBuffering,
    isResolving,
    isResolvingSlow,
    isBufferingSlow,
    playbackStalledReason,
    currentTimeMs,
    durationMs,
    audioEnergy,
    audioEnvelope,
    audioSpectrum,
    playbackSpeed,
    sourceTag,
    availableQualities,
    activeStreamQuality,
    qualityCapReason,
    selectQualityForCurrentTrack,
    activeSongEffectId,
    activeSongEffectLabel,
    songEffectSwitching,
    songEffectSlow,
    songEffectFallbackForCurrent,
    palette,
    climaxRange,
    lyrics,
    lyricsLoading,
    switchingLyrics,
    changeLyrics,
    recentPlays,
    visibleRecentPlays,
    localFavorites,
    guestFavoriteSongs,
    deviceFavoriteSongs,
    neteaseSummary,
    shuffleFavorites,
    usesDeviceFavorites,
    localFavoriteKeys,
    favoriteHashes,
    isSongFavorite,
    isCurrentFavorite,
    dislikedKeys,
    isSongDisliked,
    filterDislikedSongs,
    filterRecommendedSongs,
    isDisliking,
    clearDislikes,
    sleepTimerMode,
    sleepRemainingSec,
    sleepTimerBadge,
    sleepGuardActive,
    loudnessTelemetry,
    activeAudioSpec,
    hydrate,
    playSong,
    playQueue,
    playQueueItem,
    playVerifiedRank,
    applyHandoffState,
    playPersonalFm,
    openPersonalFmPlayer,
    warmPersonalFm,
    fmWaitingNext,
    fmFilling,
    fmOpening,
    cancelFmOpening,
    setPersonalFmPreferences,
    dislikeCurrentTrack,
    togglePlay,
    next,
    previous,
    seek,
    jumpToClimax,
    setPlaybackSpeed,
    cyclePlayMode,
    addToQueueNext,
    isInQueue,
    queueCandidates,
    pruneUnavailablePlaylist,
    appendToQueue,
    fillShortQueue,
    moveQueueItemNext,
    reorderQueueItem,
    clearQueue,
    removeFromQueue,
    applyUnblockCandidate,
    syncFavoritesFromPlaylist,
    ensureFavoriteListReady,
    toggleFavorite,
    setSleepTimer,
    clearSleepTimer,
    clearRecentPlays,
    applySongEffect,
    cancelSongEffectSwitch,
    retryCurrentPlayback,
    recoverOnNetworkRestored,
    resetAllAudioEffects,
    syncNativeContextAndCatalog,
    syncCarBrowseCollections,
    reconcileNativeStateFromService,
    getInterpolatedTimeMs,
  };
});
