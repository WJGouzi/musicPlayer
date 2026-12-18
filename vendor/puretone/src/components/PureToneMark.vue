<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  size?: number;
}>();

const boxSize = computed(() => props.size || 32);
</script>

<template>
  <!--
    听屿 (Ting Yu) emblem: a white soundwave riding an orange-to-crimson gradient,
    matching the app icon artwork. Self-contained closed SVG paths (zero url(#id) refs)
    so multiple instances coexist cleanly in Chromium/Android WebView.
  -->
  <span
    class="ml-mark"
    :style="{
      width: `${boxSize}px`,
      height: `${boxSize}px`,
      borderRadius: `${Math.round(boxSize * 0.235)}px`,
    }"
    role="img"
    aria-label="听屿 Logo"
  >
    <svg
      viewBox="0 0 108 108"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      class="ml-glyph"
    >
      <!-- bold soundwave -->
      <path
        d="M17,56 C29,28 45,28 54,56 C63,84 79,84 91,56"
        stroke="#FFFFFF"
        stroke-width="9.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <!-- thin trailing echo -->
      <path
        d="M27,72 C36,54 48,54 55,72 C62,90 74,90 83,72"
        stroke="#FFFFFF"
        stroke-opacity="0.45"
        stroke-width="5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  </span>
</template>

<style scoped>
.ml-mark {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
  background:
    radial-gradient(circle at 30% 14%, rgba(255, 214, 176, 0.40) 0%, rgba(232, 84, 30, 0) 62%),
    radial-gradient(circle at 84% 92%, rgba(255, 138, 90, 0.26) 0%, rgba(255, 138, 90, 0) 58%),
    linear-gradient(155deg, #f26a3c 0%, #d8451b 46%, #a32a0f 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.34),
    0 4px 14px rgba(122, 32, 8, 0.34);
}

.ml-glyph {
  width: 100%;
  height: 100%;
  display: block;
}
</style>
