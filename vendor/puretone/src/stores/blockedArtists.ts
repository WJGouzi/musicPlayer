import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { splitArtistNames } from '@/services/playback/trackUtils';
import type { Song, SongArtistRef } from '@/types/music';

const STORAGE_KEY = 'local.blockedArtists.v1';

function artistName(value: string) {
  return String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export const useBlockedArtistsStore = defineStore('blockedArtists', () => {
  const artists = shallowRef<SongArtistRef[]>([]);
  const saving = ref(false);
  let hydration: Promise<void> | undefined;

  function hydrate() {
    return hydration ??= echoSystem.kvGetJson<SongArtistRef[]>(STORAGE_KEY, []).then(saved => {
      if (!Array.isArray(saved)) return;
      artists.value = saved.filter(a => typeof a?.id === 'string' && a.id.trim() && a.id !== '0' &&
        typeof a.name === 'string' && a.name.trim());
    });
  }

  // Shared with Android's screen-off FM filter. IDs belong to the KuGou catalogue.
  const keys = computed(() => new Set(artists.value.flatMap(a =>
    ['artist-id:' + a.id, 'artist-name:' + artistName(a.name)])));

  function has(id: string) {
    return keys.value.has('artist-id:' + id);
  }

  function blocks(song: Partial<Song>) {
    if (!keys.value.size) return false;
    const external = song.sourcePluginId || (song.fm && song.fm.source !== 'kugou');
    const matches = (name: string) => keys.value.has('artist-name:' + artistName(name));
    const credit = song.artist || '';
    const refs = song.artists || [];
    if (!refs.length) return matches(credit) || splitArtistNames(credit).some(matches);
    // Trust KuGou IDs for namesakes. Some providers list guests only in the display credit.
    if (refs.some(a => !external && a.id && a.id !== '0' ? has(a.id) : matches(a.name))) return true;
    const names = splitArtistNames(credit);
    return names.length > refs.length && names.some(name =>
      matches(name) && !refs.some(a => artistName(a.name) === artistName(name)));
  }

  async function toggle(artist: SongArtistRef) {
    const id = artist.id.trim();
    const name = artist.name.trim();
    if (saving.value || !id || id === '0') return;
    saving.value = true;
    try {
      await hydrate();
      const blocking = !has(id);
      if (blocking && (!name || name === '未知歌手')) return;
      const next = blocking ? [...artists.value, { id, name }] : artists.value.filter(a => a.id !== id);
      // Queue changes are irreversible. Publish only after the preference is saved.
      await echoSystem.kvSetJson(STORAGE_KEY, next);
      artists.value = next;
      return blocking;
    } finally {
      saving.value = false;
    }
  }

  return { artists, keys, saving, hydrate, has, blocks, toggle };
});
