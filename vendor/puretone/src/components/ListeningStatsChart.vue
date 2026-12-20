<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import VipUsagePanel from './VipUsagePanel.vue';
import { Icon } from '@iconify/vue';
import iconChartBar from '@iconify/icons-tabler/chart-bar';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconMusic from '@iconify/icons-tabler/music';
import iconFlame from '@iconify/icons-tabler/flame';
import iconClock from '@iconify/icons-tabler/clock';
import iconUser from '@iconify/icons-tabler/user';
import { buildLast7DaysSeries, useStatsStore } from '@/stores/stats';
import { usePlayerStore } from '@/stores/player';
import type { Song } from '@/types/music';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';

const stats = useStatsStore();
const player = usePlayerStore();
const ui = useUiStore();
const { t, effectiveLocale } = useI18n();

const mode = ref<'7d' | '24h'>('7d');
const selectedDayIdx = ref<number>(6);
const selectedHourIdx = ref<number>(-1);

const weekSeries = computed(() => buildLast7DaysSeries(stats.daily, new Date(), effectiveLocale.value));
const hourSeries = computed(() => stats.today24HourSeries);

watch(mode, (next) => {
  echoSystem.haptic('selection');
  if (next === '7d') {
    selectedDayIdx.value = 6;
  } else {
    selectedHourIdx.value = hourSeries.value.peakHour >= 0 ? hourSeries.value.peakHour : new Date().getHours();
  }
});

const activeDay = computed(() => weekSeries.value.days[selectedDayIdx.value] || weekSeries.value.days[6]);
const activeHour = computed(() => {
  const idx = selectedHourIdx.value >= 0 ? selectedHourIdx.value : hourSeries.value.peakHour;
  return idx >= 0 ? hourSeries.value.hours[idx] : null;
});

function formatMinutesPretty(mins: number): string {
  if (mins < 60) return t('stats.durMin', { m: mins });
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? t('stats.durHourMin', { h, m }) : t('stats.durHour', { h });
}

const totalDurationLocalized = computed(() => {
  const mins = Math.floor(stats.totalSeconds / 60);
  if (mins < 60) return t('profile.durM', { m: mins });
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hours < 24) return t('profile.durHM', { h: hours, m: remMin });
  const days = Math.floor(hours / 24);
  const remHr = hours % 24;
  return t('profile.durDH', { d: days, h: remHr });
});

const avgLineBottomPct = computed(() => {
  const s = weekSeries.value;
  if (s.avgMinutes <= 0 || s.maxMinutes <= 0) return 0;
  return Math.min(92, Math.max(8, Math.round((s.avgMinutes / s.maxMinutes) * 100)));
});

type SongListTab = 'recent' | 'top' | 'vip';
const songListTab = ref<SongListTab>('recent');
const topSongsList = computed(() => stats.topSongs.slice(0, 20));
const recentSongs = computed(() => player.visibleRecentPlays.slice(0, 20));
const maxTopSongPlays = computed(() =>
  Math.max(1, ...topSongsList.value.map((item) => Number(item.count || 0))),
);

function topSongBarPct(count: number): number {
  return Math.max(14, Math.min(100, Math.round((count / maxTopSongPlays.value) * 100)));
}

function selectDay(idx: number) {
  echoSystem.haptic('selection');
  selectedDayIdx.value = idx;
}

function selectHour(hour: number) {
  echoSystem.haptic('selection');
  selectedHourIdx.value = hour;
}

function playTopStatSong(key: string) {
  const matched = player.visibleRecentPlays.find((s) => (s.hash ? s.hash.toLowerCase() : s.id) === key);
  if (matched) {
    ui.accountSheetOpen = false;
    void player.playSong(matched);
  }
}

function playRecentSong(song: Song) {
  ui.accountSheetOpen = false;
  void player.playSong(song);
}

function selectSongListTab(tab: SongListTab) {
  if (songListTab.value === tab) return;
  echoSystem.haptic('selection');
  songListTab.value = tab;
}
</script>

