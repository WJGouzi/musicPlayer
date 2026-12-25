import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { echoPlayer } from '@/native/echoPlayer';
import {
  BUILTIN_EFFECT_PRESETS,
  BUILTIN_HEADPHONE_PRESETS,
  HEADPHONE_BRANDS,
  combineBandGains,
} from '@/services/playback/soundProfiles';
import { useSoundProfilesStore } from '@/stores/soundProfiles';

const stored = new Map<string, string>();

beforeEach(() => {
  setActivePinia(createPinia());
  stored.clear();
  vi.spyOn(echoSystem, 'kvGetJson').mockImplementation(async (key, fallback) =>
    stored.has(key) ? JSON.parse(stored.get(key)!) : fallback,
  );
  vi.spyOn(echoSystem, 'kvSetJson').mockImplementation(async (key, value) => {
    stored.set(key, JSON.stringify(value));
  });
  vi.spyOn(echoPlayer, 'setEqBands').mockResolvedValue(undefined);
  vi.spyOn(echoPlayer, 'setEqPreset').mockResolvedValue(undefined);
});

describe('soundProfiles library & store', () => {
  it('includes mainstream brands and Rose Technics Ceramics-U', () => {
    expect(HEADPHONE_BRANDS).toContain('弱水时砂');
    expect(HEADPHONE_BRANDS).toContain('Apple');
    expect(HEADPHONE_BRANDS).toContain('Sony');
    expect(HEADPHONE_BRANDS).toContain('Bose');
    expect(HEADPHONE_BRANDS).toContain('华为');
    expect(HEADPHONE_BRANDS).toContain('森海塞尔');
    expect(BUILTIN_HEADPHONE_PRESETS.some((p) => p.id === 'hp-ceramics-u-ref')).toBe(true);
    expect(BUILTIN_HEADPHONE_PRESETS.some((p) => p.id === 'hp-ceramics-u-vocal')).toBe(true);
  });

  it('computes joint preamp attenuation to avoid digital clipping', () => {
    const res = combineBandGains([5, 0, 0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(res.rawBands[0]).toBe(7);
    expect(res.preampDb).toBe(-7);
    expect(Math.max(...res.appliedBands)).toBeLessThanOrEqual(0);
  });

  it('protects builtin presets from deletion while supporting duplicate, edit, reset, and delete for remixes', async () => {
    const store = useSoundProfilesStore();
    await store.hydrate();

    const cinema = BUILTIN_EFFECT_PRESETS.find((p) => p.id === 'fx-cinema')!;
    expect(store.deleteCustomProfile(cinema.id)).toBe(false);

    const remix = store.duplicateProfile(cinema);
    expect(remix.builtin).toBe(false);
    expect(store.isPinned(remix.id)).toBe(true);
    expect(store.activeEffectId).toBe(remix.id);

    store.updateCustomProfile(remix.id, { name: '我的影院', gains: [8, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(store.activeEffect.name).toBe('我的影院');
    expect(store.activeEffect.gains[0]).toBe(8);

    store.resetCustomProfile(remix.id);
    expect(store.activeEffect.gains).toEqual(cinema.gains);

    expect(store.deleteCustomProfile(remix.id)).toBe(true);
    expect(store.activeEffectId).toBe('fx-flat');
  });

  it('enforces mutual exclusion between effect presets and headphone adaptations', async () => {
    const store = useSoundProfilesStore();
    await store.hydrate();

    store.selectProfile('hp-ceramics-u-ref', 'headphone');
    expect(store.activeHeadphoneId).toBe('hp-ceramics-u-ref');
    expect(store.activeEffectId).toBe('fx-flat');

    store.selectProfile('fx-cinema', 'effect');
    expect(store.activeEffectId).toBe('fx-cinema');
    expect(store.activeHeadphoneId).toBe('hp-none');
  });

  it('persists one-time headphone prompt flag', async () => {
    const store = useSoundProfilesStore();
    await store.hydrate();
    expect(store.headphonePrompted).toBe(false);
    store.markHeadphonePrompted();
    expect(store.headphonePrompted).toBe(true);

    setActivePinia(createPinia());
    const reloaded = useSoundProfilesStore();
    await reloaded.hydrate();
    expect(reloaded.headphonePrompted).toBe(true);
  });
});
