<script setup lang="ts">
import { useSongList } from '@/composables/useSongList';
import { computed, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconMusic from '@iconify/icons-tabler/music';
import type { Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import DesktopSongTable from '../DesktopSongTable.vue';
import { useDesktopStore } from '../desktopState';

const player = usePlayerStore();
const desktop = useDesktopStore();
const { t } = useI18n();

const seedSong = computed<Song | null>(() => desktop.similarSeedSong || player.currentSong);
const loading = ref(false);
const errorMsg = ref('');
const songs = useSongList('recommendations');
let reqSeq = 0;

async function resolveMixSongId(song: Song): Promise<number | null> {
  if (song.mixSongId && song.mixSongId > 0) return song.mixSongId;
  const kw = `${song.title} ${song.artist}`.trim();
  if (!kw) return null;
  const found = await kugouApi.searchSongs(kw, 1, 6).catch(() => ({ songs: [], total: 0 }));
  const matched =
    found.songs.find((item) => item.hash && song.hash && item.hash.toLowerCase() === song.hash.toLowerCase()) ||
    found.songs[0];
  return matched?.mixSongId ?? null;
}

async function fetchSimilar() {
  const seed = seedSong.value;
  if (!seed) {
    songs.value = [];
    errorMsg.value = '';
    return;
  }
  const seq = ++reqSeq;
  loading.value = true;
  errorMsg.value = '';
  try {
    const mixId = await resolveMixSongId(seed);
    if (seq !== reqSeq) return;
    if (!mixId) {
      songs.value = [];
      return;
    }
    const list = await kugouApi.getRelatedSongs(mixId, 1, 30);
    if (seq !== reqSeq) return;
    songs.value = list;
  } catch (e: any) {
    if (seq === reqSeq) {
      errorMsg.value = e?.message || t('desktop.similar.loadError');
      songs.value = [];
    }
  } finally {
    if (seq === reqSeq) {
      loading.value = false;
    }
  }
}

watch(
  () => seedSong.value?.hash || seedSong.value?.id || '',
  () => {
    void fetchSimilar();
  },
  { immediate: true },
);

function playAll() {
  if (!songs.value.length) return;
  void player.playQueue(songs.value, 0, undefined, { source: 'similar' });
}
</script>

<template>
  <div class="h-full overflow-y-auto dt-scroll px-7 pt-6 pb-28 select-none dt-stage-pad" data-desktop-similar-view>
    <div class="dt-stage-container max-w-[1360px] mx-auto space-y-6">
    <!-- Apple Music Frameless Seed Hero -->
    <header
      class="pb-6 border-b border-[var(--dt-hairline)] flex flex-col sm:flex-row items-start sm:items-center gap-6"
    >
      <div
        class="w-[124px] h-[124px] rounded-[14px] overflow-hidden border border-[var(--dt-hairline)] bg-[var(--bg-subtle)] shrink-0 shadow-md"
      >
        <img v-if="seedSong?.coverUrl" :src="seedSong.coverUrl" alt="" class="w-full h-full object-cover" />
        <div v-else class="w-full h-full flex items-center justify-center text-[var(--text-tertiary)]">
          <Icon :icon="iconSparkles" class="w-9 h-9 am-accent-text opacity-75" />
        </div>
      </div>

      <div class="flex-1 min-w-0 space-y-1.5">
        <div class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] am-accent-text">
          <Icon :icon="iconSparkles" class="w-3.5 h-3.5" />
          <span>{{ t('desktop.similar.eyebrow') }}</span>
        </div>
        <h1 class="dt-apple-title truncate">
          {{ seedSong ? seedSong.title : t('desktop.similar.title') }}
        </h1>
        <p class="text-[13.5px] text-[var(--text-secondary)] m-0 truncate">
          <template v-if="seedSong">
            {{ t('desktop.similar.subtitleWithSeed', { artist: seedSong.artist, count: songs.length }) }}
          </template>
          <template v-else>
            {{ t('desktop.similar.emptySeed') }}
          </template>
        </p>

        <div class="pt-2 flex items-center flex-wrap gap-2">
          <button
            type="button"
            :disabled="!songs.length"
            class="dt-spring-press h-8.5 px-4.5 rounded-lg border-0 bg-[var(--accent)] text-[var(--accent-fg)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            @click="playAll"
          >
            <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5" />
            <span>{{ t('desktop.similar.playAll') }}</span>
          </button>

          <button
            v-if="seedSong"
            type="button"
            :disabled="loading"
            class="dt-ghost-btn"
            @click="fetchSimilar"
          >
            <Icon :icon="iconRefresh" class="w-4 h-4" :class="loading ? 'animate-spin' : ''" />
            <span>{{ t('desktop.similar.refresh') }}</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Spacious 5-Column Track Table -->
    <section v-if="loading" class="space-y-2">
      <div v-for="i in 8" :key="i" class="h-[52px] rounded-2xl dt-skeleton-shimmer" />
    </section>

    <section
      v-else-if="errorMsg"
      class="dt-glass-card rounded-[22px] p-10 text-center space-y-3"
    >
      <p class="text-[13.5px] text-[var(--text-secondary)] m-0">{{ errorMsg }}</p>
      <button
        type="button"
        class="h-9 px-5 rounded-full border-0 bg-[var(--accent)] text-[var(--accent-fg)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        @click="fetchSimilar"
      >
        <Icon :icon="iconRefresh" class="w-4 h-4" />
        <span>{{ t('desktop.comments.retry') }}</span>
      </button>
    </section>

    <section
      v-else-if="!seedSong"
      class="dt-glass-card rounded-[22px] p-14 flex flex-col items-center justify-center gap-3 text-center"
    >
      <div class="w-14 h-14 rounded-2xl bg-[var(--bg-subtle)] flex items-center justify-center text-[var(--text-tertiary)]">
        <Icon :icon="iconMusic" class="w-7 h-7" />
      </div>
      <div class="text-[15px] font-bold text-[var(--text-primary)]">{{ t('desktop.similar.emptySeedTitle') }}</div>
      <p class="text-[13px] text-[var(--text-secondary)] m-0 max-w-[380px]">
        {{ t('desktop.similar.emptySeed') }}
      </p>
    </section>

    <DesktopSongTable
      v-else
      :songs="songs"
      @play="(_, idx) => player.playQueue(songs, idx, undefined, { source: 'similar' })"
      :empty-text="t('desktop.similar.emptyResult')"
      :show-locate-fab="true"
    />
    </div>
  </div>
</template>
