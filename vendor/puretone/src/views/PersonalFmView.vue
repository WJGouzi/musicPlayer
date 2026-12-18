<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { useI18n } from '@/i18n';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconCompass from '@iconify/icons-tabler/compass';
import iconDots from '@iconify/icons-tabler/dots';
import iconHeart from '@iconify/icons-tabler/heart';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconHeartOff from '@iconify/icons-tabler/heart-off';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconPlayerTrackNextFilled from '@iconify/icons-tabler/player-track-next-filled';
import iconPlayerTrackPrevFilled from '@iconify/icons-tabler/player-track-prev-filled';
import iconRadio from '@iconify/icons-tabler/radio';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import type { PersonalFmMode, PersonalFmPoolId } from '@/services/kugou/kugouEngine';
import { usePlayerStore } from '@/stores/player';
import { useNetworkStore } from '@/stores/network';
import { useUiStore } from '@/stores/ui';
import { echoSystem } from '@/native/echoSystem';

const { t } = useI18n();
const router = useRouter();
const player = usePlayerStore();
const network = useNetworkStore();
const ui = useUiStore();

type RoamModeId = 'normal' | 'small' | 'peak';

const selectedMode = computed<RoamModeId>(
  () => player.fmMode === 'small' ? 'small' : player.fmMode === 'peak' ? 'peak' : 'normal',
);
const selectedPoolId = computed(() => player.fmPoolId);
const startingPlayback = ref(false);
const startingSlow = ref(false);
let startSlowTimer: ReturnType<typeof setTimeout> | null = null;
let startOpSeq = 0;

const roamModes: Array<{
  id: RoamModeId;
  shortLabel: string;
  title: string;
  desc: string;
  icon: typeof iconHeart;
  stageClass: string;
}> = [
  {
    id: 'normal',
    shortLabel: '红心',
    title: '红心 Radio',
    desc: '基于日常收听与红心偏爱实时推送',
    icon: iconHeart,
    stageClass: 'stage-normal',
  },
  {
    id: 'small',
    shortLabel: '小众',
    title: '小众 Radio',
    desc: '挖掘冷门宝藏与独立音乐人佳作',
    icon: iconSparkles,
    stageClass: 'stage-small',
  },
  {
    id: 'peak',
    shortLabel: '速览',
    title: '速览 Radio',
    desc: '快速邂逅高潮抓耳的风格好歌',
    icon: iconWaveSine,
    stageClass: 'stage-peak',
  },
];

const poolCards: Array<{
  id: PersonalFmPoolId;
  label: string;
  sub: string;
  icon: typeof iconHeart;
}> = [
  { id: 0, label: '口味', sub: '懂你常听', icon: iconHeart },
  { id: 1, label: '风格', sub: '相近曲风', icon: iconMusic },
  { id: 2, label: '探索', sub: '发现惊喜', icon: iconCompass },
];

const activeModeMeta = computed(() => roamModes.find((m) => m.id === selectedMode.value) || roamModes[0]);
// FM 是否为当前播放来源：以 queueSource 为准（重启后可恢复），并兼容 playMode==='fm'。
const fmIsCurrentSource = computed(() => player.queueSource === 'fm' || player.playMode === 'fm');
const isFmActive = computed(() => fmIsCurrentSource.value && Boolean(player.currentSong));
const coverUrl = computed(() => player.currentSong?.coverUrl || '');
const fmBadgeLabel = computed(() => (player.fmMode === 'radio' ? player.fmSummaryLabel : '私人 FM'));

const isPlayingSelectedRoam = computed(
  () =>
    fmIsCurrentSource.value &&
    player.activeFmMode === selectedMode.value &&
    player.activeFmPoolId === selectedPoolId.value &&
    Boolean(player.currentSong),
);
const isSelectedRoamPlaying = computed(() => isPlayingSelectedRoam.value && player.isPlaying);

