<script setup lang="ts">
import { computed, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import { useVipHistoryStore } from '@/stores/vipHistory';
import type { Song } from '@/types/music';
import VipUsageBadge from './VipUsageBadge.vue';

const emit = defineEmits<{ play: [song: Song] }>();
const history = useVipHistoryStore();
const limit = ref(20);
const visible = computed(() => history.songs.slice(0, limit.value));
</script>

<template>
  <div class="space-y-2" data-vip-usage>
    <div v-if="!visible.length" class="py-6 text-center text-[12.5px] text-[var(--text-secondary)]">
      暂无 VIP 歌曲
    </div>
    <button
      v-for="item in visible" :key="item.song.hash || item.song.id"
      type="button" data-vip-usage-item @click="emit('play', item.song)"
      class="w-full flex items-center gap-2.5 text-left border-0 p-2 rounded-[14px] bg-[var(--bg-subtle)]/42 am-tap"
    >
      <span class="w-10 h-10 rounded-[10px] overflow-hidden shrink-0 flex items-center justify-center bg-[var(--bg-subtle)]">
        <img v-if="item.song.coverUrl" :src="item.song.coverUrl" loading="lazy" alt="" class="w-full h-full object-cover" />
        <Icon v-else :icon="iconMusic" class="w-4 h-4 text-[var(--text-tertiary)]" />
      </span>
      <span class="flex-1 min-w-0">
        <span class="flex items-center gap-1.5 text-[13px] font-bold text-[var(--text-primary)]">
          <span class="truncate">{{ item.song.title }}</span>
          <VipUsageBadge :grant="item.source === 'netease' ? (item.timedCount === item.count ? 'timed' : 'member') : undefined" />
        </span>
        <span class="block truncate mt-0.5 text-[11px] text-[var(--text-secondary)]">{{ item.song.artist }}</span>
      </span>
      <Icon :icon="iconPlayerPlayFilled" class="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" />
    </button>
    <button v-if="limit < history.songs.length" type="button" @click="limit += 20"
      class="w-full h-10 border-0 bg-transparent am-accent-text text-[13px] font-semibold">查看更多歌曲</button>
  </div>
</template>
