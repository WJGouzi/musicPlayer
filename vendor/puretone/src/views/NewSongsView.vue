<script setup lang="ts">
import SongListSkeleton from '@/components/SongListSkeleton.vue';
import { useSongList } from '@/composables/useSongList';
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconFlame from '@iconify/icons-tabler/flame';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconRefresh from '@iconify/icons-tabler/refresh';
import type { Song } from '@/types/music';
import { newReleases } from '@/services/kugou/discoveryLists';
import { createPlayabilityRefiner } from '@/services/playback/playability';
import { useNetworkStore } from '@/stores/network';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import { useCollapsingTitle } from '@/composables/useCollapsingTitle';
import SongRow from '@/components/SongRow.vue';
import PullToRefresh from '@/components/PullToRefresh.vue';

const router = useRouter();
const network = useNetworkStore();
const player = usePlayerStore();
const { t } = useI18n();
const { compactTitleOpacity, headerGlassActive, onScroll } = useCollapsingTitle();

const songs = useSongList('recommendations');
const refinePlayability = createPlayabilityRefiner();
const loading = ref(true);
const loadError = ref(false);

const heroCovers = computed(() =>
  songs.value
    .map((s) => s.coverUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 3),
);

async function loadNewSongs(force = false) {
  loading.value = !songs.value.length;
  loadError.value = false;
  try {
    let received = false;
    await newReleases(fresh => {
      received = fresh.length > 0;
      refinePlayability(fresh, list => {
        songs.value = list;
        if (list.length) loading.value = false;
      });
    }, force);
    if (!received && !songs.value.length) loadError.value = true;
  } catch {
    loadError.value = !songs.value.length;
  } finally {
    loading.value = false;
  }
}

async function refreshNewSongs() {
  await loadNewSongs(true);
}

onMounted(() => {
  void loadNewSongs();
});

watch(
  () => network.lastRecoveredAt,
  (ts) => {
    if (ts && (loadError.value || !songs.value.length)) {
      void loadNewSongs();
    }
  },
);
</script>

<template>
  <div class="h-full flex flex-col relative bg-[var(--bg-canvas)]">
    <header class="sticky-bar" :class="{ 'sticky-glass': headerGlassActive }">
      <div class="h-11 px-3 flex items-center justify-between gap-2">
        <button
          type="button"
          class="flex items-center gap-0.5 text-[16px] font-medium am-accent-text bg-transparent border-0 p-1 am-tap shrink-0"
          @click="router.back()"
        >
          <Icon :icon="iconChevronLeft" class="w-6 h-6" />
          <span>{{ t('common.back') }}</span>
        </button>
        <span
          class="text-[16px] font-semibold truncate flex-1 text-center text-[var(--text-primary)] pointer-events-none"
          :style="{ opacity: compactTitleOpacity }"
        >
          新歌速递
        </span>
        <span class="w-12 shrink-0" />
      </div>
    </header>

    <PullToRefresh :on-refresh="refreshNewSongs" content-class="pb-4" @scroll="onScroll">
      <div class="max-w-4xl mx-auto">
      <!-- Apple Music Editorial New Releases Stage (Light/Dark Dual-Mode Airy Glass) -->
      <div class="px-4 md:px-6 pt-[calc(var(--safe-top)+52px)] pb-4">
        <section class="ns-hero-stage" data-newsongs-hero>
          <img
            v-if="heroCovers[0]"
            :src="heroCovers[0]"
            class="ns-hero-blur"
            alt=""
            aria-hidden="true"
          />
          <div class="ns-hero-scrim" aria-hidden="true" />

          <div class="relative z-[1] space-y-5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1 space-y-2">
                <div class="inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full ns-hero-pill text-[11px] font-semibold tracking-wide">
                  <Icon :icon="iconFlame" class="w-3.5 h-3.5" />
                  <span>NEW RELEASES</span>
                </div>
                <h1 class="text-[26px] font-extrabold tracking-tight ns-hero-title leading-tight m-0">
                  新歌速递
                </h1>
                <p class="text-[12.5px] ns-hero-sub m-0">
                  最新上架华语与全球新歌 · {{ t('common.songsCount', { count: songs.length }) }}
                </p>
              </div>

              <!-- Staggered 3-Cover Release Deck -->
              <div class="ns-cover-stack shrink-0">
                <div v-if="heroCovers[2]" class="ns-stack-item is-back-2">
                  <img :src="heroCovers[2]" class="w-full h-full object-cover" alt="" />
                </div>
                <div v-if="heroCovers[1]" class="ns-stack-item is-back-1">
                  <img :src="heroCovers[1]" class="w-full h-full object-cover" alt="" />
                </div>
                <div class="ns-stack-item is-front">
                  <img v-if="heroCovers[0]" :src="heroCovers[0]" class="w-full h-full object-cover" alt="" />
                  <div
                    v-else
                    class="w-full h-full flex items-center justify-center text-white"
                    style="background: linear-gradient(135deg, #ff5e62 0%, #ff9966 100%);"
                  >
                    <Icon :icon="iconFlame" class="w-8 h-8" />
                  </div>
                </div>
              </div>
            </div>

            <div class="grid max-w-md">
              <button
                type="button"
                class="h-11 rounded-[14px] ns-btn-primary text-[14.5px] font-bold border-0 flex items-center justify-center gap-1.5 shadow-sm am-tap disabled:opacity-45"
                :disabled="!songs.length"
                @click="player.playQueue(songs, 0, undefined, { source: 'new-songs' })"
              >
                <Icon :icon="iconPlayerPlayFilled" class="w-4 h-4" />
                <span>{{ t('common.playAll') }}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <SongListSkeleton v-if="loading" />

      <div v-else-if="loadError && !songs.length" class="px-5 py-14 text-center space-y-3">
        <p class="text-[13.5px] text-[var(--text-secondary)] m-0">新歌列表加载失败，请检查网络后重试</p>
        <button
          type="button"
          class="px-4 h-9 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13px] font-semibold border-0 inline-flex items-center gap-1.5 am-tap"
          @click="loadNewSongs(true)"
        >
          <Icon :icon="iconRefresh" class="w-4 h-4" />
          <span>重新加载</span>
        </button>
      </div>

      <p v-else-if="!songs.length" class="px-5 py-14 text-center text-[13.5px] text-[var(--text-secondary)]">
        {{ t('search.noResults') }}
      </p>
      <div v-else class="divide-y divide-[var(--hairline)] px-2 md:px-4">
        <SongRow
          v-for="(song, idx) in songs"
          :key="song.id"
          :song="song"
          :index="idx"
          :active="player.currentSong?.hash === song.hash"
          @play="player.playQueue(songs, idx, undefined, { source: 'new-songs' })"
        />
      </div>
      </div>
    </PullToRefresh>
  </div>
