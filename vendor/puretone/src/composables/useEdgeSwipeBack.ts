import { onUnmounted, type Ref } from 'vue';
import { echoSystem } from '@/native/echoSystem';

export const EDGE_SWIPE_ZONE_PX = 28;
export const EDGE_SWIPE_COMMIT_RATIO = 0.32;
export const EDGE_SWIPE_MIN_DISTANCE_PX = 92;
export const EDGE_SWIPE_FLICK_VELOCITY_PX_S = 520;
export const EDGE_SWIPE_FLICK_MIN_DX_PX = 42;

/**
 * Pure policy deciding whether a right-ward iOS left-edge swipe should commit back navigation.
 */
export function shouldCommitEdgeSwipeBack(
  dx: number,
  viewportWidth: number,
  velocityPxPerSec: number,
): boolean {
  if (dx <= 0) return false;
  const safeW = Math.max(320, Number(viewportWidth) || 390);
  const distThreshold = Math.max(EDGE_SWIPE_MIN_DISTANCE_PX, safeW * EDGE_SWIPE_COMMIT_RATIO);
  if (dx >= distThreshold) return true;
  return velocityPxPerSec >= EDGE_SWIPE_FLICK_VELOCITY_PX_S && dx >= EDGE_SWIPE_FLICK_MIN_DX_PX;
}

/**
 * Velocity-adaptive commit settle duration (155ms–250ms) so fast flicks finish crisply
 * while slower drags glide smoothly off-screen.
 */
export function computeEdgeSwipeSettleMs(velocityPxPerSec: number): number {
  const safeVelocity = Math.max(0, Number(velocityPxPerSec) || 0);
  return Math.round(Math.max(155, Math.min(250, 255 - safeVelocity * 0.08)));
}

export interface UseEdgeSwipeBackOptions {
  containerRef: Ref<HTMLElement | null>;
  canGoBack: () => boolean;
  onCommitBack: () => void;
}

/**
 * Direct-DOM 120Hz iOS interactive left-edge swipe-back gesture.
 * - Zero reactive per-frame Vue re-renders (writes `translate3d` straight to `.page-layer` via rAF)
 * - Strictly starts within `0..28px` of the left screen edge and only tracks right-ward drags,
 *   so it NEVER conflicts with `SongRow` left-swipe actions or vertical scrolling.
 * - Uses Apple's critically damped spring curve `cubic-bezier(0.32, 0.72, 0, 1)` on snap-back/commit.
 */
export function useEdgeSwipeBack(options: UseEdgeSwipeBackOptions) {
  let tracking = false;
  let lockedAxis: 'none' | 'x' | 'y' = 'none';
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTs = 0;
  let currentDx = 0;
  let velocity = 0;
  let rafId = 0;
  let activeLayerEl: HTMLElement | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  function findActivePageLayer(): HTMLElement | null {
    const host = options.containerRef.value;
    if (!host) return null;
    const layers = host.querySelectorAll<HTMLElement>('.page-layer');
    return layers.length > 0 ? layers[layers.length - 1] : null;
  }

  function clearLayerInlineStyles(el: HTMLElement | null) {
    if (!el) return;
    el.style.removeProperty('transform');
    el.style.removeProperty('transition');
    el.style.removeProperty('box-shadow');
  }

  function paintFrame() {
    rafId = 0;
    const el = activeLayerEl;
    if (!el || !tracking || lockedAxis !== 'x') return;
    const clamped = Math.max(0, currentDx);
    const viewportW = Math.max(
      320,
      options.containerRef.value?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 390),
    );
    const progress = Math.min(1, clamped / viewportW);
    const shadowAlpha = Math.max(0.02, 0.16 * (1 - progress * 0.72));
    el.style.transition = 'none';
    el.style.transform = `translate3d(${clamped.toFixed(1)}px, 0, 0)`;
    el.style.boxShadow = `-12px 0 36px rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`;
  }

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1 || !options.canGoBack()) {
      tracking = false;
      return;
    }
    const t = e.touches[0];
    if (!t || t.clientX > EDGE_SWIPE_ZONE_PX) {
      tracking = false;
      return;
    }
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    tracking = true;
    lockedAxis = 'none';
    startX = t.clientX;
    startY = t.clientY;
    lastX = t.clientX;
    lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    currentDx = 0;
    velocity = 0;
    activeLayerEl = findActivePageLayer();
  }

  function onTouchMove(e: TouchEvent) {
    if (!tracking || !activeLayerEl) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (lockedAxis === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dx > 6 && dx > Math.abs(dy) * 1.25) {
        lockedAxis = 'x';
      } else {
        lockedAxis = 'y';
        tracking = false;
        return;
      }
    }

    if (lockedAxis === 'x') {
      if (e.cancelable) e.preventDefault();
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.max(4, now - lastTs);
      velocity = ((t.clientX - lastX) / dt) * 1000;
      lastX = t.clientX;
      lastTs = now;
      currentDx = Math.max(0, dx);
      if (!rafId) {
        rafId = requestAnimationFrame(paintFrame);
      }
    }
  }

  function finishGesture(cancelled: boolean) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    const wasSwipingX = tracking && lockedAxis === 'x';
    const el = activeLayerEl;
    tracking = false;
    lockedAxis = 'none';

    if (!wasSwipingX || !el) {
      activeLayerEl = null;
      return;
    }

    const viewportW = options.containerRef.value?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 390);
    const shouldCommit = !cancelled && shouldCommitEdgeSwipeBack(currentDx, viewportW, velocity);

    if (shouldCommit) {
      echoSystem.haptic('light');
      const settleMs = computeEdgeSwipeSettleMs(velocity);
      el.style.transition = `transform ${settleMs}ms cubic-bezier(0.32, 0.72, 0, 1), box-shadow ${settleMs}ms ease`;
      el.style.transform = `translate3d(${viewportW}px, 0, 0)`;
      el.style.boxShadow = '-12px 0 36px rgba(0, 0, 0, 0)';
      settleTimer = setTimeout(() => {
        settleTimer = null;
        clearLayerInlineStyles(el);
        activeLayerEl = null;
        options.onCommitBack();
      }, Math.max(120, settleMs - 40));
    } else {
      el.style.transition = 'transform 240ms cubic-bezier(0.32, 0.72, 0, 1), box-shadow 220ms ease';
      el.style.transform = 'translate3d(0, 0, 0)';
      el.style.boxShadow = '-12px 0 36px rgba(0, 0, 0, 0)';
      settleTimer = setTimeout(() => {
        settleTimer = null;
        clearLayerInlineStyles(el);
        activeLayerEl = null;
      }, 250);
    }
  }

  function onTouchEnd() {
    finishGesture(false);
  }

  function onTouchCancel() {
    finishGesture(true);
  }

  onUnmounted(() => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    clearLayerInlineStyles(activeLayerEl);
    activeLayerEl = null;
  });

  return {
    onEdgeTouchStart: onTouchStart,
    onEdgeTouchMove: onTouchMove,
    onEdgeTouchEnd: onTouchEnd,
    onEdgeTouchCancel: onTouchCancel,
  };
}
