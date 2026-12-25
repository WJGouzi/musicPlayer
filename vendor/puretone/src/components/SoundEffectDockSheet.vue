<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconArrowLeft from '@iconify/icons-tabler/arrow-left';
import iconPin from '@iconify/icons-tabler/pin';
import iconPinFilled from '@iconify/icons-tabler/pin-filled';
import iconCopy from '@iconify/icons-tabler/copy';
import iconTrash from '@iconify/icons-tabler/trash';
import iconRotateClockwise from '@iconify/icons-tabler/rotate-clockwise';
import iconEdit from '@iconify/icons-tabler/edit';
import iconHeadphones from '@iconify/icons-tabler/headphones';
import iconAdjustments from '@iconify/icons-tabler/adjustments-horizontal';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconCheck from '@iconify/icons-tabler/check';
import iconCircleCheckFilled from '@iconify/icons-tabler/circle-check-filled';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import { echoSystem } from '@/native/echoSystem';
import { useUiStore } from '@/stores/ui';
import { useSoundProfilesStore } from '@/stores/soundProfiles';
import {
  HEADPHONE_BRANDS,
  SOUND_PROFILE_FREQS,
  type SoundProfileItem,
  type SoundProfileKind,
} from '@/services/playback/soundProfiles';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; openLegacy: [] }>();

const store = useSoundProfilesStore();
const ui = useUiStore();

const activeTab = ref<SoundProfileKind>('effect');
const selectedBrand = ref('全部');
const query = ref('');
const editingId = ref<string | null>(null);
const editName = ref('');
const editGains = ref<number[]>(Array(10).fill(0));
const curveCanvas = ref<HTMLCanvasElement | null>(null);
const showFirstTimePrompt = ref(false);

const currentActiveProfile = computed(() =>
  store.activeHeadphoneId !== 'hp-none' ? store.activeHeadphone : store.activeEffect,
);

const editingItem = computed(() =>
  editingId.value ? store.customItems.find((x) => x.id === editingId.value) || null : null,
);

const filteredList = computed(() => {
  const base = activeTab.value === 'effect' ? store.allEffects : store.allHeadphones;
  let items = base;
  if (activeTab.value === 'headphone') {
    if (selectedBrand.value !== '全部') {
      items = items.filter((x) => x.brand === selectedBrand.value || x.id === 'hp-none');
    }
    const q = query.value.trim().toLowerCase();
    if (q) {
      items = items.filter((x) =>
        `${x.brand || ''} ${x.name} ${x.badge} ${x.desc}`.toLowerCase().includes(q),
      );
    }
  }
  return items;
});

const pinnedList = computed(() => filteredList.value.filter((x) => store.isPinned(x.id)));
const normalList = computed(() => filteredList.value.filter((x) => !store.isPinned(x.id)));

function drawCurve() {
  const canvas = curveCanvas.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 320;
  const cssH = canvas.clientHeight || 110;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW;
  const h = cssH;
  ctx.clearRect(0, 0, w, h);

  const padX = 12;
  const padTop = 12;
  const padBottom = 18;
  const plotH = h - padTop - padBottom;
  const midY = padTop + plotH / 2;

  // Subtle horizontal guide lines (-6dB, 0dB, +6dB)
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (const ratio of [-0.6, 0.6]) {
    const gy = midY - ratio * (plotH / 2);
    ctx.beginPath();
    ctx.moveTo(padX, gy);
    ctx.lineTo(w - padX, gy);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(padX, midY);
  ctx.lineTo(w - padX, midY);
  ctx.stroke();
  ctx.setLineDash([]);

  const gains = editingItem.value ? editGains.value : store.combined.rawBands;
  const isHp = editingItem.value
    ? false
    : currentActiveProfile.value.kind === 'headphone' && currentActiveProfile.value.id !== 'hp-none';
  const color = store.bypassing ? '#cbd5e1' : isHp ? '#34d399' : '#ff8e53';

  const pts = gains.map((g, i) => ({
    x: padX + (i / (gains.length - 1)) * (w - padX * 2),
    y: midY - (Math.max(-10, Math.min(10, g)) / 10) * (plotH * 0.44),
  }));

  // Gradient fill
  const grad = ctx.createLinearGradient(0, padTop, 0, midY + plotH / 2);
  grad.addColorStop(
    0,
    store.bypassing
      ? 'rgba(203,213,225,0.14)'
      : isHp
        ? 'rgba(52,211,153,0.34)'
        : 'rgba(215,94,41,0.36)',
  );
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, midY);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  ctx.lineTo(pts[pts.length - 1].x, midY);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Curve stroke
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // Frequency labels & points
  ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  pts.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.8, 0, Math.PI * 2);
    ctx.fillStyle = '#fff5ea';
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fillText(SOUND_PROFILE_FREQS[i], p.x, h - 4);
  });
}

