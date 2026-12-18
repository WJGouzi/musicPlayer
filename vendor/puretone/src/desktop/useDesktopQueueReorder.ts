export interface PointerReorderParams {
  fromIndex: number;
  pointerY: number;
  containerTop: number;
  scrollTop: number;
  rowHeight: number;
  totalCount: number;
}

/**
 * Computes the target insertion index and visual divider slot for Pointer-Event
 * queue reordering (immune to Tauri/WebView2 OLE dragDrop suppression).
 */
export function computePointerReorderTarget(params: PointerReorderParams): {
  targetIndex: number;
  indicatorSlot: number;
} {
  const total = Math.max(0, Math.floor(params.totalCount));
  if (total <= 1) return { targetIndex: 0, indicatorSlot: 0 };
  const rowH = Math.max(1, params.rowHeight);
  const contentY = Math.max(0, params.pointerY - params.containerTop + params.scrollTop);
  const rawSlot = Math.round(contentY / rowH);
  const indicatorSlot = Math.max(0, Math.min(total, rawSlot));
  // Convert insertion slot [0..total] into final reorderQueueItem target index [0..total-1]
  let targetIndex = indicatorSlot > params.fromIndex ? indicatorSlot - 1 : indicatorSlot;
  targetIndex = Math.max(0, Math.min(total - 1, targetIndex));
  return { targetIndex, indicatorSlot };
}
