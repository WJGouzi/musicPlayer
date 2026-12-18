<script setup lang="ts">
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';

defineProps<{
  icon?: any;
  title: string;
  description?: string;
}>();
</script>

<template>
  <div
    class="dt-editorial-hero p-10 text-center flex flex-col items-center justify-center gap-3.5"
    data-desktop-empty-state
  >
    <div
      class="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-56 h-24 opacity-20 blur-2xl"
      style="background: radial-gradient(circle, var(--accent) 0%, transparent 72%);"
    />
    <div
      class="relative z-10 w-14 h-14 rounded-2xl dt-liquid-pill flex items-center justify-center text-[var(--accent)] shadow-sm"
    >
      <Icon :icon="icon || iconMusic" class="w-7 h-7" />
    </div>
    <div class="relative z-10 max-w-md space-y-1">
      <h3 class="text-[16px] font-bold text-[var(--text-primary)] m-0">{{ title }}</h3>
      <p v-if="description" class="text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
        {{ description }}
      </p>
    </div>
    <div v-if="$slots.actions" class="relative z-10 pt-1 flex flex-wrap items-center justify-center gap-2.5">
      <slot name="actions" />
    </div>
  </div>
</template>
