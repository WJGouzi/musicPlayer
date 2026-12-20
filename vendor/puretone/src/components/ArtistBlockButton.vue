<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import iconBan from '@iconify/icons-tabler/ban';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { useBlockedArtistsStore } from '@/stores/blockedArtists';
import { useUiStore } from '@/stores/ui';

const props = defineProps<{ artistId: string; name: string }>();
const blocked = useBlockedArtistsStore();
const ui = useUiStore();
const { t } = useI18n();
const active = computed(() => blocked.has(props.artistId));

async function toggle() {
  try {
    const result = await blocked.toggle({ id: props.artistId, name: props.name });
    if (result === undefined) return;
    echoSystem.haptic('selection');
    ui.showToast(result ? t('artist.blockSuccess') : t('artist.unblockSuccess'));
  } catch {
    ui.showToast(t('artist.blockFailed'));
  }
}
</script>

<template>
  <button
    type="button"
    class="h-9 px-3 rounded-full text-[13px] font-semibold border-0 inline-flex items-center justify-center gap-1.5 am-tap shrink-0 transition-colors disabled:opacity-50"
    :class="active ? 'bg-[var(--accent)]/15 am-accent-text' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'"
    :disabled="blocked.saving || !artistId || artistId === '0' || (!active && (!name.trim() || name === '未知歌手'))"
    :aria-pressed="active"
    @click="toggle"
  >
    <Icon :icon="iconBan" class="w-4 h-4" />
    <span>{{ active ? t('artist.unblock') : t('artist.block') }}</span>
  </button>
</template>
