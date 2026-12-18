import { nextTick, onDeactivated, onUnmounted, ref, watch } from 'vue';
import { echoSystem } from '@/native/echoSystem';

export function useStationSortReveal() {
  const sortVisible = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press: { id: number; x: number; y: number } | undefined;
  let suppressClick = false;

  function cancel() {
    if (!press) return;
    clearTimeout(timer);
    press = undefined;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', cancel, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('blur', cancel);
  }
  function close() {
    cancel();
    sortVisible.value = false;
  }
  function move(e: PointerEvent) {
    if (!press || press.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) cancel();
  }
  function cell(e: Event) {
    return (e.target as Element).closest('[data-station-item]');
  }
  function outside(e: PointerEvent) {
    if (!(e.target as Element).closest('[data-stations-sort]')) close();
  }
  watch(sortVisible, (visible, _, cleanup) => {
    if (!visible) return;
    window.addEventListener('pointerdown', outside, true);
    cleanup(() => window.removeEventListener('pointerdown', outside, true));
  });
  onDeactivated(close);
  onUnmounted(close);

  const stationEvents = {
    pointerdown(e: PointerEvent) {
      cancel();
      suppressClick = false;
      if (!cell(e) || e.button !== 0 || !e.isPrimary) return;
      const shelf = e.currentTarget as HTMLElement;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', cancel, true);
      window.addEventListener('pointercancel', cancel, true);
      window.addEventListener('blur', cancel);
      timer = setTimeout(() => {
        cancel();
        suppressClick = true;
        sortVisible.value = true;
        echoSystem.haptic('light');
        // The first row can be above the sticky Home header when holding the last row.
        void nextTick(() => {
          const sort = shelf.querySelector('[data-stations-sort]');
          const header = shelf.closest('[data-home-page]')?.querySelector('.sticky-bar');
          if (sort && header && sort.getBoundingClientRect().top < header.getBoundingClientRect().bottom) {
            sort.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        });
      }, 500);
    },
    clickCapture(e: MouseEvent) {
      // Android may synthesize a click when the long press is released.
      if (suppressClick && cell(e) && e.detail) {
        e.preventDefault();
        e.stopPropagation();
        suppressClick = false;
      }
    },
    contextmenu(e: MouseEvent) {
      if (cell(e)) e.preventDefault();
    },
    keydown(e: KeyboardEvent) {
      if (e.key === 'Escape') close();
      if (cell(e) && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
        e.preventDefault();
        sortVisible.value = true;
      }
    },
  };
  return { sortVisible, stationEvents, close };
}
