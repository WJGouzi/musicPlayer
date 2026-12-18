<script setup lang="ts">
import { useSongList } from '@/composables/useSongList';
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconSearch from '@iconify/icons-tabler/search';
import iconX from '@iconify/icons-tabler/x';
import iconTrash from '@iconify/icons-tabler/trash';
import iconClock from '@iconify/icons-tabler/clock';
import type { Song } from '@/types/music';
import { createPlayabilityRefiner } from '@/services/playback/playability';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { useCollapsingTitle } from '@/composables/useCollapsingTitle';
import { echoSystem } from '@/native/echoSystem';
import SongRow from '@/components/SongRow.vue';

const router = useRouter();
const player = usePlayerStore();
const ui = useUiStore();
const { t } = useI18n();
const { largeTitleOpacity, compactTitleOpacity, headerGlassActive, onScroll } = useCollapsingTitle();

const searchOpen = ref(false);
const searchQuery = ref('');
const searchInputRef = ref<HTMLInputElement | null>(null);

// 预解析过滤：仅展示能真正解析到音源的歌曲（原始播放历史保持完整）
const refinePlayability = createPlayabilityRefiner();
const playableRecent = useSongList();
watch(
  () => player.visibleRecentPlays,
  (list) => {
    refinePlayability(list, (next) => {
      playableRecent.value = next;
    });
  },
  { immediate: true },
);

const heroCovers = computed(() =>
  player.visibleRecentPlays
    .map((s) => s.coverUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 3),
);

const filteredSongs = computed<Song[]>(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  if (!kw) return playableRecent.value;
  return playableRecent.value.filter(
    (s) =>
      s.title.toLowerCase().includes(kw) ||
      s.artist.toLowerCase().includes(kw) ||
      s.album.toLowerCase().includes(kw),
  );
});

function toggleSearch() {
  echoSystem.haptic('selection');
  searchOpen.value = !searchOpen.value;
  if (searchOpen.value) {
    void nextTick(() => searchInputRef.value?.focus());
  } else {
    searchQuery.value = '';
  }
}

function playTrack(song: Song) {
  const list = filteredSongs.value;
  const idx = list.findIndex((s) => s.id === song.id && s.hash === song.hash);
  void player.playQueue(list, idx >= 0 ? idx : 0);
}

function handleClearAll() {
  if (!player.visibleRecentPlays.length) return;
  echoSystem.haptic('medium');
  player.clearRecentPlays();
  ui.showToast(t('recent.cleared'));
}
</script>

