import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue';

export interface VirtualSliceRange {
  startIndex: number;
  endIndex: number;
  offsetY: number;
  totalHeight: number;
}

/**
 * Pure deterministic window-slice calculator for fixed-height virtualized tables and queues.
 * Keeps DOM count constant (~22-32 rows) even across 20,000+ track playlists.
 */
export function computeVirtualSlice(params: {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  itemHeight: number;
  overscan?: number;
  headerOffset?: number;
}): VirtualSliceRange {
  const total = Math.max(0, Math.floor(params.totalCount));
  const rowH = Math.max(1, params.itemHeight);
  const overscan = Math.max(0, params.overscan ?? 8);
  const totalHeight = total * rowH;

  if (total === 0) {
    return { startIndex: 0, endIndex: 0, offsetY: 0, totalHeight: 0 };
  }

  const vp = Math.max(rowH, params.viewportHeight || 720);
  const relativeScroll = Math.max(0, params.scrollTop - (params.headerOffset ?? 0));
  const rawStart = Math.floor(relativeScroll / rowH);
  const visibleCount = Math.ceil(vp / rowH);
  const startIndex = Math.max(0, rawStart - overscan);
  const endIndex = Math.min(total, rawStart + visibleCount + overscan);

  return {
    startIndex,
    endIndex,
    offsetY: startIndex * rowH,
    totalHeight,
  };
}

/**
 * Binds to any scrolling container (direct or nearest `.dt-scroll` ancestor) and slices
 * an arbitrarily large reactive array into only the visible rows + overscan buffer.
 */
export function useDesktopVirtualList<T>(options: {
  items: Ref<readonly T[]> | (() => readonly T[]);
  itemHeight: number;
  overscan?: number;
  containerRef: Ref<HTMLElement | null>;
  anchorRef?: Ref<HTMLElement | null>;
}) {
  const scrollTop = ref(0);
  const viewportHeight = ref(760);
  const headerOffset = ref(0);

  let boundScrollEl: HTMLElement | null = null;
  let resizeObs: ResizeObserver | null = null;
  let rafPending = false;

  const list = computed(() => (typeof options.items === 'function' ? options.items() : options.items.value));

  function resolveScrollEl(): HTMLElement | null {
    const direct = options.containerRef.value;
    if (direct) return direct;
    const anchor = options.anchorRef?.value;
    if (!anchor) return null;
    return (anchor.closest('.dt-scroll, .am-scroll') as HTMLElement | null) || anchor.parentElement;
  }

  function measureHeaderOffset() {
    const scroller = boundScrollEl;
    const anchor = options.anchorRef?.value;
    if (!scroller || !anchor || scroller === anchor) {
      headerOffset.value = 0;
      return;
    }
    const sRect = scroller.getBoundingClientRect();
    const aRect = anchor.getBoundingClientRect();
    headerOffset.value = Math.max(0, Math.round(aRect.top - sRect.top + scroller.scrollTop));
  }

  function syncMetrics() {
    const scroller = boundScrollEl;
    if (!scroller) return;
    scrollTop.value = scroller.scrollTop;
    viewportHeight.value = scroller.clientHeight || 760;
    measureHeaderOffset();
  }

  function onScroll() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      if (!boundScrollEl) return;
      scrollTop.value = boundScrollEl.scrollTop;
      viewportHeight.value = boundScrollEl.clientHeight || viewportHeight.value;
    });
  }

  function attach() {
    detach();
    const el = resolveScrollEl();
    if (!el) return;
    boundScrollEl = el;
    el.addEventListener('scroll', onScroll, { passive: true });
    syncMetrics();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => syncMetrics());
      resizeObs.observe(el);
      if (options.anchorRef?.value && options.anchorRef.value !== el) {
        resizeObs.observe(options.anchorRef.value);
      }
    }
  }

  function detach() {
    if (boundScrollEl) {
      boundScrollEl.removeEventListener('scroll', onScroll);
      boundScrollEl = null;
    }
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
  }

  const slice = computed(() =>
    computeVirtualSlice({
      totalCount: list.value.length,
      scrollTop: scrollTop.value,
      viewportHeight: viewportHeight.value,
      itemHeight: options.itemHeight,
      overscan: options.overscan ?? 10,
      headerOffset: headerOffset.value,
    }),
  );

  const visibleEntries = computed(() => {
    const arr = list.value;
    const { startIndex, endIndex } = slice.value;
    const out: Array<{ item: T; index: number }> = [];
    for (let i = startIndex; i < endIndex; i += 1) {
      out.push({ item: arr[i], index: i });
    }
    return out;
  });

  function scrollToIndex(index: number, align: 'center' | 'start' | 'nearest' = 'center', smooth = true) {
    const scroller = boundScrollEl || resolveScrollEl();
    if (!scroller) return;
    const clamped = Math.max(0, Math.min(list.value.length - 1, index));
    if (clamped < 0) return;
    measureHeaderOffset();
    const rowTop = headerOffset.value + clamped * options.itemHeight;
    const vpH = scroller.clientHeight || viewportHeight.value || 720;

    let targetTop = rowTop;
    if (align === 'center') {
      targetTop = Math.max(0, rowTop - (vpH - options.itemHeight) * 0.44);
    } else if (align === 'nearest') {
      const curTop = scroller.scrollTop;
      const curBottom = curTop + vpH - 110;
      if (rowTop >= curTop && rowTop + options.itemHeight <= curBottom) {
        return;
      }
      targetTop = rowTop < curTop ? Math.max(0, rowTop - 52) : Math.max(0, rowTop - vpH + options.itemHeight + 120);
    }

    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'auto' });
    } else {
      scroller.scrollTop = targetTop;
    }
    scrollTop.value = targetTop;
  }

  watch(
    () => [options.containerRef.value, options.anchorRef?.value],
    () => attach(),
  );

  onMounted(() => attach());
  onUnmounted(() => detach());

  return {
    slice,
    visibleEntries,
    totalHeight: computed(() => slice.value.totalHeight),
    offsetY: computed(() => slice.value.offsetY),
    scrollToIndex,
    syncMetrics,
  };
}
