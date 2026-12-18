import { echoSystem } from '@/native/echoSystem';
import { withDeadline } from '@/services/playback/streamPreparation';
import { kugouApi } from './kugouEngine';
import { loadDiscoveryCharts } from './shortVideoHot';

type Snapshot<T> = { at: number; rows: T[] };

// Public lists only. Display stale content during a refresh and never cache
// an empty/error response over a usable snapshot.
function publicList<T>(key: string, fetch: () => Promise<T[]>) {
  let memory: Snapshot<T> | null = null;
  let request: Promise<T[]> | undefined;
  return async (publish: (rows: T[]) => void, force = false) => {
    const cached = memory ?? await echoSystem.kvGetJson<Snapshot<T> | null>(key, null).catch(() => null);
    if (cached && Array.isArray(cached.rows) && cached.rows.length) {
      const age = Date.now() - cached.at;
      if (age >= 0 && age < 12 * 3600_000) {
        memory = cached;
        publish(cached.rows);
        if (!force && age < 30 * 60_000) return;
      }
    }
    request ??= withDeadline(fetch(), 8000).then(rows => {
      if (rows.length) {
        memory = { rows, at: Date.now() };
        void echoSystem.kvSetJson(key, memory).catch(() => {});
      }
      return rows;
    }).finally(() => { request = undefined; });
    const fresh = await request;
    if (fresh.length) publish(fresh);
  };
}

export const chartDirectory = publicList('discovery.directory.v1', loadDiscoveryCharts);
export const newReleases = publicList('discovery.newReleases.v1', async () =>
  (await kugouApi.getNewSongs(1, 40)).map(({ resolvedUrl, resolvedHeaders, resolvedQuality, ...metadata }) => metadata));
