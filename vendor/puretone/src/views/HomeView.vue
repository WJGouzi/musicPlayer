<script setup lang="ts">
import { useShortVideoRefresh } from '@/composables/useShortVideoRefresh';
import { ELECTRONIC_RANK_ID, hotRankPage, warmElectronicRank } from '@/services/playback/hotRank';
import { useSongList } from '@/composables/useSongList';
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconRadio from '@iconify/icons-tabler/radio';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import HomeMediaShelf from '@/components/HomeMediaShelf.vue';
import HomeRankings from '@/components/HomeRankings.vue';
import { useHomeSongRows } from '@/composables/useHomeSongRows';
import iconFlame from '@iconify/icons-tabler/flame';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import iconLoader from '@iconify/icons-tabler/loader-2';
import type { PlaylistSummary, Song } from '@/types/music';
import { kugouApi, type RankChartSummary } from '@/services/kugou/kugouEngine';
import { chartDirectory, newReleases } from '@/services/kugou/discoveryLists';
import { loadShortVideoHot, shortVideoHotSnapshot } from '@/services/kugou/shortVideoHot';
import { createPlayabilityRefiner } from '@/services/playback/playability';
import {
  backfillMissingPlaylistCovers,
  getPlaylistCacheKey,
} from '@/services/playback/playlistCoverResolver';
import {
  readDailyRecommendSnapshot,
  readPlaylistSnapshot,
  writeDailyRecommendSnapshot,
} from '@/services/playback/playlistSnapshotCache';
import { useHomeGreetingStore } from '@/stores/homeGreeting';
import { useAccountsStore } from '@/stores/accounts';
import { usePlayerStore } from '@/stores/player';
import { usePlaylistsStore } from '@/stores/playlists';
import { usePluginsStore } from '@/stores/plugins';
import { useNetworkStore } from '@/stores/network';
import HomeStations from '@/components/HomeStations.vue';
import { useStationsStore } from '@/stores/stations';
import HomeFavorites from '@/components/HomeFavorites.vue';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { pluginVisualSurfaceStyle, resolvePluginVisual } from '@/services/plugins/pluginUiMeta';
import type { MelunePanelBadge } from '@/services/plugins/types';
import PlaylistCover from '@/components/PlaylistCover.vue';
import PullToRefresh from '@/components/PullToRefresh.vue';

const router = useRouter();
const accounts = useAccountsStore();
const player = usePlayerStore();
const radio = useStationsStore();
const playlistsStore = usePlaylistsStore();
const plugins = usePluginsStore();
const network = useNetworkStore();
const { t, effectiveLocale } = useI18n();

const dailySongs = useSongList();
const refineDaily = createPlayabilityRefiner();
const rankCharts = ref<RankChartSummary[]>([]);
const newSongs = useSongList();
const releases = useHomeSongRows(iconMusic);
const playlists = computed(() => playlistsStore.playlists);
const loadingDiscovery = ref(false);
const discoveryFailed = ref(false);

const shortVideoHotSongs = computed(() => player.filterDislikedSongs(shortVideoHotSnapshot.value?.songs || []));
const checkingShortVideo = ref(false);
const shortVideoHeroCover = computed(
  () => shortVideoHotSongs.value.find((s) => Boolean(s.coverUrl))?.coverUrl || '',
);
const shortVideoHotSubtitle = computed(() =>
  shortVideoHotSongs.value.length
    ? t('common.songsCount', { count: shortVideoHotSongs.value.length })
    : t('home.shortVideoSubtitle'),
);

const EN_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const todayLabel = computed(() => {
  const now = new Date();
  if (effectiveLocale.value === 'en') {
    return `${EN_MONTHS[now.getMonth()]} ${now.getDate()}`;
  }
  return `${now.getMonth() + 1}月${now.getDate()}日`;
});

const greeting = useHomeGreetingStore();

function pluginBadgeClass(tone?: MelunePanelBadge['tone']): string {
  if (tone === 'success') return 'pt-tone-success';
  if (tone === 'warning') return 'pt-tone-warning';
  if (tone === 'accent') return 'bg-[var(--bg-subtle)] am-accent-text';
  return 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]';
}

