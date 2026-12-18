<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { Icon } from '@iconify/vue';
import iconLock from '@iconify/icons-tabler/lock';
import iconPlaylistAdd from '@iconify/icons-tabler/playlist-add';
import iconX from '@iconify/icons-tabler/x';
import type { PlaylistSummary } from '@/types/music';
import { useAccountsStore } from '@/stores/accounts';
import { usePlaylistsStore } from '@/stores/playlists';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';

export interface AnchorBox {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    anchorRect?: AnchorBox | null;
    align?: 'right' | 'left';
  }>(),
  {
    anchorRect: null,
    align: 'right',
  },
);

const emit = defineEmits<{
  close: [];
  created: [playlist: PlaylistSummary];
}>();

const accounts = useAccountsStore();
const playlistsStore = usePlaylistsStore();
const ui = useUiStore();
const { t } = useI18n();

const popoverRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const name = ref('');
const isPrivate = ref(false);
const submitting = ref(false);

const POPOVER_W = 316;
const POPOVER_H = 224;

const popoverStyle = computed(() => {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const r = props.anchorRect;
  if (!r) {
    return {
      left: `${Math.max(16, Math.round((vw - POPOVER_W) / 2))}px`,
      top: '120px',
      width: `${POPOVER_W}px`,
    };
  }
  const preferredLeft = props.align === 'right' ? r.right - POPOVER_W : r.left;
  const left = Math.max(12, Math.min(preferredLeft, vw - POPOVER_W - 12));
  const belowTop = r.bottom + 8;
  const fitsBelow = belowTop + POPOVER_H <= vh - 96;
  const top = fitsBelow
    ? belowTop
    : Math.max(56, Math.min(r.top - POPOVER_H - 8, vh - POPOVER_H - 16));
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${POPOVER_W}px`,
  };
});

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      name.value = '';
      isPrivate.value = false;
      void nextTick(() => {
        inputRef.value?.focus();
      });
    }
  },
);

function handleClose() {
  if (submitting.value) return;
  emit('close');
}

async function handleSubmit() {
  const cleanName = name.value.trim();
  if (!cleanName || submitting.value) return;
  if (!accounts.isLoggedIn) {
    emit('close');
    ui.loginModalOpen = true;
    return;
  }
  submitting.value = true;
  try {
    const created = await playlistsStore.createPlaylist({
      name: cleanName,
      isPrivate: isPrivate.value,
    });
    ui.showToast(t('playlist.createdToast', { name: cleanName }));
    if (created) emit('created', created);
    emit('close');
  } catch (err: any) {
    ui.showToast(err?.message || t('playlist.actionFailed'), 3000);
  } finally {
    submitting.value = false;
  }
}

function onGlobalMouseDown(e: MouseEvent) {
  if (!props.open) return;
  const target = e.target as Node | null;
  if (popoverRef.value && target && !popoverRef.value.contains(target)) {
    handleClose();
  }
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.stopImmediatePropagation();
    e.preventDefault();
    handleClose();
  }
}

onMounted(() => {
  window.addEventListener('mousedown', onGlobalMouseDown);
  window.addEventListener('keydown', onGlobalKeyDown, true);
});

onUnmounted(() => {
  window.removeEventListener('mousedown', onGlobalMouseDown);
  window.removeEventListener('keydown', onGlobalKeyDown, true);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="dt-popover">
      <div
        v-if="open"
        ref="popoverRef"
        class="dt-popover fixed z-[135] rounded-[20px] p-4 space-y-3.5 select-none"
        :style="popoverStyle"
        data-desktop-create-playlist-popover
        @mousedown.stop
        @click.stop
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-7 h-7 rounded-[9px] bg-[var(--bg-subtle)] am-accent-text flex items-center justify-center shrink-0">
              <Icon :icon="iconPlaylistAdd" class="w-4 h-4" />
            </span>
            <h3 class="text-[14px] font-bold text-[var(--text-primary)] m-0 truncate">
              {{ t('playlist.newBtn') }}
            </h3>
          </div>
          <button
            type="button"
            class="w-6.5 h-6.5 rounded-full border-0 bg-[var(--bg-subtle)] hover:bg-[var(--dt-hover-row)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer transition-colors"
            :aria-label="t('common.close')"
            @click="handleClose"
          >
            <Icon :icon="iconX" class="w-3.5 h-3.5" />
          </button>
        </div>

        <form class="space-y-3" @submit.prevent="handleSubmit">
          <input
            ref="inputRef"
            v-model="name"
            type="text"
            maxlength="40"
            :placeholder="t('playlist.namePlaceholder')"
            class="w-full h-9.5 px-3.5 rounded-[11px] bg-[var(--bg-subtle)] text-[13px] text-[var(--text-primary)] border border-[var(--hairline)] focus:border-[var(--accent)] outline-none transition-colors"
            data-create-playlist-input
          />

          <label class="flex items-center justify-between gap-2.5 rounded-[12px] bg-[var(--bg-subtle)]/55 px-3 py-2 cursor-pointer">
            <div class="flex items-center gap-2 min-w-0">
              <Icon :icon="iconLock" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
              <div class="min-w-0">
                <div class="text-[12px] font-semibold text-[var(--text-primary)] leading-tight">
                  {{ t('playlist.privateToggle') }}
                </div>
                <div class="text-[10.5px] text-[var(--text-secondary)] leading-tight mt-0.5">
                  {{ t('playlist.privateSub') }}
                </div>
              </div>
            </div>
            <input v-model="isPrivate" type="checkbox" class="ios-switch shrink-0" />
          </label>

          <div class="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              class="h-8 px-3.5 rounded-full border-0 bg-[var(--bg-subtle)] hover:bg-[var(--dt-hover-row)] text-[var(--text-primary)] text-[12px] font-semibold cursor-pointer transition-colors"
              :disabled="submitting"
              @click="handleClose"
            >
              {{ t('common.cancel') }}
            </button>
            <button
              type="submit"
              class="dt-spring-press h-8 px-4 rounded-full border-0 bg-[var(--accent)] text-[var(--accent-fg)] text-[12px] font-semibold cursor-pointer disabled:opacity-45"
              :disabled="submitting || !name.trim()"
              data-create-playlist-submit
            >
              {{ submitting ? t('common.loading') : t('playlist.createConfirm') }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>
