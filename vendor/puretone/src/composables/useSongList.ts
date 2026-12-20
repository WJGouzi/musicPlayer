import { computed, ref, type Ref } from 'vue';
import { usePlayerStore } from '@/stores/player';
import type { RankChartSummary } from '@/services/kugou/kugouEngine';
import type { Song } from '@/types/music';

// For lists assigned by loaders. Keep the source intact, including late results,
// so changing the dislike list updates both the rendered rows and play indices.
export function useSongList<T extends Song = Song>(kind?: 'recommendations') {
  const player = usePlayerStore();
  const source = ref<T[]>([]) as Ref<T[]>;
  return computed({
    get: () => kind === 'recommendations'
      ? player.filterRecommendedSongs(source.value) : player.filterDislikedSongs(source.value),
    set: (songs: T[]) => { source.value = songs; },
  });
}

export function useRankList() {
  const player = usePlayerStore();
  const source = ref<RankChartSummary[]>([]);
  return computed({
    get: () => source.value.map(chart => ({
      ...chart, previewSongs: player.filterRecommendedSongs(chart.previewSongs),
    })),
    set: (charts: RankChartSummary[]) => { source.value = charts; },
  });
}
