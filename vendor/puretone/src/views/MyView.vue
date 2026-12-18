<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconSearch from '@iconify/icons-tabler/search';
import iconSettings from '@iconify/icons-tabler/settings';
import { useI18n } from '@/i18n';
import { useAccountsStore } from '@/stores/accounts';
import { useHotSearchStore } from '@/stores/hotSearch';
import { usePlayerStore } from '@/stores/player';
import ProfileContent from '@/components/ProfileContent.vue';

const { t } = useI18n();
const router = useRouter();
const accounts = useAccountsStore();
const hot = useHotSearchStore();
const player = usePlayerStore();
const rotation = ref(0);
const hint = computed(() => {
  const songs = player.filterDislikedSongs(hot.suggestions);
  return songs.length ? songs[rotation.value % songs.length].title : '';
});
function openSearch() {
  hot.entry = { keyword: hint.value };
  void router.push('/search');
}
let timer: ReturnType<typeof setInterval> | undefined;
onUnmounted(() => clearInterval(timer));
onMounted(() => {
  void hot.refresh();
  timer = setInterval(() => {
    if (document.hidden) return;
    rotation.value++;
    void hot.refresh();
  }, 6000);
  if (accounts.activeAccount) void accounts.refreshAccountProfile(accounts.activeAccount.userid);
});
</script>

<template>
  <div class="h-full flex flex-col bg-[var(--bg-canvas)]" data-my-page>
    <header class="pt-[calc(var(--safe-top)+10px)] shrink-0">
      <div class="max-w-3xl mx-auto px-3 pb-2 flex items-center justify-between">
        <button
          class="ml-1 mr-2 flex-1 min-w-0 h-11 px-3 flex items-center gap-2 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--hairline)] text-[var(--text-secondary)] text-left am-tap"
          type="button" :aria-label="t('nav.search')" data-my-search @click="openSearch"
        >
          <Icon :icon="iconSearch" class="w-4.5 h-4.5 shrink-0" />
          <span class="truncate text-[15px]">{{ hint || t('search.placeholder') }}</span>
        </button>
        <button
          class="w-11 h-11 flex items-center justify-center bg-transparent border-0 am-accent-text am-tap"
          type="button" :aria-label="t('profile.tab.settings')" data-my-settings @click="router.push('/me/settings')"
        >
          <Icon :icon="iconSettings" class="w-6 h-6" />
        </button>
      </div>
    </header>
    <div class="am-scroll flex-1 min-h-0">
      <div class="max-w-3xl mx-auto px-4 pb-5 space-y-4">
        <ProfileContent />
      </div>
    </div>
  </div>
</template>
