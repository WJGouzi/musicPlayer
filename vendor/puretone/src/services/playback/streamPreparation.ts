import type { AudioQuality, Song } from '@/types/music';
import { resolvePlayableStream, type ResolvedStream } from './urlResolver';
import { fmStreamChoice, preferFmVip } from './fmVip';
import { useNetworkStore } from '@/stores/network';
import { getTrackKey } from './trackUtils';

export const PRELOAD_SIZE = 12;
export const REFILL_AT = PRELOAD_SIZE - 3;
export const MAX_PREPARATIONS = 8;

interface Link {
  downlink?: number;
  rtt?: number;
  effectiveType?: string;
  saveData?: boolean;
}

export function preparationLimit(weak: boolean, link?: Link): number {
  if (weak || link?.saveData || /^(slow-2g|2g|3g)$/.test(link?.effectiveType ?? '') ||
      (link?.downlink ?? Infinity) < 1.5 || (link?.rtt ?? 0) >= 500) return 2;
  if ((link?.downlink ?? 0) >= 8 && (link?.rtt ?? 0) < 150) return MAX_PREPARATIONS;
  return 6;
}

// One budget across providers, restored FM songs, refills and native staging.
// Re-evaluate before dispatch, leaving existing reads intact when a link slows.
export class PreparationPool {
  private running = 0;
  playbackSlow = false;
  private readonly normal: (() => void)[] = [];
  private readonly upcoming: (() => void)[] = [];

  constructor(private readonly limit: () => number) {}

  private pump() {
    while (this.running < (this.playbackSlow ? 2 : this.limit())) {
      const next = this.upcoming.shift() ?? this.normal.shift();
      if (!next) break;
      this.running++;
      next();
    }
  }

  run(work: () => Promise<void>, urgent = false): Promise<void> {
    return new Promise((resolve, reject) => {
      (urgent ? this.upcoming : this.normal).push(() => {
        work().then(resolve, reject).finally(() => {
          this.running--;
          this.pump();
        });
      });
      this.pump();
    });
  }
}

const pools = new WeakMap<object, PreparationPool>();

export function preparationPool() {
  const network = useNetworkStore();
  let pool = pools.get(network);
  if (!pool) {
    pool = new PreparationPool(() => {
      const connection = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: Link }).connection;
      return preparationLimit(!network.isOnline || network.isWeakNetwork, connection);
    });
    pools.set(network, pool);
  }
  return pool;
}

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
