<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconDisc from '@iconify/icons-tabler/disc';
import iconUser from '@iconify/icons-tabler/user';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import type { AlbumDetail, Song, SongClimaxRange, SongEnrichedMeta } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import {
  extractArtistRefsFromSong,
  navigateToArtistRef,
  openAlbumFromSong,
} from '@/services/playback/artistNavigation';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';

const router = useRouter();
const player = usePlayerStore();
const ui = useUiStore();
const { t } = useI18n();

// Enriched track details state
const enrichedMeta = ref<SongEnrichedMeta | null>(null);
const albumDetail = ref<AlbumDetail | null>(null);
const climaxRange = ref<SongClimaxRange | null>(null);

const props = defineProps<{ song: Song }>();
const song = computed(() => props.song);
const isCurrentPlayingSong = computed(() => {
  const s = song.value;
  const cur = player.currentSong;
  if (!s || !cur) return false;
  return s.id === cur.id || (Boolean(s.hash && cur.hash) && s.hash.toLowerCase() === cur.hash.toLowerCase());
});
const artistRefs = computed(() => (song.value ? extractArtistRefsFromSong(song.value) : []));

const resolvedDurationSec = computed(() => {
  const s = song.value;
  if (!s) return 0;
  if (enrichedMeta.value?.durationSec && enrichedMeta.value.durationSec > 0) return enrichedMeta.value.durationSec;
  if (s.duration && s.duration > 0) return s.duration;
  if (isCurrentPlayingSong.value && player.durationMs > 0) return Math.round(player.durationMs / 1000);
  return 0;
});

const resolvedAlbumName = computed(
  () => albumDetail.value?.name || enrichedMeta.value?.albumName || song.value?.album || '',
);
const resolvedAlbumId = computed(() => {
  const cand = albumDetail.value?.id || enrichedMeta.value?.albumId || song.value?.albumId || '';
  return cand && cand !== '0' ? cand : '';
});
const resolvedAlbumCover = computed(
  () => albumDetail.value?.coverUrl || enrichedMeta.value?.coverUrl || song.value?.coverUrl || '',
);

const peakQualityLabel = computed(() => {
  const specs = enrichedMeta.value?.qualities || [];
  if (specs.length) {
    const order = ['viper_atmos', 'high', 'flac', '320', '128'];
    for (const q of order) {
      const hit = specs.find((item) => item.quality === q);
      if (hit) {
        if (q === 'high') return 'Hi-Res';
        if (q === 'flac') return 'FLAC';
        if (q === 'viper_atmos') return 'Atmos';
        if (q === '320') return '320K';
        return '128K';
      }
    }
  }
  const s = song.value;
  if (isCurrentPlayingSong.value && /hi-res/i.test(player.sourceTag)) return 'Hi-Res';
  if (isCurrentPlayingSong.value && /flac|无损/i.test(player.sourceTag)) return 'FLAC';
  if (s?.hashFlac) return 'FLAC';
  if (s?.hashHigh) return 'Hi-Res';
  if (s?.hash320) return '320K';
  return '—';
});

