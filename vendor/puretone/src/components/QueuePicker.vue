<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import search from '@iconify/icons-tabler/search';
import check from '@iconify/icons-tabler/check';
import plus from '@iconify/icons-tabler/plus';
import music from '@iconify/icons-tabler/music';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { getTrackKey } from '@/services/playback/trackUtils';
import type { Song } from '@/types/music';

const player = usePlayerStore();
const ui = useUiStore();
const emit = defineEmits<{ added: [] }>();
const query = ref('');
const recent = ref(!player.deviceFavoriteSongs.length);
const results = ref<Song[]>([]);
const selected = ref(new Map<string, Song>());
const searching = ref(false);
const failed = ref(false);
const source = computed(() => query.value.trim() ? results.value :
  recent.value ? player.visibleRecentPlays : player.deviceFavoriteSongs);
const choices = computed(() => player.queueCandidates(source.value));
const pending = computed(() => player.queueCandidates([...selected.value.values()]));
watch(() => query.value.trim(), (keyword, _, cleanup) => {
  failed.value = false;
  results.value = [];
  searching.value = !!keyword;
  if (!keyword) return;
  let stale = false;
  const timer = setTimeout(async () => {
    try {
      const response = await kugouApi.searchSongs(keyword, 1, 40);
      if (!stale) results.value = response.songs;
    } catch {
      if (!stale) failed.value = true;
    } finally {
      if (!stale) searching.value = false;
    }
  }, 300);
  cleanup(() => { stale = true; clearTimeout(timer); });
});

function toggle(song: Song) {
  const key = getTrackKey(song);
  if (!selected.value.delete(key)) selected.value.set(key, song);
}
function add() {
  const count = player.appendToQueue(pending.value);
  if (!count) return;
  ui.playerPanel = null;
  emit('added');
  ui.showToast(`已加入 ${count} 首歌曲`);
}
</script>

<template>
  <div class="absolute inset-0 z-[90] flex items-end justify-center bg-black/50" @click.self="ui.playerPanel = null">
    <section class="lg-sheet-panel picker" role="dialog" aria-modal="true" aria-label="添加歌曲" data-queue-picker>
      <header class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 mb-3">
        <button type="button" class="picker-button text-left text-[var(--text-secondary)]" @click="ui.playerPanel = null">取消</button>
        <strong class="text-[17px]">添加歌曲</strong>
        <button type="button" class="picker-button text-right am-accent-text font-semibold disabled:opacity-40" :disabled="!pending.length" data-confirm-add @click="add">
          添加{{ pending.length ? ' (' + pending.length + ')' : '' }}
        </button>
      </header>
      <label class="flex gap-2 items-center h-11 shrink-0 px-3 rounded-xl bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
        <Icon :icon="search" class="w-5 h-5" />
        <input v-model="query" type="search" placeholder="搜索歌曲或歌手" class="bg-transparent border-0 outline-none flex-1 min-w-0 text-[15px] text-[var(--text-primary)]" />
      </label>
      <div v-if="!query.trim()" class="flex gap-6 mt-2">
        <button v-for="(title, i) in ['我喜欢的', '最近播放']" :key="title" type="button" class="picker-button font-semibold"
          :class="recent === !!i ? 'am-accent-text' : 'text-[var(--text-secondary)]'" @click="recent = !!i">{{ title }}</button>
      </div>
      <div :key="query.trim() || String(recent)" class="am-scroll min-h-0 flex-1 mt-2">
        <button v-for="song in choices" :key="getTrackKey(song)" type="button" class="pick-row am-row-press"
          :aria-pressed="selected.has(getTrackKey(song))" @click="toggle(song)">
          <img v-if="song.coverUrl" :src="song.coverUrl" class="w-11 h-11 rounded-lg object-cover shrink-0" loading="lazy" alt="" />
          <Icon v-else :icon="music" class="w-11 h-11 rounded-lg bg-[var(--bg-subtle)] p-3 shrink-0" />
          <span class="flex-1 min-w-0">
            <span class="block text-[15px] font-semibold truncate">{{ song.title }}</span>
            <span class="block text-[12px] text-[var(--text-secondary)] truncate mt-1">{{ song.artist }}</span>
          </span>
          <Icon :icon="selected.has(getTrackKey(song)) ? check : plus" class="am-accent-text w-5 h-5 shrink-0" />
        </button>
        <p v-if="!choices.length" class="text-center text-sm mt-12 text-[var(--text-secondary)]">
          {{ searching ? '正在搜索…' : failed ? '搜索失败，请检查网络' : query.trim() ? '没有可添加的歌曲' : '这里暂无可添加的歌曲，试试搜索' }}
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.picker {
  width: min(100%, 560px);
  height: min(80vh, calc(100% - var(--safe-top) - 12px));
  padding: 12px 18px calc(12px + max(var(--safe-bottom), var(--ime-height, 0px)));
  border-radius: 26px 26px 0 0;
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  background: var(--bg-canvas);
}
.picker-button, .pick-row {
  background: transparent;
  border: 0;
  padding: 0;
  min-height: 40px;
  font-size: 15px;
}
.pick-row {
  width: 100%;
  min-height: 62px;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  color: inherit;
}
</style>
