<template>
  <div class="list-skeleton" role="status" aria-label="正在加载歌曲">
    <div v-for="i in 7" :key="i" aria-hidden="true">
      <span class="placeholder-cover" />
      <div class="placeholder-text">
        <span :style="{ width: [63, 46, 78, 52][i % 4] + '%' }" />
        <span :style="{ width: [32, 22, 40][i % 3] + '%' }" />
      </div>
      <span class="placeholder-dot" />
    </div>
  </div>
</template>

<style scoped>
.list-skeleton {
  --shade: color-mix(in srgb, var(--text-primary) 13%, var(--bg-canvas));
  padding: 0 20px;
  animation: breathe 1.65s ease-in-out infinite alternate;
}
.list-skeleton > div { display: flex; gap: 13px; align-items: center; height: 64px; }
.list-skeleton span { display: block; background: var(--shade); border-radius: 6px; }
.placeholder-text { flex: 1; }
.placeholder-text span { height: 11px; }
.placeholder-text span + span { margin-top: 9px; height: 8px; opacity: .72; }
span.placeholder-cover {
  width: 46px;
  height: 46px;
  border-radius: 10px;
  background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 14%, var(--shade)), var(--shade));
}
.placeholder-dot { width: 4px; height: 4px; margin-right: 7px; box-shadow: 6px 0 var(--shade), -6px 0 var(--shade); }
@keyframes breathe { to { opacity: .56; } }
@media (prefers-reduced-motion: reduce) { .list-skeleton { animation: none; } }
</style>