watch(
  () => [
    props.open,
    activeTab.value,
    store.combined.rawBands,
    store.bypassing,
    editGains.value,
    editingId.value,
  ],
  async () => {
    if (!props.open) return;
    await nextTick();
    drawCurve();
  },
  { deep: true },
);

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      editingId.value = null;
      store.setBypass(false);
      return;
    }
    await store.hydrate();
    if (!store.headphonePrompted) {
      showFirstTimePrompt.value = true;
    }
    await nextTick();
    drawCurve();
  },
);

onMounted(() => {
  void store.hydrate();
});

function handleFirstPrompt(enableCeramics: boolean) {
  store.markHeadphonePrompted();
  showFirstTimePrompt.value = false;
  if (enableCeramics) {
    store.selectProfile('hp-ceramics-u-ref', 'headphone');
    echoSystem.haptic('success');
  }
}

function isSelected(item: SoundProfileItem): boolean {
  return item.kind === 'effect'
    ? store.activeEffectId === item.id
    : store.activeHeadphoneId === item.id;
}

function selectCard(item: SoundProfileItem) {
  echoSystem.haptic('selection');
  store.selectProfile(item.id, item.kind);
}

function handleDuplicate(item: SoundProfileItem) {
  echoSystem.haptic('light');
  const copy = store.duplicateProfile(item);
  openEditor(copy);
  ui.showToast('已创建二创副本');
}

function openEditor(item: SoundProfileItem) {
  if (item.builtin) return;
  editingId.value = item.id;
  editName.value = item.name;
  editGains.value = [...item.gains];
}

function saveEditor() {
  if (!editingId.value) return;
  store.updateCustomProfile(editingId.value, { name: editName.value, gains: editGains.value });
  editingId.value = null;
  echoSystem.haptic('success');
  ui.showToast('已保存');
}

function onBandInput(idx: number, val: string) {
  const next = [...editGains.value];
  next[idx] = Number(val);
  editGains.value = next;
  if (editingId.value) {
    store.updateCustomProfile(editingId.value, { gains: next });
  }
}

function handleReset(item: SoundProfileItem) {
  echoSystem.haptic('selection');
  store.resetCustomProfile(item.id);
  if (editingId.value === item.id) {
    editGains.value = item.originGains ? [...item.originGains] : Array(10).fill(0);
  }
  ui.showToast('已重置曲线');
}