function clearStartSlowTimer() {
  if (startSlowTimer !== null) {
    clearTimeout(startSlowTimer);
    startSlowTimer = null;
  }
  startingSlow.value = false;
}

function selectRoamMode(mode: RoamModeId) {
  echoSystem.haptic('selection');
  // Preview & persist preference ONLY — never auto-play before the user taps Play.
  player.setPersonalFmPreferences({ mode, poolId: selectedPoolId.value });
}

function selectRoamPool(poolId: PersonalFmPoolId) {
  echoSystem.haptic('selection');
  // Preview & persist preference ONLY — never auto-play before the user taps Play.
  player.setPersonalFmPreferences({ mode: selectedMode.value, poolId });
}

function cancelPendingFmStart() {
  echoSystem.haptic('light');
  startOpSeq += 1;
  clearStartSlowTimer();
  startingPlayback.value = false;
}

async function startOrRefreshSelectedRoam() {
  const op = ++startOpSeq;
  startingPlayback.value = true;
  clearStartSlowTimer();
  startSlowTimer = setTimeout(() => {
    startSlowTimer = null;
    if (op === startOpSeq && startingPlayback.value) {
      startingSlow.value = true;
    }
  }, 2500);
  try {
    await player.playPersonalFm({
      mode: selectedMode.value as PersonalFmMode,
      poolId: selectedPoolId.value,
    });
  } finally {
    if (op === startOpSeq) {
      clearStartSlowTimer();
      startingPlayback.value = false;
    }
  }
}

async function handlePrimaryRoamPlay() {
  echoSystem.haptic('light');
  if (isPlayingSelectedRoam.value) {
    await player.togglePlay();
    return;
  }
  await startOrRefreshSelectedRoam();
}

async function forceRefreshSelectedRoam() {
  echoSystem.haptic('selection');
  await startOrRefreshSelectedRoam();
}

async function handleDislikeSkip() {
  if (!player.isCurrentFavorite) await player.dislikeCurrentTrack();
}

function handleFavorite() {
  if (!player.currentSong) return;
  void player.toggleFavorite(player.currentSong);
}

function handleMore() {
  if (!player.currentSong) return;
  ui.openSongActions(player.currentSong);
}

function goStations() {
  echoSystem.haptic('selection');
  void router.push('/stations');
}

onBeforeUnmount(() => {
  clearStartSlowTimer();
});
</script>

