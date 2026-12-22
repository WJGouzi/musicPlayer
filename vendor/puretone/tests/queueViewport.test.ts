import { effectScope, nextTick, reactive, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useQueueViewport } from '@/composables/useQueueViewport';

const queue = (size: number) => Array.from({ length: size }, (_, id) => ({ id: String(id) }));
const player = reactive({
  queue: queue(0),
  currentIndex: 0,
  get currentSong() { return this.queue[this.currentIndex]; },
});
vi.mock('@/stores/player', () => ({ usePlayerStore: () => player }));

function setup(size: number, index: number) {
  player.queue = queue(size);
  player.currentIndex = index;
  const visible = ref(true);
  const dragging = ref(false);
  const scope = effectScope();
  const viewport = scope.run(() => useQueueViewport(visible, 30, () => dragging.value))!;
  const { queueWindow } = viewport;
  const top = (i: number) => (i - queueWindow.value.start) * 64;
  const list = {
    scrollTop: 0,
    style: { setProperty: vi.fn() },
    querySelector: () => ({ offsetTop: top(player.currentIndex) }),
    get lastElementChild() { return { offsetTop: top(queueWindow.value.end - 1), offsetHeight: 60 }; },
    get firstElementChild() {
      const first = queueWindow.value.start;
      return { parentElement: this, get offsetTop() { return top(first); } };
    },
  };
  viewport.queueScrollRef.value = list as unknown as HTMLElement;
  return { ...viewport, list, visible, dragging, scope };
}

describe('Up Next viewport', () => {
  let view: ReturnType<typeof setup>;
  afterEach(() => view.scope.stop());

  it('counts only songs after the current row as playback advances and FM refills', () => {
    view = setup(12, 9);
    expect(view.upcomingCount.value).toBe(2);
    player.currentIndex++;
    expect(view.upcomingCount.value).toBe(1);
    player.currentIndex++;
    expect(view.upcomingCount.value).toBe(0);
    player.queue.push(...queue(2));
    expect(view.upcomingCount.value).toBe(2);
    player.queue = [];
    player.currentIndex = -1;
    expect(view.upcomingCount.value).toBe(0);
  });

  it('opens at the current song and follows playback even at the end of a short queue', async () => {
    view = setup(4, 2);
    await nextTick();
    expect(view.list.scrollTop).toBe(128);
    expect(view.visibleQueueItems.value.map(row => row.index)).toEqual([0, 1, 2, 3]);
    view.list.scrollTop = 0;
    view.visible.value = false;
    await nextTick();
    view.visible.value = true;
    await nextTick();
    expect(view.list.scrollTop).toBe(128);
    player.currentIndex = 3;
    await nextTick();
    expect(view.list.scrollTop).toBe(192);
    expect(view.list.style.setProperty).toHaveBeenLastCalledWith('--queue-upcoming-height', '60px');
  });

  it('preserves the visible row when scrolling back through history and during FM refills', async () => {
    view = setup(101, 100);
    await nextTick();
    const list = view.list;
    list.scrollTop = 80;
    const before = view.queueWindow.value.start;
    await view.onQueueScroll();
    const after = view.queueWindow.value.start;
    expect(after).toBeLessThan(before);
    expect(list.scrollTop).toBe(80 + (before - after) * 64);
    const y = list.scrollTop;
    player.queue = queue(155);
    await nextTick();
    expect(view.queueWindow.value.start).toBe(after);
    expect(list.scrollTop).toBe(y);
    expect(view.upcomingCount.value).toBe(54);
    view.expandQueueNext();
    expect(view.upcomingCount.value).toBe(54);
    await view.revealAddedSongs();
    expect(list.scrollTop).toBe((100 - after) * 64);
  });

  it('does not pull the list back to the top or prepend history during a drag', async () => {
    view = setup(150, 80);
    await nextTick();
    view.dragging.value = true;
    view.list.scrollTop = 60;
    const before = view.queueWindow.value.start;
    await view.onQueueScroll();
    expect(view.queueWindow.value.start).toBe(before);
    player.currentIndex++;
    await nextTick();
    expect(view.list.scrollTop).toBe(60);
  });
});
