<script setup lang="ts">
import { useSongList } from '@/composables/useSongList';
import { computed, defineAsyncComponent, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconTrophy from '@iconify/icons-tabler/trophy';
import type { Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { hotRankPage, isFreshRank, RANK_BATCH_SIZE, readHotRankPreview, saveHotRankPreview } from '@/services/playback/hotRank';
import { createRankRefiner } from '@/services/playback/rankPlayability';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import { useCollapsingTitle } from '@/composables/useCollapsingTitle';
import { isDesktopUiMode } from '@/platform/runtime';
import SongListSkeleton from '@/components/SongListSkeleton.vue';
import { getTrackKey } from '@/services/playback/trackUtils';
import SongRow from '@/components/SongRow.vue';
const DesktopPlaylistHero = defineAsyncComponent(() => import('@/desktop/DesktopPlaylistHero.vue'));
const DesktopSongTable = defineAsyncComponent(() => import('@/desktop/DesktopSongTable.vue'));

const route = useRoute();
const router = useRouter();
const player = usePlayerStore();
const { t } = useI18n();
const { compactTitleOpacity, headerGlassActive, onScroll } = useCollapsingTitle();
const isDesktop = computed(() => isDesktopUiMode());

const rankId = computed(() => Number(route.params.id || 8888));
const rankName = computed(() => String(route.query.name || '音乐排行榜'));
const rankCover = computed(() => String(route.query.cover || ''));
const rankIntro = computed(() => String(route.query.intro || ''));
const rankFreq = computed(() => String(route.query.freq || ''));

const songs = useSongList('recommendations');
const refinePlayability = createRankRefiner();
const total = ref(0);
const page = ref(1);
const loading = ref(true);
const loadingMore = ref(false);
// Never label an in-progress batch as the total number of playable tracks.
const verifying = ref(true);

const hasMore = computed(() => page.value * 100 < total.value);

async function fetchPage(targetPage: number) {
  const id = rankId.value;
  const first = targetPage === 1;
  const res = first ? await hotRankPage(id) : await kugouApi.getRankSongs(id, targetPage, 100);
  if (rankId.value !== id) return;
  // Validate only the new page. Re-probing earlier pages causes flicker and
  // can make an already playing row disappear when the connection is slow.
  const prefix = first ? [] : songs.value;
  const seen = new Set(prefix.map(getTrackKey));
  const rows = player.filterDislikedSongs(res.songs).filter(song => {
    const key = getTrackKey(song);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const retained = songs.value.length;
  let fresh: Song[] = [];
  const current = await refinePlayability(rows, list => {
    fresh = list;
    // Keep the existing page visible as verification catches up in the background.
    if (first && list.length < retained) return;
    songs.value = first ? list : [...prefix, ...list];
    if (list.length) loading.value = false;
    // Users often leave before all 100 sources have been probed.
    if (first && list.length > retained && list.length % RANK_BATCH_SIZE === 0) {
      void saveHotRankPreview(id, player.filterDislikedSongs(list), res.total, false).catch(() => {});
    }
  }, () => rankId.value === id, RANK_BATCH_SIZE);
  if (!current) return;
  if (res.songs.length) total.value = res.total;
  page.value = targetPage;
  if (first && fresh.length) {
    if (fresh.length < retained) songs.value = fresh;
    void saveHotRankPreview(id, player.filterDislikedSongs(fresh), res.total).catch(() => {});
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

function playRank(index: number) {
  void player.playQueue(songs.value, index, undefined, { source: `rank:${rankId.value}` });
}

async function loadRank() {
  verifying.value = true;
  loading.value = !songs.value.length;
  const id = rankId.value;
  try {
    const cached = await readHotRankPreview(id);
    if (rankId.value !== id) return;
    if (cached) {
      songs.value = cached.songs;
      total.value = cached.total;
      loading.value = !songs.value.length;
      if (!loading.value && isFreshRank(cached)) return;
    }
    await fetchPage(1);
  } catch {
    // Keep the last verified page visible when offline.
  } finally {
    verifying.value = false;
    loading.value = false;
  }
}
onMounted(loadRank);
</script>

<template>
  <div class="h-full flex flex-col relative bg-[var(--bg-canvas)]">
    <header v-if="!isDesktop" class="sticky-bar" :class="{ 'sticky-glass': headerGlassActive }">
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
          {{ rankName }}
        </span>
        <span class="w-12 shrink-0" />
      </div>
    </header>

    <div class="flex-1 am-scroll pb-4" @scroll.passive="onScroll">
      <DesktopPlaylistHero
        v-if="isDesktop"
        :playlist-key="`rank_${rankId}`"
        :title="rankName"
        :subtitle="rankFreq || '官方实时榜单'"
        :description="rankIntro"
        :cover-url="rankCover || songs[0]?.coverUrl || ''"
        badge-text="排行榜"
        :track-count="verifying || loadingMore ? undefined : songs.length"
        @play-all="songs.length && playRank(0)"
      />

      <div
        v-else
        class="px-5 md:px-7 pt-[calc(var(--safe-top)+56px)] pb-5 text-center md:text-left md:flex md:items-end md:gap-7 max-w-[1380px] mx-auto w-full"
        data-rank-hero
      >
        <div class="w-44 h-44 md:w-[188px] md:h-[188px] mx-auto md:mx-0 rounded-[18px] overflow-hidden bg-[var(--bg-subtle)] shadow-xl flex items-center justify-center shrink-0">
          <img v-if="rankCover || songs[0]?.coverUrl" :src="rankCover || songs[0]?.coverUrl" :alt="rankName" class="w-full h-full object-cover" />
          <Icon v-else :icon="iconTrophy" class="w-14 h-14 am-accent-text" />
        </div>
        <div class="min-w-0 flex-1">
          <h1 class="text-[23px] md:text-[28px] font-bold tracking-tight mt-4 md:mt-0 text-[var(--text-primary)]">{{ rankName }}</h1>
          <p class="text-[12.5px] md:text-[13.5px] text-[var(--text-secondary)] mt-1 px-4 md:px-0 leading-relaxed">
            {{ [rankFreq, !verifying && !loadingMore && songs.length ? t('common.totalSongs', { count: songs.length }) : ''].filter(Boolean).join(' · ') || rankIntro }}
          </p>

          <div class="grid mt-5 md:mt-4 max-w-sm md:max-w-[320px] mx-auto md:mx-0">
            <button
              type="button"
              class="h-11 rounded-[14px] am-accent-bg text-[var(--accent-fg)] text-[15px] font-semibold border-0 flex items-center justify-center gap-1.5 shadow-xs am-tap"
              :disabled="!songs.length"
              @click="playRank(0)"
            >
              <Icon :icon="iconPlayerPlayFilled" class="w-4.5 h-4.5" />
              <span>{{ t('common.playAll') }}</span>
            </button>
          </div>
        </div>
      </div>

      <SongListSkeleton v-if="loading" />

      <div v-else-if="!songs.length" class="text-center py-10 text-[var(--text-secondary)]">
        <p>暂未找到可播放的歌曲</p>
        <button class="am-accent-text am-tap p-3" @click="loadRank">{{ t('common.retry') }}</button>
      </div>
      <DesktopSongTable
        v-else-if="isDesktop"
        :songs="songs"
        @play="(_, idx) => playRank(idx)"
      />

      <div v-else data-rank-song-list>
        <SongRow
          v-for="(song, idx) in songs"
          :key="song.id"
          :song="song"
          :index="idx"
          :show-cover="true"
          :show-index="true"
          :active="player.currentSong?.hash === song.hash"
          @play="playRank(idx)"
        />
      </div>

      <div v-if="verifying && songs.length" class="h-12 flex items-center justify-center" aria-label="正在检查后续歌曲">
        <span class="h-1.5 w-12 rounded-full bg-[var(--bg-subtle)] animate-pulse" />
      </div>
      <div v-else-if="hasMore && !loading" class="px-5 pt-4">
        <button
          type="button"
          :disabled="loadingMore"
          class="w-full h-10 rounded-[14px] bg-[var(--bg-subtle)] text-[13.5px] font-semibold text-[var(--text-secondary)] border-0 am-tap"
          @click="loadMore"
        >
          {{ loadingMore ? '加载中…' : t('common.loadMore') }}
        </button>
      </div>
    </div>
  </div>
</template>
