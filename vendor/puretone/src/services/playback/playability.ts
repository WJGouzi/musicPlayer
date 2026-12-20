import type { AudioQuality, Song } from '@/types/music';
import { echoSystem } from '@/native/echoSystem';
import { PREPARE_CONCURRENCY, prepareStream, runPool } from './streamPreparation';
import { getTrackKey } from './trackUtils';
import {
  clearKugouStreams,
  clearCachedResolvedStream,
  NoPlayableSourceError,
  isDirectAudioUri,
  isLanNasAudioUri,
  isLocalAudioUri,
} from './urlResolver';

/**
 * 预解析可播放性缓存：
 * 列表在渲染前对每首歌预解析一次，只有真正能找到音源的歌曲才会展示。
 * 结论按歌曲身份持久化 24 小时，避免每次进列表都重复联网探测。
 */
const PLAYABILITY_CACHE_KEY = 'playback.playability.v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PROBE_CONCURRENCY = 4;
const EMIT_THROTTLE_MS = 320;
export const MIN_SONG_DURATION_SECONDS = 60;

export function isShortSong(song: Pick<Song, 'duration'>): boolean {
  const duration = Number(song.duration);
  return Number.isFinite(duration) && duration > 0 && duration < MIN_SONG_DURATION_SECONDS;
}

interface PlayabilityRecord {
  ok: boolean;
  at: number;
}

const verdicts = new Map<string, PlayabilityRecord>();
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function songIdentity(song: Song): string {
  return getTrackKey(song) || String(song.id || '').trim();
}

// A temporary absence of sources is not a 24-hour playability verdict.
// Share it between playlist probes, FM startup and the running queue only.
const failedSources = new Map<string, number>();

export function deferSource(song: Song) {
  clearCachedResolvedStream(song);
  const now = Date.now();
  for (const [key, until] of failedSources) if (until <= now) failedSources.delete(key);
  failedSources.set(songIdentity(song), now + 3 * 60_000);
}

export function sourceDeferred(song: Song) {
  return (failedSources.get(songIdentity(song)) || 0) > Date.now();
}

export function clearDeferredSources(song?: Song) {
  if (song) failedSources.delete(songIdentity(song));
  else failedSources.clear();
}

function noteProbeFailure(song: Song, err: unknown) {
  if (err instanceof NoPlayableSourceError && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    deferSource(song);
  }
}

function isRecordExpired(record: PlayabilityRecord): boolean {
  return Date.now() - record.at > CACHE_TTL_MS;
}

/** 本地 / NAS / 直链音频天然可播，无需联网探测。 */
export function isAlwaysPlayable(song: Song): boolean {
  const url = song.resolvedUrl || '';
  return isLocalAudioUri(url) || isLanNasAudioUri(url) || isDirectAudioUri(url);
}

async function hydrateCache(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await echoSystem.kvGetJson<Record<string, PlayabilityRecord>>(
        PLAYABILITY_CACHE_KEY,
        {},
      );
      const now = Date.now();
      for (const [key, record] of Object.entries(raw || {})) {
        if (
          record &&
          typeof record.ok === 'boolean' &&
          typeof record.at === 'number' &&
          now - record.at <= CACHE_TTL_MS
        ) {
          if ((verdicts.get(key)?.at ?? 0) < record.at) verdicts.set(key, record);
        }
      }
    } catch {
      // 缓存损坏时静默忽略，走实时探测
    }
    hydrated = true;
  })();
  return hydratePromise;
}

// A previous account or a preview-only result can otherwise hide a song for 24 hours.
export async function resetKugouPlayability(): Promise<void> {
  clearKugouStreams();
  clearDeferredSources();
  await hydrateCache();
  for (const [key, record] of verdicts) {
    if (!record.ok) verdicts.delete(key);
  }
  schedulePersist();
}

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    await hydrateCache();
    persistTimer = null;
    const snapshot: Record<string, PlayabilityRecord> = {};
    for (const [key, record] of verdicts) {
      if (!isRecordExpired(record)) snapshot[key] = record;
    }
    void echoSystem.kvSetJson(PLAYABILITY_CACHE_KEY, snapshot).catch(() => {});
  }, 1500);
}

/** 读取已知结论：true=可播，false=不可播，undefined=未知需探测。 */
export function getCachedPlayability(song: Song): boolean | undefined {
  if (isShortSong(song)) return false;
  const key = songIdentity(song);
  if (!key) return undefined;
  const record = verdicts.get(key);
  if (!record) return undefined;
  if (isRecordExpired(record)) {
    verdicts.delete(key);
    return undefined;
  }
  return record.ok;
}

/**
 * 同步过滤：剔除已确认不可播放的歌曲（未探测的保留，交由预解析收敛）。
 * 用于构建播放队列，避免把已知无法播放的歌曲塞进队列。
 */
export function filterUnplayableSongs(songs: Song[], explicit?: Song): Song[] {
  return songs.filter(song => !isShortSong(song) && (song === explicit ||
    (!sourceDeferred(song) && (isAlwaysPlayable(song) || getCachedPlayability(song) !== false))));
}

export function setPlayability(song: Song, ok: boolean): void {
  const key = songIdentity(song);
  if (!key) return;
  if (ok) clearDeferredSources(song);
  verdicts.set(key, { ok, at: Date.now() });
  schedulePersist();
}

