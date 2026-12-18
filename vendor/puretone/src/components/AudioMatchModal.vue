<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconHeart from '@iconify/icons-tabler/heart';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import iconX from '@iconify/icons-tabler/x';
import type { Song } from '@/types/music';
import { kugouApi, type AudioMatchResult } from '@/services/kugou/kugouEngine';
import { echoSystem } from '@/native/echoSystem';
import { usePlayerStore } from '@/stores/player';
import { useI18n } from '@/i18n';
import { useDraggableSheet } from '@/composables/useDraggableSheet';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const player = usePlayerStore();
const { t } = useI18n();

type MatchPhase = 'listening' | 'probing' | 'matched' | 'empty' | 'error';

const PROBE_THRESHOLDS_MS = [3200, 6200, 10000] as const;

const phase = ref<MatchPhase>('listening');
const elapsedMs = ref(0);
const audioLevel = ref(0);
const errorText = ref('');
const results = ref<AudioMatchResult[]>([]);

let pollTimer: ReturnType<typeof setInterval> | null = null;
let sessionSeq = 0;
let probingInFlight = false;
const firedThresholds = new Set<number>();

const ring1Scale = computed(() => 1 + Math.min(0.42, audioLevel.value * 0.45));
const ring2Scale = computed(() => 1.15 + Math.min(0.65, audioLevel.value * 0.72));
const elapsedSecondsLabel = computed(() => `${Math.max(0, elapsedMs.value / 1000).toFixed(1)}s`);

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toSong(item: AudioMatchResult): Song {
  return {
    id: item.hash,
    hash: item.hash,
    hash320: item.hash320 || undefined,
    mixSongId: item.mixSongId || undefined,
    albumId: item.albumId && item.albumId !== '0' ? item.albumId : undefined,
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: Math.max(0, Math.round((item.durationMs || 0) / 1000)),
    coverUrl: item.coverUrl,
  };
}

function isFavoriteItem(item: AudioMatchResult): boolean {
  return player.isSongFavorite(toSong(item));
}

function formatScorePct(dist: number): string {
  if (!Number.isFinite(dist) || dist <= 0) return '95%';
  const pct = Math.max(60, Math.min(99, Math.round(100 - dist * 4)));
  return `${pct}%`;
}

