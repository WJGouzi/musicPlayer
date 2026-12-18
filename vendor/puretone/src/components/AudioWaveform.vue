<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { useSettingsStore } from '@/stores/settings';
import { visualGroups, type WaveStyle } from '@/constants/musicVisuals';
import WaveArtwork from './WaveArtwork.vue';

const { t } = useI18n();
const props = defineProps<{ visible?: boolean; cover?: boolean }>();
const settings = useSettingsStore();
const ui = useUiStore();
const emit = defineEmits<{ back: [] }>();
const open = computed(() => ui.playerPanel === 'artwork');
function close() {
  if (open.value) ui.playerPanel = null;
}
onUnmounted(close);
const group = ref(0);
let startX = 0, startY = 0;
function toggle() {
  if (!open.value) {
    const index = visualGroups.findIndex(g => g.items.some(item => item.id === settings.waveStyle));
    group.value = Math.max(0, index);
  }
  ui.playerPanel = open.value ? null : 'artwork';
}
function touchStart(event: TouchEvent) {
  startX = event.touches[0].clientX;
  startY = event.touches[0].clientY;
}
function touchEnd(event: TouchEvent) {
  const dx = event.changedTouches[0].clientX - startX;
  const dy = event.changedTouches[0].clientY - startY;
  if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy) * 1.4) return;
  group.value = Math.min(visualGroups.length - 1, Math.max(0, group.value + (dx > 0 ? -1 : 1)));
}
function select(style?: WaveStyle) {
  if (style) settings.waveStyle = style;
  settings.useVisualCover = !!style;
  close();
  if (!props.cover) emit('back');
}
</script>

<template>
  <div class="wave-stage" :class="{ overlay: !visible, primary: cover }" :data-audio-waveform="visible ? '' : undefined" @click.stop @keydown.esc="close">
    <button v-if="visible" type="button" class="wave-canvas" :aria-label="t('np.backToCover')" @click="open ? close() : emit('back')">
      <WaveArtwork v-show="!open" :variant="settings.waveStyle" :obscured="open" />
    </button>
    <button v-if="open && !visible" type="button" class="wave-canvas" aria-label="收起样式" @click="close" />
    <button type="button" class="wave-toggle" :aria-expanded="open" aria-label="选择唱片或音乐动效"
      @click="toggle">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
        <path d="M4 10l8 3.5L20 10v8l-8 3.5L4 18zM12 14v7M4 10l3-1.4M20 10l-3-1.4" />
        <path d="M12 2q.3 4.1 4 4.4-3.7.3-4 4.4-.3-4.1-4-4.4Q11.7 6.1 12 2Z" fill="currentColor" stroke-width="1" />
        <path d="M4 3v3M2.5 4.5h3M19.5 3.5v2M18.5 4.5h2" />
      </svg>
    </button>
    <div v-if="open" class="wave-options" role="group" aria-label="音乐动效"
      @touchstart.stop.passive="touchStart" @touchend.stop.passive="touchEnd">
      <button type="button" class="vinyl-choice" :aria-pressed="!settings.useVisualCover" @click="select()">
        <span class="disc" aria-hidden="true" />
        <span>经典唱片</span>
        <svg v-if="!settings.useVisualCover" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </button>
      <div class="wave-tabs" role="group" aria-label="动效分类">
        <button v-for="(category, i) in visualGroups" :key="category.name" type="button"
          :aria-pressed="group === i" @click="group = i">{{ category.name }}</button>
      </div>
      <div class="wave-grid" :key="group">
        <button v-for="item in visualGroups[group].items" :key="item.id" type="button"
          :data-wave-style="item.id" :aria-pressed="settings.useVisualCover && settings.waveStyle === item.id"
          @click="select(item.id)">
          <WaveArtwork :variant="item.id" preview />
          <span>{{ item.name }}</span>
          <svg v-if="settings.useVisualCover && settings.waveStyle === item.id" class="wave-check" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="10" fill="white"/>
            <path d="m5.5 10 3 3 6-6" fill="none" stroke="#161a26" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wave-stage { position: absolute; inset: 0; z-index: 2; color: white; }
.wave-stage.overlay { pointer-events: none; }
.wave-stage.primary { z-index: 28; }
.wave-stage.primary .wave-toggle { top: 4px; left: 16px; right: auto; }
.wave-stage.primary .wave-options { top: 52px; max-height: calc(100% - 62px); }
.wave-stage button, .wave-options { pointer-events: auto; }
.wave-stage.overlay .wave-toggle { background: rgb(20 20 25 / 40%); color: white; }
.wave-stage button {
  color: inherit;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  touch-action: manipulation;
  display: grid;
  place-items: center;
}
button.wave-canvas {
  width: 100%;
  height: 100%;
  padding-bottom: var(--wave-controls-space, 0);
  transition: padding-bottom 300ms ease;
}
.wave-canvas canvas { width: min(98%, 430px); max-height: 100%; }
button.wave-toggle {
  position: absolute;
  right: 18px;
  top: 10px;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: rgb(255 255 255 / 10%);
}
.wave-toggle[aria-expanded="true"] { color: #202330; background: #fff; }
.wave-options {
  position: absolute;
  top: 61px;
  left: 50%;
  transform: translateX(-50%);
  width: min(340px, 91%);
  max-height: calc(100% - var(--wave-controls-space, 0px) - 96px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 9px 12px 12px;
  background: rgb(14 15 26 / 94%);
  border: 1px solid rgb(255 255 255 / 14%);
  box-shadow: 0 10px 40px rgb(0 0 0 / 32%);
  border-radius: 25px;
  touch-action: pan-y;
}
.wave-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 6px;
}
.wave-tabs button {
  height: 42px;
  font-size: 15px;
  color: rgb(255 255 255 / 60%);
  position: relative;
}
.wave-tabs button[aria-pressed="true"] { color: white; font-weight: 650; }
.wave-tabs button[aria-pressed="true"]::after {
  content: "";
  position: absolute;
  bottom: 1px;
  width: 20px;
  height: 3px;
  border-radius: 2px;
  background: currentColor;
}
.wave-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.wave-grid button {
  position: relative;
  padding: 2px 0 10px;
  font-size: 13px;
  background: linear-gradient(135deg, #292c41, #171929);
  border-radius: 15px;
}
.wave-grid button[aria-pressed="true"] { box-shadow: inset 0 0 0 1.5px white; }
.wave-grid canvas { width: clamp(60px, 11.7vh, 111px); max-width: 100%; }
.wave-check { position: absolute; top: 9px; right: 9px; width: 17px; }
.wave-options .vinyl-choice {
  display: flex;
  width: 100%;
  gap: 10px;
  padding: 7px 12px;
  font-size: 14px;
  border-radius: 14px;
  background: rgb(255 255 255 / 7%);
}
.vinyl-choice svg { margin-left: auto; }
.disc {
  height: 30px;
  width: 30px;
  border-radius: 50%;
  background: radial-gradient(circle, #171923 6%, #fb806f 7% 35%, transparent 36%),
    repeating-radial-gradient(transparent 0 1px, #ffffff15 1px 2px),
    conic-gradient(from 75deg, #070911, #515567, #070911, #515567, #070911);
  box-shadow: 0 0 0 1px #ffffff30;
}
</style>
