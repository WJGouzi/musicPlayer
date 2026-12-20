<script setup lang="ts">
import { useSongList } from '@/composables/useSongList';
import { useHotSearchStore } from '@/stores/hotSearch';
import { computed, nextTick, onActivated, onMounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconSearch from '@iconify/icons-tabler/search';
import iconX from '@iconify/icons-tabler/x';
import iconFlame from '@iconify/icons-tabler/flame';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import type { Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { createPlayabilityRefiner } from '@/services/playback/playability';
import { echoSystem } from '@/native/echoSystem';
import { useNetworkStore } from '@/stores/network';
import { usePlayerStore } from '@/stores/player';
import { usePluginsStore } from '@/stores/plugins';
import { useI18n } from '@/i18n';
import { useCollapsingTitle } from '@/composables/useCollapsingTitle';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import { useRouter } from 'vue-router';
import SongRow from '@/components/SongRow.vue';

const router = useRouter();
const network = useNetworkStore();
const player = usePlayerStore();
const plugins = usePluginsStore();
const { t } = useI18n();
const { scrollContainerRef, largeTitleOpacity, compactTitleOpacity, headerGlassActive, onScroll } = useCollapsingTitle();

const HISTORY_KEY = 'search.history.v1';

const audioMatchPluginReady = computed(() => plugins.isPluginActive('melune-audio-match'));
function openAudioMatchPlugin() {
  echoSystem.haptic('light');
  plugins.openPluginPanel('melune-audio-match');
}

const query = ref('');
const submittedQuery = ref('');
const hot = useHotSearchStore();
const hotTabs = computed(() => hot.tabs);
const input = ref<HTMLInputElement | null>(null);
const hint = ref('');
function enterSearch() {
  if (!hot.entry) return;
  hint.value = hot.entry.keyword;
  hot.entry = null;
  clearSearch();
  scrollContainerRef.value?.scrollTo(0, 0);
  void nextTick(() => input.value?.focus({ preventScroll: true }));
}
onActivated(enterSearch);
const activeHotTabIdx = ref(0);
const history = ref<string[]>([]);
const suggestions = ref<string[]>([]);

const songs = useSongList();
const refinePlayability = createPlayabilityRefiner();
const searching = ref(false);
let suggestTimer: ReturnType<typeof setTimeout> | null = null;

const activeHotTab = computed(() => hotTabs.value[activeHotTabIdx.value] || hotTabs.value[0] || null);

async function loadHotTabs() {
  await hot.refresh();
}

onMounted(async () => {
  enterSearch();
  history.value = await echoSystem.kvGetJson<string[]>(HISTORY_KEY, []);
  await loadHotTabs();
});

watch(
  () => network.lastRecoveredAt,
  (ts) => {
    if (ts && !hotTabs.value.length) {
      void loadHotTabs();
    }
  },
);

watch(query, (val) => {
  if (suggestTimer) clearTimeout(suggestTimer);
  const trimmed = val.trim();
  if (!trimmed) {
    suggestions.value = [];
    submittedQuery.value = '';
    return;
  }
  suggestTimer = setTimeout(async () => {
    if (trimmed === submittedQuery.value) return;
    suggestions.value = await kugouApi.getSearchSuggest(trimmed).catch(() => []);
  }, 280);
});

/** 归一化文本：统一大小写、去除空白与常见标点，便于匹配度计算与跨音源去重。 */
function foldText(input?: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[()（）[\]【】《》<>「」『』"'’“”,，.。!！?？~～\-—_·、/\\|:：;；]/g, '');
}

/** 计算歌曲标题/歌手/专辑与搜索词的匹配度，用于多音源合并后的排序。 */
function matchScore(song: Song, keyword: string): number {
  const kw = foldText(keyword);
  if (!kw) return 0;
  const title = foldText(song.title);
  const artist = foldText(song.artist);
  const album = foldText(song.album);
  let score = 0;
  if (title && title === kw) score += 120;
  else if (title.startsWith(kw)) score += 90;
  else if (title.includes(kw)) score += 60;
  if (artist && artist === kw) score += 70;
  else if (artist.startsWith(kw)) score += 45;
  else if (artist.includes(kw)) score += 25;
  if (album && album.includes(kw)) score += 8;
  return score;
}

/** 跨音源去重键：标题+歌手归一化后的结果，标题为空时退回 hash/id。 */
function dedupeKey(song: Song): string {
  const title = foldText(song.title);
  if (title) return `${title}__${foldText(song.artist)}`;
  return `id__${song.hash || song.id}`;
}

/**
 * 合并多个音源的搜索结果：按匹配度去重排序为单一列表。
 * 同一首歌只保留匹配度最高的一条；分数相同时优先保留库内（酷狗）音源，其播放与歌词链路最完整。
 */
function mergeSongs(groups: Song[][], keyword: string): Song[] {
  const best = new Map<string, { song: Song; score: number }>();
  for (const group of groups) {
    for (const song of group) {
      if (!song) continue;
      const key = dedupeKey(song);
      const score = matchScore(song, keyword);
      const prev = best.get(key);
      if (!prev || score > prev.score) {
        best.set(key, { song, score });
      } else if (score === prev.score && prev.song.sourcePluginId && !song.sourcePluginId) {
        best.set(key, { song, score });
      }
    }
  }
  return Array.from(best.values())
    .sort((a, b) => b.score - a.score)
    .map((item) => item.song);
}

async function runSearch(keyword?: string) {
  const kw = (keyword ?? query.value).trim() || hint.value;
  if (!kw) return;
  echoSystem.haptic('light');
  query.value = kw;
  submittedQuery.value = kw;
  suggestions.value = [];
  searching.value = true;

  const nextHist = [kw, ...history.value.filter((h) => h !== kw)].slice(0, 12);
  history.value = nextHist;
  void echoSystem.kvSetJson(HISTORY_KEY, nextHist);

  const providerIds = plugins.searchProviders.map((p) => p.id);
  try {
    const [kugouRes, ...providerResults] = await Promise.all([
      kugouApi.searchSongs(kw, 1, 35).catch(() => ({ songs: [] as Song[], total: 0 })),
      ...providerIds.map((id) =>
        plugins.searchViaProvider(id, kw, 1, 35).catch(() => ({ songs: [] as Song[], total: 0 })),
      ),
    ]);
    const merged = mergeSongs([kugouRes.songs, ...providerResults.map((r) => r.songs)], kw).slice(0, 60);
    refinePlayability(merged, (list) => {
      songs.value = list;
    });
  } finally {
    searching.value = false;
  }
}

function clearSearch() {
  query.value = '';
  submittedQuery.value = '';
  suggestions.value = [];
  songs.value = [];
}

function clearHistory() {
  echoSystem.haptic('selection');
  history.value = [];
  void echoSystem.kvSetJson(HISTORY_KEY, []);
}
</script>

<template>
  <div class="h-full flex flex-col relative">
    <!-- Zero-Overlap Collapsing Sticky Header -->
    <header class="sticky-bar" :class="{ 'sticky-glass': headerGlassActive }">
      <div class="flex items-center justify-between h-11 px-3">
        <button type="button" class="flex items-center am-accent-text am-tap h-11 bg-transparent border-0" @click="router.back()">
          <Icon :icon="iconChevronLeft" class="w-6 h-6" />{{ t('common.back') }}
        </button>
        <span
          class="text-[17px] font-bold tracking-tight text-[var(--text-primary)] pointer-events-none"
          :style="{ opacity: compactTitleOpacity }"
        >
          {{ t('search.title') }}
        </span>
        <span class="w-14" aria-hidden="true" />
      </div>
    </header>

    <div ref="scrollContainerRef" class="flex-1 am-scroll pb-4" @scroll.passive="onScroll">
      <div class="px-5 pt-[calc(var(--safe-top)+48px)] pb-3">
        <h1
          class="text-[34px] font-bold tracking-[-0.025em] leading-none text-[var(--text-primary)]"
          :style="{ opacity: largeTitleOpacity }"
        >
          {{ t('search.title') }}
        </h1>
      </div>

      <!-- Sticky Search Input Bar cleanly sitting under header (solid canvas prevents double backdrop-filter seam flash) -->
      <div class="px-5 pb-3 sticky top-[calc(var(--safe-top)+44px)] z-15 bg-[var(--bg-canvas)] max-w-4xl">
        <form class="search-box" @submit.prevent="runSearch()">
          <Icon :icon="iconSearch" class="w-4.5 h-4.5 text-[var(--text-secondary)] shrink-0" />
          <input
            ref="input" v-model="query"
            type="search"
            enterkeyhint="search"
            :placeholder="hint || t('search.placeholder')"
            class="flex-1 min-w-0 bg-transparent border-0 outline-none text-[15.5px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
          />
          <button
            v-if="query"
            type="button"
            class="w-5 h-5 rounded-full bg-[var(--text-tertiary)] text-[var(--bg-canvas)] border-0 flex items-center justify-center shrink-0"
            @click="clearSearch"
          >
            <Icon :icon="iconX" class="w-3 h-3" />
          </button>
          <button
            v-if="audioMatchPluginReady"
            type="button"
            class="w-7 h-7 rounded-full bg-transparent text-[var(--text-secondary)] border-0 flex items-center justify-center shrink-0 am-tap"
            :aria-label="t('audioMatch.title')"
            data-audio-match-btn
            @click="openAudioMatchPlugin"
          >
            <Icon :icon="iconWaveSine" class="w-4.5 h-4.5" />
          </button>
        </form>
      </div>

      <!-- Live Suggestions -->
      <div v-if="suggestions.length && !submittedQuery" class="px-5 divide-y divide-[var(--hairline)]">
        <button
          v-for="s in suggestions"
          :key="s"
          type="button"
          class="w-full h-12 flex items-center gap-3 bg-transparent border-0 text-left text-[15px] text-[var(--text-primary)] am-tap"
          @click="runSearch(s)"
        >
          <Icon :icon="iconSearch" class="w-4 h-4 text-[var(--text-tertiary)] shrink-0" />
          <span class="truncate">{{ s }}</span>
        </button>
      </div>

      <!-- ==================== MERGED SEARCH RESULTS (ALL SOURCES, RANKED BY MATCH) ==================== -->
      <div v-else-if="submittedQuery" class="overflow-x-hidden">
        <div v-if="searching" class="py-12 text-center text-[14px] text-[var(--text-secondary)]">{{ t('search.searching') }}</div>
        <template v-else>
          <div v-if="!songs.length" class="py-12 text-center text-[14px] text-[var(--text-secondary)]">{{ t('search.noResults') }}</div>
          <SongRow
            v-for="(song, idx) in songs"
            :key="song.hash || `${song.id}-${idx}`"
            :song="song"
            @play="player.playQueue(songs, idx, undefined, { source: 'search' })"
          />
        </template>
      </div>

      <!-- ==================== EMPTY STATE: RECENT SEARCHES + MULTI-CHART HOT SEARCH BOARD ==================== -->
      <div v-else class="px-5 space-y-6 pt-2">
        <section v-if="history.length">
          <div class="flex items-center justify-between mb-2.5">
            <h2 class="text-[17px] font-bold text-[var(--text-primary)]">{{ t('search.recentTitle') }}</h2>
            <button
              type="button"
              class="text-[13px] font-medium am-accent-text bg-transparent border-0 p-0 am-tap"
              @click="clearHistory"
            >
              {{ t('search.clearHistory') }}
            </button>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="h in history"
              :key="h"
              type="button"
              class="px-3.5 py-1.5 rounded-full bg-[var(--bg-subtle)] text-[13.5px] text-[var(--text-primary)] border-0 am-tap max-w-full truncate"
              @click="runSearch(h)"
            >
              {{ h }}
            </button>
          </div>
        </section>

        <!-- Ranked Trending Hot Search Charts -->
        <section v-if="hotTabs.length" class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-[18px] font-bold text-[var(--text-primary)] flex items-center gap-1.5 m-0">
              <Icon :icon="iconFlame" class="w-5 h-5 am-accent-text" />
              <span>{{ t('search.hotTitle') }}</span>
            </h2>
          </div>

          <!-- Chart Category Pills (when multiple KuGou hot tabs exist) -->
          <div v-if="hotTabs.length > 1" class="flex items-center gap-2 am-hscroll pb-0.5">
            <button
              v-for="(tab, idx) in hotTabs"
              :key="`${tab.title}-${idx}`"
              type="button"
              class="px-3.5 h-7.5 rounded-full text-[12px] font-semibold shrink-0 transition-colors am-tap"
              :class="
                activeHotTabIdx === idx
                  ? 'am-accent-bg text-[var(--accent-fg)] border border-transparent shadow-xs'
                  : 'bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--hairline)]'
              "
              @click="echoSystem.haptic('selection'); activeHotTabIdx = idx"
            >
              {{ tab.title }}
            </button>
          </div>

          <!-- Ranked Top 20 Chart Card -->
          <div
            v-if="activeHotTab"
            class="rounded-[22px] bg-[var(--bg-card)] border border-[var(--hairline)] overflow-hidden divide-y divide-[var(--hairline)] shadow-xs"
            data-search-hot-board
          >
            <button
              v-for="item in activeHotTab.items"
              :key="`${item.rank}-${item.keyword}`"
              type="button"
              class="w-full px-4 py-3 bg-transparent border-0 flex items-center gap-3 text-left active:bg-[var(--bg-subtle)] transition-colors"
              @click="runSearch(item.keyword)"
            >
              <span
                class="w-6 h-6 rounded-[7px] inline-flex items-center justify-center tabular-nums shrink-0"
                :class="
                  item.rank === 1
                    ? 'bg-[#ff3b30]/14 text-[#ff3b30] text-[13px] font-extrabold'
                    : item.rank === 2
                      ? 'bg-[#ff9500]/14 text-[#e08200] text-[13px] font-extrabold'
                      : item.rank === 3
                        ? 'bg-[#f59e0b]/14 text-[#d97706] text-[13px] font-extrabold'
                        : 'bg-transparent text-[var(--text-tertiary)] font-semibold text-[13px]'
                "
              >
                {{ item.rank }}
              </span>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 min-w-0">
                  <span
                    class="text-[14.5px] truncate text-[var(--text-primary)]"
                    :class="item.rank <= 3 ? 'font-bold' : 'font-medium'"
                  >
                    {{ item.keyword }}
                  </span>
                  <span
                    v-if="item.tag"
                    class="px-1.5 py-0.5 rounded text-[9px] font-extrabold leading-none shrink-0"
                    :class="
                      item.tag === 'NEW'
                        ? 'bg-[#34c759]/16 text-[#2fb350]'
                        : 'bg-[#ff3b30]/14 text-[#ff3b30]'
                    "
                  >
                    {{ item.tag }}
                  </span>
                </div>
                <div v-if="item.reason" class="text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5">
                  {{ item.reason }}
                </div>
              </div>
              <Icon :icon="iconSearch" class="w-4 h-4 text-[var(--text-tertiary)] shrink-0 opacity-65" />
            </button>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.search-box {
  height: 44px;
  border-radius: 14px;
  background: var(--bg-subtle);
  border: 0.5px solid var(--hairline);
  padding: 0 13px;
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