function clearPollTimer() {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function stopSession() {
  sessionSeq += 1;
  clearPollTimer();
  probingInFlight = false;
  await echoSystem.stopAudioMatchCapture().catch(() => {});
}

async function runFingerprintProbe(pcmBase64: string, seq: number, isFinal: boolean) {
  if (probingInFlight || seq !== sessionSeq) return;
  const bytes = decodeBase64ToBytes(pcmBase64);
  if (bytes.byteLength < 8000) {
    if (isFinal && seq === sessionSeq) {
      await stopSession();
      phase.value = 'empty';
    }
    return;
  }
  probingInFlight = true;
  if (phase.value === 'listening') phase.value = 'probing';
  try {
    const hits = await kugouApi.matchAudioPcm(bytes);
    if (seq !== sessionSeq) return;
    if (hits.length > 0) {
      results.value = hits;
      phase.value = 'matched';
      echoSystem.haptic('success');
      await stopSession();
      return;
    }
    if (isFinal) {
      await stopSession();
      phase.value = 'empty';
    } else {
      phase.value = 'listening';
    }
  } catch {
    if (seq !== sessionSeq) return;
    if (isFinal) {
      await stopSession();
      phase.value = 'empty';
    } else {
      phase.value = 'listening';
    }
  } finally {
    probingInFlight = false;
  }
}

async function startSession() {
  await stopSession();
  const seq = ++sessionSeq;
  firedThresholds.clear();
  results.value = [];
  errorText.value = '';
  elapsedMs.value = 0;
  audioLevel.value = 0;
  phase.value = 'listening';

  if (player.isPlaying) {
    await player.togglePlay(false).catch(() => {});
  }

  const startRes = await echoSystem.startAudioMatchCapture(12000);
  if (seq !== sessionSeq) return;
  if (!startRes.granted || startRes.started === false) {
    phase.value = 'error';
    errorText.value = startRes.error || t('audioMatch.micDenied');
    return;
  }

  pollTimer = setInterval(async () => {
    if (seq !== sessionSeq) {
      clearPollTimer();
      return;
    }
    const snap = await echoSystem.getAudioMatchSnapshot(false);
    if (seq !== sessionSeq) return;
    elapsedMs.value = snap.durationMs;
    audioLevel.value = snap.level;

    for (const threshold of PROBE_THRESHOLDS_MS) {
      if (snap.durationMs >= threshold && !firedThresholds.has(threshold) && !probingInFlight) {
        firedThresholds.add(threshold);
        const isFinal = threshold === PROBE_THRESHOLDS_MS[PROBE_THRESHOLDS_MS.length - 1];
        const fullSnap = await echoSystem.getAudioMatchSnapshot(true);
        if (seq !== sessionSeq) return;
        void runFingerprintProbe(fullSnap.pcmBase64, seq, isFinal);
        return;
      }
    }

    if (!snap.active && !probingInFlight && phase.value !== 'matched') {
      if (snap.pcmBase64 && !firedThresholds.has(10000)) {
        firedThresholds.add(10000);
        void runFingerprintProbe(snap.pcmBase64, seq, true);
      } else {
        await stopSession();
        phase.value = 'empty';
      }
    }
  }, 120);
}

function handlePlayMatch(item: AudioMatchResult) {
  echoSystem.haptic('light');
  void player.playSong(toSong(item));
  handleClose();
}

function handleToggleFav(item: AudioMatchResult) {
  void player.toggleFavorite(toSong(item));
}

function handleClose() {
  void stopSession();
  emit('close');
}

const dragSheet = useDraggableSheet({
  onDismiss: handleClose,
});

watch(
  () => props.open,
  (open) => {
    if (open) {
      dragSheet.reset();
      void startSession();
    } else {
      void stopSession();
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  void stopSession();
});
</script>

<template>
  <Transition name="lg-modal" appear>
    <div
      v-if="open"
      class="fixed top-0 right-0 bottom-0 left-0 z-[98] flex flex-col justify-end lg-scrim"
      @click="handleClose"
    >
      <div class="lg-sheet-slide" @click.stop>
        <div
          class="lg-sheet-panel w-full max-h-[84vh] overflow-y-auto rounded-t-[28px] px-4 pt-2.5 pb-[calc(var(--safe-bottom)+20px)] shadow-2xl space-y-4"
          :style="dragSheet.sheetStyle.value"
          data-audio-match-modal
        >
          <!-- Unified Header -->
          <div
            class="flex flex-col items-center touch-none select-none cursor-grab active:cursor-grabbing"
            @touchstart="dragSheet.onHandleTouchStart"
            @touchmove="dragSheet.onHandleTouchMove"
            @touchend="dragSheet.onHandleTouchEnd"
            @touchcancel="dragSheet.onHandleTouchEnd"
          >
            <div class="w-10 h-1 rounded-full bg-[var(--text-tertiary)] opacity-45 mb-2.5" />
            <div class="w-full flex items-center justify-between gap-2 px-1">
              <div class="flex items-center gap-2 min-w-0">
                <Icon :icon="iconWaveSine" class="w-5 h-5 am-accent-text shrink-0" />
                <h3 class="text-[17px] font-bold text-[var(--text-primary)] truncate m-0">
                  {{ t('audioMatch.title') }}
                </h3>
              </div>
              <button
                type="button"
                class="w-8 h-8 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] flex items-center justify-center border-0 am-tap shrink-0"
                :aria-label="t('common.close')"
                @touchstart.stop
                @click="handleClose"
              >
                <Icon :icon="iconX" class="w-4 h-4" />
              </button>
            </div>
          </div>

          <!-- Listening / Probing Stage -->
          <div
            v-if="phase === 'listening' || phase === 'probing'"
            class="rounded-[20px] bg-[var(--bg-card)] px-5 py-8 flex flex-col items-center text-center shadow-xs"
            data-audio-match-listening
          >
            <div class="relative w-32 h-32 flex items-center justify-center mb-5">
              <div
                class="amm-ring amm-ring-outer"
                :style="{ transform: `scale(${ring2Scale.toFixed(3)})` }"
              />
              <div
                class="amm-ring amm-ring-inner"
                :style="{ transform: `scale(${ring1Scale.toFixed(3)})` }"
              />
              <div class="relative w-18 h-18 rounded-full am-accent-bg text-[var(--accent-fg)] flex items-center justify-center shadow-lg">
                <Icon :icon="iconWaveSine" class="w-8 h-8" />
              </div>
            </div>

            <div class="text-[16px] font-bold text-[var(--text-primary)]">
              {{ phase === 'probing' ? t('audioMatch.probing') : t('audioMatch.listening') }}
            </div>
            <div class="text-[12.5px] text-[var(--text-secondary)] mt-1.5">
              {{ t('audioMatch.hint') }} · <span class="tabular-nums">{{ elapsedSecondsLabel }}</span>
            </div>
          </div>

          <!-- Mic Permission / Error Stage -->
          <div
            v-else-if="phase === 'error' || phase === 'empty'"
            class="rounded-[20px] bg-[var(--bg-card)] px-5 py-8 flex flex-col items-center text-center shadow-xs space-y-4"
            data-audio-match-empty
          >
            <div class="w-16 h-16 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] flex items-center justify-center">
              <Icon :icon="iconWaveSine" class="w-8 h-8" />
            </div>
            <div class="text-[14.5px] font-semibold text-[var(--text-primary)] leading-relaxed max-w-xs">
              {{ phase === 'error' ? errorText : t('audioMatch.noMatch') }}
            </div>
            <button
              type="button"
              class="h-10 px-5 rounded-full am-accent-bg text-[var(--accent-fg)] text-[13.5px] font-semibold border-0 inline-flex items-center gap-1.5 am-tap"
              data-audio-match-retry
              @click="startSession"
            >
              <Icon :icon="iconRefresh" class="w-4 h-4" />
              <span>{{ t('audioMatch.retry') }}</span>
            </button>
          </div>

          <!-- Matched Results Stage -->
          <div v-else class="space-y-2.5" data-audio-match-results>
            <div
              v-for="item in results"
              :key="item.hash"
              class="rounded-[20px] bg-[var(--bg-card)] p-3 flex items-center gap-3 shadow-xs"
            >
              <div class="w-14 h-14 rounded-[12px] overflow-hidden bg-[var(--bg-subtle)] shrink-0 flex items-center justify-center">
                <img v-if="item.coverUrl" :src="item.coverUrl" :alt="item.title" class="w-full h-full object-cover" />
                <Icon v-else :icon="iconMusic" class="w-6 h-6 text-[var(--text-tertiary)]" />
              </div>

              <div class="min-w-0 flex-1">
                <div class="text-[15px] font-bold text-[var(--text-primary)] truncate">{{ item.title }}</div>
                <div class="text-[12.5px] text-[var(--text-secondary)] truncate mt-0.5">
                  {{ item.artist }}<template v-if="item.album"> · {{ item.album }}</template>
                </div>
                <div class="text-[11px] font-semibold am-accent-text mt-1 tabular-nums">
                  {{ t('audioMatch.matchScore') }} {{ formatScorePct(item.dist) }}
                </div>
              </div>

              <button
                type="button"
                class="w-9 h-9 rounded-full bg-[var(--bg-subtle)] border-0 flex items-center justify-center shrink-0 am-tap"
                :class="isFavoriteItem(item) ? 'text-[#fa2d48]' : 'text-[var(--text-secondary)]'"
                :aria-label="t('audioMatch.favorite')"
                @click="handleToggleFav(item)"
              >
                <Icon :icon="isFavoriteItem(item) ? iconHeartFilled : iconHeart" class="w-4.5 h-4.5" />
              </button>

              <button
                type="button"
                class="h-9 px-3.5 rounded-full am-accent-bg text-[var(--accent-fg)] text-[12.5px] font-semibold border-0 inline-flex items-center gap-1 shrink-0 am-tap"
                @click="handlePlayMatch(item)"
              >
                <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5" />
                <span>{{ t('audioMatch.play') }}</span>
              </button>
            </div>

            <button
              type="button"
              class="w-full h-10 rounded-[14px] bg-[var(--bg-subtle)] text-[var(--text-primary)] text-[13px] font-semibold border-0 inline-flex items-center justify-center gap-1.5 am-tap"
              data-audio-match-retry
              @click="startSession"
            >
              <Icon :icon="iconRefresh" class="w-4 h-4" />
              <span>{{ t('audioMatch.retry') }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.amm-ring {
  position: absolute;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: rgba(52, 86, 190, 0.16);
  transition: transform 0.12s ease-out;
}

.amm-ring-outer {
  background: rgba(52, 86, 190, 0.08);
}

.dark .amm-ring {
  background: rgba(107, 150, 255, 0.22);
}

.dark .amm-ring-outer {
  background: rgba(107, 150, 255, 0.1);
}
</style>
