<script setup lang="ts">
import { computed, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconCheck from '@iconify/icons-tabler/check';
import iconPlus from '@iconify/icons-tabler/plus';
import iconTrash from '@iconify/icons-tabler/trash';
import iconChevronDown from '@iconify/icons-tabler/chevron-down';
import iconDevices from '@iconify/icons-tabler/devices';
import { useAccountsStore } from '@/stores/accounts';
import { useDailyVipStore } from '@/stores/dailyVip';
import { usePluginsStore } from '@/stores/plugins';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { pluginVisualSurfaceStyle, resolvePluginVisual } from '@/services/plugins/pluginUiMeta';
import DailyVipCard from './DailyVipCard.vue';
import ListeningStatsChart from './ListeningStatsChart.vue';
import LoginDevicesSheet from './LoginDevicesSheet.vue';

defineProps<{ accountOnly?: boolean }>();
const accounts = useAccountsStore();
const vip = useDailyVipStore();
const plugins = usePluginsStore();
const ui = useUiStore();
const { t } = useI18n();

const showAccountSwitcher = ref(false);
const devicesSheetOpen = ref(false);

const activeAcc = computed(() => accounts.activeAccount);

const genderLabel = computed(() => {
  const g = activeAcc.value?.gender;
  if (g === 1) return t('profile.genderMale');
  if (g === 0 || g === 2) return t('profile.genderFemale');
  return t('profile.genderSecret');
});

const regionLabel = computed(() => {
  const p = activeAcc.value?.province?.trim() || '';
  const c = activeAcc.value?.city?.trim() || '';
  if (p && c && p !== c) return `${p.replace(/[省市自治区]+$/, '')} · ${c.replace(/市$/, '')}`;
  return (p || c || '--').replace(/[省市自治区]+$/, '');
});

const shortRegionTag = computed(() => {
  const p = activeAcc.value?.province?.trim() || '';
  return p.replace(/[省市自治区特别行政区]+$/g, '');
});

const musicAgeLabel = computed(() => {
  const rt = activeAcc.value?.registerTime;
  if (!rt || rt <= 0) return '--';
  const start = new Date(rt > 1e11 ? rt : rt * 1000);
  const now = new Date();
  let years = now.getFullYear() - start.getFullYear();
  let months = now.getMonth() - start.getMonth();
  let days = now.getDate() - start.getDate();
  if (days < 0) {
    months -= 1;
    days += 30;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years < 0) return '--';
  if (years > 0) return t('profile.ageYM', { y: years, m: months });
  return t('profile.ageMD', { m: months, d: days });
});

const kugouListenDurationLabel = computed(() => {
  const mins = activeAcc.value?.listenDurationMin;
  if (!mins || mins <= 0) return '--';
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMin = Math.floor(mins % 60);
  // Concise format (e.g. "73天12时") guarantees zero ellipsis truncation on compact mobile cards!
  if (days > 0) return hours > 0 ? `${days}天${hours}时` : `${days}天`;
  if (hours > 0) return remMin > 0 ? `${hours}时${remMin}分` : `${hours}小时`;
  return t('profile.durM', { m: remMin });
});

const compactMetaLine = computed(() => {
  const acc = activeAcc.value;
  if (!acc) return '';
  const parts: string[] = [`UID ${acc.userid}`];
  if (shortRegionTag.value) {
    parts.push(`${genderLabel.value} · ${shortRegionTag.value}`);
  }
  return parts.join(' · ');
});
</script>

<template>
  <!-- Apple Music Replay Editorial Profile Hero Card (Light/Dark Dual-Mode Airy Frosted Glass) -->
  <section v-if="accountOnly && accounts.isLoggedIn" class="profile-hero-card" data-profile-hero-card>
    <img
      v-if="activeAcc?.avatar"
      :src="activeAcc.avatar"
      class="profile-hero-blur"
      alt=""
      aria-hidden="true"
    />
    <div class="profile-hero-scrim" aria-hidden="true" />

    <div v-if="activeAcc" class="relative z-[1] px-4 py-3.5 space-y-3">
      <!-- Compact Apple ID Identity Row (~45% shorter, zero nested bloat) -->
      <div class="flex items-center gap-3">
        <div class="w-12 h-12 rounded-full overflow-hidden profile-hero-avatar shrink-0 shadow-sm">
          <img v-if="activeAcc.avatar" :src="activeAcc.avatar" class="w-full h-full object-cover" alt="" />
          <div v-else class="w-full h-full flex items-center justify-center text-[17px] font-bold profile-hero-title">
            {{ activeAcc.nickname.slice(0, 1) }}
          </div>
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-[17px] font-bold profile-hero-title tracking-tight truncate">{{ activeAcc.nickname }}</span>
            <span
              v-if="activeAcc.isVip"
              class="px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold text-white shrink-0 leading-none"
              style="background: linear-gradient(90deg, #ff453a 0%, #ff9f0a 100%);"
            >
              VIP
            </span>
          </div>
          <div class="mt-0.5 text-[11.5px] profile-hero-muted tabular-nums truncate">
            {{ compactMetaLine }}
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="w-8 h-8 rounded-full profile-hero-sec-btn flex items-center justify-center am-tap"
            aria-label="登录设备管理"
            title="登录设备管理"
            data-profile-devices-btn
            @click="echoSystem.haptic('light'); devicesSheetOpen = true"
          >
            <Icon :icon="iconDevices" class="w-4 h-4" />
          </button>
          <button
            type="button"
            class="px-2.5 h-8 rounded-full profile-hero-sec-btn text-[12px] font-semibold inline-flex items-center gap-0.5 am-tap"
            @click="showAccountSwitcher = !showAccountSwitcher"
          >
            <span>{{ t('profile.switch') }}</span>
            <Icon
              :icon="iconChevronDown"
              class="w-3.5 h-3.5 transition-transform"
              :class="{ 'rotate-180': showAccountSwitcher }"
            />
          </button>
        </div>
      </div>

      <!-- Multi-Account Switcher Drawer -->
      <div v-if="showAccountSwitcher" class="rounded-[16px] profile-hero-drawer overflow-hidden">
        <div
          v-for="acc in accounts.accounts"
          :key="acc.userid"
          class="flex items-center gap-2.5 px-3 py-2 cursor-pointer profile-hero-drawer-row"
          @click="echoSystem.haptic('selection'); accounts.switchAccount(acc.userid); showAccountSwitcher = false"
        >
          <div class="w-7.5 h-7.5 rounded-full overflow-hidden profile-hero-pill shrink-0">
            <img v-if="acc.avatar" :src="acc.avatar" class="w-full h-full object-cover" alt="" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-[13px] font-semibold profile-hero-title truncate">{{ acc.nickname }}</div>
            <div class="text-[10.5px] profile-hero-muted truncate">
              {{ acc.tvipEndTime ? `VIP ${acc.tvipEndTime.slice(0, 10)}` : `UID ${acc.userid}` }}
            </div>
          </div>
          <Icon v-if="acc.userid === activeAcc.userid" :icon="iconCheck" class="w-4 h-4 am-accent-text shrink-0" />
          <button
            type="button"
            class="w-7 h-7 rounded-full bg-transparent border-0 flex items-center justify-center profile-hero-muted"
            aria-label="退出此账号"
            @click.stop="accounts.removeAccount(acc.userid)"
          >
            <Icon :icon="iconTrash" class="w-3.5 h-3.5" />
          </button>
        </div>
        <button
          type="button"
          class="w-full h-9.5 px-3 flex items-center justify-center gap-1.5 bg-transparent border-0 text-[12.5px] font-semibold am-accent-text am-tap"
          @click="ui.loginModalOpen = true"
        >
          <Icon :icon="iconPlus" class="w-3.5 h-3.5" />
          <span>{{ t('profile.addAccount') }}</span>
        </button>
      </div>

      <!-- Clean Open 3-Column Metrics Strip (NO clunky nested white cards, zero truncation!) -->
      <div class="grid grid-cols-3 profile-hero-metrics pt-2.5 text-center">
        <div class="px-1 min-w-0">
          <div class="text-[14px] font-bold profile-hero-title tabular-nums whitespace-nowrap">
            {{ kugouListenDurationLabel }}
          </div>
          <div class="text-[10.5px] profile-hero-muted mt-0.5 truncate">{{ t('profile.accountListen') }}</div>
        </div>
        <div class="px-1 min-w-0">
          <div class="text-[14px] font-bold profile-hero-title tabular-nums whitespace-nowrap">
            {{ musicAgeLabel }}
          </div>
          <div class="text-[10.5px] profile-hero-muted mt-0.5 truncate">{{ t('profile.musicAge') }}</div>
        </div>
        <div class="px-1 min-w-0">
          <div class="text-[14px] font-bold profile-hero-title tabular-nums whitespace-nowrap">
            Lv.{{ activeAcc.pGrade ?? '--' }}
          </div>
          <div class="text-[10.5px] profile-hero-muted mt-0.5 truncate">{{ t('profile.level') }}</div>
        </div>
      </div>

      <!-- Slim Inline Social Summary Line -->
      <div class="flex items-center justify-around profile-hero-social-inline pt-2 text-[11.5px] tabular-nums">
        <span class="profile-hero-muted">
          <strong class="font-semibold profile-hero-title">{{ activeAcc.friends ?? '--' }}</strong> {{ t('profile.friends') }}
        </span>
        <span class="profile-hero-muted">
          <strong class="font-semibold profile-hero-title">{{ activeAcc.follows ?? '--' }}</strong> {{ t('profile.follows') }}
        </span>
        <span class="profile-hero-muted">
          <strong class="font-semibold profile-hero-title">{{ activeAcc.fans ?? '--' }}</strong> {{ t('profile.fans') }}
        </span>
        <span class="profile-hero-muted">
          <strong class="font-semibold profile-hero-title">{{ activeAcc.visitors ?? '--' }}</strong> {{ t('profile.visitors') }}
        </span>
      </div>
    </div>
  </section>

  <DailyVipCard v-if="accountOnly || (accounts.activeAccount && vip.showOnProfile)" />

  <!-- Pinned Extension Quick-Launch Capsules (zero space when none pinned) -->
  <section v-if="!accountOnly && plugins.pinnedPanelPlugins.length" class="space-y-1.5" data-pinned-plugin-bar>
    <div class="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)] px-2">
      {{ t('plugins.pinnedQuickBar') }}
    </div>
    <div class="am-hscroll flex items-center gap-2 pb-0.5">
      <button
        v-for="item in plugins.pinnedPanelPlugins"
        :key="item.manifest.id"
        type="button"
        class="h-10 pl-2 pr-3.5 rounded-full bg-[var(--bg-card)] border border-[var(--hairline)] shadow-xs inline-flex items-center gap-2 shrink-0 am-tap"
        @click="echoSystem.haptic('light'); plugins.openPluginDetail(item.manifest.id)"
      >
        <span
          class="w-6.5 h-6.5 rounded-full flex items-center justify-center text-white shrink-0"
          :style="pluginVisualSurfaceStyle(resolvePluginVisual(item.manifest))"
        >
          <Icon :icon="resolvePluginVisual(item.manifest).icon" class="w-3.5 h-3.5" />
        </span>
        <span class="text-[13px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
          {{ item.manifest.name }}
        </span>
        <span
          v-if="plugins.getBadge(item.manifest.id)"
          class="px-1.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap"
          :class="
            plugins.getBadge(item.manifest.id)?.tone === 'success'
              ? 'pt-tone-success'
              : plugins.getBadge(item.manifest.id)?.tone === 'warning'
                ? 'pt-tone-warning'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
          "
        >
          {{ plugins.getBadge(item.manifest.id)?.text }}
        </span>
      </button>
    </div>
  </section>

  <LoginDevicesSheet v-if="accountOnly" :open="devicesSheetOpen" @close="devicesSheetOpen = false" />
  <template v-else>
    <slot />
    <ListeningStatsChart />
  </template>
</template>

<style scoped>
.profile-hero-card {
  position: relative;
  overflow: hidden;
  border-radius: 24px;
  background: var(--ml-hero-blue-bg);
  border: 1px solid var(--ml-hero-border);
  box-shadow: var(--ml-hero-shadow);
}

.profile-hero-blur {
  position: absolute;
  top: -26%;
  left: -20%;
  width: 140%;
  height: 152%;
  object-fit: cover;
  opacity: var(--ml-hero-blur-opacity);
  filter: blur(36px) saturate(1.45);
  pointer-events: none;
}

.profile-hero-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: var(--ml-hero-scrim);
  pointer-events: none;
}

