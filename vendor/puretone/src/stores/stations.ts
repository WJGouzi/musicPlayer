import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { kugouApi, type FmStationItem } from '@/services/kugou/kugouEngine';
import { useNetworkStore } from './network';
import { usePlayerStore } from './player';
import { useUiStore } from './ui';

const ORDER_KEY = 'stations.order.v1';

// The API deduplicates by fmid. Preserve its order for any newly added stations.
export function orderedStations(list: FmStationItem[], order: string[]) {
  const remaining = new Map(list.map(st => [st.fmid, st]));
  const result: FmStationItem[] = [];
  for (const id of order) {
    const station = remaining.get(id);
    if (station) {
      result.push(station);
      remaining.delete(id);
    }
  }
  return result.concat([...remaining.values()]);
}

export const useStationsStore = defineStore('stations', () => {
  const network = useNetworkStore();
  const player = usePlayerStore();
  const catalog = ref<FmStationItem[]>([]);
  const order = ref<string[]>([]);
  const stations = computed(() => orderedStations(catalog.value, order.value));
  const loading = ref(false);
  const startingId = ref('');
  let pending: Promise<void> | undefined;
  let saving = Promise.resolve();

  function load(force = false) {
    if (pending) return pending;
    if (!force && catalog.value.length) return Promise.resolve();
    loading.value = true;
    pending = (async () => {
      try {
        if (!catalog.value.length) {
          const saved = await echoSystem.kvGetJson<string[]>(ORDER_KEY, []);
          if (Array.isArray(saved)) order.value = saved;
        }
        const list = await kugouApi.getFmStations();
        if (list.length) catalog.value = list;
      } catch {
        // Keep the previous catalog on a failed refresh. An empty shelf offers retry.
      } finally {
        loading.value = false;
        pending = undefined;
      }
    })();
    return pending;
  }

  watch(() => network.lastRecoveredAt, (time) => {
    if (time && !catalog.value.length) void load();
  });

  function move(from: number, to: number) {
    const ids = stations.value.map(st => st.fmid);
    if (from === to || !ids[from] || !ids[to]) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    order.value = ids;
    // Consecutive drops must reach the native store in the same order as the UI.
    saving = saving.then(() => echoSystem.kvSetJson(ORDER_KEY, ids)).catch(() => {
      useUiStore().showToast('电台排序未能保存');
    });
    return saving;
  }

  function current(st: FmStationItem) {
    return player.queueSource === 'fm' && player.activeFmMode === 'radio' && player.activeFmStationId === st.fmid;
  }

  async function play(st: FmStationItem) {
    if (startingId.value === st.fmid) return;
    if (current(st) && !startingId.value) return player.togglePlay();
    startingId.value = st.fmid;
    try {
      await player.playPersonalFm({
        mode: 'radio',
        station: { fmid: st.fmid, fmtype: st.fmtype, name: st.name, coverUrl: st.coverUrl || undefined },
      });
    } finally {
      if (startingId.value === st.fmid) startingId.value = '';
    }
  }

  return { stations, loading, startingId, load, move, current, play };
});
