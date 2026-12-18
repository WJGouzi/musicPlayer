<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconGrip from '@iconify/icons-tabler/grip-horizontal';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { useStationsStore } from '@/stores/stations';
import { stationVisualFor } from '@/utils/stationVisual';

const radio = useStationsStore();
const router = useRouter();
const { t } = useI18n();
const list = ref<HTMLElement>();
const drag = ref<{ id: number; from: number; to: number; offset: number; height: number }>();
let startY = 0;
let pointerY = 0;
let frame = 0;

function updatePosition() {
  const el = list.value;
  const d = drag.value;
  if (!el || !d) return;
  const end = radio.stations.length - 1 - d.from;
  d.offset = Math.max(-d.from * d.height, Math.min(end * d.height, pointerY + el.scrollTop - startY));
  d.to = d.from + Math.round(d.offset / d.height);
}

function scrollAtEdge() {
  const el = list.value;
  if (!drag.value || !el) return;
  const { top, bottom } = el.getBoundingClientRect();
  const speed = Math.max(0, pointerY - bottom + 48) - Math.max(0, top + 48 - pointerY);
  if (speed) {
    el.scrollTop += Math.max(-12, Math.min(12, speed / 4));
    updatePosition();
  }
  frame = requestAnimationFrame(scrollAtEdge);
}

function begin(e: PointerEvent, from: number) {
  if (!e.isPrimary || e.button !== 0 || !list.value || drag.value) return;
  const handle = e.currentTarget as HTMLButtonElement;
  handle.setPointerCapture(e.pointerId);
  const height = handle.parentElement!.getBoundingClientRect().height;
  pointerY = e.clientY;
  startY = pointerY + list.value.scrollTop;
  drag.value = { id: e.pointerId, from, to: from, offset: 0, height };
  echoSystem.haptic('selection');
}

function move(e: PointerEvent) {
  if (e.pointerId !== drag.value?.id) return;
  pointerY = e.clientY;
  updatePosition();
  if (!frame && Math.abs(drag.value.offset) > 3) frame = requestAnimationFrame(scrollAtEdge);
}

function cancel() {
  cancelAnimationFrame(frame);
  frame = 0;
  drag.value = undefined;
}

function drop(e: PointerEvent) {
  if (e.pointerId !== drag.value?.id) return;
  move(e);
  const { from, to } = drag.value;
  cancel();
  void radio.move(from, to);
}

// Keep the captured handle in its original DOM position until the pointer is released.
function shift(index: number) {
  const d = drag.value;
  if (!d) return;
  if (index === d.from) return d.offset;
  if (index > d.from && index <= d.to) return -d.height;
  if (index < d.from && index >= d.to) return d.height;
  return 0;
}

watch(() => radio.stations, cancel);
onMounted(() => {
  void radio.load();
  document.addEventListener('visibilitychange', cancel);
});
onBeforeUnmount(() => {
  cancel();
  document.removeEventListener('visibilitychange', cancel);
});
</script>

<template>
  <div class="h-full flex flex-col bg-[var(--bg-canvas)] pt-[var(--safe-top)]" data-station-order>
    <header class="flex items-center justify-between px-5 h-14 shrink-0">
      <h1 class="m-0 text-[21px] font-bold text-[var(--text-primary)]">{{ t('home.stations') }}</h1>
      <button type="button" class="am-accent-text am-tap bg-transparent border-0 font-semibold text-[16px] h-11"
        data-order-done @click="router.back()">{{ t('common.done') }}</button>
    </header>
    <p class="px-5 mt-0 mb-2 text-[13px] text-[var(--text-secondary)]">{{ t('home.stationOrderHint') }}</p>
    <div ref="list" class="am-scroll flex-1 min-h-0 px-3 overscroll-contain" :class="{ sorting: drag }">
      <button v-if="!radio.stations.length && !radio.loading" type="button"
        class="am-accent-text am-tap bg-transparent border-0 p-4" @click="radio.load()">{{ t('common.retry') }}</button>
      <div v-for="(st, index) in radio.stations" :key="st.fmid"
        class="order-row flex items-center gap-3 rounded-xl px-2"
        :class="{ lifted: drag?.from === index }" :data-order-id="st.fmid"
        :style="drag ? { transform: `translateY(${shift(index)}px)` } : undefined"
      >
        <span class="text-[13px] tabular-nums text-center w-6 text-[var(--text-secondary)]">{{ index + 1 }}</span>
        <span class="relative grid place-items-center w-11 h-11 shrink-0 rounded-lg overflow-hidden"
          :style="{background: stationVisualFor(st.category, index).bg}">
          <Icon :icon="stationVisualFor(st.category, index).icon" class="text-white w-5 h-5" />
          <img v-if="st.coverUrl" :src="st.coverUrl" loading="lazy" class="absolute inset-0 w-full h-full object-cover"
            draggable="false" alt="" @error="($event.target as HTMLImageElement).hidden = true" />
        </span>
        <span class="flex-1 min-w-0">
          <span class="block truncate text-[15px] font-medium text-[var(--text-primary)]">{{ st.name }}</span>
          <span class="block truncate text-[12px] text-[var(--text-secondary)]">{{ st.category }}</span>
        </span>
        <button type="button" class="handle grid place-items-center w-12 h-14 text-[var(--text-secondary)]"
          :aria-label="`${t('home.sortStations')} ${st.name}`" data-order-handle
          @pointerdown.prevent="begin($event, index)" @pointermove="move" @pointerup="drop"
          @lostpointercapture="cancel" @pointercancel="cancel" @contextmenu.prevent
          @keydown.up.prevent="radio.move(index, index - 1)" @keydown.down.prevent="radio.move(index, index + 1)"
        >
          <Icon :icon="iconGrip" class="w-6 h-6" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.order-row { height: 66px; user-select: none; }
.handle { touch-action: none; cursor: grab; background: transparent; border: 0; }
.sorting .order-row:not(.lifted) { transition: transform 160ms ease; }
.lifted {
  position: relative;
  z-index: 1;
  background: var(--bg-card);
  box-shadow: 0 5px 16px rgb(0 0 0 / 14%);
}
.lifted .handle { color: var(--accent); cursor: grabbing; }
</style>
