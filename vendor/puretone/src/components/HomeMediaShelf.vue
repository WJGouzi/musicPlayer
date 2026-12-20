<script setup lang="ts" generic="T">
import { computed, onDeactivated, ref, watch } from 'vue';
import { Icon, type IconifyIcon } from '@iconify/vue';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconLoader from '@iconify/icons-tabler/loader-2';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import { useI18n } from '@/i18n';
import { FAVORITES_PER_PAGE, favoritePages, favoritesSwipe } from '@/utils/homeFavorites';

const props = defineProps<{
  kind: 'favorites' | 'stations' | 'new-songs' | 'rankings' | 'playlists';
  title: string;
  items?: readonly T[];
  groups?: readonly (readonly T[])[];
  describe: (item: T, index: number) => {
    key: string;
    title: string;
    subtitle: string;
    coverUrl?: string;
    badge?: IconifyIcon;
    badgeColor?: string;
    art?: { icon: IconifyIcon; bg: string };
    current: boolean;
    playing: boolean;
    loading: boolean;
  };
}>();
const emit = defineEmits<{ open: []; play: [index: number, column: number] }>();
const { t } = useI18n();
const pages = computed(() => (props.groups ?? favoritePages(props.items ?? [])).map((group, column) =>
  group.map((item, row) => props.describe(item, column * FAVORITES_PER_PAGE + row)),
));
const page = ref(0);
const offset = ref(0);
let gesture: { id: number; x: number; y: number; horizontal: boolean } | null = null;
let suppressTap = false;

function resetGesture() {
  gesture = null;
  offset.value = 0;
}

onDeactivated(resetGesture);
watch([() => props.items?.[0], () => pages.value.length], ([first, count], [prev]) => {
  resetGesture();
  // Playing or pausing a row must not reset the page.
  page.value = first !== prev ? 0 : Math.min(page.value, Math.max(0, count - 1));
});

function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return;
  suppressTap = false;
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
}

function drag(event: PointerEvent) {
  if (!gesture || gesture.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.horizontal) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
    if (Math.abs(dx) < 1.3 * Math.abs(dy)) return resetGesture();
    gesture.horizontal = true;
    suppressTap = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  const atEdge = dx > 0 ? page.value === 0 : page.value === pages.value.length - 1;
  offset.value = atEdge ? dx * 0.22 : dx;
}

function finish(event: PointerEvent) {
  if (!gesture || gesture.id !== event.pointerId) return;
  const next = favoritesSwipe(page.value, pages.value.length, event.clientX - gesture.x, event.clientY - gesture.y);
  resetGesture();
  if (next !== page.value) suppressTap = true;
  if (next === 'more') emit('open');
  else page.value = next;
}

function ignoreSwipeClick(event: MouseEvent) {
  if (suppressTap && event.detail) {
    event.stopPropagation();
    event.preventDefault();
  }
}
</script>

