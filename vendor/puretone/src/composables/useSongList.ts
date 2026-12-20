import { computed, ref, type Ref } from 'vue';
import { preferUnheard } from '@/services/playback/shufflePlayback';
import { usePlayerStore } from '@/stores/player';
import type { RankChartSummary } from '@/services/kugou/kugouEngine';
import type { Song } from '@/types/music';

// For lists assigned by loaders. Keep the source intact, including late results,
// so changing the dislike list updates both the rendered rows and play indices.
export function useSongList<T extends Song = Song>(kind?: 'recommendations' | 'daily') {
  const player = usePlayerStore();
  const source = ref<T[]>([]) as Ref<T[]>;
  return computed({
    get: () => kind
      ? player.filterRecommendedSongs(source.value) : player.filterDislikedSongs(source.value),
    // Rank on refresh so a row does not jump away as soon as it starts playing.
    set: (songs: T[]) => { source.value = kind === 'daily' ? preferUnheard(songs, player.recentPlays) : songs; },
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
