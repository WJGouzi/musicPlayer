<script setup lang="ts">
import { Icon } from '@iconify/vue';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import PlaylistCover from '@/components/PlaylistCover.vue';
import DesktopSmartImage from './DesktopSmartImage.vue';

withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    coverUrl?: string;
    playlistKey?: string;
    fallbackCovers?: string[];
    badge?: string;
    circle?: boolean;
    showPlay?: boolean;
    fallbackIcon?: 'music' | 'disc' | 'trophy' | 'user';
  }>(),
  {
    subtitle: '',
    coverUrl: '',
    playlistKey: '',
    fallbackCovers: undefined,
    badge: '',
    circle: false,
    showPlay: true,
    fallbackIcon: 'music',
  },
);

const emit = defineEmits<{
  open: [];
  play: [];
}>();
</script>

<template>
  <div
    class="group min-w-0 flex flex-col cursor-pointer select-none"
    role="button"
    tabindex="0"
    data-desktop-cover-card
    @click="emit('open')"
    @keydown.enter.prevent="emit('open')"
  >
    <div
      class="relative aspect-square w-full overflow-hidden bg-[var(--bg-subtle)] shadow-[0_6px_18px_rgba(15,23,42,0.085)] dark:shadow-[0_8px_22px_rgba(0,0,0,0.40)] group-hover:shadow-[0_12px_28px_rgba(15,23,42,0.16)] dark:group-hover:shadow-[0_14px_30px_rgba(0,0,0,0.56)] transition-shadow duration-150"
      :class="circle ? 'rounded-full' : 'rounded-[11px]'"
    >
      <PlaylistCover
        v-if="playlistKey && !circle"
        :playlist-key="playlistKey"
        :cover-url="coverUrl"
        :fallback-covers="fallbackCovers"
        :alt="title"
        class="w-full h-full transition-transform duration-200 ease-out group-hover:scale-[1.02]"
      />
      <DesktopSmartImage
        v-else
        :src="coverUrl"
        :alt="title"
        :fallback-icon="fallbackIcon"
        img-class="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.02]"
      />

      <!-- Subtle top-left badge -->
      <span
        v-if="badge && !circle"
        class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold text-white bg-black/55 max-w-[calc(100%-16px)] truncate"
      >
        {{ badge }}
      </span>

      <!-- Hairline inner optical rim -->
      <div
        v-if="!circle"
        class="pointer-events-none absolute inset-0 rounded-[11px] ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.09]"
      />

      <!-- Apple Music subtle hover scrim + frosted glass circular play button -->
      <div
        v-if="showPlay && !circle"
        class="absolute inset-0 bg-gradient-to-t from-black/38 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-120 pointer-events-none"
      />
      <button
        v-if="showPlay && !circle"
        type="button"
        class="absolute right-2.5 bottom-2.5 w-9 h-9 rounded-full border border-white/25 bg-black/38 text-white hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] hover:border-transparent backdrop-blur-md active:scale-95 shadow-[0_6px_16px_rgba(0,0,0,0.32)] flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-120 cursor-pointer"
        aria-label="立即播放"
        @click.stop="emit('play')"
      >
        <Icon :icon="iconPlayerPlayFilled" class="w-4 h-4 translate-x-[0.5px]" />
      </button>
    </div>

    <div
      class="mt-2 min-w-0"
      :class="circle ? 'text-center px-1' : 'px-0.5'"
    >
      <div
        class="text-[13px] font-semibold text-[var(--text-primary)] truncate leading-snug group-hover:am-accent-text transition-colors duration-120"
      >
        {{ title }}
      </div>
      <div
        v-if="subtitle"
        class="text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5 leading-snug"
      >
        {{ subtitle }}
      </div>
    </div>
  </div>
</template>
