import type { IconifyIcon } from '@iconify/vue';
import { isSameSongRef, usePlayerStore } from '@/stores/player';
import { getTrackKey } from '@/services/playback/trackUtils';
import type { Song } from '@/types/music';

export function useHomeSongRows(badge?: IconifyIcon, badgeColor = 'var(--accent)') {
  const player = usePlayerStore();

  function describe(song: Song) {
    const current = isSameSongRef(player.currentSong, song);
    return {
      key: getTrackKey(song),
      title: song.title,
      subtitle: (song.sourcePluginId === 'melune-netease-cloud' ? '网易云 · ' : '') + (song.artist || song.album || ''),
      coverUrl: song.coverUrl,
      badge,
      badgeColor,
      current,
      playing: current && player.isPlaying,
      loading: current && !player.isPlaying && !player.playbackStalledReason && (player.isResolving || player.isBuffering),
    };
  }

  function play(songs: Song[], index: number, source: string) {
    if (!songs[index]) return;
    const sameQueue = source !== 'favorites' ||
      (player.queueSource === source && player.queue.every(item => player.isSongFavorite(item)));
    if (sameQueue && isSameSongRef(player.currentSong, songs[index])) void player.togglePlay();
    else void player.playQueue(songs, index, undefined, { source });
  }

  return { describe, play };
}
