<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconSort from '@iconify/icons-tabler/arrows-sort';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconRefresh from '@iconify/icons-tabler/refresh';
import { useStationSortReveal } from '@/composables/useStationSortReveal';
import { useStationsStore } from '@/stores/stations';
import { stationVisualFor } from '@/utils/stationVisual';
import iconLoader from '@iconify/icons-tabler/loader-2';
import { usePlayerStore } from '@/stores/player';
import { useNetworkStore } from '@/stores/network';
import { useI18n } from '@/i18n';
import { useCollapsingTitle } from '@/composables/useCollapsingTitle';
import PullToRefresh from '@/components/PullToRefresh.vue';

const router = useRouter();
const player = usePlayerStore();
const network = useNetworkStore();
const { t } = useI18n();
const { largeTitleOpacity, compactTitleOpacity, headerGlassActive, onScroll } = useCollapsingTitle();

const radio = useStationsStore();
const { sortVisible, stationEvents, close } = useStationSortReveal();
function openSort() {
  close();
  void router.push('/stations/sort');
}
const activeStationCat = ref('全部');

const stationCategories = computed(() => {
  const cats = new Set<string>(['全部']);
  for (const s of radio.stations) {
    const clean = String(s.category || '').trim();
    if (clean) cats.add(clean);
  }
  return Array.from(cats);
});

const visibleStations = computed(() => {
  if (activeStationCat.value === '全部') return radio.stations;
  return radio.stations.filter((s) => s.category === activeStationCat.value);
});

onMounted(() => void radio.load());
</script>

<template>
  <div class="h-full flex flex-col relative bg-[var(--bg-canvas)]" data-stations-page v-on="stationEvents">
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
          风格电台
        </span>
        <button
          v-if="sortVisible && radio.stations.length > 1" type="button" data-stations-sort
          class="inline-flex items-center justify-center w-11 h-11 bg-transparent border-0 am-accent-text am-tap"
          :aria-label="t('home.sortStations')" @click="openSort"
        >
          <Icon :icon="iconSort" class="w-5 h-5" />
        </button>
        <span v-else class="w-11 shrink-0" />
      </div>
    </header>

    <PullToRefresh :on-refresh="() => radio.load(true)" content-class="pb-4" @scroll="onScroll">
      <div class="max-w-4xl mx-auto">
        <div class="px-5 md:px-6 pt-[calc(var(--safe-top)+46px)] pb-3" :style="{ opacity: largeTitleOpacity }">
          <h1 class="text-[30px] font-bold tracking-tight text-[var(--text-primary)] m-0">风格电台</h1>
          <p class="text-[13px] text-[var(--text-secondary)] mt-1 m-0">
            按场景与风格精选的电台，点选即刻开播
          </p>
        </div>

        <div v-if="stationCategories.length > 1" class="px-5 md:px-6 pb-3 am-hscroll flex items-center gap-1.5">
          <button
            v-for="cat in stationCategories"
            :key="cat"
            type="button"
            class="px-3.5 h-8 rounded-full text-[12.5px] font-semibold border-0 shrink-0 am-tap"
            :class="activeStationCat === cat ? 'am-accent-bg text-[var(--accent-fg)]' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'"
            @click="activeStationCat = cat"
          >
            {{ cat }}
          </button>
        </div>

        <div v-if="radio.loading && !radio.stations.length" class="px-5 md:px-6 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
          <div v-for="i in 8" :key="i" class="h-16 rounded-[16px] bg-[var(--bg-subtle)] animate-pulse" />
        </div>

        <div v-else-if="!visibleStations.length" class="px-5 py-16 text-center space-y-3">
          <div class="text-[13px] text-[var(--text-secondary)]">
            {{ !network.isOnline ? '当前无网络连接，恢复后将自动重试' : '暂无风格电台数据，网络可能较慢' }}
          </div>
          <button
            type="button"
            class="h-9 px-4 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13px] font-semibold border-0 am-tap inline-flex items-center gap-1.5"
            data-stations-retry-btn
            @click="radio.load(true)"
          >
            <Icon :icon="iconRefresh" class="w-4 h-4" />
            <span>点击重试</span>
          </button>
        </div>

        <div v-else class="px-5 md:px-6 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
          <button
            v-for="(st, idx) in visibleStations"
            :key="`${st.fmid}-${st.fmtype}`"
            type="button"
            class="fm-station-tile am-tap"
            :class="{
              'is-playing':
                radio.current(st),
            }"
            :data-station-item="st.fmid"
            :aria-busy="radio.startingId === st.fmid"
            @click="radio.play(st)"
          >
            <span
              class="fm-station-icon shrink-0"
              :style="{ background: stationVisualFor(st.category, idx).bg }"
            >
              <Icon :icon="stationVisualFor(st.category, idx).icon" class="w-3.5 h-3.5" />
            </span>
            <div class="min-w-0 flex-1 text-left">
              <div class="text-[13px] font-semibold text-[var(--text-primary)] truncate leading-tight">{{ st.name }}</div>
              <div class="text-[10.5px] text-[var(--text-secondary)] truncate mt-0.5">{{ st.category || '风格电台' }}</div>
            </div>
            <Icon v-if="radio.startingId === st.fmid" :icon="iconLoader" class="w-4 h-4 animate-spin shrink-0" />
            <span
              v-else-if="radio.current(st) && player.isPlaying"
              class="fm-wave-bars is-accent is-live shrink-0"
              aria-hidden="true"
            >
              <i /><i /><i />
            </span>
            <Icon v-else :icon="iconPlayerPlayFilled" class="w-3 h-3 text-[var(--text-tertiary)] shrink-0" />
          </button>
        </div>
      </div>
    </PullToRefresh>
  </div>
</template>

<style scoped>
.fm-station-tile {
  border-radius: 16px;
  padding: 11px 10px;
  background: var(--bg-card);
  border: 1.5px solid transparent;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  transition: border-color 180ms ease, background-color 180ms ease;
}

.fm-station-tile.is-playing {
  background: rgba(52, 86, 190, 0.10);
  border-color: rgba(52, 86, 190, 0.42);
}

.dark .fm-station-tile.is-playing {
  background: rgba(107, 150, 255, 0.14);
  border-color: rgba(107, 150, 255, 0.45);
}

.fm-station-icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}

/* Equalizer Rhythm Bars */
.fm-wave-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.fm-wave-bars i {
  display: block;
  width: 2.5px;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.85);
}

.fm-wave-bars.is-accent i {
  background: var(--accent);
}

.fm-wave-bars i:nth-child(2) {
  height: 9px;
}

.fm-wave-bars i:nth-child(3) {
  height: 6px;
}

.fm-wave-bars.is-live i {
  animation: fmWavePulse 900ms ease-in-out infinite alternate;
}

.fm-wave-bars.is-live i:nth-child(2) {
  animation-delay: 180ms;
}

.fm-wave-bars.is-live i:nth-child(3) {
  animation-delay: 360ms;
}

@keyframes fmWavePulse {
  from {
    height: 3px;
  }
  to {
    height: 12px;
  }
}
</style>
