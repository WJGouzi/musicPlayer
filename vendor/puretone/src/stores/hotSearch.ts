import { ref } from 'vue';
import { defineStore } from 'pinia';
import { kugouApi } from '@/services/kugou/kugouEngine';
import type { HotSearchTab, Song } from '@/types/music';

const normalize = (s: string) => s.toLowerCase().replace(/[\s·《》()（）【】\[\]、，,\-]/g, '');

export function matchHotSong(keyword: string, songs: Song[]) {
  const key = normalize(keyword);
  return songs.find(({ title, artist }) => {
    const name = normalize(title);
    const singer = normalize(artist);
    return name && (key === name || key === name + singer || key === singer + name);
  });
}

// The board and suggestions are shared by both routes. Personal history is never a hint source.
export const useHotSearchStore = defineStore('hotSearch', () => {
  const tabs = ref<HotSearchTab[]>([]);
  const suggestions = ref<Song[]>([]);
  const entry = ref<{ keyword: string } | null>(null);
  let refreshAfter = 0;
  let pending: Promise<void> | undefined;

  async function fetchBoard() {
    const board = await kugouApi.getHotSearchTabs().catch(() => []);
    if (!board.length) return;
    tabs.value = board;
    const top = board.find(tab => /歌曲|热歌/.test(tab.title)) ?? board.find(tab => /热搜/.test(tab.title)) ?? board[0];
    // A hot keyword can also be an artist or a topic. Only use verified track titles.
    const candidates = top.items.slice(0, 8);
    const start = Math.floor(Math.random() * candidates.length);
    const ordered = candidates.slice(start).concat(candidates.slice(0, start));
    const seen = new Set<string>();
    for (let i = 0; i < ordered.length && seen.size < 3; i += 2) {
      const matches = await Promise.all(ordered.slice(i, i + 2).map(async ({ keyword }) => {
        const result = await kugouApi.searchSongs(keyword, 1, 5).catch(() => null);
        return matchHotSong(keyword, result?.songs ?? []);
      }));
      for (const song of matches) {
        if (song && !seen.has(song.title)) {
          suggestions.value.push(song);
          seen.add(song.title);
        }
      }
    }
    if (seen.size) refreshAfter = Date.now() + 15 * 60_000;
  }

  function refresh() {
    if (pending) return pending;
    if (Date.now() < refreshAfter) return Promise.resolve();
    refreshAfter = Date.now() + 60_000;
    suggestions.value = [];
    pending = fetchBoard().finally(() => { pending = undefined; });
    return pending;
  }

  return { tabs, suggestions, entry, refresh };
});
