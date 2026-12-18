<script setup lang="ts">
import { Icon } from '@iconify/vue';
import iconHeartFilled from '@iconify/icons-tabler/heart-filled';
import { useI18n } from '@/i18n';
import { usePlayerStore } from '@/stores/player';
import { useHomeSongRows } from '@/composables/useHomeSongRows';
import HomeMediaShelf from './HomeMediaShelf.vue';

const emit = defineEmits<{ open: [] }>();
const { t } = useI18n();
const player = usePlayerStore();

const { describe, play } = useHomeSongRows(iconHeartFilled, '#fa2d48');
</script>

<template>
  <HomeMediaShelf
    kind="favorites" data-home-favorites-card :title="t('home.myFavorites')"
    :items="player.deviceFavoriteSongs" :describe="describe" @play="play(player.deviceFavoriteSongs, $event, 'favorites')" @open="emit('open')"
  >
    <template #empty>
      <button type="button" class="empty-favorites" @click="emit('open')">
        <Icon :icon="iconHeartFilled" class="w-5 h-5 shrink-0 text-[#fa2d48]" />
        {{ t('home.favoritesEmpty') }}
      </button>
    </template>
  </HomeMediaShelf>
</template>
