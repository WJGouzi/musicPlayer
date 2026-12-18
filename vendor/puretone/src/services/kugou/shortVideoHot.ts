import { shallowRef } from 'vue';
import type { Song } from '@/types/music';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi, type RankChartSummary } from '@/services/kugou/kugouEngine';
import { filterFreshFmSongs } from '@/services/playback/fmRecommendations';
import { withDeadline } from '@/services/playback/streamPreparation';
import { getTrackKey } from '@/services/playback/trackUtils';

export const SHORT_VIDEO_HOT_PAGE_SIZE = 50;
export const SHORT_VIDEO_HOT_TTL = 30 * 60 * 1000;
const MAX_PAGES = 20;
const CACHE_KEY = 'discovery.shortVideoHot.v3';

interface Source {
  rankId: number;
  name: string;
  nextPage: number; // zero means exhausted
}

export interface ShortVideoHotSnapshot {
  songs: Song[];
  buffer: Song[];
  sources: Source[];
  updatedAt: number;
  hasMore: boolean;
}

// The card and the detail page share a snapshot and never race to overwrite it.
export const shortVideoHotSnapshot = shallowRef<ShortVideoHotSnapshot | null>(null);
let chartsRequest: Promise<RankChartSummary[]> | undefined;
let refreshing: Promise<ShortVideoHotSnapshot | null> | undefined;
let paging: Promise<ShortVideoHotSnapshot | null> | undefined;

// Home also requests this catalogue on startup. Share only in-flight calls.
export function loadDiscoveryCharts() {
  return chartsRequest ??= withDeadline(kugouApi.getRankList(), 6500)
    .finally(() => { chartsRequest = undefined; });
}

function pickSources(charts: RankChartSummary[]): Source[] {
  const selected = new Map<number, Source>();
  for (const pattern of [/抖音热歌|抖音|douyin/i, /快手/, /短视频|短視頻/]) {
    const chart = charts.find(c => pattern.test(c.name) && !selected.has(c.rankId));
    if (chart) selected.set(chart.rankId, { rankId: chart.rankId, name: chart.name, nextPage: 1 });
  }
  if (!selected.size) {
    const chart = charts.find(c => /热歌榜|熱歌榜/.test(c.name)) || charts.find(c => c.zone === '热门榜') || charts[0];
    if (chart) selected.set(chart.rankId, { rankId: chart.rankId, name: chart.name, nextPage: 1 });
  }
  return [...selected.values()];
}

async function readCache(): Promise<ShortVideoHotSnapshot | null> {
  if (shortVideoHotSnapshot.value) return shortVideoHotSnapshot.value;
  const cache = await echoSystem.kvGetJson<ShortVideoHotSnapshot | null>(CACHE_KEY, null).catch(() => null);
  if (cache?.songs?.length && Array.isArray(cache.sources) && Array.isArray(cache.buffer)) return cache;
  // Preserve the old daily list for offline upgrades, but always request a new mix.
  const old = await echoSystem.kvGetJson<{ songs: Song[] } | null>('discovery.shortVideoHot.v2', null).catch(() => null);
  return old?.songs?.length ? { songs: old.songs, updatedAt: 0, sources: [], buffer: [], hasMore: false } : null;
}

async function save(snapshot: ShortVideoHotSnapshot) {
  shortVideoHotSnapshot.value = snapshot;
  await echoSystem.kvSetJson(CACHE_KEY, snapshot).catch(() => {});
  return snapshot;
}

// Interleave sources instead of exhausting the first list before ever showing the second.
async function fetchRound(sources: Source[]) {
  const lists = await Promise.all(sources.map(async source => {
    const page = source.nextPage;
    if (!page) return [];
    try {
      const res = await withDeadline(kugouApi.getRankSongs(source.rankId, page, SHORT_VIDEO_HOT_PAGE_SIZE), 6000);
      const end = res.songs.length < SHORT_VIDEO_HOT_PAGE_SIZE || page >= MAX_PAGES ||
        (res.total > 0 && page * SHORT_VIDEO_HOT_PAGE_SIZE >= res.total);
      source.nextPage = end ? 0 : page + 1;
      return res.songs;
    } catch {
      // Retain the failed cursor so a later page can retry just this source.
      return [];
    }
  }));
  const mixed: Song[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map(list => list.length)); i++) {
    for (const list of lists) if (list[i]) mixed.push(list[i]);
  }
  return mixed;
}

// Promote arrivals. When charts stand still, rotate the lead instead of pretending
// the provider supplied different songs. The original chart detail keeps its order.
function mixForRefresh(songs: Song[], previous: ShortVideoHotSnapshot | null) {
  if (!previous?.songs.length || songs.length < 2) return songs;
  const known = new Set([...previous.songs, ...previous.buffer].map(getTrackKey));
  const lead = getTrackKey(previous.songs[0]);
  const index = songs.findIndex(song => getTrackKey(song) === lead);
  const offset = index < 0 ? 0 : (index + Math.min(12, Math.floor(songs.length / 2))) % songs.length;
  const rotated = [...songs.slice(offset), ...songs.slice(0, offset)];
  return [...songs.filter(s => !known.has(getTrackKey(s))), ...rotated.filter(s => known.has(getTrackKey(s)))];
}

function takePage(sources: Source[], candidates: Song[], songs: Song[], updatedAt: number) {
  const buffer = candidates.slice(SHORT_VIDEO_HOT_PAGE_SIZE);
  return {
    sources, buffer, updatedAt,
    songs: songs.concat(candidates.slice(0, SHORT_VIDEO_HOT_PAGE_SIZE)),
    hasMore: buffer.length > 0 || sources.some(source => source.nextPage > 0),
  };
}

async function refresh(force: boolean) {
  if (paging) await paging;
  const cached = await readCache();
  if (cached) shortVideoHotSnapshot.value = cached;
  const age = Date.now() - (cached?.updatedAt || 0);
  if (!force && cached && age >= 0 && age < SHORT_VIDEO_HOT_TTL) return cached;
  const charts = await loadDiscoveryCharts().catch(() => []);
  const sources = pickSources(charts);
  const fresh = filterFreshFmSongs(await fetchRound(sources));
  if (!fresh.length) return cached;
  return save(takePage(sources, mixForRefresh(fresh, cached), [], Date.now()));
}

export function loadShortVideoHot(options: { force?: boolean } = {}) {
  return refreshing ??= refresh(Boolean(options.force)).finally(() => { refreshing = undefined; });
}

async function appendPage(snapshot: ShortVideoHotSnapshot) {
  const sources = snapshot.sources.map(source => ({ ...source }));
  const candidates = snapshot.buffer.length ? snapshot.buffer : filterFreshFmSongs(await fetchRound(sources), snapshot.songs);
  return save(takePage(sources, candidates, snapshot.songs, snapshot.updatedAt));
}

export function loadMoreShortVideoHot() {
  if (refreshing) return refreshing;
  const snapshot = shortVideoHotSnapshot.value;
  if (!snapshot) return loadShortVideoHot();
  if (!snapshot.hasMore) return Promise.resolve(snapshot);
  return paging ??= appendPage(snapshot).finally(() => { paging = undefined; });
}
