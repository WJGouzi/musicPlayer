<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconGrip from '@iconify/icons-tabler/grip-horizontal';
import iconRadio from '@iconify/icons-tabler/radio';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconChart from '@iconify/icons-tabler/chart-bar';
import iconSwap from '@iconify/icons-tabler/switch-horizontal';
import iconSearch from '@iconify/icons-tabler/search';
import { echoSystem } from '@/native/echoSystem';
import { useUiStore } from '@/stores/ui';
import { availableCharts, defaultLayout, moveCard, replaceChart, SHORT_VIDEO_ID, useHomeCards, validLayout, type HomeCard } from '@/stores/homeCards';

const home = useHomeCards();
const router = useRouter();
const ui = useUiStore();
const draft = ref(validLayout(home.layout));

const search = ref('');
const busy = ref(false);
const loading = ref(false);
const ready = ref(false);
const choices = computed(() => availableCharts(home.catalogue, draft.value)
  .filter(c => (c.name + ' ' + c.zone).toLowerCase().includes(search.value.trim().toLowerCase())));
function title(card: HomeCard) {
  return card === 'daily' ? '每日精选' : card === 'fm' ? '私人电台' : home.chart(card).name;
}
async function load(force = false) {
  loading.value = true;
  try { await home.load(force); }
  catch { if (force) ui.showToast('榜单暂时无法刷新'); }
  finally { loading.value = false; }
}
onMounted(async () => {
  await home.hydrate();
  draft.value = validLayout(home.layout);
  ready.value = true;
  void load();
});
function leave() {
  if (window.history.state?.back) router.back();
  else void router.replace('/home');
}
async function finish() {
  if (busy.value || !ready.value) return;
  busy.value = true;
  try {
    await home.save(draft.value);
    if (router.currentRoute.value.name === 'home-cards') leave();
  } catch { ui.showToast('卡片设置未保存，请重试'); }
  finally { busy.value = false; }
}

const grid = ref<HTMLElement>();
const list = ref<HTMLElement>();
const selectedSlot = ref<number>();
const selectedRank = ref<number>();
const drag = ref<{
  pointer: number; card: HomeCard; from: number; target: number;
  x: number; y: number; startX: number; startY: number; moving: boolean;
}>();
const replacing = computed(() => drag.value?.moving ? drag.value.from < 0 : selectedRank.value != null);
const hint = computed(() => {
  if (replacing.value) return '放到带有替换图标的卡片上';
  if (selectedSlot.value != null) return '选择榜单替换「' + title(draft.value.cards[selectedSlot.value]) + '」';
  return '拖动卡片排序，拖入榜单替换';
});
function clearSelection() {
  selectedSlot.value = undefined;
  selectedRank.value = undefined;
}
function reset() {
  clearSelection();
  search.value = '';
  draft.value = defaultLayout();
}
watch(search, () => {
  selectedRank.value = undefined;
  if (list.value) list.value.scrollTop = 0;
});
function replace(index: number, rank: number) {
  const next = replaceChart(draft.value, index, rank);
  if (next === draft.value) return;
  draft.value = next;
  clearSelection();
  search.value = '';
  echoSystem.haptic('selection');
  void nextTick(() => { if (list.value) list.value.scrollTop = 0; });
}
function sort(from: number, to: number) {
  if (busy.value || to === from || to < 0 || to >= draft.value.cards.length) return;
  clearSelection();
  draft.value.cards = moveCard(draft.value.cards, from, to);
  echoSystem.haptic('selection');
}
function tap(card: HomeCard, from: number) {
  if (typeof card !== 'number' || busy.value) return;
  if (from < 0) {
    if (selectedSlot.value != null) replace(selectedSlot.value, card);
    else selectedRank.value = selectedRank.value === card ? undefined : card;
  } else {
    if (selectedRank.value != null) replace(from, selectedRank.value);
    else selectedSlot.value = selectedSlot.value === from ? undefined : from;
  }
}
function begin(e: PointerEvent, card: HomeCard, from = -1) {
  if (!ready.value || busy.value || !e.isPrimary || e.button !== 0 || drag.value) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  drag.value = { pointer: e.pointerId, card, from, target: -1, moving: false,
    x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY };
}
function move(e: PointerEvent) {
  const d = drag.value;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.moving) {
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 7) return;
    d.moving = true;
    clearSelection();
    echoSystem.haptic('selection');
  }
  d.x = e.clientX;
  d.y = e.clientY;
  const slots = grid.value?.querySelectorAll<HTMLElement>('[data-slot]') ?? [];
  const target = Array.from(slots).findIndex((el, i) => {
    if (d.from < 0 && typeof draft.value.cards[i] !== 'number') return false;
    const rect = el.getBoundingClientRect();
    return d.x >= rect.left && d.x <= rect.right && d.y >= rect.top && d.y <= rect.bottom;
  });
  if (target >= 0 && d.target !== target && target !== d.from) echoSystem.haptic('selection');
  d.target = target;
}
function end(e: PointerEvent) {
  const d = drag.value;
  if (!d || e.pointerId !== d.pointer) return;
  move(e);
  drag.value = undefined;
  if (!d.moving) return tap(d.card, d.from);
  if (d.target < 0) return;
  if (d.from >= 0) sort(d.from, d.target);
  else if (typeof d.card === 'number') replace(d.target, d.card);
}
function cancel(e: PointerEvent) {
  if (e.pointerId === drag.value?.pointer) drag.value = undefined;
}
</script>