async function resolveProbeOptions(): Promise<{ quality: AudioQuality; sourcePriority?: string[] }> {
  try {
    const { useSettingsStore } = await import('@/stores/settings');
    const settings = useSettingsStore();
    return {
      quality: settings.quality as AudioQuality,
      sourcePriority: settings.audioSourcePriority as string[],
    };
  } catch {
    return { quality: '320' };
  }
}

/** 预解析单曲是否可播（会走完整多音源兜底链路），并写入缓存。 */
export async function probeSong(song: Song, quality?: AudioQuality): Promise<boolean> {
  if (isShortSong(song)) return false;
  if (isAlwaysPlayable(song)) return true;
  const cached = getCachedPlayability(song);
  if (cached !== undefined) return cached;
  const options = await resolveProbeOptions();
  let ok = false;
  try {
    const stream = await prepareStream(song, quality || options.quality, {
      enableUnblock: true,
      sourcePriority: options.sourcePriority,
    });
    // 试听片段不算完整可播，视为不可播放，避免把「只有 30 秒」的歌展示在列表里
    ok = Boolean(stream?.url) && stream.sourceTag !== '试听片段';
  } catch (err) {
    noteProbeFailure(song, err);
    // A slow request or a network outage is not evidence of 24-hour unavailability.
    return false;
  }
  setPlayability(song, ok);
  return ok;
}

// A day-old positive verdict is not a playable URL. For FM always warm the
// actual stream, yielding each playable result independently of slow peers.
export async function visitPlayableSongs(
  songs: Song[],
  active: () => boolean,
  onPlayable: (song: Song) => void,
): Promise<void> {
  if (!songs.length) return;
  const options = await resolveProbeOptions();
  let yielded = false;
  const candidates = [...songs];
  const prepare = async (song: Song) => {
    if (!active() || isShortSong(song) || sourceDeferred(song)) return;
    if (!isAlwaysPlayable(song)) {
      const stream = await prepareStream(song, options.quality, {
        enableUnblock: true, sourcePriority: options.sourcePriority,
      }).catch(err => {
        if (active()) noteProbeFailure(song, err);
        return null;
      });
      if (!active() || !stream) return;
      if (!stream.url || stream.sourceTag === '试听片段') {
        deferSource(song);
        return;
      }
      setPlayability(song, true);
    }
    if (active()) {
      yielded = true;
      onPlayable(song);
    }
  };
  // If every initial provider stalls, give two later candidates a chance before
  // waiting out the resolver timeout. The workers consume one shared queue.
  const worker = async () => {
    while (active() && candidates.length) await prepare(candidates.shift()!);
  };
  let extra: Promise<void[]> | undefined;
  const timer = setTimeout(() => {
    if (!yielded && active() && candidates.length) extra = Promise.all([worker(), worker()]);
  }, 900);
  try {
    await Promise.all(Array.from({ length: Math.min(PREPARE_CONCURRENCY, songs.length) }, worker));
    if (extra) await extra;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 一次性并发探测并过滤：返回真正可播放的歌曲。
 * 本地 / NAS / 直链天然保留，其余对未知歌曲真实解析一次音源后仅保留可播的。
 * 用于私人 FM、电台等「入列前先确认可播」的场景，避免无音源的歌留在播放列表里。
 */
export async function filterPlayableSongs(songs: Song[]): Promise<Song[]> {
  if (!songs.length) return songs;
  await hydrateCache();
  const unknown = songs.filter(
    (song) => !isAlwaysPlayable(song) && getCachedPlayability(song) === undefined,
  );
  if (unknown.length) {
    await runPool(unknown, PROBE_CONCURRENCY, async (song) => {
      await probeSong(song);
    });
  }
  return songs.filter((song) => !isShortSong(song) && (isAlwaysPlayable(song) || getCachedPlayability(song) === true));
}

/**
 * 创建列表过滤器：先用已有缓存即时过滤，再对未知歌曲并发预解析并逐步收敛列表。
 * 同一过滤器内只有最近一次 refine 的结果会生效。
 */
export function createPlayabilityRefiner(): (raw: Song[], apply: (list: Song[]) => void) => void {
  let token = 0;
  return function refine(raw: Song[], apply: (list: Song[]) => void): void {
    const mine = ++token;
    let emitTimer: ReturnType<typeof setTimeout> | null = null;

    const buildFiltered = () => raw.filter((song) => getCachedPlayability(song) !== false);
    const emitNow = () => {
      if (mine !== token) return;
      apply(buildFiltered());
    };

    emitNow();

    void (async () => {
      await hydrateCache();
      if (mine !== token) return;
      emitNow();

      const unknown = raw.filter(
        (song) => getCachedPlayability(song) === undefined && !isAlwaysPlayable(song),
      );
      if (!unknown.length) return;

      let settled = 0;
      const scheduleEmit = () => {
        if (mine !== token || emitTimer) return;
        emitTimer = setTimeout(() => {
          emitTimer = null;
          emitNow();
        }, EMIT_THROTTLE_MS);
      };

      await runPool(unknown, PROBE_CONCURRENCY, async (song) => {
        if (mine !== token) return;
        await probeSong(song);
        settled += 1;
        if (settled >= unknown.length) emitNow();
        else scheduleEmit();
      });

      if (mine === token) {
        if (emitTimer) {
          clearTimeout(emitTimer);
          emitTimer = null;
        }
        emitNow();
      }
    })();
  };
}
