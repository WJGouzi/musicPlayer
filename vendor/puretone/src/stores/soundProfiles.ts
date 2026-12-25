import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { echoPlayer } from '@/native/echoPlayer';
import {
  BUILTIN_EFFECT_PRESETS,
  BUILTIN_HEADPHONE_PRESETS,
  clampBandGain,
  combineBandGains,
  type SoundProfileItem,
  type SoundProfileKind,
} from '@/services/playback/soundProfiles';

const STORAGE_KEY = 'audio.soundProfiles.v1';
const PROMPT_KEY = 'audio.headphonePrompted.v1';

interface SavedState {
  activeEffectId: string;
  activeHeadphoneId: string;
  pinnedIds: string[];
  customItems: SoundProfileItem[];
}

export const useSoundProfilesStore = defineStore('soundProfiles', () => {
  const hydrated = ref(false);
  const activeEffectId = ref('fx-flat');
  const activeHeadphoneId = ref('hp-none');
  const pinnedIds = ref<string[]>(['hp-ceramics-u-ref', 'fx-cinema']);
  const customItems = ref<SoundProfileItem[]>([]);
  const headphonePrompted = ref(false);
  const bypassing = ref(false);

  const allEffects = computed<SoundProfileItem[]>(() => [
    ...customItems.value.filter((x) => x.kind === 'effect'),
    ...BUILTIN_EFFECT_PRESETS,
  ]);
  const allHeadphones = computed<SoundProfileItem[]>(() => [
    ...customItems.value.filter((x) => x.kind === 'headphone'),
    ...BUILTIN_HEADPHONE_PRESETS,
  ]);

  const activeEffect = computed(
    () => allEffects.value.find((x) => x.id === activeEffectId.value) || BUILTIN_EFFECT_PRESETS[0],
  );
  const activeHeadphone = computed(
    () => allHeadphones.value.find((x) => x.id === activeHeadphoneId.value) || BUILTIN_HEADPHONE_PRESETS[0],
  );

  const hasActiveProfile = computed(
    () => activeEffectId.value !== 'fx-flat' || activeHeadphoneId.value !== 'hp-none',
  );

  const combined = computed(() =>
    bypassing.value
      ? { rawBands: Array(10).fill(0), preampDb: 0, appliedBands: Array(10).fill(0) }
      : combineBandGains(activeEffect.value.gains, activeHeadphone.value.gains),
  );

  function persist() {
    const payload: SavedState = {
      activeEffectId: activeEffectId.value,
      activeHeadphoneId: activeHeadphoneId.value,
      pinnedIds: pinnedIds.value,
      customItems: customItems.value,
    };
    void echoSystem.kvSetJson(STORAGE_KEY, payload).catch(() => {});
  }

  function applyToDsp() {
    if (bypassing.value || !hasActiveProfile.value) {
      void echoPlayer.setEqPreset('flat');
      return;
    }
    void echoPlayer.setEqBands(combined.value.appliedBands);
  }

  async function hydrate() {
    if (hydrated.value) return;
    hydrated.value = true;
    try {
      const saved = await echoSystem.kvGetJson<Partial<SavedState> | null>(STORAGE_KEY, null);
      if (saved) {
        if (typeof saved.activeEffectId === 'string') activeEffectId.value = saved.activeEffectId;
        if (typeof saved.activeHeadphoneId === 'string') activeHeadphoneId.value = saved.activeHeadphoneId;
        // Enforce mutual exclusion when migrating older saved state.
        if (activeEffectId.value !== 'fx-flat' && activeHeadphoneId.value !== 'hp-none') {
          activeEffectId.value = 'fx-flat';
        }
        if (Array.isArray(saved.pinnedIds)) pinnedIds.value = saved.pinnedIds.filter((x) => typeof x === 'string');
        if (Array.isArray(saved.customItems)) customItems.value = saved.customItems;
      }
      const prompted = await echoSystem.kvGetJson<boolean>(PROMPT_KEY, false);
      headphonePrompted.value = Boolean(prompted);
    } catch {
      // keep defaults
    }
    if (hasActiveProfile.value) applyToDsp();
  }

  function markHeadphonePrompted() {
    if (headphonePrompted.value) return;
    headphonePrompted.value = true;
    void echoSystem.kvSetJson(PROMPT_KEY, true).catch(() => {});
  }

  function selectProfile(id: string, kind: SoundProfileKind) {
    if (kind === 'effect') {
      activeEffectId.value = id;
      if (id !== 'fx-flat') activeHeadphoneId.value = 'hp-none';
    } else {
      activeHeadphoneId.value = id;
      if (id !== 'hp-none') activeEffectId.value = 'fx-flat';
    }
    bypassing.value = false;
    persist();
    applyToDsp();
  }

  function setBypass(next: boolean) {
    if (bypassing.value === next) return;
    bypassing.value = next;
    applyToDsp();
  }

  function isPinned(id: string): boolean {
    return pinnedIds.value.includes(id);
  }

  function togglePin(id: string) {
    if (id === 'fx-flat' || id === 'hp-none') return;
    if (isPinned(id)) {
      pinnedIds.value = pinnedIds.value.filter((x) => x !== id);
    } else {
      pinnedIds.value = [id, ...pinnedIds.value];
    }
    persist();
  }

  /** Duplicate any builtin or custom profile for remixing (builtin originals stay immutable). */
  function duplicateProfile(source: SoundProfileItem): SoundProfileItem {
    const id = `${source.kind === 'effect' ? 'fx' : 'hp'}-custom-${Date.now()}`;
    const baseGains = source.originGains ? [...source.originGains] : [...source.gains];
    const copy: SoundProfileItem = {
      id,
      kind: source.kind,
      name: `${source.name}（二创）`,
      brand: source.brand,
      badge: '二创',
      desc: source.desc,
      gains: [...source.gains],
      builtin: false,
      originId: source.originId || source.id,
      originGains: baseGains,
    };
    customItems.value = [copy, ...customItems.value];
    pinnedIds.value = [id, ...pinnedIds.value];
    if (source.kind === 'effect') {
      activeEffectId.value = id;
      activeHeadphoneId.value = 'hp-none';
    } else {
      activeHeadphoneId.value = id;
      activeEffectId.value = 'fx-flat';
    }
    persist();
    applyToDsp();
    return copy;
  }

  function updateCustomProfile(id: string, patch: { name?: string; gains?: number[] }) {
    const idx = customItems.value.findIndex((x) => x.id === id && !x.builtin);
    if (idx < 0) return;
    const prev = customItems.value[idx];
    const updated: SoundProfileItem = {
      ...prev,
      name: patch.name !== undefined ? patch.name.trim() || prev.name : prev.name,
      gains: patch.gains ? patch.gains.map(clampBandGain) : prev.gains,
    };
    customItems.value = [
      ...customItems.value.slice(0, idx),
      updated,
      ...customItems.value.slice(idx + 1),
    ];
    persist();
    if (activeEffectId.value === id || activeHeadphoneId.value === id) applyToDsp();
  }

  function resetCustomProfile(id: string) {
    const item = customItems.value.find((x) => x.id === id && !x.builtin);
    if (!item) return;
    updateCustomProfile(id, { gains: item.originGains ? [...item.originGains] : Array(10).fill(0) });
  }

  function deleteCustomProfile(id: string): boolean {
    const item = customItems.value.find((x) => x.id === id && !x.builtin);
    if (!item) return false; // Never delete builtin presets
    customItems.value = customItems.value.filter((x) => x.id !== id);
    pinnedIds.value = pinnedIds.value.filter((x) => x !== id);
    if (activeEffectId.value === id) activeEffectId.value = 'fx-flat';
    if (activeHeadphoneId.value === id) activeHeadphoneId.value = 'hp-none';
    persist();
    applyToDsp();
    return true;
  }

  return {
    hydrated,
    activeEffectId,
    activeHeadphoneId,
    pinnedIds,
    customItems,
    headphonePrompted,
    bypassing,
    allEffects,
    allHeadphones,
    activeEffect,
    activeHeadphone,
    hasActiveProfile,
    combined,
    hydrate,
    markHeadphonePrompted,
    selectProfile,
    setBypass,
    isPinned,
    togglePin,
    duplicateProfile,
    updateCustomProfile,
    resetCustomProfile,
    deleteCustomProfile,
  };
});
