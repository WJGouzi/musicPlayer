<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import TingYuLoadMore from '@/components/TingYuLoadMore.vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import back from '@iconify/icons-tabler/chevron-left';
import right from '@iconify/icons-tabler/chevron-right';
import pencil from '@iconify/icons-tabler/pencil';
import minus from '@iconify/icons-tabler/minus';
import undo from '@iconify/icons-tabler/arrow-back-up';
import selectAll from '@iconify/icons-tabler/select-all';
import deselect from '@iconify/icons-tabler/deselect';
import plus from '@iconify/icons-tabler/plus';
import music from '@iconify/icons-tabler/playlist';
import refresh from '@iconify/icons-tabler/refresh';
import play from '@iconify/icons-tabler/player-play-filled';
import { useMusicLists } from '@/stores/musicLists';
import { usePlayerStore } from '@/stores/player';
import { useUiStore } from '@/stores/ui';
import { neteaseAccount } from '@/services/playback/neteaseUsage';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { getTrackKey } from '@/services/playback/trackUtils';
import SongRow from '@/components/SongRow.vue';
import type { Song } from '@/types/music';

const lists = useMusicLists(), player = usePlayerStore(), ui = useUiStore();
const router = useRouter(), route = useRoute();
const id = computed(() => String(route.params.listId || ''));
const item = computed(() => lists.all.find(p => p.id === id.value));
const query = ref(''), name = ref(''), error = ref('');
const loading = ref(false), saving = ref(false), refreshing = ref(false);
const mode = ref<'new' | 'edit' | 'delete' | ''>('');
const selected = ref(new Set<string>());
const editing = computed(() => mode.value === 'edit');
const scroll = ref<HTMLElement>();
let sequence = 0;
void lists.hydrate();

function reset() {
  mode.value = '';
  name.value = query.value = '';
  selected.value.clear();
}
// Detail and index share one route, so Back can update the route in place.
function exitEdit() {
  if (!editing.value) return;
  if (!saving.value) reset();
  return false;
}
onBeforeRouteLeave(exitEdit);
onBeforeRouteUpdate(exitEdit);
watch(() => item.value?.id, current => {
  if (!current && editing.value) reset();
});
watch(() => route.fullPath, () => {
  reset();
  if (route.query.new === '1') mode.value = 'new';
  if (scroll.value) scroll.value.scrollTop = 0;
}, { immediate: true });
async function readList() {
  const seq = ++sequence;
  const current = item.value;
  error.value = '';
  loading.value = false;
  if (!current?.remoteId) return;
  loading.value = true;
  try {
    await lists.load(current.id);
  } catch {
    if (seq === sequence) error.value = '歌单暂时无法载入';
  } finally {
    if (seq === sequence) loading.value = false;
  }
}
watch([id, () => item.value?.remoteId, () => neteaseAccount.value?.session], readList, { immediate: true });
async function sync() {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    lists.clearTracks();
    await pluginRuntime.refreshNetease(true);
    if (id.value) await readList();
    if (['failed','offline'].includes(neteaseAccount.value?.progress?.state || '')) ui.showToast('网络暂不可用，请稍后刷新');
  } catch { ui.showToast('刷新失败，请稍后重试'); }
  finally { refreshing.value = false; }
}

const filtered = computed(() => lists.ordered.filter(p => p.name.toLowerCase().includes(query.value.trim().toLowerCase())));
const songs = computed(() => item.value ? lists.songsFor(item.value.id) : []);
const ready = computed(() => item.value && !loading.value && !error.value && !refreshing.value);
const canDelete = computed(() => ready.value && item.value?.count === 0 && songs.value.length === 0);
const visible = computed(() => songs.value.filter(s =>
  (s.title + ' ' + s.artist).toLowerCase().includes(query.value.toLowerCase().trim())));
const limit = ref(80);
watch([query, id], () => { limit.value = 80; });
const allSelected = computed(() => visible.value.length > 0 && visible.value.every(s => selected.value.has(getTrackKey(s))));
function toggleAll() {
  const clear = allSelected.value;
  for (const s of visible.value) {
    if (clear) selected.value.delete(getTrackKey(s));
    else selected.value.add(getTrackKey(s));
  }
}
function toggle(s: Song) {
  const key = getTrackKey(s);
  if (selected.value.has(key)) selected.value.delete(key);
  else selected.value.add(key);
}
function goBack() {
  if (mode.value) reset();
  else if (window.history.state?.back) router.back();
  else void router.replace(id.value ? '/my-lists' : '/home');
}
function edit(action: typeof mode.value) {
  reset();
  mode.value = action;
  if (action === 'edit') name.value = item.value?.name || '';
}
async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    if (mode.value === 'new') {
      const created = await lists.create(name.value);
      reset();
      if (route.query.new) await router.replace('/my-lists');
      await router.push('/my-lists/' + created);
    } else if (mode.value === 'delete') {
      if (!canDelete.value) throw new Error('请先移除歌单中的所有歌曲');
      await lists.erase(id.value);
      reset();
      if (window.history.state?.back === '/my-lists') router.back();
      else await router.replace('/my-lists');
    } else if (editing.value && ready.value) {
      if (selected.value.size || name.value !== item.value?.name) {
        await lists.applyEdit(id.value, name.value, selected.value);
      }
    }
    reset();
  } catch (e) { ui.showToast(e instanceof Error ? e.message : '保存失败'); }
  finally { saving.value = false; }
}
function start(song?: Song) {
  if (!song) return;
  void player.playQueue(visible.value, visible.value.indexOf(song), 'sequence', { source: id.value });
}
</script>

