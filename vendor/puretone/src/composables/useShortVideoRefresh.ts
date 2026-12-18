import { onActivated, onDeactivated, onMounted, onUnmounted, watch } from 'vue';
import { SHORT_VIDEO_HOT_TTL, shortVideoHotSnapshot } from '@/services/kugou/shortVideoHot';

// Refresh only while the owning page is visible. Recheck after resume and
// schedule the next update from the actual fetch time, including manual pulls.
export function useShortVideoRefresh(refresh: () => Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;

  function schedule() {
    clearTimeout(timer);
    if (!active || document.hidden) return;
    const due = (shortVideoHotSnapshot.value?.updatedAt || 0) + SHORT_VIDEO_HOT_TTL - Date.now();
    timer = setTimeout(check, due > 0 && due <= SHORT_VIDEO_HOT_TTL ? due : 60_000);
  }
  function check() {
    clearTimeout(timer);
    if (active && !document.hidden) void refresh().finally(schedule);
  }
  function start() {
    if (active) return;
    active = true;
    document.addEventListener('visibilitychange', check);
    check();
  }
  function stop() {
    active = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
  }
  watch(shortVideoHotSnapshot, schedule);
  onMounted(start);
  onActivated(start);
  onDeactivated(stop);
  onUnmounted(stop);
}