function openFavorites() {
  echoSystem.haptic('light');
  void router.push({
    path: '/playlist/local-favorites',
    query: { name: t('library.favorites'), favorite: '1', owner: '1' },
  });
}

const dailyHeroCover = computed(() => dailySongs.value[0]?.coverUrl || newSongs.value[0]?.coverUrl || '');
// FM 是否为当前播放来源：以 queueSource 为准（重启后可恢复），并兼容 playMode==='fm'。
const fmIsCurrentSource = computed(() => player.queueSource === 'fm' || player.playMode === 'fm');
const fmHeroCover = computed(() => {
  if (fmIsCurrentSource.value && player.currentSong?.coverUrl) {
    return player.currentSong.coverUrl;
  }
  if (player.fmMode === 'radio' && player.fmStation?.coverUrl) {
    return player.fmStation.coverUrl;
  }
  if (player.lastFmSong?.coverUrl) {
    return player.lastFmSong.coverUrl;
  }
  const pool = [
    ...player.visibleRecentPlays.filter((s) => Boolean(s.coverUrl)),
    ...dailySongs.value.slice(1).filter((s) => Boolean(s.coverUrl)),
    ...newSongs.value.filter((s) => Boolean(s.coverUrl)),
  ];
  if (!pool.length) return '';
  const seed = `${player.fmMode}:${player.fmPoolId}:${player.fmStation?.fmid || ''}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return pool[hash % pool.length]?.coverUrl || '';
});
const fmHeroSubtitle = computed(() => {
  if (fmIsCurrentSource.value && player.currentSong) {
    return `${player.currentSong.title} · ${player.currentSong.artist}`;
  }
  return player.fmSummaryLabel;
});

// 卡片播放按钮的「播放中」状态：与当前队列来源 + 播放状态同步。
const dailyPlaying = computed(() => player.queueSource === 'daily' && player.isPlaying);
const shortVideoPlaying = computed(() => player.queueSource === 'shortvideo' && player.isPlaying);
const fmPlaying = computed(() => fmIsCurrentSource.value && player.isPlaying);
const fmButtonActive = computed(() => player.isResolving
  ? fmIsCurrentSource.value && player.playbackRequested
  : fmPlaying.value);

function toggleDailyPlay() {
  echoSystem.haptic('light');
  if (player.queueSource === 'daily' && player.currentSong) {
    void player.togglePlay();
    return;
  }
  if (dailySongs.value.length) {
    void player.playQueue(dailySongs.value, 0, undefined, { source: 'daily' });
  } else {
    void router.push('/daily');
  }
}

function toggleFmPlay() {
  echoSystem.haptic('light');
  if (fmIsCurrentSource.value && player.isResolving) {
    void player.togglePlay();
    return;
  }
  if (fmPlaying.value) {
    void player.togglePlay(false);
    return;
  }
  void player.openPersonalFmPlayer();
}

async function toggleShortVideoPlay() {
  if (checkingShortVideo.value) return;
  echoSystem.haptic('light');
  if (player.queueSource === 'shortvideo' && player.currentSong) {
    void player.togglePlay();
    return;
  }
  const route = router.currentRoute.value;
  checkingShortVideo.value = true;
  try {
    const started = await player.playVerifiedRank(shortVideoHotSongs.value, 'shortvideo', () => router.currentRoute.value === route);
    if (!started && router.currentRoute.value === route) void router.push('/short-video-hot');
  } finally {
    checkingShortVideo.value = false;
  }
}

// The public 电音榜 has its own ID. Keep the shortcut usable before discovery loads.
const electronicChart = computed<RankChartSummary>(() =>
  rankCharts.value.find(chart => chart.name === '电音榜' || chart.name === '電音榜')
  ?? rankCharts.value.find(chart => chart.rankId === ELECTRONIC_RANK_ID)
  ?? { rankId: ELECTRONIC_RANK_ID, name: t('home.electronicTitle'), intro: '', zone: '', updateFrequency: '', coverUrl: '', previewSongs: [] },
);
function warmElectronic() {
  if (network.isOnline) void warmElectronicRank(electronicChart.value.rankId, song => !player.isSongDisliked(song));
}
watch(() => electronicChart.value.rankId, warmElectronic);
const otherCharts = computed(() =>
  rankCharts.value.filter(chart => chart.rankId !== electronicChart.value.rankId).slice(0, 3),
);
const electronicSubtitle = computed(() => {
  const frequency = electronicChart.value.updateFrequency;
  return frequency && frequency !== '周四' ? frequency : t('home.electronicWeekly');
});
const electronicSource = computed(() => `rank:${electronicChart.value.rankId}`);
const fromElectronic = computed(() => player.queueSource === electronicSource.value && !!player.currentSong);
const electronicPlaying = computed(() => fromElectronic.value && player.isPlaying);
const fetchingChart = ref(false);
const electronicLoading = computed(() => fetchingChart.value || (
  fromElectronic.value && !player.isPlaying && !player.playbackStalledReason && (player.isResolving || player.isBuffering)
));

async function toggleElectronicPlay() {
  if (electronicLoading.value) return;
  if (fromElectronic.value) {
    void player.togglePlay();
    return;
  }
  const chart = electronicChart.value;
  const route = router.currentRoute.value;
  const current = player.currentSong;
  const playing = player.isPlaying;
  fetchingChart.value = true;
  try {
    const result = await hotRankPage(chart.rankId).catch(() => null);
    // Do not take over another song or open a page after the listener has moved on.
    if (router.currentRoute.value !== route || player.currentSong !== current || player.isPlaying !== playing) return;
    const active = () => router.currentRoute.value === route && player.currentSong === current && player.isPlaying === playing;
    const started = await player.playVerifiedRank(result?.songs || [], electronicSource.value, active);
    if (!started && active()) openRank(chart);
  } finally {
    fetchingChart.value = false;
  }
}

function openPlaylist(pl: PlaylistSummary) {
  void router.push({
    path: `/playlist/${encodeURIComponent(pl.globalCollectionId || pl.id)}`,
    query: {
      name: pl.name,
      cover: pl.coverUrl,
      count: String(pl.trackCount),
      listId: pl.listId || '',
      favorite: pl.isFavorite ? '1' : '0',
      owner: pl.isOwner === false ? '0' : '1',
      intro: pl.description || '',
      createUserId: pl.createUserId || '',
      createListId: pl.createListId || '',
    },
  });
}

function openRank(chart: RankChartSummary) {
  echoSystem.haptic('light');
  void router.push({
    path: `/rank/${chart.rankId}`,
    query: {
      name: chart.name,
      cover: chart.coverUrl,
      intro: chart.intro,
      freq: chart.updateFrequency,
    },
  });
}

async function loadPublicDiscovery(force = false) {
  if (!force && rankCharts.value.length > 0 && newSongs.value.length > 0) return;
  loadingDiscovery.value = true;
  discoveryFailed.value = false;
  try {
    await Promise.allSettled([
      chartDirectory(ranks => { rankCharts.value = ranks; }, force),
      newReleases(fresh => { newSongs.value = fresh.slice(0, 20); }, force),
    ]);
    if (!rankCharts.value.length && !newSongs.value.length) {
      discoveryFailed.value = true;
    }
  } finally {
    loadingDiscovery.value = false;
  }
}

function loadHomeData(force = false) {
  return Promise.allSettled([loadPublicDiscovery(force), loadAccountData()]);
}

async function loadAccountData() {
  if (!accounts.isLoggedIn) {
    dailySongs.value = [];
    playlistsStore.reset();
    return;
  }
  const uid = accounts.activeAccount?.userid || '';

  if (uid) {
    const cachedDaily = await readDailyRecommendSnapshot(uid);
    if (cachedDaily?.length) {
      refineDaily(cachedDaily, (list) => {
        dailySongs.value = list;
      });
    }
  }

  try {
    const [daily, pls] = await Promise.all([
      kugouApi.getEverydayRecommend().catch(() => []),
      playlistsStore.fetchPlaylists(true).catch(() => playlistsStore.playlists),
    ]);
    if (daily.length > 0) {
      refineDaily(daily, (list) => {
        dailySongs.value = list;
      });
      if (uid) void writeDailyRecommendSnapshot(uid, daily);
    }

    void backfillMissingPlaylistCovers(pls);

    const fav = pls.find((p) => p.isFavorite);
    if (fav && fav.listId) {
      const favKey = getPlaylistCacheKey(fav);
      const snap = await readPlaylistSnapshot(favKey);
      if (snap?.songs.length) {
        void player.syncFavoritesFromPlaylist(fav.listId, snap.songs, fav.globalCollectionId);
      } else {
        kugouApi
          .getPlaylistTracksPaged({
            globalCollectionId: fav.globalCollectionId,
            listId: fav.listId,
            page: 1,
            pagesize: 300,
          })
          .then((res) => player.syncFavoritesFromPlaylist(fav.listId!, res.songs, fav.globalCollectionId))
          .catch(() => {});
      }
    }
  } catch {
    // non-fatal
  }
}

async function refreshHome() {
  warmElectronic();
  await Promise.allSettled([loadHomeData(true), loadShortVideoHot({ force: true }), radio.load(true)]);
}

onMounted(() => {
  if (network.isOnline) player.warmPersonalFm();
  warmElectronic();
  void loadHomeData();
  void radio.load();
});
useShortVideoRefresh(loadShortVideoHot);

watch(() => accounts.activeAccount?.userid, () => void loadHomeData());
watch(
  () => network.lastRecoveredAt,
  (ts) => {
    if (!ts) return;
    warmElectronic();
    if (!rankCharts.value.length || !newSongs.value.length || (accounts.isLoggedIn && !dailySongs.value.length)) {
      void loadHomeData();
    }
    void loadShortVideoHot({ force: !shortVideoHotSongs.value.length });
  },
);
</script>

<template>
  <div class="h-full flex flex-col relative" data-home-page>
    <PullToRefresh :on-refresh="refreshHome" content-class="pb-4">
      <div class="home-heading px-5 md:px-7 pt-[calc(var(--safe-top)+18px)] pb-2 max-w-[1380px] mx-auto w-full">
        <h1 class="m-0 text-[16px] font-semibold am-accent-text leading-6" data-home-greeting>
          {{ greeting.text || todayLabel }}
        </h1>
      </div>

      <section class="px-5 md:px-7 mt-2 max-w-[1380px] mx-auto w-full">
        <div class="grid grid-cols-2 gap-3.5 md:gap-5">
          <!-- Daily mix and personal radio -->
          <div
            class="editorial-poster poster-daily am-tap"
            role="button"
            tabindex="0"
            data-home-daily-poster
            @click="router.push('/daily')"
          >
            <img v-if="dailyHeroCover" :src="dailyHeroCover" alt="" class="poster-bg-img" />
            <div class="poster-scrim scrim-daily" />
            <div class="poster-body">
              <div class="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/85 whitespace-nowrap">
                <Icon :icon="iconSparkles" class="w-3 h-3 shrink-0" />
                <span class="truncate">{{ todayLabel }}</span>
              </div>
              <div class="mt-auto">
                <div class="text-[17px] font-bold text-white tracking-tight leading-tight truncate">{{ t('home.dailyCurated') }}</div>
                <div class="flex items-center justify-between gap-2 mt-1.5">
                  <span class="text-[12px] text-white/75 truncate">
                    {{ dailySongs.length ? t('common.songsCount', { count: dailySongs.length }) : t('home.dailySubtitle') }}
                  </span>
                  <button
                    type="button"
                    class="poster-play-btn lg-fluid-btn am-tap shrink-0"
                    :aria-label="dailyPlaying ? '暂停' : t('common.play')"
                    @click.stop="toggleDailyPlay"
                  >
                    <Icon
                      :icon="dailyPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                      class="w-4 h-4 text-white"
                      :class="{ 'translate-x-[1px]': !dailyPlaying }"
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div
            class="editorial-poster poster-fm am-tap"
            role="button"
            tabindex="0"
            data-home-fm-poster
            @click="player.openPersonalFmPlayer()"
            @keydown.enter.self.prevent="player.openPersonalFmPlayer()"
            @keydown.space.self.prevent="player.openPersonalFmPlayer()"
          >
            <Transition name="fm-cover-fade">
              <img v-if="fmHeroCover" :key="fmHeroCover" :src="fmHeroCover" alt="" class="poster-bg-img" />
            </Transition>
            <div class="poster-scrim scrim-fm" />
            <div class="poster-body">
              <div class="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/85 whitespace-nowrap">
                <Icon :icon="iconRadio" class="w-3 h-3 shrink-0" />
                <span class="truncate">{{ t('home.fmLabel') }}</span>
              </div>
              <div class="mt-auto">
                <div class="text-[17px] font-bold text-white tracking-tight leading-tight truncate">{{ t('home.fmTitle') }}</div>
                <div class="flex items-center justify-between gap-2 mt-1.5">
                  <span class="text-[12px] text-white/80 truncate">{{ fmHeroSubtitle }}</span>
                  <button
                    type="button"
                    class="poster-play-btn lg-fluid-btn am-tap shrink-0 border-0"
                    :aria-label="fmButtonActive ? '暂停' : t('common.play')"
                    data-home-fm-play-btn
                    @click.stop="toggleFmPlay"
                  >
                    <Icon
                      :icon="fmButtonActive ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                      class="w-4 h-4 text-white"
                      :class="{ 'translate-x-[1px]': !fmButtonActive }"
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Short-video hits and electronic chart -->
          <div
            class="editorial-poster poster-shortvideo am-tap"
            role="button"
            tabindex="0"
            data-home-shortvideo-poster
            @click="router.push('/short-video-hot')"
            @keydown.enter.self.prevent="router.push('/short-video-hot')"
            @keydown.space.self.prevent="router.push('/short-video-hot')"
          >
            <img v-if="shortVideoHeroCover" :src="shortVideoHeroCover" alt="" class="poster-bg-img" />
            <div class="poster-scrim scrim-shortvideo" />
            <div class="poster-body">
              <div class="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/85 whitespace-nowrap">
                <Icon :icon="iconFlame" class="w-3 h-3 shrink-0" />
                <span class="truncate">{{ t('home.shortVideoBadge') }}</span>
              </div>
              <div class="mt-auto">
                <div class="text-[17px] font-bold text-white tracking-tight leading-tight truncate">{{ t('home.shortVideoTitle') }}</div>
                <div class="flex items-center justify-between gap-2 mt-1.5">
                  <span class="text-[12px] text-white/80 truncate">{{ shortVideoHotSubtitle }}</span>
                  <button
                    type="button"
                    class="poster-play-btn lg-fluid-btn am-tap shrink-0 border-0"
                    :aria-label="shortVideoPlaying ? '暂停' : t('common.play')"
                    :aria-busy="checkingShortVideo"
                    data-home-shortvideo-play-btn
                    @click.stop="toggleShortVideoPlay"
                  >
                    <Icon
                      :icon="checkingShortVideo ? iconLoader : shortVideoPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                      class="w-4 h-4 text-white"
                      :class="{ 'animate-spin': checkingShortVideo, 'translate-x-[1px]': !shortVideoPlaying && !checkingShortVideo }"
                    />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="editorial-poster poster-electronic" data-home-electronic-poster>
            <img v-if="electronicChart.coverUrl" :src="electronicChart.coverUrl" alt="" class="poster-bg-img" />
            <div class="poster-scrim scrim-electronic" />
            <div class="poster-body">
              <button
                type="button"
                class="electronic-open am-tap"
                :aria-label="t('home.electronicTitle')"
                @click="openRank(electronicChart)"
              >
                <span class="inline-flex items-center gap-1 text-[10px] font-bold tracking-wider text-white/85">
                  <Icon :icon="iconWaveSine" class="w-3.5 h-3.5" />
                  EDM
                </span>
                <span class="mt-auto text-[17px] font-bold text-white tracking-tight leading-tight truncate">{{ t('home.electronicTitle') }}</span>
                <span class="flex items-center h-[34px] mt-1.5 pr-[42px] text-[12px] text-white/80">
                  <span class="truncate">{{ electronicSubtitle }}</span>
                </span>
              </button>
              <button
                type="button"
                class="poster-play-btn electronic-play lg-fluid-btn am-tap border-0"
                :aria-label="electronicLoading ? t('common.loading') : electronicPlaying ? t('common.pause') : t('common.play')"
                :aria-busy="electronicLoading"
                :disabled="electronicLoading"
                data-home-electronic-play-btn
                @click="toggleElectronicPlay"
              >
                <Icon
                  :icon="electronicLoading ? iconLoader : electronicPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                  :class="{ 'animate-spin': electronicLoading, 'translate-x-[1px]': !electronicPlaying && !electronicLoading }"
                  class="w-4 h-4 text-white"
                />
              </button>
            </div>
          </div>
        </div>
      </section>

      <HomeFavorites @open="openFavorites" />

      <HomeStations />

      <!-- 1.5 Pinned Extension Quick-Launch Capsules -->
      <section v-if="plugins.pinnedPanelPlugins.length" class="mt-4" data-home-pinned-plugins>
        <div class="am-hscroll flex items-center gap-2.5 px-5 pb-0.5">
          <button
            v-for="item in plugins.pinnedPanelPlugins"
            :key="item.manifest.id"
            type="button"
            class="h-10.5 pl-2 pr-3.5 rounded-full bg-[var(--bg-card)] shadow-xs border-0 inline-flex items-center gap-2 shrink-0 am-tap"
            @click="echoSystem.haptic('light'); plugins.openPlugin(item.manifest.id)"
          >
            <span
              class="w-7 h-7 rounded-full flex items-center justify-center text-white shrink-0"
              :style="pluginVisualSurfaceStyle(resolvePluginVisual(item.manifest))"
            >
              <Icon :icon="resolvePluginVisual(item.manifest).icon" class="w-3.5 h-3.5" />
            </span>
            <span class="text-[13.5px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
              {{ item.manifest.name }}
            </span>
            <span
              v-if="plugins.getBadge(item.manifest.id)"
              class="px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap"
              :class="pluginBadgeClass(plugins.getBadge(item.manifest.id)?.tone)"
            >
              {{ plugins.getBadge(item.manifest.id)?.text }}
            </span>
          </button>
        </div>
      </section>

      <!-- Lightweight Weak-Network Retry Prompt (only when discovery returned empty after failure) -->
      <section v-if="discoveryFailed && !loadingDiscovery && !rankCharts.length && !newSongs.length" class="px-5 mt-5">
        <button
          type="button"
          class="w-full rounded-[16px] bg-[var(--bg-card)] px-4 py-3 shadow-xs border-0 flex items-center justify-between gap-2 text-left am-tap"
          @click="loadPublicDiscovery(true)"
        >
          <span class="text-[13px] text-[var(--text-secondary)]">网络较慢，发现页暂未加载完成</span>
          <span class="px-3 h-7 rounded-full am-accent-bg text-[var(--accent-fg)] text-[12px] font-semibold inline-flex items-center shrink-0">
            点击重试
          </span>
        </button>
      </section>

      <HomeMediaShelf
        v-if="newSongs.length || loadingDiscovery" data-home-new-songs
        kind="new-songs" :title="t('desktop.home.newSongs')" :items="newSongs" :describe="releases.describe"
        @play="releases.play(newSongs, $event, 'new-songs')" @open="router.push('/new-songs')"
      >
        <template #empty>
          <div class="px-5 md:px-7 grid gap-2.5 animate-pulse" :aria-label="t('common.loading')">
            <div v-for="n in 3" :key="n" class="h-[52px] rounded-lg bg-[var(--bg-subtle)]" />
          </div>
        </template>
      </HomeMediaShelf>

      <HomeRankings
        v-if="otherCharts.length || loadingDiscovery" data-home-rankings :charts="otherCharts"
        @open="router.push('/rankings')" @detail="openRank"
      />

      <!-- 5. Your Playlists -->
      <section v-if="playlists.length" class="mt-7">
        <div class="px-5 flex items-center justify-between mb-3">
          <button
            type="button"
            class="flex items-center gap-1 bg-transparent border-0 p-0 text-[21px] font-bold tracking-tight text-[var(--text-primary)] am-tap"
            @click="router.push('/library')"
          >
            <span>{{ t('home.yourPlaylists') }}</span>
            <Icon :icon="iconChevronRight" class="w-5 h-5 text-[var(--text-tertiary)]" />
          </button>
        </div>

        <div class="am-hscroll flex gap-3.5 px-5">
          <div
            v-for="pl in playlists.slice(0, 12)"
            :key="pl.id"
            class="w-[144px] shrink-0 cursor-pointer am-tap"
            @click="openPlaylist(pl)"
          >
            <div class="w-[144px] h-[144px] rounded-[14px] overflow-hidden shadow-sm">
              <PlaylistCover
                :playlist-key="getPlaylistCacheKey(pl)"
                :cover-url="pl.coverUrl"
                :alt="pl.name"
              />
            </div>
            <div class="text-[14px] font-medium text-[var(--text-primary)] truncate mt-2">{{ pl.name }}</div>
            <div class="text-[12px] text-[var(--text-secondary)]">{{ t('common.songsCount', { count: pl.trackCount }) }}</div>
          </div>
        </div>
      </section>
    </PullToRefresh>
  </div>
</template>

<style scoped>
.editorial-poster {
  position: relative;
  height: 142px;
  border-radius: 20px;
  overflow: hidden;
  cursor: pointer;
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.28);
}

@media (max-width: 767px) {
  .editorial-poster {
    height: clamp(110px, calc(20vh - 48px), 142px);
  }
}

@media (max-height: 825px) and (max-width: 767px) {
  .home-heading { padding-bottom: 4px; }
}

@media (min-width: 768px) {
  .editorial-poster {
    height: 164px;
  }
}

.dark .editorial-poster {
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

.poster-daily {
  background: linear-gradient(150deg, #ff4b6a 0%, #c81d48 58%, #3a0f24 100%);
}

.poster-fm {
  background: linear-gradient(150deg, #1b4d3e 0%, #153554 56%, #0c101c 100%);
}

.poster-shortvideo {
  background: linear-gradient(150deg, #7c3aed 0%, #a21caf 54%, #2a1440 100%);
}

.poster-electronic {
  background: radial-gradient(ellipse at 80% 0%, #31e7ec 0%, transparent 60%),
    linear-gradient(145deg, #2164dc, #152462 80%);
}

.scrim-electronic {
  background: linear-gradient(180deg, rgba(4, 67, 103, 0.38), rgba(8, 27, 75, 0.26) 35%, rgba(4, 10, 39, 0.90));
}

.electronic-open {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  text-align: left;
  background: transparent;
  border: none;
  padding: inherit;
  cursor: pointer;
}

.electronic-play {
  position: absolute;
  bottom: 12px;
  right: 13px;
}

.poster-bg-img {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(1.08);
  filter: blur(1px) saturate(1.18);
}

.poster-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}

.scrim-daily {
  background: linear-gradient(
    180deg,
    rgba(250, 35, 59, 0.30) 0%,
    rgba(16, 12, 20, 0.25) 45%,
    rgba(14, 10, 18, 0.84) 100%
  );
}

.scrim-fm {
  background: linear-gradient(
    180deg,
    rgba(22, 86, 68, 0.34) 0%,
    rgba(12, 16, 28, 0.30) 45%,
    rgba(10, 13, 22, 0.86) 100%
  );
}

.scrim-shortvideo {
  background: linear-gradient(
    180deg,
    rgba(124, 58, 237, 0.34) 0%,
    rgba(24, 14, 34, 0.30) 45%,
    rgba(16, 10, 24, 0.86) 100%
  );
}

.poster-body {
  position: relative;
  z-index: 1;
  height: 100%;
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
}

.poster-play-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
