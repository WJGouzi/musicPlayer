import { onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue';

export type ApplePaneDirection = 'forward' | 'backward';

export interface ApplePaneTransitionApi {
  leavingIndex: Ref<number>;
  direction: Ref<ApplePaneDirection>;
  isAnimating: Ref<boolean>;
  getPaneClass: (index: number) => string[];
}

/**
 * Apple iOS 26 Segmented Tab Micro-Lift Fade Pane State Machine.
 *
 * Works with persistent `.pt-pane-stage` / `.pt-pane` containers (ZERO DOM unmount,
 * ZERO `mode="out-in"` blank gap, ZERO transient `will-change` / `scale()` WebView flash,
 * independent scroll per tab, and unified `.ios-tab` micro-lift fade matching AppShell & Plugin panels).
 */
export function useApplePaneTransition(
  activeIndex: ComputedRef<number> | Ref<number>,
  durationMs = 260,
): ApplePaneTransitionApi {
  const leavingIndex = ref(-1);
  const direction = ref<ApplePaneDirection>('forward');
  const isAnimating = ref(false);
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
  }

  watch(activeIndex, (next, prev) => {
    if (typeof prev !== 'number' || prev === next) return;
    clearTimer();
    direction.value = next > prev ? 'forward' : 'backward';
    leavingIndex.value = prev;
    isAnimating.value = true;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      leavingIndex.value = -1;
      isAnimating.value = false;
    }, durationMs);
  });

  onUnmounted(() => {
    clearTimer();
  });

  function getPaneClass(index: number): string[] {
    const active = activeIndex.value;
    if (index === active) {
      const classes = ['is-active'];
      if (isAnimating.value) {
        classes.push(direction.value === 'forward' ? 'is-ios-push-front' : 'is-ios-pop-back');
      }
      return classes;
    }
    if (isAnimating.value && index === leavingIndex.value) {
      return direction.value === 'forward'
        ? ['is-leaving', 'is-before']
        : ['is-leaving', 'is-after', 'is-ios-pop-front'];
    }
    return [index < active ? 'is-before' : 'is-after', 'is-idle'];
  }

  return {
    leavingIndex,
    direction,
    isAnimating,
    getPaneClass,
  };
}
