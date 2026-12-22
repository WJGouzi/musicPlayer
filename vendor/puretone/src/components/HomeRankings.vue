<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconArrowRight from '@iconify/icons-tabler/arrow-right';
import iconRefresh from '@iconify/icons-tabler/refresh';
import { SHORT_VIDEO_ID, rankSource } from '@/stores/homeCards';
import { loadShortVideoHot, shortVideoHotSnapshot } from '@/services/kugou/shortVideoHot';
import { useHomeSongRows } from '@/composables/useHomeSongRows';
import { useI18n } from '@/i18n';
import { kugouApi, type RankChartSummary } from '@/services/kugou/kugouEngine';
import { useNetworkStore } from '@/stores/network';
import { useBlockedArtistsStore } from '@/stores/blockedArtists';
import { usePlayerStore } from '@/stores/player';
import { withDeadline } from '@/services/playback/streamPreparation';
import { rankPreview } from '@/services/playback/rankPlayability';
import { seededShuffle } from '@/utils/shuffle';
import type { Song } from '@/types/music';
import HomeMediaShelf from './HomeMediaShelf.vue';

const props = defineProps<{ charts: RankChartSummary[]; shuffleSeed?: number }>();
const emit = defineEmits<{ open: []; detail: [chart: RankChartSummary] }>();
const { t } = useI18n();
const { describe, play } = useHomeSongRows();
const player = usePlayerStore();
const blocked = useBlockedArtistsStore();
const network = useNetworkStore();
const candidates = new Map<number, Song[]>();
const previews = ref<Record<number, Song[]>>({});
const finished = ref(new Set<number>());
const groups = computed(() =>
  props.charts.map((chart, i) =>
    seededShuffle(
      player.filterRecommendedSongs(previews.value[chart.rankId] || []),
      props.shuffleSeed ? props.shuffleSeed * 17 + i + 1 : 0,
    ),
  ),
);
const pending = new Map<number, symbol>();
let active = true;

// Fetch all three small previews when the chart list arrives. Swiping or scrolling
// never cancels the other charts. A retry supersedes only that chart's request.
async function load(id: number, reuse = false) {
  if (!active) return;
  const token = Symbol();
  pending.set(id, token);
  const current = () => pending.get(id) === token;
  finished.value.delete(id);
  try {
    let tracks = reuse ? candidates.get(id) : undefined;
    if (!tracks) {
      const result = id === SHORT_VIDEO_ID
        ? await withDeadline(loadShortVideoHot(), 6000)
        : await withDeadline(kugouApi.getRankSongs(id, 1, 12), 6000);
      if (!current()) return;
      tracks = result?.songs.slice(0, 12) || [];
      candidates.set(id, tracks);
    }
    const previousLength = player.filterRecommendedSongs(previews.value[id] || []).length;
    const final = await rankPreview(player.filterRecommendedSongs(tracks), current, rows => {
      if (rows.length >= previousLength) previews.value[id] = rows;
    }, song => !player.isSongDisliked(song) && !blocked.blocks(song));
    if (current()) previews.value[id] = final;
  } catch {
    // Keep the previous verified rows on network failure. The detail link stays available.
  } finally {
    if (current()) {
      pending.delete(id);
      finished.value.add(id);
    }
  }
}

function warmCharts() {
  for (const { rankId } of props.charts) {
    if (!finished.value.has(rankId) && !pending.has(rankId)) void load(rankId, true);
  }
}
watch(
  () => props.shuffleSeed,
  (seed, prev) => {
    if (seed && seed !== prev) {
      candidates.clear();
      for (const { rankId } of props.charts) void load(rankId, false);
    }
  },
);

watch(() => props.charts, () => {
  pending.clear();
  candidates.clear();
  finished.value.clear();
  warmCharts();
}, { immediate: true });

watch(shortVideoHotSnapshot, () => {
  if (props.charts.some(c => c.rankId === SHORT_VIDEO_ID) && !pending.has(SHORT_VIDEO_ID)) {
    candidates.delete(SHORT_VIDEO_ID);
    finished.value.delete(SHORT_VIDEO_ID);
    void load(SHORT_VIDEO_ID);
  }
});
watch([() => player.dislikedKeys, () => blocked.keys], ([next, artists], [previous, previousArtists]) => {
  for (const { rankId } of props.charts) {
    if (next.size < previous.size || artists.size < previousArtists.size ||
        previews.value[rankId]?.some(song => player.isSongDisliked(song) || blocked.blocks(song))) {
      finished.value.delete(rankId);
      void load(rankId, true);
    }
  }
});
watch(() => network.lastRecoveredAt, () => {
  props.charts.forEach(({ rankId }, index) => {
    if (groups.value[index].length < 3 && !pending.has(rankId)) {
      finished.value.delete(rankId);
      candidates.delete(rankId);
    }
  });
  warmCharts();
});
onActivated(() => { active = true; warmCharts(); });
onDeactivated(() => { active = false; pending.clear(); });
onUnmounted(() => pending.clear());

function playRow(index: number, column: number) {
  play(groups.value[column], index, rankSource(props.charts[column].rankId));
}
</script>

<template>
  <div>
    <HomeMediaShelf
      kind="rankings" :title="t('home.rankingsTitle')" :groups="groups" :describe="describe"
      @play="playRow" @open="emit('open')"
    >
      <template #afterRows="{ column, active: selected, rows }">
        <template v-if="rows < 3">
          <div
            v-for="n in 3 - rows" :key="n" class="missing-row"
            :class="{ 'animate-pulse bg-[var(--bg-subtle)] rounded-lg': !finished.has(charts[column].rankId) }"
          >
            <button
              v-if="selected && n === 1 && finished.has(charts[column].rankId)" type="button"
              class="flex gap-2 items-center h-11 text-[var(--text-secondary)] text-[14px] am-tap"
              :tabindex="selected ? 0 : -1" @click="load(charts[column].rankId)"
            >
              <Icon :icon="iconRefresh" class="w-5 h-5" />{{ t('common.retry') }}
            </button>
          </div>
        </template>
        <button
          type="button" data-rank-details
          class="flex items-center justify-end self-end gap-1.5 max-w-full h-11 text-[15px] font-medium am-accent-text am-tap"
          :class="{ invisible: !selected }"
          :tabindex="selected ? 0 : -1" :aria-label="charts[column].name + ' · ' + t('home.chartDetails')"
          @click="emit('detail', charts[column])"
        >
          <span class="truncate">{{ charts[column].name }}</span>
          <Icon :icon="iconArrowRight" class="w-6 h-6 shrink-0" aria-hidden="true" />
        </button>
      </template>
    </HomeMediaShelf>
  </div>
</template>

<style scoped>
.missing-row { height: var(--row-size, 52px); display: flex; align-items: center; }
</style>