</template>

<style scoped>
.ns-hero-stage {
  position: relative;
  overflow: hidden;
  border-radius: 26px;
  padding: 20px 18px 18px;
  background: var(--ml-hero-rose-bg);
  border: 1px solid var(--ml-hero-border);
  box-shadow: var(--ml-hero-shadow);
}

.ns-hero-blur {
  position: absolute;
  top: -22%;
  left: -18%;
  width: 136%;
  height: 144%;
  object-fit: cover;
  opacity: var(--ml-hero-blur-opacity);
  filter: blur(34px) saturate(1.45);
  pointer-events: none;
}

.ns-hero-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: var(--ml-hero-scrim);
  pointer-events: none;
}

.ns-hero-title {
  color: var(--ml-hero-title);
}

.ns-hero-sub {
  color: var(--ml-hero-sub);
}

.ns-hero-pill {
  background: var(--ml-hero-rose-pill-bg);
  color: var(--ml-hero-rose-pill-fg);
}

.ns-btn-primary {
  background: var(--ml-hero-btn-primary-bg);
  color: var(--ml-hero-btn-primary-fg);
}

.ns-btn-secondary {
  background: var(--ml-hero-btn-sec-bg);
  color: var(--ml-hero-btn-sec-fg);
  border: 1px solid var(--ml-hero-btn-sec-border);
}

.ns-cover-stack {
  position: relative;
  width: 92px;
  height: 82px;
}

.ns-stack-item {
  position: absolute;
  width: 72px;
  height: 72px;
  border-radius: 14px;
  overflow: hidden;
  border: 1.5px solid var(--ml-hero-cover-border);
  box-shadow: var(--ml-hero-cover-shadow);
}

.ns-stack-item.is-front {
  right: 0;
  top: 5px;
  z-index: 3;
}

.ns-stack-item.is-back-1 {
  right: 12px;
  top: 2px;
  transform: scale(0.92) rotate(-6deg);
  opacity: 0.82;
  z-index: 2;
}

.ns-stack-item.is-back-2 {
  right: 22px;
  top: 0;
  transform: scale(0.84) rotate(-12deg);
  opacity: 0.56;
  z-index: 1;
}
</style>
