<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconArrowRight from '@iconify/icons-tabler/arrow-right';
import iconRefresh from '@iconify/icons-tabler/refresh';
import { useRouter } from 'vue-router';
import { useMusicLists } from '@/stores/musicLists';
import { useUiStore } from '@/stores/ui';
import { useHomeSongRows } from '@/composables/useHomeSongRows';
import { neteaseAccount } from '@/services/playback/neteaseUsage';
import { getTrackKey } from '@/services/playback/trackUtils';
import type { Song } from '@/types/music';
import { seededShuffle } from '@/utils/shuffle';
import HomeMediaShelf from './HomeMediaShelf.vue';

const props = defineProps<{ shuffleSeed?: number }>();
const lists = useMusicLists();
const router = useRouter();
const ui = useUiStore();
const { describe, play } = useHomeSongRows();
const cards = computed(() => {
  const active = lists.ordered.filter(item => item.count);
  return seededShuffle(active, props.shuffleSeed || 0).slice(0, 5);
});
const groups = computed(() =>
  cards.value.map((card, i) =>
    seededShuffle(lists.songsFor(card.id), props.shuffleSeed ? props.shuffleSeed * 31 + i + 1 : 0).slice(0, 3),
  ),
);
const failed = ref(new Set<string>());
const starting = ref('');
void lists.hydrate();
async function preview(id: string) {
  failed.value.delete(id);
  try { await lists.load(id, true); }
  catch { failed.value.add(id); }
}
function warm() {
  for (const card of cards.value) void preview(card.id);
}
watch([() => neteaseAccount.value?.session, () => JSON.stringify(cards.value.map(c => [c.id, c.count]))], warm, { immediate: true });
onActivated(warm);
function describeRow(song: Song) {
  const row = describe(song);
  return { ...row, subtitle: song.artist || song.album || '', loading: row.loading || row.key === starting.value };
}
async function playRow(index: number, column: number) {
  const id = cards.value[column].id;
  const key = getTrackKey(groups.value[column][index]);
  const route = router.currentRoute.value;
  starting.value = key;
  try {
    await lists.load(id);
    if (starting.value !== key || route !== router.currentRoute.value) return;
    const songs = lists.songsFor(id);
    const next = songs.findIndex(s => getTrackKey(s) === key);
    if (next < 0) return ui.showToast('歌单已更新，请重新选择');
    play(songs, next, id);
  } catch { ui.showToast('歌单暂时无法载入'); }
  finally { if (starting.value === key) starting.value = ''; }
}
</script>

<template>
  <HomeMediaShelf :key="cards[0]?.id" kind="playlists" title="我的歌单" :groups="groups" :describe="describeRow"
    @open="router.push('/my-lists')" @play="playRow">
    <template #afterRows="{ column, active, rows }">
      <div v-for="n in 3 - rows" :key="n" class="missing-row"
        :class="{ 'animate-pulse bg-[var(--bg-subtle)] rounded-lg': !rows && !failed.has(cards[column].id) }">
        <button v-if="active && n === 1 && failed.has(cards[column].id)" type="button"
          class="flex gap-2 items-center h-11 text-[var(--text-secondary)] text-[14px] am-tap"
          @click="preview(cards[column].id)"><Icon :icon="iconRefresh" class="w-5 h-5" />重新加载</button>
      </div>
      <button type="button" data-playlist-details
        class="flex items-center justify-end self-end gap-1.5 max-w-full h-11 text-[15px] font-medium am-accent-text am-tap"
        :class="{ invisible: !active }" :tabindex="active ? 0 : -1" :aria-label="'打开歌单 ' + cards[column].name"
        @click="router.push('/my-lists/' + cards[column].id)">
        <span class="truncate">{{ cards[column].name }}</span>
        <Icon :icon="iconArrowRight" class="w-6 h-6 shrink-0" aria-hidden="true" />
      </button>
    </template>
    <template #empty>
      <button type="button" class="empty-favorites" @click="router.push('/my-lists')">
        {{ lists.all.length ? '查看全部歌单' : '暂无歌单' }}
      </button>
    </template>
  </HomeMediaShelf>
</template>

<style scoped>
.missing-row { height: var(--row-size, 52px); display: flex; align-items: center; }
</style>
