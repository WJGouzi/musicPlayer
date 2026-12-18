import { onMounted, onUnmounted } from 'vue';

export const OVERLAY_SCROLLBAR_HIDE_MS = 850;
export const OVERLAY_SCROLLBAR_ATTR = 'data-dt-scrolling';

function isVerticallyScrollable(el: HTMLElement | null): boolean {
  if (!el || el.classList.contains('dt-no-scrollbar')) return false;
  if (el.scrollHeight <= el.clientHeight + 4 || el.clientHeight < 36) return false;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return true;
  const ov = window.getComputedStyle(el).overflowY;
  return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
}

function findScrollableAncestor(start: EventTarget | null): HTMLElement | null {
  let cur = start instanceof HTMLElement ? start : null;
  while (cur) {
    if (isVerticallyScrollable(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

/**
 * True zero-gutter macOS floating GPU overlay scrollbar controller for Desktop WebView2/Chromium:
 * - Native scrollbars are hidden (`width: 0; scrollbar-width: none`) -> ZERO white right-edge strip!
 * - Renders a single lightweight fixed-position floating thumb pill anchored 3px inside the
 *   active scroll container's right edge while scrolling or hovering near its right edge.
 * - Supports smooth pointer-capture dragging and auto-fades out cleanly after `hideDelayMs`.
 */
export function createOverlayScrollbarController(
  targetDoc: Document | null = typeof document !== 'undefined' ? document : null,
  hideDelayMs = OVERLAY_SCROLLBAR_HIDE_MS,
) {
  const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  const activeEls = new Set<HTMLElement>();

  let railEl: HTMLDivElement | null = null;
  let thumbEl: HTMLDivElement | null = null;
  let currentHost: HTMLElement | null = null;
  let hidePillTimer: ReturnType<typeof setTimeout> | null = null;
  let isDragging = false;
  let isHoveringThumb = false;
  let dragStartY = 0;
  let dragStartScrollTop = 0;
  let dragTrackSpan = 1;
  let dragMaxScroll = 1;
  let rafSync = 0;

  const clearPillHideTimer = () => {
    if (hidePillTimer !== null) {
      clearTimeout(hidePillTimer);
      hidePillTimer = null;
    }
  };

  const hideFloatingPill = () => {
    clearPillHideTimer();
    if (railEl) {
      railEl.classList.remove('is-visible', 'is-dragging');
    }
    if (!isDragging) {
      currentHost = null;
    }
  };

  const schedulePillHide = () => {
    clearPillHideTimer();
    if (isDragging || isHoveringThumb) return;
    hidePillTimer = setTimeout(() => {
      hidePillTimer = null;
      if (!isDragging && !isHoveringThumb) {
        hideFloatingPill();
      }
    }, hideDelayMs);
  };

  const syncFloatingPill = (el: HTMLElement) => {
    if (!railEl || !thumbEl || !targetDoc) return;
    if (!el.isConnected || el.scrollHeight <= el.clientHeight + 4 || el.clientHeight < 36) {
      hideFloatingPill();
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 36) {
      hideFloatingPill();
      return;
    }
    const pad = 6;
    const trackTop = rect.top + pad;
    const trackHeight = Math.max(24, rect.height - pad * 2);
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = el.clientHeight / el.scrollHeight;
    const thumbHeight = Math.max(28, Math.min(trackHeight, Math.round(trackHeight * ratio)));
    const scrollFrac = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    const thumbTop = Math.round(scrollFrac * (trackHeight - thumbHeight));

    railEl.style.left = `${Math.round(rect.right - 11)}px`;
    railEl.style.top = `${Math.round(trackTop)}px`;
    railEl.style.height = `${Math.round(trackHeight)}px`;
    thumbEl.style.height = `${thumbHeight}px`;
    thumbEl.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
    railEl.classList.add('is-visible');
    currentHost = el;
  };

  const scheduleSync = (el: HTMLElement) => {
    if (typeof requestAnimationFrame !== 'function') {
      syncFloatingPill(el);
      return;
    }
    if (rafSync) cancelAnimationFrame(rafSync);
    rafSync = requestAnimationFrame(() => {
      rafSync = 0;
      syncFloatingPill(el);
    });
  };

  const markScrolling = (el: HTMLElement) => {
    const prev = timers.get(el);
    if (prev !== undefined) clearTimeout(prev);
    if (el.getAttribute(OVERLAY_SCROLLBAR_ATTR) !== 'true') {
      el.setAttribute(OVERLAY_SCROLLBAR_ATTR, 'true');
    }
    activeEls.add(el);
    const tid = setTimeout(() => {
      timers.delete(el);
      activeEls.delete(el);
      el.removeAttribute(OVERLAY_SCROLLBAR_ATTR);
    }, hideDelayMs);
    timers.set(el, tid);

    if (el.scrollHeight > el.clientHeight + 4 && !el.classList.contains('dt-no-scrollbar')) {
      scheduleSync(el);
      schedulePillHide();
    }
  };

  const onScroll = (e: Event) => {
    const t = e.target;
    if (t instanceof HTMLElement) {
      markScrolling(t);
    } else if (t === targetDoc && targetDoc?.documentElement) {
      markScrolling(targetDoc.documentElement);
    }
  };

  const onPointerMoveDoc = (e: PointerEvent) => {
    if (isDragging || !railEl) return;
    const host = findScrollableAncestor(e.target);
    if (!host) return;
    const rect = host.getBoundingClientRect();
    // Gently reveal overlay pill when pointer hovers within 16px of container's right edge
    if (rect.right - e.clientX >= 0 && rect.right - e.clientX <= 16) {
      scheduleSync(host);
      schedulePillHide();
    }
  };

  const onThumbPointerDown = (e: PointerEvent) => {
    if (!currentHost || !railEl || !thumbEl) return;
    e.preventDefault();
    e.stopPropagation();
    isDragging = true;
    clearPillHideTimer();
    railEl.classList.add('is-dragging');
    dragStartY = e.clientY;
    dragStartScrollTop = currentHost.scrollTop;
    const railRect = railEl.getBoundingClientRect();
    const thumbRect = thumbEl.getBoundingClientRect();
    dragTrackSpan = Math.max(1, railRect.height - thumbRect.height);
    dragMaxScroll = Math.max(1, currentHost.scrollHeight - currentHost.clientHeight);
    try {
      thumbEl.setPointerCapture(e.pointerId);
    } catch {
      // non-fatal
    }
  };

  const onThumbPointerMove = (e: PointerEvent) => {
    if (!isDragging || !currentHost) return;
    const dy = e.clientY - dragStartY;
    const nextTop = Math.max(0, Math.min(dragMaxScroll, dragStartScrollTop + (dy / dragTrackSpan) * dragMaxScroll));
    currentHost.scrollTop = nextTop;
    syncFloatingPill(currentHost);
  };

  const onThumbPointerUp = (e: PointerEvent) => {
    if (!isDragging) return;
    isDragging = false;
    railEl?.classList.remove('is-dragging');
    try {
      if (thumbEl?.hasPointerCapture?.(e.pointerId)) {
        thumbEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    schedulePillHide();
  };

  const onThumbEnter = () => {
    isHoveringThumb = true;
    clearPillHideTimer();
  };

  const onThumbLeave = () => {
    isHoveringThumb = false;
    schedulePillHide();
  };

  const mount = () => {
    if (!targetDoc) return;
    targetDoc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    if (typeof targetDoc.createElement === 'function' && targetDoc.body) {
      railEl = targetDoc.createElement('div');
      railEl.className = 'dt-floating-scrollbar';
      railEl.setAttribute('aria-hidden', 'true');
      railEl.setAttribute('data-dt-floating-scrollbar', '');

      thumbEl = targetDoc.createElement('div');
      thumbEl.className = 'dt-floating-scrollbar-thumb';
      thumbEl.addEventListener('pointerdown', onThumbPointerDown);
      thumbEl.addEventListener('pointermove', onThumbPointerMove);
      thumbEl.addEventListener('pointerup', onThumbPointerUp);
      thumbEl.addEventListener('pointercancel', onThumbPointerUp);
      thumbEl.addEventListener('mouseenter', onThumbEnter);
      thumbEl.addEventListener('mouseleave', onThumbLeave);

      railEl.appendChild(thumbEl);
      targetDoc.body.appendChild(railEl);
      targetDoc.addEventListener('pointermove', onPointerMoveDoc, { passive: true });
    }
  };

  const unmount = () => {
    targetDoc?.removeEventListener('scroll', onScroll, true);
    targetDoc?.removeEventListener('pointermove', onPointerMoveDoc);
    if (rafSync && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafSync);
      rafSync = 0;
    }
    clearPillHideTimer();
    if (thumbEl) {
      thumbEl.removeEventListener('pointerdown', onThumbPointerDown);
      thumbEl.removeEventListener('pointermove', onThumbPointerMove);
      thumbEl.removeEventListener('pointerup', onThumbPointerUp);
      thumbEl.removeEventListener('pointercancel', onThumbPointerUp);
      thumbEl.removeEventListener('mouseenter', onThumbEnter);
      thumbEl.removeEventListener('mouseleave', onThumbLeave);
    }
    railEl?.remove();
    railEl = null;
    thumbEl = null;
    currentHost = null;
    for (const el of activeEls) {
      const tid = timers.get(el);
      if (tid !== undefined) clearTimeout(tid);
      timers.delete(el);
      el.removeAttribute(OVERLAY_SCROLLBAR_ATTR);
    }
    activeEls.clear();
  };

  return { mount, unmount, markScrolling };
}

export function useDesktopOverlayScrollbars(hideDelayMs = OVERLAY_SCROLLBAR_HIDE_MS) {
  const controller = createOverlayScrollbarController(
    typeof document !== 'undefined' ? document : null,
    hideDelayMs,
  );
  onMounted(() => controller.mount());
  onUnmounted(() => controller.unmount());
  return controller;
}