<template>
  <section class="favorites mt-4 max-w-[1380px] mx-auto w-full">
    <div class="flex items-center justify-between gap-2 px-5 md:px-7 mb-1.5">
      <button class="flex items-center gap-2 min-w-0 am-tap" type="button" @click="emit('open')">
        <span class="text-[21px] tracking-tight font-bold text-[var(--text-primary)] truncate">{{ title }}</span>
      </button>
      <span class="flex items-center shrink-0 -mr-2.5">
        <slot name="actions" />
        <button
          type="button" class="inline-flex items-center justify-center w-11 h-11 shrink-0 am-accent-text am-tap"
          :aria-label="t('home.showMore') + ' · ' + title" :data-shelf-more="kind"
          :data-favorites-more="kind === 'favorites' ? '' : undefined"
          :data-stations-more="kind === 'stations' ? '' : undefined" @click="emit('open')"
        >
          <Icon :icon="iconChevronRight" class="w-6 h-6" />
        </button>
      </span>
    </div>

    <div
      v-if="pages.length" class="favorites-window" :class="{ 'has-pages': pages.length > 1 }"
      :data-favorites-window="kind === 'favorites' ? '' : undefined"
      :data-stations-window="kind === 'stations' ? '' : undefined" :data-page="page"
      :data-shelf-window="kind" @click.capture="ignoreSwipeClick"
      @pointerdown="begin" @pointermove="drag" @pointerup="finish" @pointercancel="resetGesture"
      @touchmove.passive="gesture?.horizontal && $event.stopPropagation()"
      @keydown.left.prevent="page = Math.max(0, page - 1)"
      @keydown.right.prevent="page + 1 < pages.length ? page++ : emit('open')"
    >
      <div
        class="favorites-track" :class="{ dragging: offset !== 0 }"
        :style="{ transform: `translate3d(calc(${-100 * page}% + ${offset}px),0,0)` }"
      >
        <div
          v-for="(group, column) in pages" :key="column" class="favorites-column"
          :aria-hidden="column !== page"
          :data-home-rank-card="kind === 'rankings' ? column : undefined"
        >
          <button
            v-for="(item, row) in group" :key="item.key" type="button"
            class="favorite-row" :class="{ current: item.current }"
            :tabindex="column === page ? 0 : -1"
            :data-station-item="kind === 'stations' ? item.key : undefined"
            :aria-busy="item.loading"
            :aria-label="`${item.loading ? t('common.loading') : item.playing ? t('common.pause') : t('common.play')} ${item.title} · ${item.subtitle}`"
            @click="!item.loading && emit('play', groups ? row : column * FAVORITES_PER_PAGE + row, column)"
          >
            <span class="favorite-art" :style="{background: item.art?.bg}">
              <Icon :icon="item.art?.icon || iconMusic" :class="{ 'text-white': item.art }" class="w-6 h-6" />
              <img v-if="item.coverUrl" :key="item.coverUrl" :src="item.coverUrl" alt="" loading="lazy"
                draggable="false" @error="($event.target as HTMLImageElement).hidden = true" />
            </span>
            <span class="flex-1 min-w-0">
              <span class="block truncate text-[16px] font-medium leading-snug">{{ item.title }}</span>
              <span class="mt-1 flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)] leading-tight">
                <Icon v-if="item.badge" :icon="item.badge" :style="{ color: item.badgeColor }" class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">{{ item.subtitle }}</span>
              </span>
            </span>
            <Icon
              :icon="item.loading ? iconLoader : item.playing ? iconPlayerPauseFilled : iconPlayerPlayFilled"
              class="favorite-play w-5 h-5 shrink-0"
              :class="{ 'animate-spin': item.loading }"
            />
          </button>
          <slot name="afterRows" :column="column" :active="column === page" :rows="group.length" />
        </div>
      </div>
    </div>

    <slot v-else name="empty" />
    <div v-if="pages.length > 1" class="flex justify-center mt-3 gap-1.5" aria-hidden="true">
      <span v-for="n in pages.length" :key="n" class="indicator" :class="{ active: n === page + 1 }" />
    </div>
  </section>
</template>

<style scoped>
.favorites { --side: 20px; --row-size: clamp(48px, min(14.5vw, 12vh - 46px), 60px); }
@media (min-width: 768px) {
  .favorites { --side: 28px; }
}
.favorites :deep(button) {
  border: 0;
  background: transparent;
  padding: 0;
  text-align: left;
  cursor: pointer;
}
.favorites-window {
  margin-left: var(--side);
  overflow: hidden;
  touch-action: pan-y pinch-zoom;
}
.favorites-track {
  display: flex;
  width: calc(100% - var(--side));
  transition: transform 260ms var(--spring-ease);
}
.favorites-track.dragging { transition: none; }
.favorites-column {
  flex: 0 0 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.has-pages .favorites-column { padding-right: 16px; }
.favorites-column[aria-hidden="true"] { pointer-events: none; }
.favorite-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--text-primary);
}
.favorite-row:active { opacity: 0.72; }
.favorite-art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: var(--row-size, 52px);
  height: var(--row-size, 52px);
  border-radius: 7px;
  background: var(--bg-subtle);
  color: var(--text-tertiary);
  overflow: hidden;
}
.favorite-art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.favorite-play { color: var(--text-secondary); margin-right: 4px; }
.current, .current .favorite-play { color: var(--accent); }
.indicator {
  width: 5px;
  height: 5px;
  border-radius: 5px;
  background: var(--text-tertiary);
  opacity: 0.45;
  transition: width 180ms ease;
}
.indicator.active { width: 14px; opacity: 1; background: var(--accent); }
.favorites :deep(.empty-favorites) {
  margin: 0 var(--side);
  width: calc(100% - 2 * var(--side));
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  padding: 14px;
  border-radius: 14px;
  font-size: 14px;
}
@media (prefers-reduced-motion: reduce) {
  .favorites-track, .indicator { transition: none; }
}
</style>
