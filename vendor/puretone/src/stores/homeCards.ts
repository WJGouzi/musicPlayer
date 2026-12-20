import { computed, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { chartDirectory } from '@/services/kugou/discoveryLists';
import type { RankChartSummary } from '@/services/kugou/kugouEngine';
import { ELECTRONIC_RANK_ID } from '@/services/playback/hotRank';

const KEY = 'home.cards.v1';
// Short-video hits aggregate several charts. Never pass this ID to the provider.
export const SHORT_VIDEO_ID = -1;
export type HomeCard = 'daily' | 'fm' | number;
export interface Layout { cards: HomeCard[]; returned: number[] }
export function defaultLayout(): Layout {
  return { cards: ['daily', 'fm', SHORT_VIDEO_ID, ELECTRONIC_RANK_ID], returned: [] };
}
function rankId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && (id > 0 || id === SHORT_VIDEO_ID);
}
export function validLayout(value?: Partial<Layout> | null): Layout {
  const cards = value?.cards;
  if (!Array.isArray(cards) || cards.length !== 4 || new Set(cards).size !== 4 ||
    !cards.includes('daily') || !cards.includes('fm') || cards.filter(rankId).length !== 2) return defaultLayout();
  const returned = Array.isArray(value?.returned) ? value.returned.filter(id => rankId(id) && !cards.includes(id)) : [];
  return { cards: [...cards], returned: [...new Set(returned)].slice(0, 3) };
}
export function replaceChart(layout: Layout, index: number, next: number): Layout {
  const previous = layout.cards[index];
  if (!rankId(previous) || !rankId(next) || layout.cards.includes(next)) return layout;
  const cards = [...layout.cards];
  cards[index] = next;
  return validLayout({ cards, returned: [previous, ...layout.returned] });
}
export function moveCard(cards: HomeCard[], from: number, to: number) {
  const result = [...cards];
  if (from !== to && result[from] && result[to]) result.splice(to, 0, ...result.splice(from, 1));
  return result;
}

const basic = (rankId: number, name: string, updateFrequency: string): RankChartSummary =>
  ({ rankId, name, updateFrequency, zone: '热门榜', coverUrl: '', intro: '', previewSongs: [] });
const shortVideo = basic(SHORT_VIDEO_ID, '短视频热歌', '每 30 分钟刷新');
const electronic = basic(ELECTRONIC_RANK_ID, '电音榜', '每周四更新');

export function availableCharts(directory: RankChartSummary[], layout: Layout) {
  const byId = new Map(directory.map(c => [c.rankId, c]));
  const order = new Set([...layout.returned, ...byId.keys()]);
  return Array.from(order).flatMap(id => {
    const chart = byId.get(id);
    return chart && !layout.cards.includes(id) ? [chart] : [];
  });
}
export function rankSource(id: number) {
  return id === SHORT_VIDEO_ID ? 'shortvideo' : 'rank:' + id;
}
export function rankLocation(chart: RankChartSummary) {
  return chart.rankId === SHORT_VIDEO_ID ? { path: '/short-video-hot' } : {
    path: '/rank/' + chart.rankId,
    query: { name: chart.name, cover: chart.coverUrl, intro: chart.intro, freq: chart.updateFrequency },
  };
}

interface SavedLayout extends Layout { pinned?: RankChartSummary[] }
export const useHomeCards = defineStore('homeCards', () => {
  const layout = shallowRef(defaultLayout());
  const directory = shallowRef<RankChartSummary[]>([]);
  const pinned = shallowRef<RankChartSummary[]>([]);
  let ready: Promise<void> | undefined;
  function hydrate() {
    return ready ??= echoSystem.kvGetJson<SavedLayout | null>(KEY, null).then(saved => {
      layout.value = validLayout(saved);
      if (Array.isArray(saved?.pinned)) pinned.value = saved.pinned.filter(c => c && rankId(c.rankId) && c.name);
    }).catch(() => { ready = undefined; });
  }
  async function load(force = false) {
    await Promise.all([hydrate(), chartDirectory(rows => { directory.value = rows; }, force)]);
  }
  const catalogue = computed(() => {
    const rows = new Map<number, RankChartSummary>();
    for (const c of directory.value) {
      if (!rankId(c.rankId) || c.rankId === SHORT_VIDEO_ID || c.name === shortVideo.name) continue;
      rows.set(c.rankId, c);
    }
    for (const c of pinned.value) {
      if (!rows.has(c.rankId) && (layout.value.cards.includes(c.rankId) || layout.value.returned.includes(c.rankId))) {
        rows.set(c.rankId, c);
      }
    }
    if (!rows.has(electronic.rankId)) rows.set(electronic.rankId, electronic);
    rows.set(SHORT_VIDEO_ID, shortVideo);
    return [...rows.values()];
  });
  const remaining = computed(() => availableCharts(catalogue.value, layout.value));
  function chart(id: number) {
    return catalogue.value.find(c => c.rankId === id) ?? basic(id, '音乐榜单', '');
  }
  async function save(draft: Layout) {
    await hydrate();
    const next = validLayout(draft);
    const metadata = [...next.cards.filter(rankId), ...next.returned]
      .map(id => ({ ...chart(id), previewSongs: [] }));
    await echoSystem.kvSetJson(KEY, { ...next, pinned: metadata });
    pinned.value = metadata;
    layout.value = next;
  }
  return { layout, catalogue, remaining, chart, hydrate, load, save };
});
