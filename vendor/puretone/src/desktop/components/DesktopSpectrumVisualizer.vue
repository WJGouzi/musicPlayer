<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { usePlayerStore } from '@/stores/player';

const props = withDefaults(
  defineProps<{
    variant?: 'stage' | 'dock';
    barCount?: number;
  }>(),
  {
    variant: 'stage',
    barCount: 16,
  },
);

const player = usePlayerStore();
const phase = ref(0);
let rafId: number | null = null;

function tick(ts: number) {
  rafId = null;
  phase.value = ts * 0.0042;
  if (player.isPlaying) {
    rafId = requestAnimationFrame(tick);
  }
}

watch(
  () => player.isPlaying,
  (playing) => {
    if (playing) {
      if (rafId === null && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tick);
      }
    } else if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
});

const bars = computed<number[]>(() => {
  const count = Math.max(4, Math.min(16, props.barCount));
  const raw = player.audioSpectrum;
  const playing = player.isPlaying;
  const hasRealBins = Array.isArray(raw) && raw.length === 16 && raw.some((v) => v > 0.015);

  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (!playing) {
      out.push(0.08);
      continue;
    }
    if (hasRealBins) {
      const mappedIdx = Math.min(15, Math.floor((i * 16) / count));
      const v = raw[mappedIdx] || 0;
      out.push(Math.max(0.1, Math.min(1, v)));
    } else {
      // Smooth organic fallback when previewing in plain browser without Rust audio engine
      const energy = Math.max(0.18, Math.min(1, Number(player.audioEnergy || 0.42)));
      const arch = 1 - Math.abs((i - (count - 1) / 2) / ((count + 1) / 2)) * 0.42;
      const wave = 0.52 + 0.48 * Math.sin(phase.value * (1.25 + (i % 4) * 0.28) + i * 0.68);
      out.push(Math.max(0.12, Math.min(0.96, energy * arch * (0.45 + wave * 0.68))));
    }
  }
  return out;
});
</script>

<template>
  <div
    class="dt-spectrum flex items-end justify-center pointer-events-none select-none"
    :class="variant === 'dock' ? 'h-[14px] gap-[2px] px-1' : 'h-[26px] gap-[4px] w-full max-w-[320px]'"
    :data-desktop-spectrum="variant"
    aria-hidden="true"
  >
    <span
      v-for="(level, idx) in bars"
      :key="idx"
      class="dt-spectrum-bar rounded-full origin-bottom transition-transform duration-100 ease-out will-change-transform"
      :class="variant === 'dock' ? 'w-[2.5px] h-full' : 'flex-1 max-w-[8px] h-full'"
      :style="{
        transform: `scaleY(${level.toFixed(3)})`,
        background:
          variant === 'dock'
            ? 'var(--accent)'
            : 'linear-gradient(180deg, rgba(255, 255, 255, 0.94) 0%, var(--stage-accent, #7aa2ff) 100%)',
        opacity: variant === 'dock' ? (0.45 + level * 0.55).toFixed(2) : (0.36 + level * 0.64).toFixed(2),
      }"
    />
  </div>
</template>
