import { getCurrentScope, onScopeDispose } from 'vue';
import { nativeHttpRequest } from '@/native/echoHttp';
import { useSettingsStore } from '@/stores/settings';
import type { Song } from '@/types/music';
import { isAlwaysPlayable, isShortSong, setPlayability } from './playability';
import { prepareStream, runPool } from './streamPreparation';
import { clearCachedResolvedStream, type ResolvedStream } from './urlResolver';
import { getTrackKey } from './trackUtils';

const verified = new Map<string, number>();
const pending = new Map<string, Promise<boolean>>();

async function checkBytes(stream: ResolvedStream): Promise<boolean> {
  if (!stream.url || /试听/.test(stream.sourceTag)) return false;
  // The resolver returns this pseudo URL only for a complete Media3 cache entry.
  if (stream.cacheKey && stream.url.startsWith('https://melune.local.cache/')) return true;
  if (!/^https?:\/\//i.test(stream.url)) return false;
  const response = await nativeHttpRequest({
    method: 'GET', url: stream.url, headers: { ...stream.headers, Range: 'bytes=0-511' },
    audioProbe: true, responseType: 'base64', connectTimeoutMs: 2000, readTimeoutMs: 2500, callTimeoutMs: 3500,
  });
  if (![200, 206].includes(response.status) || !response.body) return false;
  const type = response.headers['content-type']?.toLowerCase() || '';
  if (/text\/|html|json|xml/.test(type)) return false;
  const head = atob(response.body);
  return head.length >= 4 && !/^\s*[<{\[]/.test(head);
}

export function verifyRankSong(song: Song): Promise<boolean> {
  if (isShortSong(song)) return Promise.resolve(false);
  if (isAlwaysPlayable(song)) return Promise.resolve(true);
  const settings = useSettingsStore();
  const quality = settings.quality;
  const options = { enableUnblock: true, sourcePriority: settings.audioSourcePriority };
  const key = JSON.stringify([getTrackKey(song), quality, options.sourcePriority]);
  if ((verified.get(key) ?? 0) > Date.now()) return Promise.resolve(true);
  const existing = pending.get(key);
  if (existing) return existing;
  const task = prepareStream(song, quality, options).then(async stream => {
    const ok = await checkBytes(stream);
    if (ok) {
      setPlayability(song, true);
      verified.set(key, Date.now() + 180_000);
      if (verified.size > 400) verified.delete(verified.keys().next().value!);
    } else {
      clearCachedResolvedStream(song);
    }
    return ok;
  }).catch(() => false).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

// Only publish verified rows, retaining the provider's order. Superseded pages
// stop requesting new URLs and cannot write back into the active list.
export function createRankRefiner() {
  let generation = 0;
  let disposed = false;
  if (getCurrentScope()) onScopeDispose(() => { disposed = true; });
  return async (raw: Song[], apply: (songs: Song[]) => void, active = () => true, batchSize = 1) => {
    const mine = ++generation;
    const current = () => !disposed && generation === mine && active();
    const passed = new Set<number>();
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let published = 0;
    function emit() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      published = passed.size;
      if (current()) apply(raw.filter((_song, i) => passed.has(i)));
    }
    await runPool(raw, batchSize > 1 ? 5 : 3, async (song, index) => {
      if (!current() || (!passed.size && Date.now() - startedAt > 10_000)) return;
      if (!await verifyRankSong(song) || !current()) return;
      passed.add(index);
      if (batchSize > 1) {
        // A time-based flush here exposes tiny partial pages on slow networks.
        // Only release a full batch or the final remainder after all probes settle.
        if (passed.size - published >= batchSize) emit();
      } else if (passed.size === 1) emit();
      else if (!timer) timer = setTimeout(emit, 200);
    });
    if (timer) clearTimeout(timer);
    if (current() && (!published || published !== passed.size)) emit();
    return current();
  };
}

// Publish each verified song immediately, retaining the provider's relative order.
// Each chart has at most three probes in flight and only fills missing slots.
export async function rankPreview(
  songs: Song[], active: () => boolean, publish: (rows: Song[]) => void,
  allowed: (song: Song) => boolean = () => true,
) {
  const seen = new Set<string>();
  const passed = new Set<Song>();
  const deadline = Date.now() + 10_000;
  const candidates = songs.filter(song => {
    const key = getTrackKey(song);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (let i = 0; i < candidates.length && active() && Date.now() < deadline;) {
    const slots = 3 - passed.size;
    if (!slots) break;
    const batch = candidates.slice(i, i + slots);
    i += batch.length;
    await Promise.all(batch.map(async song => {
      if (!allowed(song) || !await verifyRankSong(song) || !active() || !allowed(song)) return;
      passed.add(song);
      publish(candidates.filter(item => passed.has(item)));
    }));
  }
  return candidates.filter(song => passed.has(song) && allowed(song));
}
