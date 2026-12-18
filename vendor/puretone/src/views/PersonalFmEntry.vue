<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { usePlayerStore } from '@/stores/player';

const player = usePlayerStore();
const router = useRouter();
onMounted(async () => {
  // 兼容旧的 /fm 链接；收起播放器后回到首页，而不是回到中间页。
  await router.replace('/home');
  void player.openPersonalFmPlayer();
});
</script>

<template><span hidden /></template>
