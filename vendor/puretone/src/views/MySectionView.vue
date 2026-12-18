<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconChevronLeft from '@iconify/icons-tabler/chevron-left';
import { useI18n } from '@/i18n';

const SettingsTabPanel = defineAsyncComponent(() => import('@/components/SettingsTabPanel.vue'));
const PluginHubTab = defineAsyncComponent(() => import('@/components/PluginHubTab.vue'));
const router = useRouter();
const route = useRoute();
const { t } = useI18n();
const preferences = route.name === 'my-settings';
const title = computed(() => t(preferences ? 'profile.tab.settings' : 'profile.tab.plugins'));
</script>

<template>
  <div class="h-full flex flex-col bg-[var(--bg-canvas)]">
    <header class="pt-[var(--safe-top)] shrink-0">
      <div class="flex items-center justify-between h-11 px-3">
        <button type="button" class="flex items-center am-accent-text am-tap h-11 bg-transparent border-0" @click="router.back()">
          <Icon :icon="iconChevronLeft" class="w-6 h-6" />{{ t('common.back') }}
        </button>
        <h1 class="m-0 text-[17px] font-semibold">{{ title }}</h1>
        <span class="w-14" aria-hidden="true" />
      </div>
    </header>
    <div class="flex-1 min-h-0 am-scroll">
      <div class="max-w-3xl mx-auto px-4 pt-4 pb-6 space-y-4">
        <SettingsTabPanel v-if="preferences" active @switch-to-plugins="router.push('/me/plugins')" />
        <PluginHubTab v-else visible />
      </div>
    </div>
  </div>
</template>
