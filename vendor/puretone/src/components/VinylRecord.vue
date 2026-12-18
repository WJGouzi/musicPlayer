<script setup lang="ts">
import { ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';

const props = defineProps<{ src?: string; title: string; playing: boolean; compact?: boolean }>();
const failed = ref(false);
watch(() => props.src, () => { failed.value = false; });
</script>

<template>
  <div class="vinyl" :class="{ spinning: playing, compact }" data-vinyl>
    <div class="pressing">
      <div class="label">
        <img v-if="src && !failed" :key="src" :src="src" :alt="title" decoding="async" draggable="false" @error="failed = true" />
        <Icon v-else :icon="iconMusic" class="note" />
      </div>
    </div>
    <div class="pin" />
    <svg v-if="!compact" aria-hidden="true" class="arm" viewBox="0 0 320 320" fill="none">
      <circle cx="290" cy="27" r="17" fill="#101116" stroke="#ffffff55" />
      <circle cx="290" cy="27" r="13" fill="#44474f" stroke="#101218" stroke-width="2" />
      <g class="pickup">
        <path d="M290 15V122Q290 132 285 141L273 162" stroke="#16171d" stroke-width="9" stroke-linecap="round" />
        <path d="M290 15V122Q290 132 285 141L273 162" stroke="#a6a7ad" stroke-width="6" />
        <path d="M289 15V122Q289 132 284 141L272 162" stroke="#f6f7fb" stroke-width="2" />
        <g transform="rotate(29 275 159)">
          <rect x="269" y="150" width="12" height="26" rx="3" fill="#17181c" stroke="#898b94" />
          <path d="M272 154V168" stroke="#dadce2" stroke-width="1.5" stroke-linecap="round" />
          <path d="M272 172H278" stroke="#ef7451" stroke-width="2" stroke-linecap="round" />
        </g>
      </g>
      <circle cx="290" cy="27" r="9" fill="#191a1f" stroke="#c4c7cf" stroke-width="2" />
      <circle cx="290" cy="27" r="4" fill="#a0a4af" />
    </svg>
  </div>
</template>

<style scoped>
.vinyl, .pressing, .vinyl::after, .pin, .arm, .label {
  position: absolute;
  pointer-events: none;
}
.vinyl, .pressing, .vinyl::after, .arm {
  inset: 0;
  width: 100%;
  height: 100%;
}
.vinyl {
  border-radius: 50%;
  background: #0c0d10;
  box-shadow: 0 18px 40px #0007, 0 5px 10px #0005, 0 0 0 1px #ffffff36;
}
.pressing {
  border-radius: inherit;
  overflow: hidden;
  background:
    radial-gradient(circle, transparent 50%, #0003 54%, transparent 55% 62%, #0005 63%, transparent 64% 68%, #07080b 69%),
    repeating-radial-gradient(circle, #0b0b0f 0 1px, #202025 1.45px, #111217 2.4px);
  box-shadow: inset 0 0 0 2px #24262c, inset 0 0 0 4px #07080b;
  animation: vinyl-rotate 22s linear infinite paused;
}
.spinning .pressing { animation-play-state: running; }
@keyframes vinyl-rotate { to { transform: rotate(1turn); } }
/* The light and pickup stay fixed while the groove and label rotate together. */
.vinyl::after {
  content: '';
  border-radius: inherit;
  background: conic-gradient(from 26deg, transparent, #e8efff35 24deg, #bfcafa0d 32deg, transparent 48deg 107deg,
    #fff1 122deg, transparent 145deg 180deg, #e8efff33 203deg, #bbc3f10c 218deg, transparent 235deg 282deg,
    #f7f9ff1a 298deg, transparent 325deg);
  mask-image: radial-gradient(circle, transparent 46%, #000 48%);
}
.label {
  inset: 17%;
  border-radius: 50%;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: radial-gradient(circle at 30% 20%, #ffa171, #bd3429 64%, #6c1b2f);
  box-shadow: 0 0 0 2px #121215, 0 0 0 3px #ffffff30, 0 0 0 6px #050508;
}
.label img { position: absolute; width: 100%; height: 100%; object-fit: cover; }
.note { width: 29%; height: 29%; color: #fff9; transform: translateY(-73%); }
.pin {
  inset: 48.4%;
  border-radius: 50%;
  background: linear-gradient(130deg, #fff, #7e7e87 55%, #e7e5e2);
  box-shadow: 0 0 0 2px #101115, 0 2px 4px #000b;
}
.arm { overflow: visible; filter: drop-shadow(1px 3px 2px #0009); }
.pickup {
  transform-origin: 290px 27px;
  transform: rotate(-23deg);
  transition: transform 540ms cubic-bezier(.28,.06,.24,1);
}
.spinning .pickup { transform: rotate(0); }
.compact .label { inset: 10%; }
.compact .pin { display: none; }
@media (prefers-reduced-motion: reduce) {
  .pressing { animation: none; }
  .pickup { transition: none; }
}
</style>
