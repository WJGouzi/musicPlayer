<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { Capacitor } from '@capacitor/core';
import { usePlayerStore } from '@/stores/player';
import { echoPlayer } from '@/native/echoPlayer';
import { visualGroups, type WaveStyle } from '@/constants/musicVisuals';
import { drawMusicFrame } from '@/utils/drawMusicFrame';
import { MusicMotion } from '@/utils/musicMotion';

const props = defineProps<{ variant: WaveStyle; preview?: boolean; obscured?: boolean; standby?: boolean; artworkUrl?: string }>();
const player = usePlayerStore();
const canvas = ref<HTMLCanvasElement>();
const pixels = props.preview ? 200 : 720;
const still = [.46, .32, .58, .33, .11, .36, .55, .18, .31, .12, .47, .57, .25, .46, .18, .29];
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const nativeBands = Capacitor.getPlatform() === 'android';
const signal = new MusicMotion();
const fallback = new Float32Array(16);
let context: CanvasRenderingContext2D | null = null;
let frame = 0;
let previous = 0;
let cover: HTMLImageElement | undefined;
let bands: number[] | undefined;
let lastRead = -Infinity;
let lastPacket = -Infinity;
let pending = false;

function poll(now: number) {
  if (!nativeBands || pending || now - lastRead < 21) return;
  lastRead = now;
  pending = true;
  void echoPlayer.readSpectrum().then(values => {
    if (values && context) {
      bands = values;
      lastPacket = performance.now();
    }
  }).finally(() => { pending = false; });
}

function input(now: number): ArrayLike<number> {
  if (bands && now - lastPacket < 180) return bands;
  if (!nativeBands && player.audioSpectrum.some(value => value > 0)) return player.audioSpectrum;
  // The audio sink can be pre-buffered when opening the stage. Use the
  // measured level history until a frame overlapping the playhead arrives.
  if (player.audioEnvelope.length === 16) return player.audioEnvelope;
  return fallback.fill(player.audioEnergy);
}

function render(now: number) {
  if (!context || document.hidden || props.obscured) return;
  const running = !props.standby && !props.preview && props.variant !== 'moon' && player.isPlaying && !player.isBuffering;
  frame = running ? requestAnimationFrame(render) : 0;
  // Follow every display tick. A 15ms threshold drops alternate frames on
  // 90 Hz screens. Sampling has its own independent cap and one request in flight.
  if (motion.matches && previous && now - previous < 32) return;
  const dt = previous ? Math.max(0, Math.min(.034, (now - previous) / 1000)) : 1 / 60;
  previous = now;
  if (props.preview || props.standby) {
    signal.step(still, 0, true);
    signal.kick = .3;
  } else if (running) {
    poll(now);
    signal.step(input(now), dt, motion.matches);
  }
  drawMusicFrame(context, props.variant, signal, cover);
}

function update() {
  cancelAnimationFrame(frame);
  previous = 0;
  render(performance.now());
}

function updateCover() {
  if (cover) cover.onload = null;
  cover = undefined;
  const url = props.artworkUrl ?? player.currentSong?.coverUrl;
  if (props.preview || !url || !visualGroups[0].items.some(item => item.id === props.variant)) return;
  const image = new Image();
  image.decoding = 'async';
  image.onload = () => { if (!frame) update(); };
  image.src = url;
  cover = image;
}

onMounted(() => {
  context = canvas.value?.getContext('2d') ?? null;
  context?.scale(pixels / 360, pixels / 360);
  if (!props.preview) {
    document.addEventListener('visibilitychange', update);
    updateCover();
  }
  update();
});
watch(() => [props.variant, props.artworkUrl ?? player.currentSong?.coverUrl], () => { updateCover(); update(); });
watch(() => [props.variant, props.obscured, props.standby, !props.preview && player.isPlaying, !props.preview && player.isBuffering], update);
onUnmounted(() => {
  cancelAnimationFrame(frame);
  document.removeEventListener('visibilitychange', update);
  if (cover) cover.onload = null;
  context = null;
});
</script>

<template>
  <canvas ref="canvas" :width="pixels" :height="pixels" aria-hidden="true" :data-artwork="variant" />
</template>

<style scoped>
canvas { display: block; aspect-ratio: 1; object-fit: contain; }
</style>
