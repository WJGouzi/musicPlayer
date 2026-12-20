<script setup lang="ts">
import { useSongList } from '@/composables/useSongList';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconSearch from '@iconify/icons-tabler/search';
import iconX from '@iconify/icons-tabler/x';
import type { Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { createRankRefiner } from '@/services/playback/rankPlayability';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import DesktopPlaylistHero from '../DesktopPlaylistHero.vue';
import DesktopSongTable from '../DesktopSongTable.vue';
import { useDesktopStore } from '../desktopState';

defineOptions({ name: 'DesktopRankDetailView' });

const route = useRoute();
const player = usePlayerStore();
const desktop = useDesktopStore();
const { t } = useI18n();

const scrollRef = ref<HTMLElement | null>(null);
const filterInputRef = ref<HTMLInputElement | null>(null);
const rankId = computed(() => Number(route.params.id || 8888));
const rankName = computed(() => String(route.query.name || t('desktop.rankings.title')));
const rankCover = computed(() => String(route.query.cover || ''));
const rankIntro = computed(() => String(route.query.intro || ''));
const rankFreq = computed(() => String(route.query.freq || ''));

const songs = useSongList('recommendations');
const rawSongs = ref<Song[]>([]);
const refineRank = createRankRefiner();
const total = ref(0);
const page = ref(1);
const loading = ref(true);
const loadingMore = ref(false);
const filterQuery = ref('');

const hasMore = computed(() => page.value * 60 < total.value);

const filteredSongs = computed(() => {
  const kw = filterQuery.value.trim().toLowerCase();
  if (!kw) return songs.value;
  return songs.value.filter(
    (s) =>
      s.title.toLowerCase().includes(kw) ||
      s.artist.toLowerCase().includes(kw) ||
      s.album.toLowerCase().includes(kw),
  );
});

async function fetchPage(targetPage: number) {
  const res = await kugouApi.getRankSongs(rankId.value, targetPage, 60);
  if (targetPage === 1) {
    rawSongs.value = res.songs;
  } else {
    const seen = new Set(rawSongs.value.map((s) => s.hash || s.id));
    rawSongs.value = [...rawSongs.value, ...res.songs.filter((s) => !seen.has(s.hash || s.id))];
  }
  total.value = res.total;
  page.value = targetPage;
  await refineRank(player.filterDislikedSongs(rawSongs.value), list => {
    songs.value = list;
    if (list.length) loading.value = false;
  });
}

async function loadInitial() {
  loading.value = true;
  filterQuery.value = '';
  try {
    await fetchPage(1);
  } catch {
    songs.value = [];
  } finally {
    loading.value = false;
  }
}

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  try {
    await fetchPage(page.value + 1);
  } finally {
    loadingMore.value = false;
  }
}

watch(rankId, () => void loadInitial());
watch(
  () => desktop.pageFilterFocusSeq,
  (seq) => {
    if (seq > 0) filterInputRef.value?.focus();
  },
);
onMounted(() => void loadInitial());
</script>

<template>
  <div ref="scrollRef" class="h-full overflow-y-auto dt-scroll select-none relative" data-desktop-rank-detail-view>
    <div v-if="rankCover" class="absolute inset-x-0 top-0 h-[280px] overflow-hidden pointer-events-none z-0">
      <img :src="rankCover" alt="" class="w-full h-full object-cover scale-125 blur-3xl opacity-[0.14]" />
      <div
        class="absolute inset-0"
        style="background: linear-gradient(180deg, transparent 0%, var(--dt-canvas-solid) 95%);"
      />
    </div>

    <div class="dt-stage-container relative z-10">
      <DesktopPlaylistHero
        :playlist-key="`rank-${rankId}`"
        :title="rankName"
        :subtitle="rankFreq"
        :description="rankIntro"
        :cover-url="rankCover"
        badge-text="OFFICIAL CHART"
        :track-count="songs.length"
        :syncing="loading"
        :show-sync="true"
        @play-all="filteredSongs.length && player.playQueue(filteredSongs, 0, undefined, { source: 'rank:' + rankId })"
        @manual-sync="loadInitial()"
      />

      <div class="px-8 pb-3 flex items-center justify-between gap-3 dt-stage-pad">
        <div
          class="dt-liquid-pill h-8.5 w-[260px] px-3 rounded-full flex items-center gap-2 focus-within:border-[var(--accent)]"
        >
          <Icon :icon="iconSearch" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
          <input
            ref="filterInputRef"
            v-model="filterQuery"
            type="text"
            :placeholder="t('playlist.searchPlaceholder')"
            class="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
          />
          <button
            v-if="filterQuery"
            type="button"
            class="w-4 h-4 rounded-full border-0 bg-transparent text-[var(--text-tertiary)] cursor-pointer"
            @click="filterQuery = ''"
          >
            <Icon :icon="iconX" class="w-3 h-3" />
          </button>
        </div>
      </div>

      <div v-if="loading && !songs.length" class="px-8 space-y-2 pb-28 dt-stage-pad">
        <div v-for="i in 10" :key="i" class="h-[52px] rounded-[12px] dt-skeleton-shimmer" />
      </div>

      <template v-else>
        <DesktopSongTable
          :songs="filteredSongs"
          :scroll-container="scrollRef"
          :show-rank-medal="!filterQuery.trim()"
          :empty-text="t('desktop.table.empty')"
          @play="(_, idx) => player.playQueue(filteredSongs, idx, undefined, { source: 'rank:' + rankId })"
        />

        <div v-if="hasMore && !filterQuery.trim()" class="-mt-20 pb-28 text-center">
          <button
            type="button"
            class="dt-liquid-pill h-9 px-6 rounded-full text-[12.5px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50"
            :disabled="loadingMore"
            @click="loadMore"
          >
            {{ loadingMore ? t('common.loading') : t('common.loadMore') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
