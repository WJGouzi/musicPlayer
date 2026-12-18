<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';
import iconTrophy from '@iconify/icons-tabler/trophy';
import iconDisc from '@iconify/icons-tabler/disc';
import iconRadio from '@iconify/icons-tabler/radio';
import iconUser from '@iconify/icons-tabler/user';
import { isDesktopRuntime } from '@/platform/runtime';
import { tauriHttpBridge } from '@/platform/tauriBridges';
import { isValidCoverUrl, markCoverUrlBroken, normalizeCoverUrl } from '@/services/playback/playlistCoverResolver';

const props = withDefaults(
  defineProps<{
    src?: string | null;
    alt?: string;
    size?: number;
    fallbackIcon?: 'music' | 'trophy' | 'disc' | 'radio' | 'user';
    imgClass?: string;
    eager?: boolean;
  }>(),
  {
    src: '',
    alt: '',
    size: 400,
    fallbackIcon: 'music',
    imgClass: 'w-full h-full object-cover',
    eager: false,
  },
);

const emit = defineEmits<{
  broken: [url: string];
}>();

const resolvedSrc = ref('');
const loaded = ref(false);
const failed = ref(false);
let proxyAttempted = false;

const iconComponent = computed(() => {
  switch (props.fallbackIcon) {
    case 'trophy':
      return iconTrophy;
    case 'disc':
      return iconDisc;
    case 'radio':
      return iconRadio;
    case 'user':
      return iconUser;
    default:
      return iconMusic;
  }
});

watch(
  () => props.src,
  (raw) => {
    proxyAttempted = false;
    loaded.value = false;
    const norm = normalizeCoverUrl(raw, props.size);
    if (norm && isValidCoverUrl(norm)) {
      resolvedSrc.value = norm;
      failed.value = false;
    } else {
      resolvedSrc.value = '';
      failed.value = true;
    }
  },
  { immediate: true },
);

async function onImgError() {
  const current = resolvedSrc.value;
  if (!current) {
    failed.value = true;
    return;
  }

  // Tier 2: Desktop Rust headerless proxy eliminates hotlink Referer 403/404 from music CDNs
  if (
    !proxyAttempted &&
    isDesktopRuntime() &&
    (current.startsWith('https://') || current.startsWith('http://'))
  ) {
    proxyAttempted = true;
    try {
      const dataUrl = await tauriHttpBridge.proxyImageDataUrl(current);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        resolvedSrc.value = dataUrl;
        failed.value = false;
        return;
      }
    } catch {
      // fall through to clean Apple Music gradient placeholder
    }
  }

  markCoverUrlBroken(current);
  failed.value = true;
  resolvedSrc.value = '';
  emit('broken', current);
}
</script>

<template>
  <div class="w-full h-full relative overflow-hidden dt-smart-img-surface">
    <img
      v-if="resolvedSrc && !failed"
      :src="resolvedSrc"
      alt=""
      aria-hidden="true"
      referrerpolicy="no-referrer"
      decoding="async"
      draggable="false"
      :loading="eager ? 'eager' : 'lazy'"
      class="block transition-opacity duration-150"
      :class="[imgClass, loaded ? 'opacity-100' : 'opacity-0']"
      @load="loaded = true"
      @error="onImgError"
    />

    <!-- Refined Apple Music Gradient Fallback (NEVER shows broken image icon or raw alt text!) -->
    <div
      v-if="failed || !resolvedSrc"
      class="w-full h-full flex items-center justify-center dt-cover-fallback"
      :aria-label="alt || undefined"
      data-smart-image-fallback
    >
      <Icon :icon="iconComponent" class="w-[34%] h-[34%] max-w-11 max-h-11 opacity-55" />
    </div>
  </div>
</template>

<style scoped>
.dt-smart-img-surface {
  background: var(--bg-subtle);
}

.dt-cover-fallback {
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--accent, #3456be) 14%, var(--bg-subtle)) 0%,
    var(--bg-subtle) 100%
  );
  color: var(--text-tertiary);
}
</style>
