<script setup lang="ts">
import SongListSkeleton from '@/components/SongListSkeleton.vue';
import { useShortVideoRefresh } from '@/composables/useShortVideoRefresh';
import { useSongList } from '@/composables/useSongList';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconFlame from '@iconify/icons-tabler/flame';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconRefresh from '@iconify/icons-tabler/refresh';
import type { Song } from '@/types/music';
import { loadMoreShortVideoHot, loadShortVideoHot, shortVideoHotSnapshot } from '@/services/kugou/shortVideoHot';
import { isFreshRank, RANK_BATCH_SIZE, readHotRankPreview, saveHotRankPreview } from '@/services/playback/hotRank';
import { createRankRefiner } from '@/services/playback/rankPlayability';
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
const refinePlayability = createRankRefiner();
const loading = ref(true);
const loadingMore = ref(false);
const hasMore = ref(true);
const loadError = ref(false);
const sources = computed(() => shortVideoHotSnapshot.value?.sources || []);
const updatedLabel = computed(() => {
  const updatedAt = shortVideoHotSnapshot.value?.updatedAt;
  return updatedAt ? formatUpdated(updatedAt) : '';
});

/** 距底部多远时触发「上滑加载更多」（px）。 */
const LOAD_MORE_THRESHOLD_PX = 420;

const heroCovers = computed(() =>
  songs.value
    .map((s) => s.coverUrl)
    .filter((u): u is string => Boolean(u))
    .slice(0, 3),
);

