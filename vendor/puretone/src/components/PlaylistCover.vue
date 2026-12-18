<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';
import { isDesktopRuntime } from '@/platform/runtime';
import { tauriHttpBridge } from '@/platform/tauriBridges';
import {
  evictBrokenPlaylistCover,
  getResolvedPlaylistCovers,
  isValidCoverUrl,
  normalizeCoverUrl,
} from '@/services/playback/playlistCoverResolver';

const props = defineProps<{
  playlistKey: string;
  coverUrl?: string;
  fallbackCovers?: string[];
  alt?: string;
}>();

const brokenSet = reactive(new Set<string>());
const proxiedMap = reactive<Record<string, string>>({});
const proxyTried = new Set<string>();

watch(
  () => [props.playlistKey, props.coverUrl],
  () => {
    brokenSet.clear();
  },
);

const rawCandidates = computed<string[]>(() => {
  const fromResolver = getResolvedPlaylistCovers(props.playlistKey, props.coverUrl);
  const base =
    fromResolver.length > 0
      ? fromResolver
      : Array.isArray(props.fallbackCovers) && props.fallbackCovers.length > 0
        ? props.fallbackCovers.map((u) => normalizeCoverUrl(u)).filter(isValidCoverUrl).slice(0, 4)
        : [];
  return base.filter((u) => !brokenSet.has(u));
});

const displayCovers = computed<Array<{ original: string; src: string }>>(() =>
  rawCandidates.value.map((orig) => ({
    original: orig,
    src: proxiedMap[orig] || orig,
  })),
);

async function onTileError(originalUrl: string) {
  if (
    isDesktopRuntime() &&
    !proxyTried.has(originalUrl) &&
    (originalUrl.startsWith('https://') || originalUrl.startsWith('http://'))
  ) {
    proxyTried.add(originalUrl);
    try {
      const dataUrl = await tauriHttpBridge.proxyImageDataUrl(originalUrl);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        proxiedMap[originalUrl] = dataUrl;
        return;
      }
    } catch {
      // fall through to eviction + clean degradation
    }
  }

  brokenSet.add(originalUrl);
  evictBrokenPlaylistCover(props.playlistKey, originalUrl);
}
</script>

<template>
  <div class="w-full h-full relative overflow-hidden bg-[var(--bg-subtle)]">
    <!-- Apple Music 2x2 Collage when >= 4 healthy distinct covers exist -->
    <div v-if="displayCovers.length >= 4" class="w-full h-full grid grid-cols-2 grid-rows-2">
      <img
        v-for="(item, idx) in displayCovers.slice(0, 4)"
        :key="`${item.original}-${idx}`"
        :src="item.src"
        alt=""
        aria-hidden="true"
        referrerpolicy="no-referrer"
        decoding="async"
        draggable="false"
        loading="lazy"
        class="w-full h-full object-cover block"
        @error="onTileError(item.original)"
      />
    </div>

    <!-- Single crisp HD cover (also cleanly degrades here if a 2x2 tile failed) -->
    <img
      v-else-if="displayCovers.length > 0"
      :src="displayCovers[0].src"
      alt=""
      aria-hidden="true"
      referrerpolicy="no-referrer"
      decoding="async"
      draggable="false"
      loading="lazy"
      class="w-full h-full object-cover block"
      @error="displayCovers[0] && onTileError(displayCovers[0].original)"
    />

    <!-- Elegant Apple Music tinted placeholder (NEVER exposes broken img icon or raw alt text!) -->
    <div
      v-else
      class="w-full h-full flex items-center justify-center text-[var(--text-tertiary)] pl-cover-fallback"
      :aria-label="alt || undefined"
      data-playlist-cover-fallback
    >
      <Icon :icon="iconMusic" class="w-1/3 h-1/3 max-w-12 max-h-12 opacity-60" />
    </div>
  </div>
</template>

<style scoped>
.pl-cover-fallback {
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--accent, #3456be) 15%, var(--bg-subtle)) 0%,
    var(--bg-subtle) 100%
  );
}
</style>
