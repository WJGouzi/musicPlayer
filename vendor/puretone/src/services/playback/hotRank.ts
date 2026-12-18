import type { Song } from '@/types/music';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { verifyRankSong } from './rankPlayability';
import { runPool, withDeadline } from './streamPreparation';

export const ELECTRONIC_RANK_ID = 33160;
export const RANK_BATCH_SIZE = 16;
const WARM_LIMIT = RANK_BATCH_SIZE * 2;
const PAGE_TTL = 3 * 60_000;
export const RANK_TTL = 30 * 60_000;
const PREVIEW_TTL = 12 * 60 * 60_000;
const CACHE_KEY = 'discovery.electronicRank.v1';

type Page = { songs: Song[]; total: number };
type RankKey = number | 'shortvideo';
type Snapshot = Page & { rankId: RankKey; at: number; complete?: boolean; version?: number };

let hotId = ELECTRONIC_RANK_ID;
const pages = new Map<number, Snapshot>();
const previews = new Map<RankKey, Snapshot>();
const requests = new Map<number, Promise<Page>>();
let warmedPage: Snapshot | undefined;

function remember<K>(cache: Map<K, Snapshot>, key: K, value: Snapshot) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
}

function storageKey(id: RankKey) {
  return id === ELECTRONIC_RANK_ID ? CACHE_KEY : 'discovery.rank.v1.' + id;
}

export function isFreshRank(snapshot: Snapshot, version?: number) {
  const age = Date.now() - snapshot.at;
  return snapshot.complete === true && age >= 0 && age < RANK_TTL && snapshot.version === version;
}

let warming: { id: number; task: Promise<void> } | undefined;

export function isHotRank(id: number) {
  return id === hotId;
}

// The card, quick play and detail page share one in-flight request and one
// short-lived, in-memory copy of the raw provider page.
export function hotRankPage(id: number): Promise<Page> {
  const page = pages.get(id);
  if (page && Date.now() - page.at < PAGE_TTL) return Promise.resolve(page);
  const pending = requests.get(id);
  if (pending) return pending;
  const task = withDeadline(kugouApi.getRankSongs(id, 1, 100), 8000).then(result => {
    if (result.songs.length) remember(pages, id, { ...result, rankId: id, at: Date.now() });
    return result;
  }).finally(() => requests.delete(id));
  requests.set(id, task);
  return task;
}

export async function readHotRankPreview(id: RankKey): Promise<Snapshot | null> {
  const cached = previews.get(id) ??
    await echoSystem.kvGetJson<Snapshot | null>(storageKey(id), null).catch(() => null);
  if (!cached || cached.rankId !== id || !Array.isArray(cached.songs) || !cached.songs.length ||
      !(cached.at <= Date.now() && cached.at > Date.now() - PREVIEW_TTL)) return null;
  return cached;
}

// Probe past failed candidates until a full first batch is ready, but cap
// background work on the home screen. Detail probes share the same promises.
async function prepare(id: number, allowed: (song: Song) => boolean) {
  const cached = await readHotRankPreview(id);
  if (hotId !== id || (cached && isFreshRank(cached))) return;
  const { songs, total } = await hotRankPage(id);
  if (hotId !== id) return;
  const candidates = songs.filter(allowed).slice(0, WARM_LIMIT);
  const verified = new Set<Song>();
  await runPool(candidates, 5, async song => {
    if (verified.size >= RANK_BATCH_SIZE || hotId !== id || !allowed(song)) return;
    if (await verifyRankSong(song)) verified.add(song);
  });
  if (hotId !== id) return;
  const page = pages.get(id);
  if (page?.songs === songs) warmedPage = page;
  await saveHotRankPreview(id, candidates.filter(song => verified.has(song) && allowed(song)), total, false);
}

// Keep the most complete verified copy of this page. A late warmup must not
// overwrite the full page saved by the detail view.
export async function saveHotRankPreview(id: RankKey, songs: Song[], total: number, complete = true, version?: number) {
  if (!songs.length || (!complete && songs.length < RANK_BATCH_SIZE)) return;
  if (!complete) {
    // Read the previous launch's snapshot too: home may finish warming before
    // the detail view ever mounts. Do not renew the age of older rows.
    const before = previews.get(id);
    const cached = await readHotRankPreview(id);
    if (previews.get(id) !== before || (cached && cached.songs.length >= songs.length)) return;
  }
  // Never persist signed URLs or headers across launches.
  const rows = songs.map(({ resolvedUrl, resolvedHeaders, resolvedQuality, ...metadata }) => metadata);
  const preview = { rankId: id, at: Date.now(), songs: rows, total, complete, version };
  remember(previews, id, preview);
  await echoSystem.kvSetJson(storageKey(id), preview);
}

export function warmElectronicRank(id: number, allowed: (song: Song) => boolean) {
  hotId = id;
  if (warming?.id === id) return warming.task;
  const page = pages.get(id);
  if (page && warmedPage === page &&
      Date.now() - page.at < PAGE_TTL) return Promise.resolve();
  const task = prepare(id, allowed).catch(() => {
    // A failed refresh leaves the last verified screen intact.
  }).finally(() => {
    if (warming?.task === task) warming = undefined;
  });
  warming = { id, task };
  return task;
}
