import { ref, watch, type Ref } from 'vue';

const MAX_CACHE_ENTRIES = 120;
const decodedUrlCache = new Set<string>();

export function rememberDecodedUrl(url: string): void {
  const clean = url.trim();
  if (!clean) return;
  if (decodedUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = decodedUrlCache.values().next().value;
    if (oldest) decodedUrlCache.delete(oldest);
  }
  decodedUrlCache.add(clean);
}

export function isCoverUrlDecoded(url: string): boolean {
  return Boolean(url && decodedUrlCache.has(url.trim()));
}

export function clearDecodedCoverCache(): void {
  decodedUrlCache.clear();
}

export function preloadAndDecodeImage(url: string, timeoutMs = 2500): Promise<boolean> {
  const clean = url.trim();
  if (!clean) return Promise.resolve(false);
  if (decodedUrlCache.has(clean)) return Promise.resolve(true);
  if (typeof Image === 'undefined') {
    rememberDecodedUrl(clean);
    return Promise.resolve(true);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) rememberDecodedUrl(clean);
      resolve(ok);
    };

    const timer = setTimeout(() => finish(true), timeoutMs);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => finish(true),
          () => finish(true),
        );
      } else {
        finish(true);
      }
    };
    img.onerror = () => finish(false);
    img.src = clean;
  });
}

/**
 * Cover URL composable that ALWAYS reflects the current track: the moment the source URL changes
 * the visible artwork swaps in the same tick, so the cover can never keep showing the previous
 * song while the title has already advanced (音画同步). The bitmap is still pre-decoded in the
 * background purely to warm the shared cache, keeping later frame-1 swaps crisp.
 */
export function useDecodedCover(sourceUrl: () => string): { displayedCoverUrl: Ref<string> } {
  const initial = sourceUrl().trim();
  const displayedCoverUrl = ref(initial);
  if (initial) rememberDecodedUrl(initial);

  watch(
    sourceUrl,
    (nextRaw) => {
      const next = (nextRaw || '').trim();

      if (!next) {
        displayedCoverUrl.value = '';
        return;
      }

      if (next === displayedCoverUrl.value) return;

      // [音画同步] 立刻切到新封面，绝不保留上一首封面；后台预解码只用于写入缓存。
      displayedCoverUrl.value = next;
      if (!decodedUrlCache.has(next)) void preloadAndDecodeImage(next);
    },
    { flush: 'sync' },
  );

  return { displayedCoverUrl };
}