<template>
  <main class="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] pt-[var(--safe-top)]" data-music-lists>
    <header v-if="editing" class="list-header px-4 h-12 shrink-0" data-list-edit>
      <button class="am-accent-text h-11 justify-self-start" :disabled="saving" @click="reset">取消</button>
      <input v-model="name" aria-label="歌单名称" class="text-center font-semibold min-w-0" :disabled="saving"
        maxlength="50" enterkeyhint="done" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
      <button class="am-accent-text h-11 justify-self-end" :disabled="saving || !name.trim() || !ready" @click="save">完成</button>
    </header>
    <header v-else class="list-header px-4 h-12 shrink-0">
      <button class="am-accent-text inline-flex items-center justify-self-start h-11" aria-label="返回" @click="goBack">
        <Icon :icon="back" class="w-5 h-5 shrink-0" />返回
      </button>
      <strong class="min-w-0 truncate text-center">{{ item?.name || '我的歌单' }}</strong>
      <button v-if="ready && !mode" class="am-accent-text w-11 h-11 grid place-items-center justify-self-end" aria-label="编辑歌单"
        @click="edit('edit')"><Icon :icon="pencil" class="w-5 h-5" /></button>
      <button v-else-if="!id && neteaseAccount && !mode" class="am-accent-text w-11 h-11 justify-self-end grid place-items-center" aria-label="刷新歌单"
        :disabled="refreshing" @click="sync"><Icon :icon="refresh" class="w-5 h-5" :class="{ 'animate-spin': refreshing }" /></button>
    </header>
    <div ref="scroll" class="am-scroll flex-1 min-h-0">
      <div class="max-w-3xl mx-auto pt-2 pb-8">
        <div v-if="!id && !mode" class="flex items-center justify-between gap-2 mx-5 mb-3">
          <span class="text-sm text-[var(--text-secondary)]">{{ lists.all.length }} 个歌单</span>
          <button class="inline-flex items-center gap-1 h-10 am-accent-text text-sm font-semibold" @click="edit('new')">
            <Icon :icon="plus" class="w-4 h-4" />新建歌单
          </button>
        </div>
        <div v-else-if="item && !editing" class="mx-5 mb-4">
          <div class="flex gap-4 items-center mb-4">
            <div class="art hero"><Icon :icon="music" class="w-9 h-9" /><img v-if="item.coverUrl" :src="item.coverUrl" alt="" /></div>
            <div class="flex-1 min-w-0">
              <div class="text-sm text-[var(--text-secondary)] mb-2">{{ item.count }} 首歌曲</div>
              <button class="active chip w-full inline-flex items-center justify-center gap-1 disabled:opacity-40" :disabled="!ready || !visible.length"
                @click="start(visible[0])"><Icon :icon="play" class="w-4 h-4" />播放全部</button>
            </div>
          </div>
          <button v-if="!mode && canDelete" class="block text-sm text-red-500 ml-auto h-10" @click="edit('delete')">删除歌单</button>
        </div>
        <form v-if="mode === 'new' || mode === 'delete'" class="mx-5 p-4 mb-4 bg-[var(--bg-card)] rounded-2xl" @submit.prevent="save">
          <div class="font-semibold mb-3">{{ mode === 'delete' ? '从听屿删除这个空歌单？' : '新建歌单' }}</div>
          <input v-if="mode !== 'delete'" v-model="name" placeholder="输入歌单名称" aria-label="歌单名称" maxlength="50" />
          <div class="flex gap-2 justify-end mt-3">
            <button class="chip" type="button" @click="reset">取消</button>
            <button class="chip active" :disabled="saving || (mode !== 'delete' && !name.trim())">{{ mode === 'delete' ? '确认删除' : '保存' }}</button>
          </div>
        </form>
        <div v-if="(!id && !mode) || (id && songs.length)" class="mx-5 mb-3 flex gap-2 items-center">
          <input v-model="query" class="min-w-0" type="search" :placeholder="id ? '搜索歌名或歌手' : '搜索歌单'" />
          <button v-if="editing" class="w-11 h-11 shrink-0 grid place-items-center" :disabled="saving || !visible.length"
            :aria-label="allSelected ? '撤销全选' : query ? '全选搜索结果' : '全选'" :class="allSelected ? 'text-red-500' : 'am-accent-text'"
            @click="toggleAll"><Icon :icon="allSelected ? deselect : selectAll" class="w-5 h-5" /></button>
        </div>
        <template v-if="!id">
          <button v-for="p in filtered" :key="p.id" class="w-full flex gap-3 px-5 items-center py-2 text-left am-tap"
            @click="router.push('/my-lists/' + p.id)">
            <div class="art"><Icon :icon="music" class="w-6 h-6" /><img v-if="p.coverUrl" :src="p.coverUrl" loading="lazy" alt="" /></div>
            <span class="flex-1 min-w-0"><span class="block truncate font-medium">{{ p.name }}</span>
              <span class="text-[13px] text-[var(--text-secondary)]">{{ p.count }} 首</span></span>
            <Icon :icon="right" class="w-5 h-5 am-accent-text" />
          </button>
          <div v-if="!filtered.length" class="empty">{{ query ? '未找到相关歌单' : '暂无歌单' }}</div>
        </template>
        <div v-else-if="loading" class="empty">正在载入歌单…</div>
        <div v-else-if="error || !item" class="empty">{{ error || '歌单暂不可用' }}
          <button v-if="neteaseAccount" class="am-accent-text" @click="sync">重新加载</button>
        </div>
        <template v-else>
          <div v-if="editing" class="edit-tracks">
            <button v-for="s in visible.slice(0, limit)" :key="getTrackKey(s)" type="button"
              class="track-edit flex items-center w-full gap-3 px-5 text-left" :disabled="saving"
              :class="{ removed: selected.has(getTrackKey(s)) }" @click="toggle(s)"
              :aria-label="(selected.has(getTrackKey(s)) ? '撤销移除 ' : '移除 ') + s.title">
              <span class="mark"><Icon :icon="selected.has(getTrackKey(s)) ? undo : minus" class="w-4 h-4" /></span>
              <span class="art"><Icon :icon="music" class="w-5 h-5" /><img v-if="s.coverUrl" :src="s.coverUrl" alt="" loading="lazy" /></span>
              <span class="flex-1 min-w-0">
                <span class="block truncate font-medium text-[15.5px]">{{ s.title }}</span>
                <span class="block truncate text-[12.5px] text-[var(--text-secondary)]">{{ s.artist }}</span>
              </span>
            </button>
          </div>
          <template v-else>
            <SongRow v-for="s in visible.slice(0, limit)" :key="getTrackKey(s)" :song="s" hide-source @play="start" />
          </template>
          <TingYuLoadMore
            v-if="visible.length > limit"
            :has-more="true"
            action-label="加载更多"
            @load="limit += 80"
          />
          <div v-if="!visible.length && !editing" class="empty">{{ query ? '没有匹配的歌曲' : item.count ? '部分歌曲暂不可用，请刷新歌单' : '也可以从歌曲的「···」菜单加入歌单' }}</div>
        </template>
      </div>
    </div>
  </main>