<template>
  <main class="h-full flex flex-col bg-[var(--bg-canvas)] pt-[var(--safe-top)] text-[var(--text-primary)]"
    data-home-card-editor @pointermove="move" @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel"
    @keydown.esc="drag = undefined; clearSelection()">
    <header class="grid grid-cols-[4em_minmax(0,1fr)_4em] items-center px-5 h-14 shrink-0">
      <button class="am-accent-text text-left h-11" :disabled="busy" @click="leave">取消</button>
      <h1 class="text-center text-[17px] font-semibold m-0 truncate">编辑首页卡片</h1>
      <button class="am-accent-text text-right h-11 font-semibold"
        :disabled="busy || !ready || !!drag" @click="finish">完成</button>
    </header>
    <div ref="grid" class="w-full max-w-xl mx-auto px-4 shrink-0">
      <TransitionGroup name="tiles" tag="div" class="grid grid-cols-2 gap-2.5 pt-1" :class="{ replacing }">
        <div v-for="(card, i) in draft.cards" :key="card" data-slot class="min-w-0"
          :class="{ flexible: typeof card === 'number', target: drag?.target === i || selectedSlot === i,
            lifted: drag?.moving && drag.from === i }">
          <button class="tile" :class="card === 'daily' ? 'daily' : card === 'fm' ? 'radio' : card === SHORT_VIDEO_ID ? 'video' : 'chart'"
            :aria-label="'排序' + title(card) + (typeof card === 'number' ? '，可替换' : '')"
            :aria-pressed="selectedSlot === i" :disabled="busy || !ready"
            @pointerdown="begin($event, card, i)" @contextmenu.prevent
            @click="!$event.detail && tap(card, i)"
            @keydown.left.prevent="sort(i, i - 1)" @keydown.right.prevent="sort(i, i + 1)"
            @keydown.up.prevent="sort(i, i - 2)" @keydown.down.prevent="sort(i, i + 2)">
            <img v-if="typeof card === 'number' && home.chart(card).coverUrl" :src="home.chart(card).coverUrl" alt="" class="tile-cover" />
            <span class="relative flex items-center justify-between">
              <Icon :icon="card === 'daily' ? iconSparkles : card === 'fm' ? iconRadio : iconSwap" class="w-5 h-5" />
              <Icon :icon="iconGrip" class="w-5 h-5 opacity-70" />
            </span>
            <span class="relative block truncate font-bold text-[15px]">{{ title(card) }}</span>
          </button>
        </div>
      </TransitionGroup>
      <div class="flex items-center gap-2 justify-between text-[12px] text-[var(--text-secondary)] h-11">
        <span class="truncate" aria-live="polite">{{ hint }}</span>
        <button class="am-accent-text shrink-0 h-full" :disabled="busy || !!drag" @click="reset">恢复默认</button>
      </div>
      <div class="flex items-center gap-3 pb-2">
        <h2 class="m-0 text-[18px] font-bold shrink-0">排行榜</h2>
        <label class="flex flex-1 min-w-0 items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 text-[var(--text-secondary)]">
          <Icon :icon="iconSearch" class="w-4 h-4 shrink-0" />
          <input v-model="search" type="search" placeholder="搜索榜单" aria-label="搜索榜单"
            class="w-full min-w-0 flex-1 h-9 bg-transparent border-0 text-[14px] text-[var(--text-primary)]" />
        </label>
      </div>
    </div>
    <div ref="list" class="am-scroll flex-1 min-h-0" :class="{ dragging: drag?.moving }">
      <div class="w-full max-w-xl mx-auto px-4 pb-4">
        <TransitionGroup name="ranks" tag="div" class="ranks">
          <button v-for="chart in choices" :key="chart.rankId" class="rank"
            :class="{ lifted: drag?.moving && drag.from < 0 && drag.card === chart.rankId }"
            :aria-pressed="selectedRank === chart.rankId" :aria-label="'选择' + chart.name" :disabled="busy"
            @pointerdown="begin($event, chart.rankId)" @contextmenu.prevent
            @click="!$event.detail && tap(chart.rankId, -1)">
            <span class="cover">
              <Icon :icon="iconChart" class="w-5 h-5" />
              <img v-if="chart.coverUrl" :src="chart.coverUrl" loading="lazy" class="absolute inset-0 w-full h-full object-cover" alt="" />
            </span>
            <span class="flex-1 min-w-0">
              <span class="block truncate text-[15px] font-semibold">{{ chart.name }}</span>
              <span class="block truncate text-[12px] text-[var(--text-secondary)]">{{ chart.zone }}</span>
            </span>
            <span class="grip"><Icon :icon="iconGrip" class="w-[22px] h-[22px]" /></span>
          </button>
        </TransitionGroup>
        <p v-if="!choices.length" class="text-center text-sm text-[var(--text-secondary)]">
          {{ loading ? '正在加载榜单…' : search ? '没有匹配的榜单' : '暂无可选榜单' }}
        </p>
        <button v-if="!loading && !search" class="block mx-auto am-accent-text h-11 text-sm" @click="load(true)">刷新榜单</button>
      </div>
    </div>
    <Teleport to="body">
      <div v-if="drag?.moving" class="ghost" aria-hidden="true"
        :style="{ left: Math.max(86, Math.min(drag.x, (grid?.getBoundingClientRect().right || drag.x) - 86)) + 'px', top: drag.y + 'px' }">
        <Icon :icon="drag.from < 0 ? iconSwap : iconGrip" class="w-5 h-5 shrink-0" />
        <span class="truncate">{{ title(drag.card) }}</span>
      </div>
    </Teleport>
  </main>
