<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconRefresh from '@iconify/icons-tabler/refresh';

const props = withDefaults(
  defineProps<{
    /** 下拉超过阈值后触发的刷新逻辑，支持返回 Promise 以展示加载态。 */
    onRefresh: () => unknown | Promise<unknown>;
    /** 附加到内部滚动容器的类名（例如底部内边距）。 */
    contentClass?: string;
    /** 触发刷新的下拉距离阈值（px）。 */
    threshold?: number;
    /** 下拉时的最大位移（px）。 */
    maxPull?: number;
    /** 刷新指示器显示区域高度（px）。 */
    headHeight?: number;
    /** 是否禁用下拉刷新。 */
    disabled?: boolean;
  }>(),
  {
    contentClass: '',
    threshold: 64,
    maxPull: 96,
    headHeight: 56,
    disabled: false,
  },
);

const emit = defineEmits<{ (e: 'scroll', ev: Event): void }>();

const scrollRef = ref<HTMLElement | null>(null);
defineExpose({ scrollRef });
const pullPx = ref(0);
const refreshing = ref(false);
const settling = ref(false);
let startY = 0;
let tracking = false;

const scrollStyle = computed(() => ({
  transform: `translateY(${pullPx.value}px)`,
  transition: settling.value ? 'transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1)' : 'none',
}));

const headOpacity = computed(() => {
  const base = Math.min(1, pullPx.value / props.threshold);
  return refreshing.value ? Math.max(base, 0.6) : base;
});

function onScroll(e: Event) {
  emit('scroll', e);
}

function onTouchStart(e: TouchEvent) {
  if (props.disabled || refreshing.value) return;
  const el = scrollRef.value;
  if (!el) return;
  tracking = el.scrollTop <= 0;
  startY = e.touches[0]?.clientY ?? 0;
}

function onTouchMove(e: TouchEvent) {
  if (!tracking || refreshing.value || props.disabled) return;
  const el = scrollRef.value;
  if (!el) return;
  const y = e.touches[0]?.clientY ?? 0;
  const delta = y - startY;
  if (delta <= 0 || el.scrollTop > 0) {
    if (pullPx.value !== 0) {
      settling.value = false;
      pullPx.value = 0;
    }
    return;
  }
  settling.value = false;
  // 阻尼系数 0.5，下拉手感更接近原生。
  pullPx.value = Math.min(props.maxPull, delta * 0.5);
}

async function onTouchEnd() {
  if (!tracking) return;
  tracking = false;
  settling.value = true;
  if (pullPx.value >= props.threshold) {
    refreshing.value = true;
    pullPx.value = props.headHeight;
    try {
      await props.onRefresh();
    } finally {
      refreshing.value = false;
      pullPx.value = 0;
    }
  } else {
    pullPx.value = 0;
  }
}

onMounted(() => {
  const el = scrollRef.value;
  if (!el) return;
  el.addEventListener('touchstart', onTouchStart, { passive: true });
  el.addEventListener('touchmove', onTouchMove, { passive: true });
  el.addEventListener('touchend', onTouchEnd, { passive: true });
  el.addEventListener('touchcancel', onTouchEnd, { passive: true });
});

onBeforeUnmount(() => {
  const el = scrollRef.value;
  if (!el) return;
  el.removeEventListener('touchstart', onTouchStart);
  el.removeEventListener('touchmove', onTouchMove);
  el.removeEventListener('touchend', onTouchEnd);
  el.removeEventListener('touchcancel', onTouchEnd);
});
</script>

<template>
  <div class="ptr-root">
    <div class="ptr-head" :style="{ height: `${headHeight}px` }" aria-hidden="true">
      <span class="ptr-spinner" :class="{ 'is-spinning': refreshing }" :style="{ opacity: headOpacity }">
        <Icon :icon="iconRefresh" class="w-5 h-5" />
      </span>
    </div>
    <div
      ref="scrollRef"
      class="ptr-scroll am-scroll"
      :class="contentClass"
      :style="scrollStyle"
      @scroll.passive="onScroll"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.ptr-root {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ptr-head {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 0;
}

.ptr-spinner {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  background: var(--bg-card);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.12);
  transition: opacity 200ms ease;
}

.ptr-spinner.is-spinning {
  animation: ptr-spin 800ms linear infinite;
}

@keyframes ptr-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.ptr-scroll {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  min-height: 0;
  background: var(--bg-canvas);
  overscroll-behavior: contain;
  will-change: transform;
}
</style>
