<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    loading?: boolean;
    hasMore?: boolean;
    label?: string;
    actionLabel?: string;
    doneLabel?: string;
    dark?: boolean;
  }>(),
  {
    loading: false,
    hasMore: true,
    label: '声波正在搬运好歌…',
    actionLabel: '加载更多',
    doneLabel: '',
    dark: false,
  },
);

const emit = defineEmits<{
  load: [];
}>();
</script>

<template>
  <div
    class="ty-loadmore"
    :class="[
      dark ? 'is-dark' : 'is-adaptive',
      loading ? 'is-loading' : '',
    ]"
  >
    <template v-if="loading">
      <div class="ty-wave-badge" aria-hidden="true">
        <svg viewBox="0 0 64 40" class="ty-wave-svg" fill="none">
          <defs>
            <linearGradient id="ty-icon-bg" x1="0" y1="0" x2="0" y2="40" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#D75E29" />
              <stop offset="50%" stop-color="#C24A22" />
              <stop offset="100%" stop-color="#A2241E" />
            </linearGradient>
          </defs>
          <rect width="64" height="40" rx="14" fill="url(#ty-icon-bg)" />
          <!-- Back soft ribbon wave -->
          <path
            class="ty-wave-back"
            d="M4 22 C11 11, 18 30, 26 20 C31 13, 36 8, 41 18 C46 28, 53 16, 60 22"
            stroke="#FFF3E6"
            stroke-opacity="0.45"
            stroke-width="2"
            stroke-linecap="round"
          />
          <!-- Main playful wave crest (inspired by TingYu app icon) -->
          <path
            class="ty-wave-main"
            d="M4 23 C12 10, 19 31, 27 19 C32 9, 37 29, 44 19 C49 12, 55 26, 60 21"
            stroke="#FFF5EA"
            stroke-width="3.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <!-- Twinkling star sparkles from app icon -->
          <path
            class="ty-sparkle ty-sparkle-1"
            d="M45 9 L46.2 11.4 L48.6 12.6 L46.2 13.8 L45 16.2 L43.8 13.8 L41.4 12.6 L43.8 11.4 Z"
            fill="#FFF5EA"
          />
          <circle class="ty-sparkle ty-sparkle-2" cx="16" cy="11" r="1.8" fill="#FFF5EA" />
          <circle class="ty-sparkle ty-sparkle-3" cx="53" cy="29" r="1.5" fill="#FFF5EA" opacity="0.85" />
        </svg>
      </div>
      <span class="ty-loadmore-text">{{ props.label }}</span>
    </template>

    <button
      v-else-if="hasMore"
      type="button"
      class="ty-loadmore-btn am-tap"
      @click="emit('load')"
    >
      <span class="ty-mini-bars" aria-hidden="true">
        <i /><i /><i />
      </span>
      <span>{{ props.actionLabel }}</span>
    </button>

    <span v-else-if="doneLabel" class="ty-loadmore-done">{{ props.doneLabel }}</span>
  </div>
</template>

<style scoped>
.ty-loadmore {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 14px 16px;
  width: 100%;
  user-select: none;
}

.ty-wave-badge {
  width: 48px;
  height: 30px;
  border-radius: 11px;
  overflow: hidden;
  box-shadow: 0 6px 14px -4px rgba(194, 74, 34, 0.55);
  animation: ty-badge-bob 1.2s cubic-bezier(0.37, 0, 0.63, 1) infinite;
  flex-shrink: 0;
}

.ty-wave-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.ty-wave-main {
  transform-origin: center;
  animation: ty-wave-bounce 0.95s ease-in-out infinite;
}

.ty-wave-back {
  transform-origin: center;
  animation: ty-wave-bounce-back 1.15s ease-in-out infinite;
}

.ty-sparkle-1 {
  transform-origin: 45px 12.6px;
  animation: ty-twinkle 1.1s ease-in-out infinite;
}

.ty-sparkle-2 {
  transform-origin: 16px 11px;
  animation: ty-twinkle 1.1s ease-in-out 0.35s infinite;
}

.ty-sparkle-3 {
  transform-origin: 53px 29px;
  animation: ty-twinkle 1.1s ease-in-out 0.7s infinite;
}

.ty-loadmore-text {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.ty-loadmore.is-adaptive .ty-loadmore-text,
.ty-loadmore.is-adaptive .ty-loadmore-done {
  color: var(--text-secondary);
}

.ty-loadmore.is-dark .ty-loadmore-text,
.ty-loadmore.is-dark .ty-loadmore-done {
  color: rgba(255, 245, 234, 0.78);
}

.ty-loadmore-done {
  font-size: 12px;
}

.ty-loadmore-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 36px;
  padding: 0 18px;
  border-radius: 999px;
  border: 0;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.16s ease, opacity 0.16s ease;
}

.ty-loadmore.is-adaptive .ty-loadmore-btn {
  background: linear-gradient(135deg, rgba(215, 94, 41, 0.14), rgba(162, 36, 30, 0.1));
  color: #c24a22;
}

.ty-loadmore.is-dark .ty-loadmore-btn {
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 245, 234, 0.92);
}

.ty-mini-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2.5px;
  height: 12px;
}

.ty-mini-bars i {
  display: block;
  width: 2.6px;
  border-radius: 999px;
  background: currentColor;
  animation: ty-bar-idle 1.4s ease-in-out infinite;
}

.ty-mini-bars i:nth-child(1) {
  height: 6px;
  animation-delay: 0s;
}
.ty-mini-bars i:nth-child(2) {
  height: 11px;
  animation-delay: 0.18s;
}
.ty-mini-bars i:nth-child(3) {
  height: 7px;
  animation-delay: 0.36s;
}

@keyframes ty-badge-bob {
  0%, 100% { transform: translateY(0) rotate(0deg) scale(1); }
  25% { transform: translateY(-2.5px) rotate(-2.5deg) scale(1.04); }
  50% { transform: translateY(0.5px) rotate(1.5deg) scale(0.97); }
  75% { transform: translateY(-1.5px) rotate(2deg) scale(1.02); }
}

@keyframes ty-wave-bounce {
  0%, 100% { transform: scaleY(1) translateY(0); }
  50% { transform: scaleY(1.22) translateY(-1px); }
}

@keyframes ty-wave-bounce-back {
  0%, 100% { transform: scaleY(0.9) translateY(1px); }
  50% { transform: scaleY(1.18) translateY(-1.2px); }
}

@keyframes ty-twinkle {
  0%, 100% { transform: scale(0.8); opacity: 0.45; }
  50% { transform: scale(1.3); opacity: 1; }
}

@keyframes ty-bar-idle {
  0%, 100% { transform: scaleY(0.65); opacity: 0.7; }
  50% { transform: scaleY(1.15); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .ty-wave-badge,
  .ty-wave-main,
  .ty-wave-back,
  .ty-sparkle-1,
  .ty-sparkle-2,
  .ty-sparkle-3,
  .ty-mini-bars i {
    animation: none;
  }
}
</style>
