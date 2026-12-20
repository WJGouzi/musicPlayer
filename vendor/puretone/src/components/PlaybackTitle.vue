<script setup lang="ts">
import VipUsageBadge from './VipUsageBadge.vue';
import type { NeteaseGrant } from '@/services/playback/neteaseUsage';
defineProps<{ title: string; vip?: boolean; grant?: NeteaseGrant }>();
</script>

<template>
  <h1
    :key="title"
    class="playback-title"
    :title="title"
    tabindex="0"
    @touchstart.stop
    @touchmove.stop
    @touchend.stop
    @touchcancel.stop
  >{{ title }}<VipUsageBadge :grant="grant" v-if="vip" class="ml-1.5" /></h1>
</template>

<style scoped>
.playback-title {
  margin: 0;
  min-width: 0;
  line-height: 1.25;
  max-height: 2.5em;
  overflow-y: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  touch-action: pan-y;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: white;
}
</style>
