<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

export interface SegmentedOption<T extends string = string> {
  id: T;
  label: string;
  dotStyle?: string;
}

const props = defineProps<{
  modelValue: string;
  options: readonly SegmentedOption[];
  compact?: boolean;
  fullWidth?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const trackRef = ref<HTMLElement | null>(null);
const itemRefs = ref<Record<string, HTMLButtonElement | null>>({});
const thumbLeft = ref(0);
const thumbWidth = ref(0);
const thumbReady = ref(false);

function setItemRef(id: string, el: unknown) {
  itemRefs.value[id] = el as HTMLButtonElement | null;
}

function measureThumb() {
  const track = trackRef.value;
  const activeEl = itemRefs.value[props.modelValue];
  if (!track || !activeEl) {
    thumbReady.value = false;
    return;
  }
  const offsetLeft = activeEl.offsetLeft;
  const width = activeEl.offsetWidth;
  if (width <= 0) return;
  thumbLeft.value = offsetLeft;
  thumbWidth.value = width;
  thumbReady.value = true;
}

let resizeObs: ResizeObserver | null = null;

watch(
  () => [props.modelValue, props.options.length] as const,
  () => {
    void nextTick(measureThumb);
  },
  { immediate: true },
);

onMounted(() => {
  void nextTick(measureThumb);
  if (typeof ResizeObserver !== 'undefined' && trackRef.value) {
    resizeObs = new ResizeObserver(() => measureThumb());
    resizeObs.observe(trackRef.value);
  }
});

onUnmounted(() => {
  resizeObs?.disconnect();
  resizeObs = null;
});
</script>

<template>
  <div
    ref="trackRef"
    class="dt-seg-group relative items-center p-1 rounded-full select-none"
    :class="fullWidth ? 'flex w-full' : 'inline-flex'"
    data-desktop-segmented-glider
  >
    <div
      v-if="thumbReady"
      class="dt-seg-active absolute top-1 bottom-1 left-0 rounded-full pointer-events-none"
      :style="{
        width: `${thumbWidth}px`,
        transform: `translate3d(${thumbLeft}px, 0, 0)`,
        transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1)',
      }"
    />
    <button
      v-for="opt in options"
      :key="opt.id"
      :ref="(el) => setItemRef(opt.id, el)"
      type="button"
      class="relative z-10 border-0 bg-transparent rounded-full font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
      :class="[
        fullWidth ? 'flex-1 min-w-0' : '',
        compact ? 'h-6.5 px-2.5 text-[11.5px]' : 'h-7 px-3.5 text-[12px]',
        modelValue === opt.id ? 'text-[var(--text-primary)] font-semibold' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
      ]"
      :data-segment-id="opt.id"
      @click="emit('update:modelValue', opt.id)"
    >
      <span
        v-if="opt.dotStyle"
        class="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/15"
        :style="opt.dotStyle"
      />
      <span>{{ opt.label }}</span>
    </button>
  </div>
</template>
