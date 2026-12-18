import { defineStore } from 'pinia';
import { ref } from 'vue';
import { echoSystem } from '@/native/echoSystem';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';

export interface FollowedArtist {
  id: string;
  name: string;
  avatar: string;
}

const STORAGE_KEY = 'local.followedArtists.v1';

export const useFollowedArtistsStore = defineStore('followedArtists', () => {
  const artists = ref<FollowedArtist[]>([]);
  const saving = ref(false);
  const { t } = useI18n();
  const ui = useUiStore();
  let hydration: Promise<void> | undefined;

  function hydrate() {
    return hydration ??= echoSystem.kvGetJson<FollowedArtist[]>(STORAGE_KEY, []).then(saved => {
      if (!Array.isArray(saved)) return;
      const distinct = new Map<string, FollowedArtist>();
      for (const item of saved) {
        if (typeof item?.id !== 'string' || !item.id.trim() || typeof item.name !== 'string' || !item.name.trim()) continue;
        distinct.set(item.id, { id: item.id, name: item.name, avatar: typeof item.avatar === 'string' ? item.avatar : '' });
      }
      artists.value = [...distinct.values()];
    });
  }

  function follows(id: string) {
    return artists.value.some(artist => artist.id === id);
  }

  async function toggle(artist: FollowedArtist) {
    if (saving.value || !artist.id || !artist.name.trim()) return;
    saving.value = true;
    try {
      await hydrate();
      const before = artists.value;
      artists.value = follows(artist.id)
        ? before.filter(item => item.id !== artist.id)
        : [artist, ...before];
      echoSystem.haptic('selection');
      try {
        await echoSystem.kvSetJson(STORAGE_KEY, artists.value);
      } catch {
        artists.value = before;
        ui.showToast(t('artist.saveFailed'));
      }
    } finally {
      saving.value = false;
    }
  }

  return { artists, saving, hydrate, follows, toggle };
});
