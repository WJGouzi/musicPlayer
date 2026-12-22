<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import iconRadio from '@iconify/icons-tabler/radio';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconSort from '@iconify/icons-tabler/arrows-sort';
import { useRouter } from 'vue-router';
import { useI18n } from '@/i18n';
import { usePlayerStore } from '@/stores/player';
import { useStationSortReveal } from '@/composables/useStationSortReveal';
import { useStationsStore } from '@/stores/stations';
import { stationVisualFor } from '@/utils/stationVisual';
import { seededShuffle } from '@/utils/shuffle';
import type { FmStationItem } from '@/services/kugou/kugouEngine';
import HomeMediaShelf from './HomeMediaShelf.vue';

const props = defineProps<{ shuffleSeed?: number }>();
const { t } = useI18n();
const router = useRouter();
const player = usePlayerStore();
const radio = useStationsStore();
const { sortVisible, stationEvents, close } = useStationSortReveal();
const displayStations = computed(() => seededShuffle(radio.stations, props.shuffleSeed || 0));
function openSort() {
  close();
  void router.push('/stations/sort');
}

function describe(st: FmStationItem, index: number) {
  const current = radio.current(st);
  return {
    key: st.fmid,
    title: st.name,
    subtitle: st.category || t('home.stations'),
    coverUrl: st.coverUrl,
    art: stationVisualFor(st.category, index),
    badge: iconRadio,
    badgeColor: 'var(--accent)',
    current,
    playing: current && player.isPlaying,
    loading: radio.startingId === st.fmid,
  };
}
</script>

<template>
  <HomeMediaShelf
    kind="stations" data-home-stations-entry v-on="stationEvents" :title="t('home.stations')"
    :items="displayStations" :describe="describe"
    @open="router.push('/stations')" @play="radio.play(radio.stations[$event])"
  >
    <template #actions>
      <button
        v-if="sortVisible && radio.stations.length > 1" type="button" data-stations-sort
        class="inline-flex items-center justify-center w-11 h-11 bg-transparent border-0 am-accent-text am-tap"
        :aria-label="t('home.sortStations')" @click="openSort"
      >
        <Icon :icon="iconSort" class="w-5 h-5" />
      </button>
    </template>
    <template #empty>
      <div v-if="radio.loading" class="px-5 md:px-7 grid gap-2.5 animate-pulse" :aria-label="t('common.loading')">
        <div v-for="n in 3" :key="n" class="h-[52px] rounded-lg bg-[var(--bg-subtle)]" />
      </div>
      <button v-else type="button" class="empty-favorites" @click="radio.load(true)">
        <Icon :icon="iconRefresh" class="w-5 h-5" />{{ t('home.stations') }} · {{ t('common.retry') }}
      </button>
    </template>
  </HomeMediaShelf>
</template>