function handleDelete(item: SoundProfileItem) {
  if (item.builtin) return;
  echoSystem.haptic('medium');
  if (store.deleteCustomProfile(item.id)) {
    if (editingId.value === item.id) editingId.value = null;
    ui.showToast('已删除二创音效');
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="se-page">
      <div
        v-if="open"
        class="fixed inset-0 z-[150] flex flex-col text-white overflow-hidden se-page-bg"
      >
        <!-- Top Secondary Page Nav Bar: Back | 3 Icon-Only Tabs | A/B Bypass -->
        <header
          class="shrink-0 px-4 pb-3 flex items-center gap-2.5 border-b border-white/8"
          :style="{ paddingTop: 'calc(var(--safe-top, 0px) + 12px)' }"
        >
          <button
            type="button"
            class="w-9.5 h-9.5 rounded-full bg-white/10 border-0 text-white flex items-center justify-center shrink-0 am-tap"
            aria-label="返回"
            @click="editingItem ? (editingId = null) : emit('close')"
          >
            <Icon :icon="iconArrowLeft" class="w-5 h-5" />
          </button>

          <div
            class="flex-1 grid grid-cols-3 bg-white/10 rounded-[14px] p-[3px] relative"
            role="tablist"
            aria-label="音效模块切换"
          >
            <div
              class="absolute top-[3px] bottom-[3px] left-[3px] w-[calc(33.333%-2px)] rounded-[11px] bg-white transition-transform duration-240 ease-out shadow-sm"
              :style="{ transform: activeTab === 'headphone' ? 'translateX(100%)' : 'translateX(0)' }"
            />
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'effect'"
              aria-label="音效预设"
              class="relative z-10 h-8.5 border-0 bg-transparent flex items-center justify-center cursor-pointer transition-colors"
              :class="activeTab === 'effect' ? 'text-[#121620]' : 'text-white/70'"
              @click="echoSystem.haptic('selection'); activeTab = 'effect'; editingId = null"
            >
              <Icon :icon="iconAdjustments" class="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'headphone'"
              aria-label="耳机适配"
              class="relative z-10 h-8.5 border-0 bg-transparent flex items-center justify-center cursor-pointer transition-colors"
              :class="activeTab === 'headphone' ? 'text-[#121620]' : 'text-white/70'"
              @click="echoSystem.haptic('selection'); activeTab = 'headphone'; editingId = null"
            >
              <Icon :icon="iconHeadphones" class="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              aria-label="空间与引擎"
              class="relative z-10 h-8.5 border-0 bg-transparent flex items-center justify-center cursor-pointer transition-colors text-white/70"
              @click="echoSystem.haptic('selection'); emit('close'); emit('openLegacy')"
            >
              <Icon :icon="iconSparkles" class="w-4.5 h-4.5" />
            </button>
          </div>

          <button
            type="button"
            class="h-9.5 px-3 rounded-full text-[11.5px] font-bold border border-white/15 cursor-pointer shrink-0 transition-colors"
            :class="store.bypassing ? 'bg-white text-[#121620]' : 'bg-white/10 text-white/90'"
            @pointerdown="store.setBypass(true)"
            @pointerup="store.setBypass(false)"
            @pointerleave="store.setBypass(false)"
            @pointercancel="store.setBypass(false)"
          >
            A/B
          </button>
        </header>

        <!-- Scrollable Body -->
        <main
          class="flex-1 min-h-0 overflow-y-auto px-4 pt-3.5"
          :style="{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }"
        >
          <!-- Large Live Frequency Response Stage -->
          <section class="rounded-3xl bg-black/32 border border-white/10 p-3.5 mb-3.5 shadow-inner">
            <div class="flex items-center justify-between text-[11.5px] mb-1.5">
              <span class="font-semibold text-white/80 flex items-center gap-1.5">
                <Icon
                  :icon="iconWaveSine"
                  class="w-4 h-4"
                  :class="currentActiveProfile.kind === 'headphone' && currentActiveProfile.id !== 'hp-none' ? 'text-[#34d399]' : 'text-[#ff8e53]'"
                />
                {{ store.bypassing ? '对比中 · 原声直通' : editingItem ? '二创实时曲线' : '当前频响曲线' }}
              </span>
              <span class="tabular-nums font-semibold px-2 py-0.5 rounded-full bg-white/8 text-[#ffbb96] text-[10.5px]">
                Preamp {{ store.combined.preampDb.toFixed(1) }} dB
              </span>
            </div>
            <canvas ref="curveCanvas" class="w-full h-[112px] block" />

            <!-- Single Active Selection Bar (Mutually Exclusive) -->
            <div v-if="!editingItem" class="mt-2.5">
              <div
                class="p-2.5 rounded-2xl border flex items-center gap-2.5 transition-colors"
                :class="
                  currentActiveProfile.id === 'fx-flat'
                    ? 'bg-white/6 border-white/10'
                    : currentActiveProfile.kind === 'headphone'
                      ? 'bg-[#10b981]/16 border-[#34d399]/55'
                      : 'bg-[#d75e29]/18 border-[#d75e29]/60'
                "
              >
                <span
                  class="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                  :class="
                    currentActiveProfile.id === 'fx-flat'
                      ? 'bg-white/10 text-white/75'
                      : currentActiveProfile.kind === 'headphone'
                        ? 'bg-[#10b981]/24 text-[#6ee7b7]'
                        : 'bg-[#d75e29]/24 text-[#ffb38a]'
                  "
                >
                  <Icon :icon="currentActiveProfile.kind === 'headphone' ? iconHeadphones : iconAdjustments" class="w-4 h-4" />
                </span>
                <div class="min-w-0 flex-1">
                  <div class="text-[10px] text-white/50 font-medium">
                    {{ currentActiveProfile.id === 'fx-flat' ? '当前状态' : currentActiveProfile.kind === 'headphone' ? '当前耳机适配' : '当前音效' }}
                  </div>
                  <div class="text-[12.5px] font-bold text-white truncate">{{ currentActiveProfile.name }}</div>
                </div>
                <button
                  v-if="store.hasActiveProfile"
                  type="button"
                  class="w-8 h-8 rounded-xl bg-white/10 border-0 text-white/80 flex items-center justify-center shrink-0 am-tap"
                  aria-label="恢复原声直通"
                  @click="echoSystem.haptic('selection'); store.selectProfile('fx-flat', 'effect')"
                >
                  <Icon :icon="iconRotateClockwise" class="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          <!-- Full-Width 10-band EQ Editor -->
          <section v-if="editingItem" class="space-y-3.5">
            <div class="flex items-center gap-2">
              <input
                v-model="editName"
                type="text"
                class="flex-1 h-10 rounded-xl bg-white/8 border border-white/12 px-3 text-[13.5px] text-white outline-none"
                placeholder="输入音效名称"
              />
              <button
                type="button"
                class="w-10 h-10 rounded-xl bg-white/10 text-white/90 border-0 inline-flex items-center justify-center shrink-0 am-tap"
                aria-label="重置"
                @click="handleReset(editingItem)"
              >
                <Icon :icon="iconRotateClockwise" class="w-4.5 h-4.5" />
              </button>
              <button
                type="button"
                class="w-10 h-10 rounded-xl bg-[#d75e29] text-white border-0 inline-flex items-center justify-center shrink-0 am-tap"
                aria-label="完成"
                @click="saveEditor"
              >
                <Icon :icon="iconCheck" class="w-4.5 h-4.5" />
              </button>
            </div>

            <div class="grid grid-cols-10 gap-1 px-2.5 py-4 rounded-3xl bg-black/30 border border-white/10">
              <div v-for="(freq, idx) in SOUND_PROFILE_FREQS" :key="freq" class="flex flex-col items-center gap-2">
                <span class="text-[10px] tabular-nums font-semibold text-[#ffbb96]">
                  {{ editGains[idx] >= 0 ? '+' : '' }}{{ editGains[idx].toFixed(1) }}
                </span>
                <input
                  type="range"
                  min="-10"
                  max="10"
                  step="0.5"
                  :value="editGains[idx]"
                  class="se-eq-slider"
                  @input="onBandInput(idx, ($event.target as HTMLInputElement).value)"
                />
                <span class="text-[10px] text-white/55">{{ freq }}</span>
              </div>
            </div>
          </section>

          <!-- Rich Full-Page List View -->
          <template v-else>
            <!-- Headphone Search & Brand Filter -->
            <div v-if="activeTab === 'headphone'" class="space-y-2.5 mb-3">
              <input
                v-model="query"
                type="text"
                class="w-full h-9.5 rounded-xl bg-white/8 border border-white/10 px-3.5 text-[13px] text-white placeholder-white/40 outline-none"
                placeholder="搜索耳机品牌或型号（如 Ceramics-U、XM5、AirPods）"
              />
              <div class="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  v-for="brand in HEADPHONE_BRANDS"
                  :key="brand"
                  type="button"
                  class="px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  :class="selectedBrand === brand ? 'bg-[#10b981]/22 border-[#34d399]/60 text-[#a7f3d0]' : 'bg-white/6 border-white/10 text-white/65'"
                  @click="echoSystem.haptic('selection'); selectedBrand = brand"
                >
                  {{ brand }}
                </button>
              </div>
            </div>

            <!-- Pinned Section -->
            <div v-if="pinnedList.length" class="mb-4">
              <div class="text-[11.5px] font-bold text-white/48 px-1 mb-2 flex justify-between">
                <span>已置顶</span>
                <span>{{ pinnedList.length }}</span>
              </div>
              <div class="space-y-2">
                <div
                  v-for="item in pinnedList"
                  :key="`pin-${item.id}`"
                  class="p-3 rounded-2xl border flex items-center gap-3 cursor-pointer transition-all am-tap"
                  :class="
                    isSelected(item)
                      ? item.kind === 'headphone'
                        ? 'bg-[#10b981]/18 border-[#34d399] shadow-lg shadow-emerald-950/30'
                        : 'bg-[#d75e29]/20 border-[#ff8e53] shadow-lg shadow-orange-950/35'
                      : 'bg-white/6 border-white/6'
                  "
                  @click="selectCard(item)"
                >
                  <span
                    class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors"
                    :class="
                      isSelected(item)
                        ? item.kind === 'headphone'
                          ? 'bg-[#10b981] text-[#052e1c]'
                          : 'bg-[#d75e29] text-white'
                        : 'bg-white/8 text-white/70'
                    "
                  >
                    <Icon :icon="item.kind === 'headphone' ? iconHeadphones : iconWaveSine" class="w-5 h-5" />
                  </span>

                  <div class="min-w-0 flex-1">
                    <div class="text-[14px] font-semibold flex items-center gap-1.5 flex-wrap">
                      <span class="truncate">{{ item.name }}</span>
                      <span
                        class="text-[9.5px] px-1.5 py-0.5 rounded-full font-semibold"
                        :class="item.kind === 'headphone' ? 'bg-[#10b981]/20 text-[#6ee7b7]' : 'bg-[#d75e29]/22 text-[#ffb38a]'"
                      >
                        {{ item.badge }}
                      </span>
                    </div>
                    <div class="text-[11.5px] text-white/55 truncate mt-0.5">{{ item.desc }}</div>
                  </div>

                  <div class="flex items-center gap-0.5 shrink-0" @click.stop>
                    <button
                      v-if="!item.builtin"
                      type="button"
                      class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                      aria-label="编辑"
                      @click="openEditor(item)"
                    >
                      <Icon :icon="iconEdit" class="w-3.5 h-3.5" />
                    </button>
                    <button
                      v-if="!item.builtin"
                      type="button"
                      class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                      aria-label="重置"
                      @click="handleReset(item)"
                    >
                      <Icon :icon="iconRotateClockwise" class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                      aria-label="复制二创"
                      @click="handleDuplicate(item)"
                    >
                      <Icon :icon="iconCopy" class="w-3.5 h-3.5" />
                    </button>
                    <button
                      v-if="!item.builtin"
                      type="button"
                      class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-red-400/90 flex items-center justify-center am-tap"
                      aria-label="删除"
                      @click="handleDelete(item)"
                    >
                      <Icon :icon="iconTrash" class="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      class="w-7.5 h-7.5 rounded-lg bg-[#d75e29]/22 border-0 text-[#ff9c6e] flex items-center justify-center am-tap"
                      aria-label="取消置顶"
                      @click="echoSystem.haptic('selection'); store.togglePin(item.id)"
                    >
                      <Icon :icon="iconPinFilled" class="w-3.5 h-3.5" />
                    </button>
                    <Icon
                      v-if="isSelected(item)"
                      :icon="iconCircleCheckFilled"
                      class="w-5.5 h-5.5 ml-0.5 shrink-0"
                      :class="item.kind === 'headphone' ? 'text-[#34d399]' : 'text-[#ff8e53]'"
                    />
                  </div>
                </div>
              </div>
            </div>

            <!-- Normal Section -->
            <div>
              <div class="text-[11.5px] font-bold text-white/48 px-1 mb-2 flex justify-between">
                <span>{{ activeTab === 'headphone' ? '主流耳机频响校正库' : '精品调校预设' }}</span>
                <span>{{ normalList.length }}</span>
              </div>
              <div class="space-y-2">
                <div
                  v-for="item in normalList"
                  :key="item.id"
                  class="p-3 rounded-2xl border flex items-center gap-3 cursor-pointer transition-all am-tap"
                  :class="
                    isSelected(item)
                      ? item.kind === 'headphone'
                        ? 'bg-[#10b981]/18 border-[#34d399] shadow-lg shadow-emerald-950/30'
                        : 'bg-[#d75e29]/20 border-[#ff8e53] shadow-lg shadow-orange-950/35'
                      : 'bg-white/6 border-white/6'
                  "
                  @click="selectCard(item)"
                >
                  <span
                    class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors"
                    :class="
                      isSelected(item)
                        ? item.kind === 'headphone'
                          ? 'bg-[#10b981] text-[#052e1c]'
                          : 'bg-[#d75e29] text-white'
                        : 'bg-white/8 text-white/70'
                    "
                  >
                    <Icon :icon="item.kind === 'headphone' ? iconHeadphones : iconWaveSine" class="w-5 h-5" />
                  </span>

                  <div class="min-w-0 flex-1">
                    <div class="text-[14px] font-semibold flex items-center gap-1.5 flex-wrap">
                      <span class="truncate">{{ item.name }}</span>
                      <span
                        class="text-[9.5px] px-1.5 py-0.5 rounded-full font-semibold"
                        :class="item.kind === 'headphone' ? 'bg-[#10b981]/20 text-[#6ee7b7]' : 'bg-[#d75e29]/22 text-[#ffb38a]'"
                      >
                        {{ item.badge }}
                      </span>
                    </div>
                    <div class="text-[11.5px] text-white/55 truncate mt-0.5">{{ item.desc }}</div>
                  </div>

                  <div class="flex items-center gap-0.5 shrink-0" @click.stop>
                    <template v-if="item.id !== 'fx-flat' && item.id !== 'hp-none'">
                      <button
                        v-if="!item.builtin"
                        type="button"
                        class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                        aria-label="编辑"
                        @click="openEditor(item)"
                      >
                        <Icon :icon="iconEdit" class="w-3.5 h-3.5" />
                      </button>
                      <button
                        v-if="!item.builtin"
                        type="button"
                        class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                        aria-label="重置"
                        @click="handleReset(item)"
                      >
                        <Icon :icon="iconRotateClockwise" class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/65 flex items-center justify-center am-tap"
                        aria-label="复制二创"
                        @click="handleDuplicate(item)"
                      >
                        <Icon :icon="iconCopy" class="w-3.5 h-3.5" />
                      </button>
                      <button
                        v-if="!item.builtin"
                        type="button"
                        class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-red-400/90 flex items-center justify-center am-tap"
                        aria-label="删除"
                        @click="handleDelete(item)"
                      >
                        <Icon :icon="iconTrash" class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        class="w-7.5 h-7.5 rounded-lg bg-transparent border-0 text-white/40 flex items-center justify-center am-tap"
                        aria-label="置顶"
                        @click="echoSystem.haptic('selection'); store.togglePin(item.id)"
                      >
                        <Icon :icon="iconPin" class="w-3.5 h-3.5" />
                      </button>
                    </template>
                    <Icon
                      v-if="isSelected(item)"
                      :icon="iconCircleCheckFilled"
                      class="w-5.5 h-5.5 ml-0.5 shrink-0"
                      :class="item.kind === 'headphone' ? 'text-[#34d399]' : 'text-[#ff8e53]'"
                    />
                  </div>
                </div>
              </div>
            </div>
          </template>
        </main>

        <!-- Strictly One-Time Headphone Prompt Overlay -->
        <div
          v-if="showFirstTimePrompt"
          class="absolute inset-0 bg-black/68 backdrop-blur-md flex items-center justify-center p-6 z-30"
        >
          <div class="w-full max-w-[340px] rounded-3xl bg-[#181c26] border border-white/12 p-5 space-y-3.5 shadow-2xl">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#10b981]/18 text-[#6ee7b7] text-[11px] font-semibold">
              <Icon :icon="iconHeadphones" class="w-3.5 h-3.5" />
              <span>仅首次提示</span>
            </div>
            <div>
              <h3 class="text-[17px] font-bold m-0">是否启用弱水时砂 Ceramics-U 适配？</h3>
              <p class="text-[12.5px] text-white/60 mt-1.5 mb-0 leading-relaxed">
                无论现在是否开启，之后打开 App 都不会再弹窗提醒；你可随时在播放界面底部切换。
              </p>
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                class="h-10.5 rounded-xl bg-white/10 text-white/85 text-[13px] font-semibold border-0 am-tap"
                @click="handleFirstPrompt(false)"
              >
                暂不开启
              </button>
              <button
                type="button"
                class="h-10.5 rounded-xl bg-[#d75e29] text-white text-[13px] font-semibold border-0 am-tap"
                @click="handleFirstPrompt(true)"
              >
                启用并记住
              </button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.se-page-bg {
  background:
    radial-gradient(480px 320px at 18% 0%, rgba(215, 94, 41, 0.22), transparent 65%),
    radial-gradient(440px 340px at 90% 100%, rgba(16, 185, 129, 0.14), transparent 65%),
    #0e121a;
}

.se-page-enter-active,
.se-page-leave-active {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
}
.se-page-enter-from,
.se-page-leave-to {
  transform: translateX(100%);
  opacity: 0.6;
}

.se-eq-slider {
  writing-mode: vertical-lr;
  direction: rtl;
  width: 24px;
  height: 186px;
  accent-color: #d75e29;
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}
</style>