.profile-hero-title {
  color: var(--ml-hero-title);
}

.profile-hero-sub {
  color: var(--ml-hero-sub);
}

.profile-hero-muted {
  color: var(--ml-hero-muted);
}

.profile-hero-pill {
  background: var(--ml-hero-pill-bg);
  color: var(--ml-hero-pill-fg);
}

.profile-hero-avatar {
  background: var(--ml-hero-pill-bg);
  border: 2px solid var(--ml-hero-cover-border);
}

.profile-hero-primary-btn {
  background: var(--ml-hero-btn-primary-bg);
  color: var(--ml-hero-btn-primary-fg);
}

.profile-hero-sec-btn {
  background: var(--ml-hero-btn-sec-bg);
  color: var(--ml-hero-btn-sec-fg);
  border: 1px solid var(--ml-hero-btn-sec-border);
}

.profile-hero-tile {
  background: var(--ml-hero-tile-bg);
  border: 1px solid var(--ml-hero-tile-border);
}

.profile-hero-drawer {
  background: var(--ml-hero-drawer-bg);
  border: 1px solid var(--ml-hero-border);
}

.profile-hero-drawer-row + .profile-hero-drawer-row,
.profile-hero-drawer > button {
  border-top: 0.5px solid var(--ml-hero-divider);
}

.profile-hero-metrics {
  border-top: 0.5px solid var(--ml-hero-divider);
}

.profile-hero-metrics > div + div {
  border-left: 0.5px solid var(--ml-hero-divider);
}

.profile-hero-social-inline {
  border-top: 0.5px solid var(--ml-hero-divider);
}

.profile-hero-social > div + div {
  border-left: 0.5px solid var(--ml-hero-divider);
}
</style>
