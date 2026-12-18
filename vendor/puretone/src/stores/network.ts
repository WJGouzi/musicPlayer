import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

/**
 * Lightweight reactive network & weak-network state store.
 * - Tracks online/offline transitions via browser/WebView `online`/`offline` events.
 * - Tracks slow in-flight requests (> 2.5s) driven by `echoHttp.ts` without intrusive popups.
 * - Exposes `lastRecoveredAt` so views (Home, FM, AudioEffectSheet) and Player auto-heal once online.
 */

type SlowRequestObserver = (delta: 1 | -1) => void;
const slowRequestObservers = new Set<SlowRequestObserver>();

export function registerSlowRequestObserver(fn: SlowRequestObserver): () => void {
  slowRequestObservers.add(fn);
  return () => slowRequestObservers.delete(fn);
}

export function notifySlowRequestDelta(delta: 1 | -1): void {
  for (const fn of slowRequestObservers) {
    try {
      fn(delta);
    } catch {
      // non-fatal
    }
  }
}

export const useNetworkStore = defineStore('network', () => {
  const isOnline = ref<boolean>(typeof navigator !== 'undefined' ? navigator.onLine !== false : true);
  const slowRequestCount = ref<number>(0);
  const lastRecoveredAt = ref<number>(0);
  const lastOfflineAt = ref<number>(0);

  const isWeakNetwork = computed(() => isOnline.value && slowRequestCount.value > 0);

  let initialized = false;
  let unsubSlow: (() => void) | null = null;

  function setOnline(next: boolean) {
    const normalized = Boolean(next);
    const wasOffline = !isOnline.value;
    isOnline.value = normalized;
    if (!normalized) {
      lastOfflineAt.value = Date.now();
    } else if (wasOffline) {
      slowRequestCount.value = 0;
      lastRecoveredAt.value = Date.now();
    }
  }

  function applySlowDelta(delta: 1 | -1) {
    slowRequestCount.value = Math.max(0, slowRequestCount.value + delta);
  }

  function triggerRecoverySignal() {
    isOnline.value = true;
    slowRequestCount.value = 0;
    lastRecoveredAt.value = Date.now();
  }

  const handleWindowOnline = () => setOnline(true);
  const handleWindowOffline = () => setOnline(false);

  function init() {
    if (initialized) return;
    initialized = true;
    if (typeof navigator !== 'undefined') {
      isOnline.value = navigator.onLine !== false;
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', handleWindowOnline);
      window.addEventListener('offline', handleWindowOffline);
    }
    unsubSlow = registerSlowRequestObserver(applySlowDelta);
  }

  function dispose() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', handleWindowOnline);
      window.removeEventListener('offline', handleWindowOffline);
    }
    if (unsubSlow) {
      unsubSlow();
      unsubSlow = null;
    }
    initialized = false;
  }

  return {
    isOnline,
    slowRequestCount,
    isWeakNetwork,
    lastRecoveredAt,
    lastOfflineAt,
    setOnline,
    applySlowDelta,
    triggerRecoverySignal,
    init,
    dispose,
  };
});
