import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { usePlayerStore } from '@/stores/player';
import { orderedStations, useStationsStore } from '@/stores/stations';

const catalog = Array.from({ length: 22 }, (_, i) => ({
  fmid: String(i), fmtype: 2, name: 'Station ' + i, category: 'DJ', coverUrl: 'cover-' + i,
}));

describe('station shelf', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'kvGetJson').mockResolvedValue([]);
    vi.spyOn(echoSystem, 'kvSetJson').mockResolvedValue(undefined);
    vi.spyOn(kugouApi, 'getFmStations').mockResolvedValue(catalog);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('reconciles removed, duplicate and newly added stations by id', () => {
    const result = orderedStations(catalog.slice(0, 4), ['2', 'missing', '0', '2']);
    expect(result.map(s => s.fmid)).toEqual(['2', '0', '1', '3']);
    expect(catalog[0].fmid).toBe('0');
  });

  it('loads once across home and detail and retains the visible list on network failure', async () => {
    const store = useStationsStore();
    await Promise.all([store.load(), store.load()]);
    expect(kugouApi.getFmStations).toHaveBeenCalledTimes(1);
    vi.mocked(kugouApi.getFmStations).mockRejectedValueOnce(new Error('offline'));
    await store.load(true);
    expect(store.stations).toEqual(catalog);
    expect(store.loading).toBe(false);
  });

  it('moves entries outside the preview to the front and restores the final order on a new launch', async () => {
    const store = useStationsStore();
    await store.load();
    await Promise.all([store.move(21, 0), store.move(1, 3)]);
    const ids = store.stations.map(s => s.fmid);
    expect(ids.slice(0, 4)).toEqual(['21', '1', '2', '0']);
    expect(echoSystem.kvSetJson).toHaveBeenLastCalledWith('stations.order.v1', ids);
    setActivePinia(createPinia());
    vi.mocked(echoSystem.kvGetJson).mockResolvedValueOnce(ids);
    const restored = useStationsStore();
    await restored.load();
    expect(restored.stations.map(s => s.fmid)).toEqual(ids);
  });

  it('does not write a cancelled, unchanged or out-of-range drop', async () => {
    const store = useStationsStore();
    await store.load();
    store.move(0, 0);
    store.move(-1, 5);
    store.move(1, 22);
    expect(echoSystem.kvSetJson).not.toHaveBeenCalled();
    expect(store.stations).toEqual(catalog);
  });

  it('passes station identity and artwork to playback and toggles the active station', async () => {
    const store = useStationsStore();
    const player = usePlayerStore();
    const play = vi.spyOn(player, 'playPersonalFm').mockResolvedValue(undefined);
    const toggle = vi.spyOn(player, 'togglePlay').mockResolvedValue(undefined);
    const { fmid, fmtype, name, coverUrl } = catalog[3];
    await store.play(catalog[3]);
    expect(play).toHaveBeenCalledWith({ mode: 'radio', station: { fmid, fmtype, name, coverUrl } });
    player.queueSource = 'fm';
    player.activeFmMode = 'radio';
    player.activeFmStationId = fmid;
    await store.play(catalog[3]);
    expect(play).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
