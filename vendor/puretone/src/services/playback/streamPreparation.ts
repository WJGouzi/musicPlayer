import type { AudioQuality, Song } from '@/types/music';
import { resolvePlayableStream, type ResolvedStream } from './urlResolver';
import { fmStreamChoice, preferFmVip } from './fmVip';
import { getTrackKey } from './trackUtils';

export const PRELOAD_SIZE = 8;
export const REFILL_AT = PRELOAD_SIZE - 3;
export const PREPARE_CONCURRENCY = 4;

export function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

// A skip into a pending prefetch must reuse its resolver. The URL cache in
// urlResolver owns expiry. An explicit recovery must always start a new request.
const pending = new Map<string, Promise<ResolvedStream>>();
export async function prepareStream(
  song: Song,
  quality: AudioQuality,
  options: NonNullable<Parameters<typeof resolvePlayableStream>[2]>,
  comparisonBudgetMs?: number,
  stageNext?: (stream: ResolvedStream) => Promise<boolean>,
): Promise<ResolvedStream> {
  const started = Date.now();
  const key = JSON.stringify([getTrackKey(song), Boolean(song.fm && !song.queuedByUser), quality, options.sourcePriority, options.enableUnblock !== false]);
  const fresh = options.bypassCache || options.forceUnblock;
  let request = fresh ? undefined : pending.get(key);
  if (!request) {
    request = withDeadline(resolvePlayableStream(song, quality, options), 6500);
    if (!fresh) {
      request = request.finally(() => pending.delete(key));
      pending.set(key, request);
    }
  }
  const base = await request;
  if (!song.fm || options.forceUnblock || song.queuedByUser) return base;
  const priority = options.sourcePriority ?? ['kugou'];
  if (comparisonBudgetMs === undefined) return fmStreamChoice(base, priority);
  const deadline = Math.min(Date.now() + comparisonBudgetMs, started + 6400);
  if (stageNext && deadline - Date.now() > 200) {
    // Publish the next playable URL early. Keep the same comparison alive for
    // the rest of the prefetch budget, without making a manual skip wait.
    const early = await preferFmVip(song, base, 200, quality, priority);
    if (!early.url || early.sourceTag === '试听片段' || !(await stageNext(early))) return early;
  }
  return preferFmVip(song, base, deadline - Date.now(), quality, priority);
}

export async function runPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index], index);
    }
  }));
}