<template>
  <section
    class="rounded-[24px] bg-[var(--bg-card)] border border-[var(--hairline)] p-4 shadow-xs space-y-4"
    data-listening-stats-card
  >
    <!-- Apple Music Replay Header + Mode Toggle -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-7 h-7 rounded-[9px] bg-[#3456be]/12 am-accent-text inline-flex items-center justify-center shrink-0">
          <Icon :icon="iconChartBar" class="w-4 h-4" />
        </span>
        <div class="min-w-0">
          <div class="text-[15px] font-bold text-[var(--text-primary)] leading-tight truncate">
            {{ t('stats.title') }}
          </div>
          <div class="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
            REPLAY INSIGHTS
          </div>
        </div>
      </div>

      <div class="flex p-0.5 rounded-xl bg-[var(--bg-subtle)] shrink-0">
        <button
          type="button"
          class="px-2.5 h-7 rounded-[9px] text-[12px] font-semibold border-0 transition-colors"
          :class="
            mode === '7d'
              ? 'bg-[var(--seg-thumb-bg)] text-[var(--text-primary)] shadow-xs'
              : 'bg-transparent text-[var(--text-secondary)]'
          "
          @click="mode = '7d'"
        >
          {{ t('stats.mode7d') }}
        </button>
        <button
          type="button"
          class="px-2.5 h-7 rounded-[9px] text-[12px] font-semibold border-0 transition-colors"
          :class="
            mode === '24h'
              ? 'bg-[var(--seg-thumb-bg)] text-[var(--text-primary)] shadow-xs'
              : 'bg-transparent text-[var(--text-secondary)]'
          "
          @click="mode = '24h'"
        >
          {{ t('stats.mode24h') }}
        </button>
      </div>
    </div>

    <!-- Compact Apple Replay 3-Column Horizontal Metric Strip (matches slim Apple ID hero rhythm) -->
    <div
      class="grid grid-cols-3 divide-x divide-[var(--hairline)] rounded-[14px] bg-[var(--bg-subtle)]/55 py-2.5"
      data-stats-bento-kpis
    >
      <div class="px-2.5 min-w-0 flex flex-col items-center text-center">
        <div class="text-[14.5px] font-bold text-[var(--text-primary)] tabular-nums truncate max-w-full leading-tight">
          {{ stats.todayPlays }} {{ t('stats.songUnit') }}
        </div>
        <div class="mt-1 inline-flex items-center justify-center gap-1 max-w-full text-[10.5px] text-[var(--text-secondary)]">
          <Icon :icon="iconFlame" class="w-3 h-3 text-[#ff375f] shrink-0" />
          <span class="truncate">{{ t('stats.todayPlays') }}</span>
        </div>
      </div>

      <div class="px-2.5 min-w-0 flex flex-col items-center text-center">
        <div class="text-[14.5px] font-bold text-[var(--text-primary)] tabular-nums truncate max-w-full leading-tight">
          {{ totalDurationLocalized }}
        </div>
        <div class="mt-1 inline-flex items-center justify-center gap-1 max-w-full text-[10.5px] text-[var(--text-secondary)]">
          <Icon :icon="iconClock" class="w-3 h-3 text-[#0284c7] shrink-0" />
          <span class="truncate">{{ t('stats.totalPlaysSub', { count: stats.totalPlays }) }}</span>
        </div>
      </div>

      <div class="px-2.5 min-w-0 flex flex-col items-center text-center">
        <div class="text-[14.5px] font-bold text-[var(--text-primary)] truncate max-w-full leading-tight">
          {{ stats.topArtist?.name || '--' }}
        </div>
        <div class="mt-1 inline-flex items-center justify-center gap-1 max-w-full text-[10.5px] text-[var(--text-secondary)]">
          <Icon :icon="iconUser" class="w-3 h-3 text-[#d97706] shrink-0" />
          <span class="truncate">{{ t('stats.topArtist') }}</span>
        </div>
      </div>
    </div>

    <!-- Primary Metric & Active Bar Callout -->
    <div class="flex items-end justify-between gap-2 pt-0.5">
      <div v-if="mode === '7d'">
        <div class="text-[11px] font-medium text-[var(--text-secondary)]">{{ t('stats.avg7dLabel') }}</div>
        <div class="text-[26px] font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums leading-tight mt-0.5">
          {{ formatMinutesPretty(weekSeries.avgMinutes) }}
        </div>
      </div>
      <div v-else>
        <div class="text-[11px] font-medium text-[var(--text-secondary)]">{{ t('stats.todayTotalLabel') }}</div>
        <div class="text-[26px] font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums leading-tight mt-0.5">
          {{ formatMinutesPretty(hourSeries.totalMinutes) }}
        </div>
      </div>

      <div
        v-if="mode === '7d' && activeDay"
        class="px-3 py-1.5 rounded-2xl bg-[var(--bg-subtle)]/75 border border-[var(--hairline)] text-right"
      >
        <div class="text-[10px] text-[var(--text-secondary)] font-medium">{{ activeDay.fullLabel }}</div>
        <div class="text-[12px] font-bold am-accent-text tabular-nums">
          {{ activeDay.minutes }}{{ t('stats.minShort') }} · {{ activeDay.plays }}{{ t('stats.songUnit') }}
        </div>
      </div>
      <div
        v-else-if="mode === '24h' && activeHour"
        class="px-3 py-1.5 rounded-2xl bg-[var(--bg-subtle)]/75 border border-[var(--hairline)] text-right"
      >
        <div class="text-[10px] text-[var(--text-secondary)] font-medium">
          {{ activeHour.label }} – {{ String((activeHour.hour + 1) % 24).padStart(2, '0') }}:00
        </div>
        <div class="text-[12px] font-bold am-accent-text tabular-nums">
          {{ activeHour.minutes }}{{ t('stats.minShort') }} · {{ activeHour.plays }}{{ t('stats.songUnit') }}
        </div>
      </div>
    </div>

    <!-- MODE 1: 7-Day Vertical Bar Chart with Dashed Daily Average Line -->
    <div v-if="mode === '7d'" class="pt-1.5">
      <div class="relative h-[132px] pr-11">
        <div class="absolute inset-x-0 top-0 border-t border-dashed border-[var(--hairline)] flex justify-end">
          <span class="text-[10px] text-[var(--text-tertiary)] tabular-nums -mt-2 pl-1 whitespace-nowrap">{{ weekSeries.maxMinutes }}{{ t('stats.minShort') }}</span>
        </div>
        <div class="absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--hairline)] flex justify-end">
          <span class="text-[10px] text-[var(--text-tertiary)] tabular-nums -mt-2 pl-1 whitespace-nowrap">{{ Math.round(weekSeries.maxMinutes / 2) }}{{ t('stats.minShort') }}</span>
        </div>
        <div class="absolute inset-x-0 bottom-0 border-t border-[var(--hairline)]" />

        <div
          v-if="weekSeries.avgMinutes > 0"
          class="absolute inset-x-0 z-10 pointer-events-none flex justify-end items-center"
          :style="{ bottom: `${avgLineBottomPct}%` }"
        >
          <div class="flex-1 border-t border-dashed border-[#34c759]/80" />
          <span class="text-[10px] font-semibold text-[#2fb350] pl-1 shrink-0 whitespace-nowrap">{{ t('stats.avgLine') }}</span>
        </div>

        <div class="relative z-20 h-full grid grid-cols-7 gap-2 items-end pt-1">
          <button
            v-for="(day, idx) in weekSeries.days"
            :key="day.dateKey"
            type="button"
            class="h-full flex flex-col justify-end items-center bg-transparent border-0 p-0 cursor-pointer"
            :aria-label="`${day.fullLabel} ${day.minutes}${t('stats.minShort')}`"
            @click="selectDay(idx)"
          >
            <div class="w-full max-w-[26px] h-full flex items-end justify-center">
              <div
                class="w-full rounded-t-[9px] rounded-b-[4px] transition-all duration-300"
                :class="
                  selectedDayIdx === idx
                    ? 'bar-active shadow-xs'
                    : day.isToday
                      ? 'bar-today'
                      : 'bar-muted'
                "
                :style="{
                  height: day.minutes > 0 ? `${Math.max(8, Math.round((day.minutes / weekSeries.maxMinutes) * 100))}%` : '4px',
                }"
              />
            </div>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-7 gap-2 pr-11 mt-1.5 text-center">
        <button
          v-for="(day, idx) in weekSeries.days"
          :key="day.dateKey"
          type="button"
          class="text-[10.5px] bg-transparent border-0 p-0 tabular-nums truncate"
          :class="selectedDayIdx === idx ? 'am-accent-text font-bold' : 'text-[var(--text-secondary)] font-medium'"
          @click="selectDay(idx)"
        >
          {{ day.shortLabel }}
        </button>
      </div>
    </div>

    <!-- MODE 2: Today 24-Hour Activity Bar Chart -->
    <div v-else class="pt-1.5">
      <div class="relative h-[132px] pr-11">
        <div class="absolute inset-x-0 top-0 border-t border-dashed border-[var(--hairline)] flex justify-end">
          <span class="text-[10px] text-[var(--text-tertiary)] tabular-nums -mt-2 pl-1 whitespace-nowrap">{{ hourSeries.maxMinutes }}{{ t('stats.minShort') }}</span>
        </div>
        <div class="absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--hairline)] flex justify-end">
          <span class="text-[10px] text-[var(--text-tertiary)] tabular-nums -mt-2 pl-1 whitespace-nowrap">{{ Math.round(hourSeries.maxMinutes / 2) }}{{ t('stats.minShort') }}</span>
        </div>
        <div class="absolute inset-x-0 bottom-0 border-t border-[var(--hairline)]" />

        <div class="relative z-20 h-full grid grid-cols-24 gap-[3px] items-end pt-1">
          <button
            v-for="item in hourSeries.hours"
            :key="item.hour"
            type="button"
            class="h-full flex items-end justify-center bg-transparent border-0 p-0 cursor-pointer"
            :aria-label="`${item.label} ${item.minutes}${t('stats.minShort')}`"
            @click="selectHour(item.hour)"
          >
            <div
              class="w-full rounded-t-[4px] rounded-b-[2px] transition-all duration-200"
              :class="selectedHourIdx === item.hour ? 'bar-active' : item.minutes > 0 ? 'bar-today' : 'bar-empty'"
              :style="{
                height: item.minutes > 0 ? `${Math.max(8, Math.round((item.minutes / hourSeries.maxMinutes) * 100))}%` : '3px',
              }"
            />
          </button>
        </div>
      </div>

      <div class="flex items-center justify-between pr-11 mt-1.5 text-[10px] text-[var(--text-tertiary)] tabular-nums">
        <span>0{{ t('stats.hourShort') }}</span>
        <span>6{{ t('stats.hourShort') }}</span>
        <span>12{{ t('stats.hourShort') }}</span>
        <span>18{{ t('stats.hourShort') }}</span>
        <span>23{{ t('stats.hourShort') }}</span>
      </div>
    </div>

    <!-- Recently Played / Most-Played Top 20 with Tab Switch -->
    <div class="pt-3 am-hairline-t space-y-2" data-listening-song-lists>
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex flex-1 p-0.5 rounded-xl bg-[var(--bg-subtle)]">
          <button
            type="button"
            class="flex-1 whitespace-nowrap px-1 h-8 rounded-[9px] text-[12px] font-semibold border-0 transition-colors"
            :class="
              songListTab === 'recent'
                ? 'bg-[var(--seg-thumb-bg)] text-[var(--text-primary)] shadow-xs'
                : 'bg-transparent text-[var(--text-secondary)]'
            "
            data-stats-tab-recent
            @click="selectSongListTab('recent')"
          >
            {{ t('stats.recentTab') }}
          </button>
          <button
            type="button"
            class="flex-1 whitespace-nowrap px-1 h-8 rounded-[9px] text-[12px] font-semibold border-0 transition-colors"
            :class="
              songListTab === 'top'
                ? 'bg-[var(--seg-thumb-bg)] text-[var(--text-primary)] shadow-xs'
                : 'bg-transparent text-[var(--text-secondary)]'
            "
            data-stats-tab-top
            @click="selectSongListTab('top')"
          >
            {{ t('stats.mostPlayedTab') }}
          </button>
          <button
            type="button" data-stats-tab-vip
            class="flex-1 whitespace-nowrap px-1 h-8 rounded-[9px] text-[12px] font-semibold border-0 transition-colors"
            :class="songListTab === 'vip' ? 'bg-[var(--seg-thumb-bg)] text-[var(--text-primary)] shadow-xs' : 'bg-transparent text-[var(--text-secondary)]'"
            @click="selectSongListTab('vip')"
          >vip</button>
        </div>
      </div>

      <div class="space-y-1.5">
        <!-- Tab: 最近播放 -->
        <template v-if="songListTab === 'recent'">
          <div
            v-if="!recentSongs.length"
            class="py-6 text-center text-[12.5px] text-[var(--text-secondary)]"
            data-stats-recent-empty
          >
            {{ t('stats.emptyRecent') }}
          </div>
          <div
            v-for="(song, idx) in recentSongs"
            :key="`recent-${song.hash || song.id}-${idx}`"
            class="flex items-center gap-2.5 p-2 rounded-[14px] bg-[var(--bg-subtle)]/42 cursor-pointer am-tap"
            data-stats-recent-item
            @click="playRecentSong(song)"
          >
            <span
              class="w-6 h-6 rounded-[7px] inline-flex items-center justify-center text-[11.5px] font-extrabold tabular-nums shrink-0 bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            >
              {{ idx + 1 }}
            </span>
            <div class="w-10 h-10 rounded-[10px] overflow-hidden bg-[var(--bg-subtle)] border border-[var(--hairline)] shrink-0 flex items-center justify-center">
              <img v-if="song.coverUrl" :src="song.coverUrl" class="w-full h-full object-cover" alt="" />
              <Icon v-else :icon="iconMusic" class="w-4 h-4 text-[var(--text-tertiary)]" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[13px] font-bold text-[var(--text-primary)] truncate">{{ song.title }}</div>
              <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{{ song.artist }}</div>
            </div>
            <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
          </div>
        </template>

        <!-- Tab: 常听 Top 20 -->
        <template v-else-if="songListTab === 'top'">
          <div
            v-if="!topSongsList.length"
            class="py-6 text-center text-[12.5px] text-[var(--text-secondary)]"
          >
            {{ t('stats.emptyRecent') }}
          </div>
          <div
            v-for="(item, idx) in topSongsList"
            :key="item.key"
            class="flex items-center gap-2.5 p-2 rounded-[14px] bg-[var(--bg-subtle)]/42 cursor-pointer am-tap"
            @click="playTopStatSong(item.key)"
          >
            <span
              class="w-6 h-6 rounded-[7px] inline-flex items-center justify-center text-[11.5px] font-extrabold tabular-nums shrink-0"
              :class="
                idx === 0
                  ? 'bg-[#ff3b30]/14 text-[#ff3b30]'
                  : idx === 1
                    ? 'bg-[#ff9500]/14 text-[#e08200]'
                    : idx === 2
                      ? 'bg-[#f59e0b]/14 text-[#d97706]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
              "
            >
              {{ idx + 1 }}
            </span>
            <div class="w-10 h-10 rounded-[10px] overflow-hidden bg-[var(--bg-subtle)] border border-[var(--hairline)] shrink-0 flex items-center justify-center">
              <img v-if="item.coverUrl" :src="item.coverUrl" class="w-full h-full object-cover" alt="" />
              <Icon v-else :icon="iconMusic" class="w-4 h-4 text-[var(--text-tertiary)]" />
            </div>
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <div class="text-[13px] font-bold text-[var(--text-primary)] truncate">{{ item.title }}</div>
                <span class="text-[11px] font-semibold am-accent-text tabular-nums shrink-0">
                  {{ t('stats.playCount', { count: item.count }) }}
                </span>
              </div>
              <div class="text-[11px] text-[var(--text-secondary)] truncate leading-none">{{ item.artist }}</div>
              <div class="h-1 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  class="h-full rounded-full stats-rank-fill"
                  :style="{ width: `${topSongBarPct(item.count)}%` }"
                />
              </div>
            </div>
            <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
          </div>
        </template>
        <VipUsagePanel v-else @play="playRecentSong" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.grid-cols-24 {
  grid-template-columns: repeat(24, minmax(0, 1fr));
}

.bar-active {
  background: linear-gradient(180deg, var(--accent) 0%, rgba(52, 86, 190, 0.72) 100%);
}

.bar-today {
  background: var(--accent);
  opacity: 0.56;
}

.bar-muted {
  background: var(--accent);
  opacity: 0.28;
}

.bar-empty {
  background: var(--bg-subtle);
}

.stats-rank-fill {
  background: var(--accent);
  opacity: 0.65;
}
</style>