function formatUpdated(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Only the detail page probes audio. The Home card uses the same snapshot
// without starting validation for the entire list during app startup.
let revision = 0;
watch(shortVideoHotSnapshot, async snapshot => {
  if (!snapshot) return;
  const mine = ++revision;
  hasMore.value = snapshot.hasMore;
  loadError.value = false;
  const cached = await readHotRankPreview('shortvideo');
  if (mine !== revision) return;
  if (cached && !songs.value.length) songs.value = cached.songs;
  if (songs.value.length) loading.value = false;
  const total = snapshot.songs.length;
  if (cached && cached.total === total && isFreshRank(cached, snapshot.updatedAt) && songs.value.length) return;
  const retained = songs.value.length;
  let verified: Song[] = [];
  const current = await refinePlayability(player.filterDislikedSongs(snapshot.songs), list => {
    verified = list;
    if (list.length < retained) return;
    songs.value = list;
    if (list.length) loading.value = false;
    if (list.length > retained && list.length % RANK_BATCH_SIZE === 0) {
      void saveHotRankPreview('shortvideo', list, total, false, snapshot.updatedAt).catch(() => {});
    }
  }, () => mine === revision, RANK_BATCH_SIZE);
  if (!current) return;
  if (verified.length) {
    songs.value = verified;
    void saveHotRankPreview('shortvideo', verified, total, true, snapshot.updatedAt).catch(() => {});
  }
  loading.value = false;
  loadError.value = !songs.value.length && !hasMore.value;
}, { immediate: true });

async function loadHot(force = false) {
  if (!shortVideoHotSnapshot.value) loading.value = true;
  const result = await loadShortVideoHot({ force });
  if (!result) {
    loading.value = false;
    loadError.value = true;
  }
}

async function loadMore() {
  if (loadingMore.value || loading.value || !hasMore.value) return;
  loadingMore.value = true;
  try {
    await loadMoreShortVideoHot();
  } finally {
    loadingMore.value = false;
  }
}

/** 合并折叠标题与触底加载两件事于同一个滚动回调。 */
function handleScroll(e: Event) {
  onScroll(e);
  const el = e.target as HTMLElement | null;
  if (!el) return;
  if (el.scrollHeight - el.scrollTop - el.clientHeight <= LOAD_MORE_THRESHOLD_PX) {
    void loadMore();
  }
}

const shortVideoPlaying = computed(() => player.queueSource === 'shortvideo' && player.isPlaying);

async function refreshHot() {
  await loadHot(true);
}

function toggleShortVideoPlay() {
  if (!songs.value.length) return;
  if (player.queueSource === 'shortvideo' && player.currentSong) {
    void player.togglePlay();
    return;
  }
  void player.playQueue(songs.value, 0, undefined, { source: 'shortvideo' });
}

useShortVideoRefresh(loadHot);

watch(
  () => network.lastRecoveredAt,
  (ts) => {
    if (ts && (loadError.value || !songs.value.length)) {
      void loadHot(true);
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
          {{ t('home.shortVideoTitle') }}
        </span>
        <button
          type="button"
          class="w-12 shrink-0 flex items-center justify-end text-[var(--text-secondary)] bg-transparent border-0 p-1 am-tap"
          :aria-label="'刷新'"
          @click="loadHot(true)"
        >
          <Icon :icon="iconRefresh" class="w-5 h-5" />
        </button>
      </div>
    </header>

    <PullToRefresh :on-refresh="refreshHot" content-class="pb-4" @scroll="handleScroll">
      <div class="max-w-4xl mx-auto">
        <div class="px-4 md:px-6 pt-[calc(var(--safe-top)+52px)] pb-4">
          <section class="sv-hero-stage" data-shortvideo-hero>
            <img
              v-if="heroCovers[0]"
              :src="heroCovers[0]"
              class="sv-hero-blur"
              alt=""
              aria-hidden="true"
            />
            <div class="sv-hero-scrim" aria-hidden="true" />

            <div class="relative z-[1] space-y-5">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-2">
                  <div class="inline-flex items-center gap-1.5 px-2.5 h-6 rounded-full sv-hero-pill text-[11px] font-semibold tracking-wide">
                    <Icon :icon="iconFlame" class="w-3.5 h-3.5" />
                    <span>{{ t('home.shortVideoBadge') }}</span>
                  </div>
                  <h1 class="text-[26px] font-extrabold tracking-tight sv-hero-title leading-tight m-0">
                    {{ t('home.shortVideoTitle') }}
                  </h1>
                  <p class="text-[12.5px] sv-hero-sub m-0">
                    {{ t('home.shortVideoSubtitle') }} · {{ t('common.songsCount', { count: songs.length }) }}
                    <template v-if="updatedLabel"> · 更新于 {{ updatedLabel }}</template>
                  </p>
                </div>

                <div class="sv-cover-stack shrink-0">
                  <div v-if="heroCovers[2]" class="sv-stack-item is-back-2">
                    <img :src="heroCovers[2]" class="w-full h-full object-cover" alt="" />
                  </div>
                  <div v-if="heroCovers[1]" class="sv-stack-item is-back-1">
                    <img :src="heroCovers[1]" class="w-full h-full object-cover" alt="" />
                  </div>
                  <div class="sv-stack-item is-front">
                    <img v-if="heroCovers[0]" :src="heroCovers[0]" class="w-full h-full object-cover" alt="" />
                    <div
                      v-else
                      class="w-full h-full flex items-center justify-center text-white"
                      style="background: linear-gradient(135deg, #6366f1 0%, #ec4899 100%);"
                    >
                      <Icon :icon="iconFlame" class="w-8 h-8" />
                    </div>
                  </div>
                </div>
              </div>

              <div class="grid max-w-md">
                <button
                  type="button"
                  class="h-11 rounded-[14px] sv-btn-primary text-[14.5px] font-bold border-0 flex items-center justify-center gap-1.5 shadow-sm am-tap disabled:opacity-45"
                  :disabled="!songs.length"
                  @click="toggleShortVideoPlay"
                >
                  <Icon :icon="shortVideoPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled" class="w-4 h-4" />
                  <span>{{ shortVideoPlaying ? t('common.pause') : t('common.playAll') }}</span>
                </button>
              </div>

              <div v-if="sources.length" class="flex flex-wrap gap-x-3 gap-y-1">
                <button
                  v-for="source in sources" :key="source.rankId" type="button"
                  class="inline-flex items-center gap-0.5 text-[12.5px] font-semibold sv-hero-link bg-transparent border-0 p-0 am-tap"
                  @click="router.push({ path: '/rank/' + source.rankId, query: { name: source.name } })"
                >
                  <span>{{ source.name }}</span>
                  <Icon :icon="iconChevronRight" class="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>
        </div>

        <SongListSkeleton v-if="loading" />

        <div v-else-if="loadError && !songs.length" class="px-5 py-14 text-center space-y-3">
          <p class="text-[13.5px] text-[var(--text-secondary)] m-0">今日热歌加载失败，请检查网络后重试</p>
          <button
            type="button"
            class="px-4 h-9 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13px] font-semibold border-0 inline-flex items-center gap-1.5 am-tap"
            @click="loadHot(true)"
          >
            <Icon :icon="iconRefresh" class="w-4 h-4" />
            <span>重新加载</span>
          </button>
        </div>

        <div v-else class="px-2 md:px-4">
          <div class="divide-y divide-[var(--hairline)]">
            <SongRow
              v-for="(song, idx) in songs"
              :key="song.id"
              :song="song"
              :index="idx"
              :active="player.currentSong?.hash === song.hash"
              @play="player.playQueue(songs, idx, undefined, { source: 'shortvideo' })"
            />
          </div>
          <div
            class="py-5 flex items-center justify-center gap-2 text-[12.5px] text-[var(--text-secondary)]"
          >
            <template v-if="loadingMore">
              <span
                class="inline-block w-4 h-4 rounded-full border-2 border-[var(--hairline)] border-t-[var(--accent)] animate-spin"
                aria-hidden="true"
              />
              <span>加载中…</span>
            </template>
            <button v-else-if="hasMore" type="button" class="am-accent-text border-0 bg-transparent p-2" @click="loadMore">
              {{ t('common.loadMore') }}
            </button>
            <span v-else>已加载全部 {{ songs.length }} 首</span>
          </div>
        </div>
      </div>
    </PullToRefresh>
  </div>
</template>

<style scoped>
.sv-hero-stage {
  position: relative;
  overflow: hidden;
  border-radius: 26px;
  padding: 20px 18px 18px;
  background: var(--ml-hero-indigo-bg);
  border: 1px solid var(--ml-hero-border);
  box-shadow: var(--ml-hero-shadow);
}

.sv-hero-blur {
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

.sv-hero-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: var(--ml-hero-scrim);
  pointer-events: none;
}

.sv-hero-title {
  color: var(--ml-hero-title);
}

.sv-hero-sub {
  color: var(--ml-hero-sub);
}

.sv-hero-link {
  color: var(--ml-hero-pill-fg);
}

.sv-hero-pill {
  background: var(--ml-hero-pill-bg);
  color: var(--ml-hero-pill-fg);
}

.sv-btn-primary {
  background: var(--ml-hero-btn-primary-bg);
  color: var(--ml-hero-btn-primary-fg);
}

.sv-btn-secondary {
  background: var(--ml-hero-btn-sec-bg);
  color: var(--ml-hero-btn-sec-fg);
  border: 1px solid var(--ml-hero-btn-sec-border);
}

.sv-cover-stack {
  position: relative;
  width: 92px;
  height: 82px;
}

.sv-stack-item {
  position: absolute;
  width: 72px;
  height: 72px;
  border-radius: 14px;
  overflow: hidden;
  border: 1.5px solid var(--ml-hero-cover-border);
  box-shadow: var(--ml-hero-cover-shadow);
}

.sv-stack-item.is-front {
  right: 0;
  top: 5px;
  z-index: 3;
}

.sv-stack-item.is-back-1 {
  right: 12px;
  top: 2px;
  transform: scale(0.92) rotate(-6deg);
  opacity: 0.82;
  z-index: 2;
}

.sv-stack-item.is-back-2 {
  right: 22px;
  top: 0;
  transform: scale(0.84) rotate(-12deg);
  opacity: 0.56;
  z-index: 1;
}
</style>
