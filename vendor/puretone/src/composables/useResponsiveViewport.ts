import { computed, onMounted, onUnmounted, ref } from 'vue';

export interface ResponsiveViewportState {
  width: number;
  height: number;
  isTablet: boolean;
  isLandscape: boolean;
  /** True on tablets & unfolded foldables held horizontally where Apple Music dual-column NowPlaying shines */
  isTabletLandscapeSplit: boolean;
}

/**
 * Pure viewport classifier used across AppShell, NowPlayingSheet & unit tests.
 */
export function evaluateViewportLayout(width: number, height: number): ResponsiveViewportState {
  const w = Math.max(0, Number.isFinite(width) ? Math.round(width) : 0);
  const h = Math.max(0, Number.isFinite(height) ? Math.round(height) : 0);
  const isTablet = w >= 768;
  const isLandscape = w > h;
  const isTabletLandscapeSplit = w >= 820 && isLandscape && h >= 440;
  return {
    width: w,
    height: h,
    isTablet,
    isLandscape,
    isTabletLandscapeSplit,
  };
}

export function useResponsiveViewport() {
  const width = ref(typeof window !== 'undefined' ? window.innerWidth : 390);
  const height = ref(typeof window !== 'undefined' ? window.innerHeight : 844);

  function syncViewport() {
    if (typeof window === 'undefined') return;
    width.value = window.innerWidth;
    height.value = window.innerHeight;
  }

  onMounted(() => {
    syncViewport();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', syncViewport, { passive: true });
      window.addEventListener('orientationchange', syncViewport, { passive: true });
    }
  });

  onUnmounted(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    }
  });

  const layout = computed(() => evaluateViewportLayout(width.value, height.value));
  const isTablet = computed(() => layout.value.isTablet);
  const isTabletLandscapeSplit = computed(() => layout.value.isTabletLandscapeSplit);

  return {
    width,
    height,
    layout,
    isTablet,
    isTabletLandscapeSplit,
  };
}
