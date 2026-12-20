<script setup lang="ts">
import { computed } from 'vue';
import { Icon } from '@iconify/vue';
import iconCrown from '@iconify/icons-tabler/crown';
import iconLoader from '@iconify/icons-tabler/loader-2';
import { useAccountsStore } from '@/stores/accounts';
import { useDailyVipStore } from '@/stores/dailyVip';
import { useNetworkStore } from '@/stores/network';
import { useUiStore } from '@/stores/ui';
import { isFutureDate } from '@/services/kugou/accountProfileHelpers';

const accounts = useAccountsStore();
const vip = useDailyVipStore();
const network = useNetworkStore();
const ui = useUiStore();

const caption = computed(() => {
  if (vip.sessionRejected) return '登录已过期，请重新验证';
  if (!accounts.isLoggedIn) return '在听屿内验证手机号，下次自动登录';
  if (!network.isOnline) return '当前离线，联网后可继续领取';
  if (vip.busy) return vip.received ? '正在同步会员权益…' : '正在领取今日 VIP…';
  if (vip.result === 'verify') return '请先在酷狗概念版完成安全验证，再重试';
  if (vip.result === 'failed') return '领取未成功，请稍后重试或查看酷狗活动资格';
  if (vip.result === 'pending') return '上次领取中断，请手动重试';
  const end = accounts.activeAccount?.tvipEndTime;
  const tier = accounts.activeAccount?.vipTiers?.listenVip;
  const label = tier?.active && tier.endTime === end ? '畅听会员至 ' : '有效期至 ';
  const expiry = end && isFutureDate(end) ? label + end.slice(0, 16) : '';
  if (vip.received) return '今日已领 · ' + (expiry || '有效期待确认');
  return expiry || '每日领取资格以酷狗返回为准';
});

const label = computed(() => {
  if (vip.sessionRejected) return '重新登录';
  if (!accounts.isLoggedIn) return '登录酷狗';
  if (vip.busy) return vip.received ? '同步中' : '领取中';
  if (vip.received) return '刷新权益';
  return vip.result ? '重新领取' : '领取 VIP';
});

function handleAction() {
  if (!accounts.isLoggedIn || vip.sessionRejected) ui.loginModalOpen = true;
  else void vip.claim(true);
}
</script>

<template>
  <section class="rounded-[20px] bg-[var(--bg-card)] px-4 shadow-xs" data-daily-vip>
    <div class="flex items-center gap-3 py-3.5">
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-1.5 text-[15px] text-[var(--text-primary)] font-semibold">
          <Icon :icon="iconCrown" class="w-5 h-5 am-accent-text" />
          酷狗概念版 VIP
        </div>
        <p role="status" class="m-0 mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">{{ caption }}</p>
      </div>
      <button
        type="button" class="shrink-0 flex items-center gap-1 rounded-full px-4 h-10 border-0 am-tap am-accent-bg text-[var(--accent-fg)] text-[14px] font-semibold disabled:opacity-60"
        :disabled="accounts.isLoggedIn && !vip.sessionRejected && (vip.busy || !network.isOnline)" @click="handleAction"
      >
        <Icon v-if="vip.busy" :icon="iconLoader" class="w-4 h-4 animate-spin" />
        {{ label }}
      </button>
    </div>
    <button
      type="button" role="switch" :aria-checked="vip.enabled"
      class="flex items-center gap-2 justify-between w-full min-h-12 px-0 py-2 bg-transparent border-0 am-hairline-t text-[13px] text-[var(--text-primary)] text-left"
      @click="vip.setEnabled(!vip.enabled)"
    >
      每天首次打开听屿时自动领取
      <span class="relative w-11 h-[26px] rounded-full transition-colors shrink-0"
        :class="vip.enabled ? 'am-accent-bg' : 'bg-[var(--text-tertiary)]'">
        <span class="absolute left-[3px] top-[3px] w-5 h-5 rounded-full bg-white shadow-sm transition-transform"
          :class="{ 'translate-x-[18px]': vip.enabled }" />
      </span>
    </button>
    <p v-if="accounts.storageError || vip.storageError" class="m-0 pb-3 text-xs text-[var(--text-secondary)]">
      本机保存失败，重启后可能需要重新登录或设置。
    </p>
  </section>
</template>