<template>
  <div class="h-full relative flex flex-col overflow-hidden bg-[var(--bg-canvas)]" data-personal-fm-page>
    <!-- Ambient blurred cover backdrop -->
    <img v-if="coverUrl" :src="coverUrl" alt="" class="fm-ambient" />
    <div class="fm-ambient-scrim" />

    <!-- Header -->
    <header
      class="relative z-10 shrink-0 flex items-center justify-between gap-2 px-4 pt-[calc(var(--safe-top)+8px)] pb-2"
    >
      <span class="text-[17px] font-bold tracking-tight text-[var(--text-primary)]">私人 FM</span>
      <div class="flex items-center gap-1.5">
        <button type="button" class="fm-chip am-tap" data-fm-stations-entry @click="goStations">
          <Icon :icon="iconRadio" class="w-3.5 h-3.5" />
          <span>风格电台</span>
        </button>
        <button
          type="button"
          class="fm-icon-btn am-tap"
          aria-label="换一批"
          title="换一批"
          data-fm-refresh-btn
          @click="forceRefreshSelectedRoam"
        >
          <Icon :icon="iconRefresh" class="w-4.5 h-4.5" :class="{ 'animate-spin': startingPlayback }" />
        </button>
      </div>
    </header>

    <!-- Immersive body -->
    <div class="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-7 overflow-y-auto">
      <template v-if="isFmActive">
        <div class="fm-cover" role="button" tabindex="0" :aria-label="t('np.showLyrics')"
          @click="ui.openNowPlaying('lyrics')" @keydown.enter.prevent="ui.openNowPlaying('lyrics')">
          <img
            v-if="coverUrl"
            :src="coverUrl"
            :alt="player.currentSong?.title"
            class="fm-cover-img"
          />
          <div v-else class="fm-cover-ph">
            <Icon :icon="iconRadio" class="w-12 h-12" />
          </div>
        </div>

        <div class="mt-7 w-full max-w-md text-center">
          <div class="text-[21px] font-bold tracking-tight text-[var(--text-primary)] truncate">
            {{ player.currentSong?.title }}
          </div>
          <div class="text-[14px] text-[var(--text-secondary)] mt-1.5 truncate">
            {{ player.currentSong?.artist }}
          </div>
          <div class="fm-badge mt-3.5 mx-auto">
            <span
              class="fm-wave-bars is-accent"
              :class="{ 'is-live': player.isPlaying }"
              aria-hidden="true"
            >
              <i /><i /><i /><i />
            </span>
            <span>{{ fmBadgeLabel }}</span>
          </div>
        </div>
      </template>

      <template v-else>
        <!-- Idle / launch state: pick a roam mode, then start -->
        <section class="fm-hero w-full max-w-md" :class="activeModeMeta.stageClass" data-fm-hero-stage>
          <div class="fm-hero-inner">
            <div class="fm-hero-medallion">
              <Icon :icon="activeModeMeta.icon" class="w-9 h-9" />
            </div>
            <div class="fm-hero-title">{{ activeModeMeta.title }}</div>
            <p class="fm-hero-desc">
              {{
                startingPlayback
                  ? startingSlow
                    ? '网络较慢，正在拉取推荐曲目…'
                    : '正在调频加载推荐曲目…'
                  : activeModeMeta.desc
              }}
            </p>

            <div class="fm-mode-bar mt-4">
              <button
                v-for="mode in roamModes"
                :key="mode.id"
                type="button"
                class="fm-mode-pill am-tap"
                :class="selectedMode === mode.id ? 'is-active' : ''"
                :data-fm-mode="mode.id"
                @click="selectRoamMode(mode.id)"
              >
                <Icon :icon="mode.icon" class="w-3.5 h-3.5 shrink-0" />
                <span>{{ mode.shortLabel }}</span>
              </button>
            </div>
          </div>
        </section>

        <div class="grid grid-cols-3 gap-2.5 w-full max-w-md mt-4">
          <button
            v-for="pool in poolCards"
            :key="pool.id"
            type="button"
            class="fm-pool-tile am-tap"
            :class="{ 'is-active': selectedPoolId === pool.id }"
            :data-fm-pool-id="pool.id"
            @click="selectRoamPool(pool.id)"
          >
            <span
              class="w-8 h-8 rounded-[10px] flex items-center justify-center mb-1.5"
              :class="selectedPoolId === pool.id ? 'am-accent-bg text-[var(--accent-fg)]' : 'bg-[var(--bg-subtle)] am-accent-text'"
            >
              <Icon :icon="pool.icon" class="w-4 h-4" />
            </span>
            <span class="text-[13.5px] font-bold text-[var(--text-primary)] leading-tight">{{ pool.label }}</span>
            <span class="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate w-full text-center">{{ pool.sub }}</span>
          </button>
        </div>

        <div class="w-full max-w-md mt-5 flex items-center gap-2.5">
          <button
            v-if="startingPlayback && startingSlow"
            type="button"
            class="fm-launch-btn is-sec am-tap"
            data-fm-cancel-btn
            @click="cancelPendingFmStart"
          >
            取消加载
          </button>
          <button
            type="button"
            class="fm-launch-btn is-primary am-tap flex-1"
            data-fm-primary-play-btn
            @click="handlePrimaryRoamPlay"
          >
            <Icon :icon="startingPlayback ? iconRefresh : iconPlayerPlayFilled" class="w-5 h-5 shrink-0" :class="{ 'animate-spin': startingPlayback }" />
            <span>{{
              startingPlayback
                ? '调频中'
                : fmIsCurrentSource
                  ? '切换并播放'
                  : '开始播放'
            }}</span>
          </button>
        </div>

        <p v-if="!network.isOnline" class="text-[11.5px] text-[var(--text-tertiary)] mt-3">
          当前无网络连接，恢复后即可开启漫游
        </p>
      </template>
    </div>

    <!-- Bottom dock (only while FM is playing) -->
    <div
      v-if="isFmActive"
      class="relative z-10 shrink-0 px-8 pb-[calc(var(--safe-bottom)+var(--tabbar-height)+22px)] md:pb-[calc(var(--safe-bottom)+24px)]"
    >
      <div class="flex items-center justify-around mb-7">
        <button v-if="!player.isCurrentFavorite"
          type="button"
          class="fm-action-btn am-tap"
          :class="player.isSongDisliked(player.currentSong) ? 'text-[#ff9500]' : 'text-[var(--text-secondary)]'"
          aria-label="不喜欢并换一首"
          data-fm-dislike-btn
          :disabled="player.isDisliking"
          :aria-busy="player.isDisliking"
          @click="handleDislikeSkip"
        >
          <Icon :icon="iconHeartOff" class="w-6 h-6" />
        </button>
        <button
          type="button"
          class="fm-action-btn am-tap"
          :class="player.isCurrentFavorite ? 'text-[#fa2d48]' : 'text-[var(--text-secondary)]'"
          aria-label="喜欢"
          @click="handleFavorite"
        >
          <Icon :icon="player.isCurrentFavorite ? iconHeartFilled : iconHeart" class="w-6 h-6" />
        </button>
        <button
          type="button"
          class="fm-action-btn am-tap text-[var(--text-secondary)]"
          aria-label="更多"
          @click="handleMore"
        >
          <Icon :icon="iconDots" class="w-6 h-6" />
        </button>
      </div>

      <div class="flex items-center justify-center gap-9">
        <button type="button" class="fm-transport-btn am-tap" aria-label="上一首" @click="player.previous()">
          <Icon :icon="iconPlayerTrackPrevFilled" class="w-7 h-7" />
        </button>
        <button
          type="button"
          class="fm-transport-primary am-tap"
          :data-fm-primary-play-btn="'dock'"
          :aria-label="player.isPlaying ? '暂停' : '播放'"
          @click="player.togglePlay()"
        >
          <Icon
            :icon="player.isPlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
            class="w-9 h-9"
          />
        </button>
        <button type="button" class="fm-transport-btn am-tap" aria-label="下一首" @click="player.next()">
          <Icon :icon="iconPlayerTrackNextFilled" class="w-7 h-7" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fm-ambient {
  position: absolute;
  top: -40px;
  right: -40px;
  bottom: -40px;
  left: -40px;
  width: calc(100% + 80px);
  height: calc(100% + 80px);
  object-fit: cover;
  filter: blur(58px) saturate(150%);
  opacity: 0.34;
  pointer-events: none;
  z-index: 0;
}