const albumPreviewTracks = computed<Song[]>(() => {
  const list = player.filterDislikedSongs(albumDetail.value?.songs || []);
  if (!list.length) return [];
  const curHash = song.value?.hash?.toLowerCase();
  const others = list.filter((item) => !curHash || item.hash.toLowerCase() !== curHash);
  return (others.length ? others : list).slice(0, 5);
});

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s <= 0) return '--:--';
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatMsShort(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

let sheetSessionSeq = 0;
onUnmounted(() => { sheetSessionSeq++; });

async function loadEnrichedTrackDetails(s: Song, seq: number) {
  enrichedMeta.value = null;
  albumDetail.value = null;
  climaxRange.value = null;

  const [meta, climax] = await Promise.all([
    kugouApi.getSongEnrichedMeta(s).catch(() => null),
    s.hash ? kugouApi.getSongClimax(s.hash, (s.duration || 0) * 1000).catch(() => null) : Promise.resolve(null),
  ]);
  if (seq !== sheetSessionSeq) return;
  enrichedMeta.value = meta;
  climaxRange.value = climax;

  const alId =
    (meta?.albumId && meta.albumId !== '0' ? meta.albumId : '') ||
    (s.albumId && s.albumId !== '0' ? s.albumId : '');
  if (alId) {
    const al = await kugouApi.getAlbumDetail(alId).catch(() => null);
    if (seq === sheetSessionSeq && al) {
      albumDetail.value = al;
    }
  }
}

watch(
  () => props.song,
  (next) => {
    if (!next) return;
    const seq = ++sheetSessionSeq;
    void loadEnrichedTrackDetails(next, seq);
  },
  { immediate: true },
);

async function openArtist(idx = 0) {
  const refItem = artistRefs.value[idx];
  if (!refItem) return;
  echoSystem.haptic('light');
  await navigateToArtistRef(refItem, router, ui, {
    resolving: t('artist.resolving'),
    notFound: t('artist.notFound'),
  });
}

async function openAlbum() {
  if (!song.value) return;
  echoSystem.haptic('light');
  const enrichedSong: Song = {
    ...song.value,
    albumId: resolvedAlbumId.value || song.value.albumId,
    album: resolvedAlbumName.value || song.value.album,
    coverUrl: resolvedAlbumCover.value || song.value.coverUrl,
  };
  await openAlbumFromSong(enrichedSong, router, ui, t('album.empty'));
}

async function playChorusHighlight() {
  if (!song.value || !climaxRange.value) return;
  ui.closeSongActions();
  echoSystem.haptic('medium');
  const startMs = climaxRange.value.startMs;
  if (!isCurrentPlayingSong.value) {
    await player.playSong(song.value);
  } else if (!player.isPlaying) {
    await player.togglePlay(true);
  }
  await player.seek(startMs);
  ui.showToast(`${t('comments.detailClimax')} ${formatMsShort(startMs)}`);
}

function playAlbumSibling(track: Song) {
  const list = player.filterDislikedSongs(albumDetail.value?.songs || [track]);
  const idx = list.findIndex((item) => item.id === track.id && item.hash === track.hash);
  if (idx < 0) return;
  ui.closeSongActions();
  void player.playQueue(list, idx);
}
</script>

<template>
  <!-- Artist + Album Spotlight Card -->
  <section data-track-details class="rounded-[20px] bg-[var(--bg-card)] overflow-hidden divide-y divide-[var(--hairline)] shadow-xs">
    <div v-if="artistRefs.length" class="px-4 py-3 space-y-2">
      <div class="text-[11.5px] font-medium text-[var(--text-secondary)]">{{ t('comments.detailArtist') }}</div>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="(art, idx) in artistRefs"
          :key="`${art.id || art.name}-${idx}`"
          type="button"
          class="px-3 py-1.5 rounded-full bg-[var(--bg-subtle)] text-[13px] font-semibold am-accent-text border-0 inline-flex items-center gap-1 am-tap"
          @click="openArtist(idx)"
        >
          <Icon :icon="iconUser" class="w-3.5 h-3.5" />
          <span>{{ art.name }}</span>
          <Icon :icon="iconChevronRight" class="w-3.5 h-3.5 opacity-60" />
        </button>
      </div>
    </div>

    <!-- Rich Album Row (Auto-populated via privilege_lite even if missing on track!) -->
    <button
      v-if="resolvedAlbumName || resolvedAlbumId"
      type="button"
      class="w-full px-4 py-3 bg-transparent border-0 flex items-center gap-3 text-left am-tap"
      @click="openAlbum"
    >
      <div class="w-12 h-12 rounded-[10px] overflow-hidden bg-[var(--bg-subtle)] shrink-0 shadow-xs flex items-center justify-center">
        <img v-if="resolvedAlbumCover" :src="resolvedAlbumCover" class="w-full h-full object-cover" alt="" />
        <Icon v-else :icon="iconDisc" class="w-5 h-5 am-accent-text" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="text-[11px] text-[var(--text-secondary)]">{{ t('comments.detailAlbum') }}</div>
        <div class="text-[14.5px] font-bold text-[var(--text-primary)] truncate mt-0.5">
          {{ resolvedAlbumName || t('comments.viewFullAlbum') }}
        </div>
        <div
          v-if="albumDetail?.publishDate || albumDetail?.language"
          class="text-[11px] text-[var(--text-tertiary)] truncate mt-0.5 tabular-nums"
        >
          <template v-if="albumDetail?.publishDate">{{ albumDetail.publishDate }}</template>
          <template v-if="albumDetail?.publishDate && albumDetail?.language"> · </template>
          <template v-if="albumDetail?.language">{{ albumDetail.language }}</template>
        </div>
      </div>
      <Icon :icon="iconChevronRight" class="w-4.5 h-4.5 text-[var(--text-tertiary)] shrink-0" />
    </button>

    <!-- 2-Metric Telemetry Grid -->
    <div class="px-4 py-3 grid grid-cols-2 gap-2 text-center">
      <div class="rounded-xl bg-[var(--bg-subtle)]/55 py-2.5 px-1">
        <div class="text-[14px] font-bold text-[var(--text-primary)] tabular-nums">
          {{ formatDuration(resolvedDurationSec) }}
        </div>
        <div class="text-[10.5px] text-[var(--text-secondary)] mt-0.5">{{ t('comments.detailDuration') }}</div>
      </div>
      <div class="rounded-xl bg-[var(--bg-subtle)]/55 py-2.5 px-1">
        <div class="text-[14px] font-bold am-accent-text truncate">
          {{ peakQualityLabel }}
        </div>
        <div class="text-[10.5px] text-[var(--text-secondary)] mt-0.5">{{ t('comments.detailQuality') }}</div>
      </div>
    </div>

    <!-- Full Audio Quality Formats Matrix (Bitrate + File Size) -->
    <div v-if="enrichedMeta?.qualities.length" class="px-4 py-3 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-[11.5px] font-medium text-[var(--text-secondary)]">{{ t('comments.detailQualities') }}</span>
        <span class="text-[11px] font-semibold am-accent-text truncate">
          {{ isCurrentPlayingSong && player.sourceTag ? player.sourceTag : t('comments.sourceNative') }}
        </span>
      </div>
      <div class="flex flex-wrap gap-1.5">
        <span
          v-for="q in enrichedMeta.qualities"
          :key="q.quality"
          class="px-2.5 py-1 rounded-xl bg-[var(--bg-subtle)]/75 text-[11.5px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 tabular-nums"
        >
          <span>{{ q.label }}</span>
          <span v-if="q.sizeText" class="text-[10.5px] text-[var(--text-tertiary)] font-normal">{{ q.sizeText }}</span>
        </span>
      </div>
    </div>

    <!-- Active Source Row Fallback -->
    <div v-else class="px-4 py-3 flex items-center justify-between gap-2">
      <span class="text-[13px] text-[var(--text-secondary)]">{{ t('comments.detailSource') }}</span>
      <span class="text-[13px] font-semibold text-[var(--text-primary)] truncate">
        {{ isCurrentPlayingSong && player.sourceTag ? player.sourceTag : t('comments.sourceNative') }}
      </span>
    </div>
  </section>

  <!-- Chorus Highlight Quick Preview Card -->
  <section
    v-if="climaxRange"
    class="rounded-[18px] bg-gradient-to-r from-[var(--accent)]/14 via-[var(--accent)]/6 to-[var(--bg-card)] p-3.5 flex items-center justify-between gap-3 border border-[var(--accent)]/20"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <div class="w-9 h-9 rounded-full am-accent-bg text-[var(--accent-fg)] flex items-center justify-center shrink-0 shadow-xs">
        <Icon :icon="iconWaveSine" class="w-4.5 h-4.5" />
      </div>
      <div class="min-w-0">
        <div class="text-[13px] font-bold text-[var(--text-primary)]">{{ t('comments.detailClimax') }}</div>
        <div class="text-[11.5px] text-[var(--text-secondary)] tabular-nums mt-0.5">
          {{ formatMsShort(climaxRange.startMs) }} – {{ formatMsShort(climaxRange.endMs) }}
        </div>
      </div>
    </div>
    <button
      type="button"
      class="px-3.5 h-8 rounded-full am-accent-bg text-[var(--accent-fg)] text-[12px] font-semibold border-0 inline-flex items-center gap-1 shrink-0 am-tap"
      @click="playChorusHighlight"
    >
      <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5" />
      <span>{{ t('comments.playClimax') }}</span>
    </button>
  </section>

  <slot />

  <!-- More from This Album -->
  <section v-if="albumPreviewTracks.length" class="rounded-[20px] bg-[var(--bg-card)] overflow-hidden shadow-xs">
    <div class="px-4 py-3 flex items-center justify-between am-hairline-b">
      <span class="text-[13px] font-bold text-[var(--text-primary)]">{{ t('comments.detailAlbumTracks') }}</span>
      <button
        type="button"
        class="text-[12px] font-semibold am-accent-text bg-transparent border-0 p-0 inline-flex items-center gap-0.5 am-tap"
        @click="openAlbum"
      >
        <span>{{ t('comments.viewFullAlbum') }}</span>
        <Icon :icon="iconChevronRight" class="w-3.5 h-3.5" />
      </button>
    </div>
    <div class="divide-y divide-[var(--hairline)]">
      <button
        v-for="(trk, tidx) in albumPreviewTracks"
        :key="`${trk.id}-${tidx}`"
        type="button"
        class="w-full px-4 py-2.5 bg-transparent border-0 flex items-center gap-3 text-left am-tap"
        @click="playAlbumSibling(trk)"
      >
        <span class="w-5 text-[12px] font-bold text-[var(--text-tertiary)] tabular-nums text-center shrink-0">
          {{ tidx + 1 }}
        </span>
        <div class="min-w-0 flex-1">
          <div class="text-[13.5px] font-semibold text-[var(--text-primary)] truncate">{{ trk.title }}</div>
          <div class="text-[11px] text-[var(--text-secondary)] truncate">{{ trk.artist }}</div>
        </div>
        <span class="text-[11px] text-[var(--text-tertiary)] tabular-nums shrink-0">
          {{ formatDuration(trk.duration) }}
        </span>
      </button>
    </div>
  </section>
</template>
