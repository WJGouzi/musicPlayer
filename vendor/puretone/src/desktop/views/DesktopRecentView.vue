<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconSearch from '@iconify/icons-tabler/search';
import iconTrash from '@iconify/icons-tabler/trash';
import iconX from '@iconify/icons-tabler/x';
import type { Song } from '@/types/music';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { useDesktopStore } from '../desktopState';
import DesktopPlaylistHero from '../DesktopPlaylistHero.vue';
import DesktopSongTable from '../DesktopSongTable.vue';

defineOptions({ name: 'DesktopRecentView' });

const player = usePlayerStore();
const ui = useUiStore();
const desktop = useDesktopStore();
const { t } = useI18n();

const scrollRef = ref<HTMLElement | null>(null);
const filterInputRef = ref<HTMLInputElement | null>(null);
const searchQuery = ref('');

watch(
  () => desktop.pageFilterFocusSeq,
  (seq) => {
    if (seq > 0) filterInputRef.value?.focus();
  },
);

const heroCovers = computed(() =>
  player.visibleRecentPlays
    .map((s) => s.coverUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 4),
);

const filteredSongs = computed<Song[]>(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  if (!kw) return player.visibleRecentPlays;
  return player.visibleRecentPlays.filter(
    (s) =>
      s.title.toLowerCase().includes(kw) ||
      s.artist.toLowerCase().includes(kw) ||
      s.album.toLowerCase().includes(kw),
  );
});

function handleClearAll() {
  if (!player.visibleRecentPlays.length) return;
  player.clearRecentPlays();
  searchQuery.value = '';
  ui.showToast(t('recent.cleared'));
}
</script>

<template>
  <div ref="scrollRef" class="h-full overflow-y-auto dt-scroll pb-28 select-none" data-desktop-recent-view>
    <div class="dt-stage-container">
      <DesktopPlaylistHero
      playlist-key="desktop-recent-plays"
      :title="t('recent.title')"
      :subtitle="t('desktop.recent.subtitle')"
      :description="t('desktop.recent.desc')"
      :cover-url="heroCovers[0] || ''"
      :fallback-covers="heroCovers"
      badge-text="RECENTLY PLAYED"
      :track-count="player.visibleRecentPlays.length"
      @play-all="filteredSongs.length && player.playQueue(filteredSongs, 0)"
    />

    <!-- Filter & Clear Bar -->
    <div v-if="player.visibleRecentPlays.length" class="px-8 pb-3 flex flex-wrap items-center justify-between gap-3 dt-stage-pad">
      <div
        class="dt-liquid-pill h-8.5 w-[260px] px-3 rounded-full flex items-center gap-2 focus-within:border-[var(--accent)]"
      >
        <Icon :icon="iconSearch" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
        <input
          ref="filterInputRef"
          v-model="searchQuery"
          type="text"
          :placeholder="t('recent.searchPlaceholder')"
          class="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="bg-transparent border-0 p-0 text-[var(--text-tertiary)] cursor-pointer"
          @click="searchQuery = ''"
        >
          <Icon :icon="iconX" class="w-3.5 h-3.5" />
        </button>
      </div>

      <button
        type="button"
        class="h-8 px-3.5 rounded-full border border-[var(--hairline)] bg-[var(--bg-card)] hover:bg-[#ff3b30]/10 hover:text-[#ff3b30] hover:border-[#ff3b30]/30 text-[12px] font-medium text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        @click="handleClearAll"
      >
        <Icon :icon="iconTrash" class="w-3.5 h-3.5" />
        <span>{{ t('desktop.recent.clearAll') }}</span>
      </button>
    </div>

      <DesktopSongTable
        :songs="filteredSongs"
        :scroll-container="scrollRef"
        :empty-text="searchQuery.trim() ? t('playlist.notFound', { query: searchQuery }) : t('recent.empty')"
        @play="(_, idx) => player.playQueue(filteredSongs, idx)"
      />
    </div>
  </div>
</template>
