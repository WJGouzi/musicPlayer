<script setup lang="ts">
import VipUsageBadge from './VipUsageBadge.vue';
import { computed, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconThumbDown from '@iconify/icons-tabler/thumb-down';
import iconHeart from '@iconify/icons-tabler/heart';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconMessageCircle from '@iconify/icons-tabler/blockquote';
import iconPlaylist from '@iconify/icons-tabler/playlist';
import iconMusic from '@iconify/icons-tabler/music';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconDevices from '@iconify/icons-tabler/devices';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { advanceMonotonicLyricTime, findActiveLyricIndex, isLyricText } from '@/utils/lyricClock';
import { useUiStore } from '@/stores/ui';
import { useNetworkStore } from '@/stores/network';
import { usePluginsStore } from '@/stores/plugins';
import { useConnectStore } from '@/services/sync/meluneConnectService';
import { echoSystem } from '@/native/echoSystem';
import { useOpticalGlassLens } from '@/composables/useOpticalGlassLens';

const player = usePlayerStore();
const ui = useUiStore();
const settings = useSettingsStore();
const network = useNetworkStore();
const plugins = usePluginsStore();
const connect = useConnectStore();
const miniPillRef = ref<HTMLElement | null>(null);
useOpticalGlassLens(miniPillRef, 'pill', 22);

const isWeakLoading = computed(
  () =>
    player.isResolvingSlow ||
    player.isBufferingSlow ||
    (!network.isOnline && (player.isResolving || player.isBuffering)),
);

const offsetKey = computed(() => player.currentSong?.hash?.toLowerCase() || player.currentSong?.id || '');
const offsetMs = computed(() => settings.getLyricOffset(offsetKey.value));
const lyricIndex = ref(-1);
let lyricTimeMs = -1;

// Follow the same clock as the full player on native position updates. Only
// change the rendered line at a lyric boundary, without a second frame loop.
watch(
  [() => player.lyrics.lines, offsetKey, offsetMs, () => player.isPlaying, () => player.currentTimeMs],
  ([lines, key, offset, playing, position], [oldLines, oldKey, oldOffset]) => {
    if (!lines.length || (!playing && position === 0)) {
      lyricIndex.value = -1;
      lyricTimeMs = -1;
      return;
    }
    const reset = key !== oldKey || lines !== oldLines || offset !== oldOffset;
    const raw = player.getInterpolatedTimeMs() + offset;
    lyricTimeMs = advanceMonotonicLyricTime(reset ? -1 : lyricTimeMs, raw, playing);
    lyricIndex.value = findActiveLyricIndex(lines, lyricTimeMs);
  },
  { immediate: true },
);

const activeLyric = computed(() => {
  if (player.isResolving || player.isBuffering || player.playbackStalledReason || player.lyricsLoading) return '';
  const text = player.lyrics.lines[lyricIndex.value]?.text || '';
  return isLyricText(text) ? text.trim() : '';
});

const subtitleText = computed(() => {
  if (!network.isOnline && (player.isResolving || player.isBuffering || player.playbackStalledReason === 'offline')) {
    return '网络已断开，等待重连…';
  }
  if (player.playbackStalledReason === 'timeout') {
    return '网络加载超时，点右侧重试';
  }
  if (player.playbackStalledReason === 'unavailable') {
    return '暂无可用音源，点右侧重试';
  }
  if (player.playbackStalledReason === 'error') {
    return '加载中断，点右侧重试';
  }
  if (player.isResolvingSlow || player.isBufferingSlow) {
    return '网络较慢，正在缓冲…';
  }
  if (player.isResolving) {
    return '正在解析音源…';
  }
  if (player.isBuffering) {
    return '正在缓冲…';
  }
  return activeLyric.value || player.currentSong?.artist || '';
});

function handleDislike() {
  if (player.currentSong && !player.isCurrentFavorite && !player.isDisliking) {
    void player.dislikeCurrentTrack();
  }
}

function handlePrimaryPlayOrRetry() {
  if (player.playbackStalledReason) {
    echoSystem.haptic('light');
    void player.retryCurrentPlayback();
    return;
  }
  void player.togglePlay();
}

const progressPct = computed(() => {
  if (!player.durationMs) return 0;
  return Math.max(0, Math.min(100, (player.currentTimeMs / player.durationMs) * 100));
});

const dragX = ref(0);
const isSwiping = ref(false);
let touchStartX = 0;
let touchStartY = 0;
let dragAxis: 'none' | 'x' | 'y' = 'none';
let suppressClickUntil = 0;

const trackTransitionKey = computed(() => player.currentSong?.id || player.currentSong?.hash || '');
const playIconKey = computed(() =>
  player.playbackStalledReason ? 'retry' : player.playbackRequested ? 'pause' : 'play',
);

const pillTransformStyle = computed(() => {
  const glowColor = player.palette.fluidColors?.[0] || '#3456be';
  return {
    transform: `translate3d(${dragX.value.toFixed(1)}px, 0, 0)`,
    transition: isSwiping.value ? 'none' : 'transform 280ms var(--spring-pop)',
    '--mini-glow-color': glowColor,
  };
});

// A swipe may start on any button. Suppress a synthesized click before
// it can affect the next song, but allow a new tap immediately.
function guardSwipeClick(event: MouseEvent) {
  if (event.detail === 0 || Date.now() >= suppressClickUntil) return;
  event.preventDefault();
  event.stopPropagation();
}

function onTouchStart(e: TouchEvent) {
  suppressClickUntil = 0;
  touchStartX = e.touches[0]?.clientX ?? 0;
  touchStartY = e.touches[0]?.clientY ?? 0;
  dragAxis = 'none';
  dragX.value = 0;
  isSwiping.value = false;
}

function onTouchMove(e: TouchEvent) {
  const x = e.touches[0]?.clientX ?? touchStartX;
  const y = e.touches[0]?.clientY ?? touchStartY;
  const dx = x - touchStartX;
  const dy = y - touchStartY;

  if (dragAxis === 'none') {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    dragAxis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
  }
  if (dragAxis !== 'x') return;

  isSwiping.value = true;
  dragX.value = Math.max(-36, Math.min(36, dx * 0.42));
}

function onTouchEnd(e: TouchEvent) {
  const dx = (e.changedTouches[0]?.clientX ?? touchStartX) - touchStartX;
  const wasHorizontal = dragAxis === 'x';
  dragAxis = 'none';
  isSwiping.value = false;
  dragX.value = 0;

  if (wasHorizontal) suppressClickUntil = Date.now() + 400;
  if (wasHorizontal && Math.abs(dx) >= 48) {
    echoSystem.haptic('light');
    if (dx < 0) void player.next();
    else void player.previous();
  }
}

function onTouchCancel() {
  dragAxis = 'none';
  isSwiping.value = false;
  dragX.value = 0;
}
</script>

<template>
  <div
    v-if="player.currentSong"
    ref="miniPillRef"
    class="mini-pill lg-capsule lg-optical-lens"
    :style="pillTransformStyle"
    role="button"
    tabindex="0"
    @click.capture="guardSwipeClick"
    @click="ui.openNowPlaying('cover')"
    @keydown.enter.self.prevent="ui.openNowPlaying('cover')"
    @keydown.space.self.prevent="ui.openNowPlaying('cover')"
    @touchstart.stop.passive="onTouchStart"
    @touchmove.stop.passive="onTouchMove"
    @touchend.stop.passive="onTouchEnd"
    @touchcancel.stop.passive="onTouchCancel"
  >
    <div class="mini-ambient-glow" aria-hidden="true" />

    <Transition name="mini-track" mode="out-in">
      <div :key="trackTransitionKey" class="mini-track-body">
        <div class="mini-cover">
          <img
            v-if="player.currentSong.coverUrl"
            :src="player.currentSong.coverUrl"
            :alt="player.currentSong.title"
            class="w-full h-full object-cover"
          />
          <div v-else class="w-full h-full flex items-center justify-center bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
            <Icon :icon="iconMusic" class="w-5 h-5" />
          </div>
        </div>

        <div class="flex-1 min-w-0">
          <div class="text-[15px] font-semibold flex items-center gap-1.5 leading-tight text-[var(--text-primary)]">
            <span class="truncate">{{ player.currentSong.title }}</span>
            <VipUsageBadge :grant="player.currentVipGrant" v-if="player.currentUsesVip" />
          </div>
          <div
            class="mini-subtitle"
            :class="{ 'is-lyric': activeLyric, 'is-status': player.playbackStalledReason || isWeakLoading }"
          >
            <Transition name="mini-line">
              <span
                :key="activeLyric ? lyricIndex : 'subtitle'"
                class="mini-line"
                :data-mini-lyric="activeLyric ? lyricIndex : undefined"
              >
                <Icon
                  v-if="player.isResolving || player.isBuffering"
                  :icon="iconRefresh"
                  class="w-3 h-3 animate-spin shrink-0"
                />
                <span class="truncate">{{ subtitleText }}</span>
              </span>
            </Transition>
          </div>
        </div>
      </div>
    </Transition>

    <div class="mini-actions" @click.stop>
      <button
        v-if="plugins.hasDeviceConnectCapability && connect.hasLivePeers"
        type="button"
        class="mini-btn relative am-tap"
        aria-label="听屿接力 · 已发现电脑"
        data-mini-connect-btn
        @click="ui.openConnectSheet()"
      >
        <Icon :icon="iconDevices" class="w-[19px] h-[19px]" />
        <span class="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
      </button>
      <!-- Tablet-only Previous button -->
      <button
        type="button"
        class="mini-btn mini-btn-tablet-only am-tap"
        aria-label="上一首"
        data-mini-tablet-prev
        @click="player.previous()"
      >
        <Icon :icon="iconPlayerTrackPrevFilled" class="w-[20px] h-[20px]" />
      </button>
      <button
        v-if="!player.isCurrentFavorite"
        type="button"
        class="mini-btn am-tap"
        aria-label="不喜欢并换一首"
        data-mini-dislike
        :disabled="player.isDisliking"
        :aria-busy="player.isDisliking"
        @click="handleDislike"
      >
        <Icon :icon="iconThumbDown" class="w-[20px] h-[20px]" />
      </button>
      <button
        type="button"
        class="mini-btn am-tap"
        :aria-label="player.isCurrentFavorite ? '取消喜欢' : '喜欢'"
        :aria-pressed="player.isCurrentFavorite"
        data-mini-like
        data-mini-tablet-like
        @click="player.currentSong && player.toggleFavorite(player.currentSong)"
      >
        <Icon :icon="player.isCurrentFavorite ? iconHeartFilled : iconHeart" class="w-[21px] h-[21px]" />
      </button>
      <button
        type="button"
        class="mini-btn mini-primary am-tap"
        data-mini-play
        :aria-label="player.playbackStalledReason ? '重试加载' : player.playbackRequested ? '暂停' : '播放'"
        @click="handlePrimaryPlayOrRetry"
      >
        <Transition name="mini-icon-pop" mode="out-in">
          <Icon
            :key="playIconKey"
            :icon="
              player.playbackStalledReason
                ? iconRefresh
                : player.playbackRequested
                  ? iconPlayerPauseFilled
                  : iconPlayerPlayFilled
            "
            class="w-[23px] h-[23px]"
          />
        </Transition>
      </button>
      <!-- Tablet-only Lyrics & Queue shortcuts -->
      <span class="mini-tablet-divider w-[1px] h-4 bg-[var(--hairline)] mx-0.5" aria-hidden="true" />
      <button
        type="button"
        class="mini-btn mini-btn-tablet-only am-tap"
        aria-label="歌词"
        data-mini-tablet-lyrics
        @click="ui.openNowPlaying('lyrics')"
      >
        <Icon :icon="iconMessageCircle" class="w-[19px] h-[19px]" />
      </button>
      <button
        type="button"
        class="mini-btn mini-btn-tablet-only am-tap"
        aria-label="待播队列"
        data-mini-tablet-queue
        @click="ui.openNowPlaying('queue')"
      >
        <Icon :icon="iconPlaylist" class="w-[19px] h-[19px]" />
      </button>
    </div>

    <!-- Subtle Liquid Glass edge progress line -->
    <div class="mini-progress-rail z-[1]">
      <div class="mini-progress-fill" :style="{ width: `${progressPct}%` }" />
    </div>
  </div>
</template>

<style scoped>
.mini-pill {
  position: relative;
  height: var(--miniplayer-height);
  border-radius: 22px;
  padding: 6px 9px 6px 8px;
  display: flex;
  align-items: center;
  gap: 20px;
  cursor: pointer;
  touch-action: pan-y;
  overflow: hidden;
}

.mini-ambient-glow {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.18;
  background: radial-gradient(circle at 12% 50%, var(--mini-glow-color, #3456be) 0%, transparent 64%);
  transition: opacity 320ms ease;
}

.mini-track-body {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 11px;
  flex: 1;
  min-width: 0;
}

.mini-track-enter-active {
  transition: opacity 160ms ease, transform 220ms var(--spring-snappy);
}
.mini-track-leave-active {
  transition: opacity 110ms ease, transform 110ms ease;
}
.mini-track-enter-from {
  opacity: 0;
  transform: translate3d(0, 6px, 0);
}
.mini-track-leave-to {
  opacity: 0;
  transform: translate3d(0, -5px, 0);
}

.mini-icon-pop-enter-active {
  transition: opacity 120ms ease, transform 200ms var(--spring-pop);
}
.mini-icon-pop-leave-active {
  transition: opacity 80ms ease, transform 80ms ease;
}
.mini-icon-pop-enter-from,
.mini-icon-pop-leave-to {
  opacity: 0;
  transform: scale(0.72);
}

.mini-cover {
  width: 46px;
  height: 46px;
  border-radius: 13px;
  overflow: hidden;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
}

.mini-subtitle {
  position: relative;
  height: 18px;
  margin-top: 2px;
  overflow: hidden;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--text-secondary);
}

.mini-subtitle.is-lyric,
.mini-subtitle.is-status {
  color: var(--accent);
  font-weight: 500;
}

.mini-line {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.mini-line-enter-active,
.mini-line-leave-active {
  transition: transform 290ms cubic-bezier(0.22, 0.72, 0.22, 1), opacity 240ms ease;
}

.mini-line-enter-from {
  transform: translateY(100%);
  opacity: 0;
}

.mini-line-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mini-line-enter-active,
  .mini-line-leave-active {
    transition: none;
  }
}

.mini-actions {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  color: var(--accent);
}

.mini-btn {
  width: 34px;
  height: 44px;
  padding: 0;
  border-radius: 50%;
  border: 0;
  background: transparent;
  color: inherit;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mini-primary {
  width: 36px;
}

.mini-btn-tablet-only,
.mini-tablet-divider {
  display: none;
}

@media (max-width: 359px) {
  .mini-pill {
    gap: 17px;
    padding-inline: 6px;
  }

  .mini-cover {
    width: 40px;
    height: 40px;
  }

  .mini-track-body {
    gap: 8px;
  }

  .mini-subtitle {
    font-size: 12px;
  }
}

@media (min-width: 768px) {
  .mini-btn-tablet-only {
    display: inline-flex;
  }

  .mini-tablet-divider {
    display: inline-block;
  }
}

.mini-progress-rail {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 2px;
  border-radius: 999px;
  overflow: hidden;
  background: transparent;
}

.mini-progress-fill {
  height: 100%;
  background: var(--accent);
  opacity: 0.72;
  border-radius: 999px;
  transition: width 260ms linear;
}
</style>