.fm-ambient-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.36) 0%,
    rgba(255, 255, 255, 0.72) 62%,
    var(--bg-canvas) 100%
  );
  pointer-events: none;
  z-index: 0;
}

.dark .fm-ambient-scrim {
  background: linear-gradient(
    180deg,
    rgba(0, 0, 0, 0.34) 0%,
    rgba(0, 0, 0, 0.66) 62%,
    var(--bg-canvas) 100%
  );
}

.fm-chip {
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 0.5px solid var(--hairline);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.fm-icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 0.5px solid var(--hairline);
  background: var(--bg-card);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.fm-cover {
  width: min(64vw, 268px);
  height: min(64vw, 268px);
  border-radius: 26px;
  overflow: hidden;
  background: var(--bg-subtle);
  box-shadow: 0 24px 52px rgba(15, 23, 42, 0.30);
  flex-shrink: 0;
}

.fm-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fm-cover-ph {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary);
}

.fm-badge {
  width: fit-content;
  max-width: 100%;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.fm-hero {
  border-radius: 26px;
  overflow: hidden;
  border: 1px solid var(--ml-hero-border);
  box-shadow: var(--ml-hero-shadow);
  isolation: isolate;
}

.fm-hero.stage-normal {
  background: var(--ml-hero-rose-bg);
}

.fm-hero.stage-small {
  background: var(--ml-hero-indigo-bg);
}

.fm-hero.stage-peak {
  background: var(--ml-hero-emerald-bg);
}

.fm-hero-inner {
  padding: 22px 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.fm-hero-medallion {
  width: 62px;
  height: 62px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--ml-hero-pill-bg);
  color: var(--ml-hero-title);
}

.fm-hero-title {
  margin-top: 12px;
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: var(--ml-hero-title);
}

.fm-hero-desc {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ml-hero-sub);
}

