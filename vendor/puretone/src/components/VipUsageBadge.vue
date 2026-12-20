<script setup lang="ts">
import type { NeteaseGrant } from '@/services/playback/neteaseUsage';
defineProps<{ grant?: NeteaseGrant }>();
</script>

<template>
  <span data-vip-badge :aria-label="grant === 'timed' ? '网易云限时畅听' : grant ? '网易云 VIP' : '酷狗 VIP'"
    class="vip-usage-badge">{{ grant === 'timed' ? '限时畅听' : 'VIP' }}</span>
</template>

<style scoped>
.vip-usage-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
  padding: 0 4px;
  height: 12px;
  border-radius: 4px;
  color: #553506;
  background: linear-gradient(115deg, #ffebac, #edbc52);
  box-shadow: inset 0 0 0 1px rgba(133, 86, 7, 0.16);
  font: 750 8.5px/1 system-ui, sans-serif;
  letter-spacing: 0.04em;
}
</style>