</template>

<style scoped>
.list-header { display: grid; grid-template-columns: 4em minmax(0, 1fr) 4em; align-items: center; gap: 8px; }
.list-header button { white-space: nowrap; padding: 0; font: inherit; }

button { background: transparent; border: 0; cursor: pointer; }
.chip { background: var(--bg-subtle); padding: 0 13px; border-radius: 22px; min-height: 36px; font-size: 13px; font-weight: 600; }
.active { background: var(--accent); color: var(--accent-fg); }
button:disabled { opacity: .45; }
input { border: 0; border-radius: 12px; background: var(--bg-subtle); color: inherit; width: 100%; height: 40px; padding: 0 14px; font-size: 14px; }
.art { position: relative; width: 52px; height: 52px; border-radius: 10px; flex: none; overflow: hidden; background: var(--bg-subtle); display: grid; place-items: center; color: var(--accent); }
.hero { width: 96px; height: 96px; border-radius: 16px; }
.art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.empty { padding: 40px 24px; font-size: 14px; text-align: center; color: var(--text-secondary); }
.track-edit { height: 64px; content-visibility: auto; }
.track-edit .art { width: 44px; height: 44px; }
.mark { width: 22px; height: 22px; border-radius: 50%; flex: none; display: grid; place-items: center; color: white; background: #ed4245; }
.removed .mark { background: var(--accent); color: var(--accent-fg); }
.removed > :not(.mark) { opacity: .45; }
.removed .font-medium { text-decoration: line-through; }
@media (prefers-reduced-motion: no-preference) {
  .track-edit:not(.removed) { animation: wiggle .21s ease-in-out infinite alternate; }
  .track-edit:nth-child(even) { animation-delay: -.21s; }
  .track-edit:nth-child(3n) { animation-duration: .24s; }
}
@keyframes wiggle {
  from { transform: translateX(-.65px) rotate(-.32deg); }
  to { transform: translateX(.65px) rotate(.32deg); }
}
</style>