<template>
  <div class="h-full flex flex-col relative">
    <header class="sticky-bar" :class="{ 'sticky-glass': headerGlassActive || searchOpen }">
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
          :style="{ opacity: searchOpen ? 1 : compactTitleOpacity }"
        >
          {{ t('recent.title') }}
        </span>

        <div class="flex items-center gap-0.5 shrink-0">
          <button
            v-if="player.visibleRecentPlays.length"
            type="button"
            class="w-9 h-9 rounded-full bg-transparent border-0 flex items-center justify-center text-[var(--text-secondary)] am-tap"
            :aria-label="t('common.clear')"
            @click="handleClearAll"
          >
            <Icon :icon="iconTrash" class="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            class="w-9 h-9 rounded-full bg-transparent border-0 flex items-center justify-center am-accent-text am-tap"
            :aria-label="t('search.title')"
            @click="toggleSearch"
          >
            <Icon :icon="searchOpen ? iconX : iconSearch" class="w-5 h-5" />
          </button>
        </div>
      </div>

      <Transition name="am-expand">
        <div v-if="searchOpen" class="px-4 pb-2.5">
          <div class="h-9 rounded-xl bg-[var(--bg-subtle)] px-3 flex items-center gap-2">
            <Icon :icon="iconSearch" class="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="search"
              :placeholder="t('recent.searchPlaceholder')"
              class="flex-1 bg-transparent border-0 outline-none text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="w-4.5 h-4.5 rounded-full bg-[var(--text-tertiary)] text-[var(--bg-canvas)] border-0 flex items-center justify-center shrink-0"
              @click="searchQuery = ''"
            >
              <Icon :icon="iconX" class="w-3 h-3" />
            </button>
          </div>
        </div>
      </Transition>
    </header>

    <div class="flex-1 am-scroll pb-4" @scroll.passive="onScroll">
      <div class="max-w-4xl mx-auto">
      <div class="px-4 md:px-6 pt-[calc(var(--safe-top)+52px)] pb-4">
        <section class="rp-hero-stage" data-recent-hero :style="{ opacity: Math.max(0.25, largeTitleOpacity) }">
          <img
            v-if="heroCovers[0]"
            :src="heroCovers[0]"
            class="rp-hero-blur"
            alt=""
            aria-hidden="true"
          />
          <div class="rp-hero-scrim" aria-hidden="true" />

          <div class="relative z-[1] space-y-5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1 space-y-2">
                <div class="inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full rp-hero-pill text-[11px] font-semibold tracking-wide">
                  <Icon :icon="iconClock" class="w-3.5 h-3.5" />
                  <span>RECENTLY PLAYED</span>
                </div>
                <h1 class="text-[26px] font-extrabold tracking-[-0.025em] leading-tight rp-hero-title m-0">
                  {{ t('recent.title') }}
                </h1>
                <p class="text-[12.5px] rp-hero-sub m-0 tabular-nums">
                  {{ t('common.totalSongs', { count: playableRecent.length }) }}
                </p>
              </div>

              <!-- Staggered 3-Cover Recent History Deck -->
              <div class="rp-cover-stack shrink-0">
                <div v-if="heroCovers[2]" class="rp-stack-item is-back-2">
                  <img :src="heroCovers[2]" class="w-full h-full object-cover" alt="" />
                </div>
                <div v-if="heroCovers[1]" class="rp-stack-item is-back-1">
                  <img :src="heroCovers[1]" class="w-full h-full object-cover" alt="" />
                </div>
                <div class="rp-stack-item is-front">
                  <img v-if="heroCovers[0]" :src="heroCovers[0]" class="w-full h-full object-cover" alt="" />
                  <div v-else class="w-full h-full flex items-center justify-center rp-hero-pill">
                    <Icon :icon="iconClock" class="w-7 h-7" />
                  </div>
                </div>
              </div>
            </div>

            <div v-if="filteredSongs.length" class="grid max-w-md">
              <button
                type="button"
                class="h-11 rounded-[14px] rp-btn-primary text-[14.5px] font-bold border-0 flex items-center justify-center gap-1.5 am-tap shadow-sm"
                @click="player.playQueue(filteredSongs, 0)"
              >
                <Icon :icon="iconPlayerPlayFilled" class="w-4 h-4" />
                <span>{{ t('common.playAll') }}</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <div v-if="!playableRecent.length" class="py-20 text-center px-6">
        <div class="w-14 h-14 rounded-2xl bg-[var(--bg-subtle)] mx-auto flex items-center justify-center text-[var(--text-tertiary)] mb-3">
          <Icon :icon="iconClock" class="w-7 h-7" />
        </div>
        <div class="text-[16px] font-semibold text-[var(--text-primary)]">{{ t('recent.empty') }}</div>
        <p class="text-[13px] text-[var(--text-secondary)] mt-1">{{ t('recent.emptySub') }}</p>
      </div>

      <div v-else-if="searchQuery.trim() && !filteredSongs.length" class="py-12 text-center text-[14px] text-[var(--text-secondary)]">
        {{ t('playlist.notFound', { query: searchQuery }) }}
      </div>

      <div v-else class="md:px-2">
        <SongRow
          v-for="song in filteredSongs"
          :key="song.hash || song.id"
          :song="song"
          @play="playTrack(song)"
        />
      </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rp-hero-stage {
  position: relative;
  overflow: hidden;
  border-radius: 26px;
  padding: 20px 18px 18px;
  background: var(--ml-hero-slate-bg);
  border: 1px solid var(--ml-hero-border);
  box-shadow: var(--ml-hero-shadow);
}

.rp-hero-blur {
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

.rp-hero-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: var(--ml-hero-scrim);
  pointer-events: none;
}

.rp-hero-title {
  color: var(--ml-hero-title);
}

.rp-hero-sub {
  color: var(--ml-hero-sub);
}

.rp-hero-pill {
  background: var(--ml-hero-pill-bg);
  color: var(--ml-hero-pill-fg);
}

.rp-btn-primary {
  background: var(--ml-hero-btn-primary-bg);
  color: var(--ml-hero-btn-primary-fg);
}

.rp-btn-secondary {
  background: var(--ml-hero-btn-sec-bg);
  color: var(--ml-hero-btn-sec-fg);
  border: 1px solid var(--ml-hero-btn-sec-border);
}

.rp-cover-stack {
  position: relative;
  width: 92px;
  height: 82px;
}

.rp-stack-item {
  position: absolute;
  width: 72px;
  height: 72px;
  border-radius: 14px;
  overflow: hidden;
  border: 1.5px solid var(--ml-hero-cover-border);
  box-shadow: var(--ml-hero-cover-shadow);
}

.rp-stack-item.is-front {
  right: 0;
  top: 5px;
  z-index: 3;
}

.rp-stack-item.is-back-1 {
  right: 12px;
  top: 2px;
  transform: scale(0.92) rotate(-6deg);
  opacity: 0.82;
  z-index: 2;
}

.rp-stack-item.is-back-2 {
  right: 22px;
  top: 0;
  transform: scale(0.84) rotate(-12deg);
  opacity: 0.56;
  z-index: 1;
}
</style>
