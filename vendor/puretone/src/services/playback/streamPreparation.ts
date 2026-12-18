import type { AudioQuality, Song } from '@/types/music';
import { resolvePlayableStream, type ResolvedStream } from './urlResolver';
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
export function prepareStream(
  song: Song,
  quality: AudioQuality,
  options: NonNullable<Parameters<typeof resolvePlayableStream>[2]>,
): Promise<ResolvedStream> {
  const resolve = () => withDeadline(resolvePlayableStream(song, quality, options), 6500);
  if (options.bypassCache || options.forceUnblock) return resolve();
  const key = JSON.stringify([getTrackKey(song), quality, options.sourcePriority, options.enableUnblock !== false]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = resolve().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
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