</template>

<style scoped>
button { background: none; border: 0; cursor: pointer; }
button:disabled { opacity: .5; }
.tile, .rank { width: 100%; text-align: left; user-select: none; -webkit-touch-callout: none; }
.tile, .grip, .cover { touch-action: none; cursor: grab; }
img { pointer-events: none; }
.tile {
  display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden;
  color: white; border-radius: 17px; padding: 11px 14px; height: clamp(74px, 11vh, 98px);
  transition: box-shadow .18s, opacity .18s, transform .2s cubic-bezier(.2,.9,.4,1.4);
}
.tile > span { width: 100%; }
.daily { background: linear-gradient(135deg, #ff627e, #b71646); }
.radio { background: linear-gradient(135deg, #298574, #193856); }
.video { background: linear-gradient(135deg, #8b5cf6, #941877); }
.chart, .cover { background: linear-gradient(135deg, #268bd9, #283788); }
.tile-cover { position: absolute; top: 0; right: 0; width: 70%; height: 100%; object-fit: cover; opacity: .52;
  mask-image: linear-gradient(125deg, transparent 14%, black 120%); }
.replacing [data-slot]:not(.flexible) .tile, .lifted { opacity: .42; }
.replacing .flexible .tile { box-shadow: inset 0 0 0 2px #ffffff94; }
[data-slot].target:not(.lifted) .tile { outline: 3px solid var(--accent); outline-offset: 2px; transform: scale(1.035); }
.ranks { position: relative; }
.rank { display: flex; align-items: center; gap: 12px; min-height: 62px; padding: 6px 0 6px 3px;
  border-bottom: 1px solid var(--hairline); touch-action: pan-y; }
.rank[aria-pressed="true"] { color: var(--accent); background: var(--bg-subtle); border-radius: 12px; }
.cover, .grip { display: grid; place-items: center; flex-shrink: 0; }
.cover { position: relative; overflow: hidden; width: 42px; height: 42px; border-radius: 11px; color: white; }
.grip { width: 46px; height: 48px; color: var(--text-secondary); }
.dragging { overflow: hidden; }
.ghost { position: fixed; z-index: 9999; pointer-events: none; width: 172px; padding: 14px;
  display: flex; align-items: center; gap: 9px; font-size: 14px; font-weight: 650; color: white;
  background: linear-gradient(125deg, #397bdd, #47348a); border-radius: 15px;
  box-shadow: 0 10px 26px #13174640; transform: translate(-50%, -115%) rotate(-3deg); }
.tiles-move, .ranks-move { transition: transform .28s cubic-bezier(.2,.85,.26,1); }
.tiles-enter-active { animation: land .32s ease-out; }
.ranks-enter-active { animation: arrive .26s ease-out; }
.ranks-leave-active, .tiles-leave-active { display: none; }
@keyframes land { from { opacity: .3; transform: scale(.82); } 68% { transform: scale(1.04); } }
@keyframes arrive { from { opacity: .25; transform: translateY(-14px); } }
@media (max-height: 550px) {
  .tile { height: 47px; padding: 7px 10px; }
  .tile > span:first-of-type { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .tile, .tiles-move, .ranks-move, .tiles-enter-active, .ranks-enter-active { transition: none; animation: none; }
}
</style>
