import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue';
import { usePlayerStore } from '@/stores/player';
import { computeQueueWindow } from '@/utils/heroMorph';

export function useQueueViewport(visible: Ref<boolean>, ahead: number, dragging = () => false) {
  const player = usePlayerStore();
  const queueScrollRef = shallowRef<HTMLElement | null>(null);
  const earlier = ref(0);
  const later = ref(0);
  // Count the entire upcoming queue, regardless of how many rows are currently rendered.
  const upcomingCount = computed(() => Math.max(0, player.queue.length - player.currentIndex - 1));
  // Keep only the current track and upcoming queue in Up Next (hide already-played songs).
  const queueWindow = computed(() =>
    computeQueueWindow(player.queue.length, player.currentIndex, 0, ahead + later.value),
  );
  const visibleQueueItems = computed(() => {
    const { start, end } = queueWindow.value;
    return player.queue.slice(start, end).map((item, offset) => ({ item, index: start + offset }));
  });

  function layoutQueue(align: boolean) {
    const list = queueScrollRef.value;
    if (!visible.value || !list) return;
    const current = list.querySelector<HTMLElement>('[aria-current="true"]');
    const last = list.lastElementChild as HTMLElement | null;
    if (!current || !last) return;

    const top = current.offsetTop;
    const height = last.offsetTop + last.offsetHeight - top;
    list.style.setProperty('--queue-upcoming-height', `${height}px`);
    if (align && !dragging()) list.scrollTop = 0;
  }

  const position = [visible, () => player.currentIndex, () => player.currentSong?.id] as const;
  watch(position, () => {
    if (!dragging()) earlier.value = later.value = 0;
  });
  watch([() => queueScrollRef.value, ...position], () => layoutQueue(true), { flush: 'post' });
  watch(() => queueWindow.value.end, () => layoutQueue(false), { flush: 'post' });

  async function onQueueScroll() {
    // Already-played songs are hidden from Up Next; keep scroll handler for future expansion.
    const list = queueScrollRef.value;
    if (!visible.value || !list || dragging() || !queueWindow.value.hasNext) return;
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (remaining < 120) {
      later.value += 50;
      await nextTick();
    }
  }

  return {
    queueScrollRef, queueWindow, upcomingCount, visibleQueueItems, onQueueScroll,
    expandQueueNext: () => { later.value += 50; },
    revealAddedSongs: () => nextTick(() => layoutQueue(true)),
  };
}
