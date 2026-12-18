<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { advancePulseTime, createPulseScene, T_END, T_OUT } from './pulseScene';

const emit = defineEmits<{ done: [] }>();
const canvas = ref<HTMLCanvasElement>();
const seconds = ref(Math.ceil(T_END));
let frame = 0;
let previousFrame: number | undefined;
let elapsed = 0;
let observer: ResizeObserver | undefined;
let timeout: number | undefined;

function skip() {
  elapsed = T_OUT;
  previousFrame = performance.now();
  seconds.value = 0;
}

function dismiss() {
  emit('done');
}

function onVisibilityChange() {
  if (document.hidden) dismiss();
}

onMounted(() => {
  const ctx = canvas.value?.getContext('2d');
  if (!ctx || document.hidden) return dismiss();
  const scene = createPulseScene(ctx);
  // Never leave an input-blocking layer behind if the WebView loses its rendering context.
  timeout = window.setTimeout(dismiss, T_END * 1000 + 2400);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', dismiss);
  scene.resize();
  scene.render(0);
  observer = new ResizeObserver(scene.resize);
  observer.observe(ctx.canvas);
  function animate(now: number) {
    elapsed = advancePulseTime(elapsed, now - (previousFrame ?? now));
    previousFrame = now;
    if (elapsed >= T_END) return dismiss();
    seconds.value = elapsed >= T_OUT ? 0 : Math.ceil(T_END - elapsed);
    scene.render(elapsed);
    frame = requestAnimationFrame(animate);
  }
  frame = requestAnimationFrame(animate);
});

onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  clearTimeout(timeout);
  observer?.disconnect();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  window.removeEventListener('pagehide', dismiss);
});
</script>

<template>
  <div data-pulse-splash class="fixed inset-0 z-[9999] touch-none">
    <canvas ref="canvas" class="block w-full h-full bg-[#1a0b08]" aria-hidden="true" />
    <button v-if="seconds" type="button" class="skip" aria-label="跳过开屏动画" @click="skip">
      跳过 {{ seconds }}
    </button>
  </div>
</template>

<style scoped>
.skip {
  position: absolute;
  top: calc(var(--safe-top) + 12px);
  right: calc(var(--safe-right, 0px) + 16px);
  background: rgb(0 0 0 / 20%);
  color: #fcebd9;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 999px;
  padding: 6px 14px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.skip::after { content: ''; position: absolute; inset: -8px; }
</style>