.fm-mode-bar {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.42);
}

.dark .fm-mode-bar {
  background: rgba(255, 255, 255, 0.12);
}

.fm-mode-pill {
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 0;
  background: transparent;
  color: var(--ml-hero-sub);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.fm-mode-pill.is-active {
  background: var(--ml-hero-btn-primary-bg);
  color: var(--ml-hero-btn-primary-fg);
}

.fm-pool-tile {
  border-radius: 18px;
  padding: 12px 8px;
  background: var(--bg-card);
  border: 1.5px solid transparent;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  transition: border-color 180ms ease, background-color 180ms ease;
}

.fm-pool-tile.is-active {
  background: rgba(52, 86, 190, 0.10);
  border-color: rgba(52, 86, 190, 0.42);
}

.dark .fm-pool-tile.is-active {
  background: rgba(107, 150, 255, 0.15);
  border-color: rgba(107, 150, 255, 0.48);
}

.fm-launch-btn {
  height: 46px;
  padding: 0 20px;
  border-radius: 999px;
  border: 0;
  font-size: 14.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}

.fm-launch-btn.is-primary {
  background: var(--accent);
  color: var(--accent-fg);
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.16);
}

.fm-launch-btn.is-sec {
  background: var(--bg-subtle);
  color: var(--text-secondary);
}

.fm-action-btn {
  width: 46px;
  height: 46px;
  border-radius: 999px;
  border: 0;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 200ms var(--spring-pop);
}

.fm-action-btn:active {
  transform: scale(0.9);
}

.fm-transport-btn {
  width: 52px;
  height: 52px;
  border-radius: 999px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: center;
}

.fm-transport-primary {
  width: 66px;
  height: 66px;
  border-radius: 999px;
  border: 0;
  background: var(--accent);
  color: var(--accent-fg);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.22);
  transition: transform 200ms var(--spring-pop);
}

.fm-transport-primary:active {
  transform: scale(0.93);
}

/* Equalizer rhythm bars */
.fm-wave-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.fm-wave-bars i {
  display: block;
  width: 2.5px;
  height: 5px;
  border-radius: 999px;
  background: var(--accent);
}

.fm-wave-bars i:nth-child(2) {
  height: 9px;
}

.fm-wave-bars i:nth-child(3) {
  height: 6px;
}

.fm-wave-bars i:nth-child(4) {
  height: 10px;
}

.fm-wave-bars.is-live i {
  animation: fmWavePulse 900ms ease-in-out infinite alternate;
}

.fm-wave-bars.is-live i:nth-child(2) {
  animation-delay: 180ms;
}

.fm-wave-bars.is-live i:nth-child(3) {
  animation-delay: 360ms;
}

.fm-wave-bars.is-live i:nth-child(4) {
  animation-delay: 520ms;
}

@keyframes fmWavePulse {
  from {
    height: 3px;
  }
  to {
    height: 12px;
  }
}
</style>
