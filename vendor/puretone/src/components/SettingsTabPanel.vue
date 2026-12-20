<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import iconPuzzle from '@iconify/icons-tabler/puzzle';
import { Icon } from '@iconify/vue';
import iconActivity from '@iconify/icons-tabler/activity';
import iconAdjustments from '@iconify/icons-tabler/adjustments';
import iconAppWindow from '@iconify/icons-tabler/app-window';
import iconBrandGithub from '@iconify/icons-tabler/brand-github';
import iconCheck from '@iconify/icons-tabler/check';
import iconChevronDown from '@iconify/icons-tabler/chevron-down';
import iconChevronRight from '@iconify/icons-tabler/chevron-right';
import iconCopy from '@iconify/icons-tabler/copy';
import iconCrown from '@iconify/icons-tabler/crown';
import iconNetease from '@iconify/icons-tabler/brand-netease-music';
import iconUser from '@iconify/icons-tabler/user-circle';
import iconLogin from '@iconify/icons-tabler/login';
import iconDatabase from '@iconify/icons-tabler/database';
import iconDeviceMobile from '@iconify/icons-tabler/device-mobile';
import iconDownload from '@iconify/icons-tabler/download';
import iconEye from '@iconify/icons-tabler/eye';
import iconFileExport from '@iconify/icons-tabler/file-export';
import iconFileImport from '@iconify/icons-tabler/file-import';
import iconFileText from '@iconify/icons-tabler/file-text';
import iconFolder from '@iconify/icons-tabler/folder';
import iconHeadphones from '@iconify/icons-tabler/headphones';
import iconInfoCircle from '@iconify/icons-tabler/info-circle';
import iconLockOpen from '@iconify/icons-tabler/lock-open';
import iconMessageQuote from '@iconify/icons-tabler/blockquote';
import iconPalette from '@iconify/icons-tabler/palette';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconShieldCheck from '@iconify/icons-tabler/shield-check';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconTrash from '@iconify/icons-tabler/trash';
import iconWaveSine from '@iconify/icons-tabler/wave-sine';
import iconWorld from '@iconify/icons-tabler/world';
import {
  useSettingsStore,
  type AppearanceMode,
  type AudioCacheLimitMb,
  type DesktopLyricsColorPreset,
  type DesktopLyricsStyle,
  type LiquidGlassPreset,
  type LyricFontSize,
  type LyricRenderMode,
  type UpdateChannel,
  type UpdateMirrorMode,
} from '@/stores/settings';
import { useStatsStore } from '@/stores/stats';
import { usePluginsStore } from '@/stores/plugins';
import { useAccountsStore } from '@/stores/accounts';
import { useDailyVipStore } from '@/stores/dailyVip';
import { neteaseAccount, NETEASE_ID } from '@/services/playback/neteaseUsage';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { useUiStore } from '@/stores/ui';
import { useI18n } from '@/i18n';
import {
  echoSystem,
  type DeviceRomInfo,
} from '@/native/echoSystem';
import { isDesktopUiMode } from '@/platform/runtime';
import { echoPlayer, type PlaybackDiagnosticsReport } from '@/native/echoPlayer';
import { exportLocalBackupJson, restoreLocalBackupJson } from '@/services/backup/backupService';
import {
  APP_AUTHOR,
  APP_REPO_URL,
  checkForAppUpdate,
  FALLBACK_APP_VERSION,
  getCurrentAppVersion,
  UPDATE_PROMPT_DISABLED,
} from '@/services/update/updateService';
import { extractVersionChangelog } from '@/utils/changelogParser';
import changelogMd from '../../CHANGELOG.md?raw';
import PureToneMark from './PureToneMark.vue';
import ProfileContent from './ProfileContent.vue';
import SegmentedControl from './SegmentedControl.vue';
import AudioSourcePriorityCard from './AudioSourcePriorityCard.vue';
import ChangelogCardView from './ChangelogCardView.vue';
import SmoothCollapse from './SmoothCollapse.vue';
import { getSongEffectLabel } from '@/constants/songEffects';

const props = defineProps<{
  active: boolean;
}>();

const emit = defineEmits<{
  (e: 'switch-to-plugins'): void;
}>();

const settings = useSettingsStore();
const stats = useStatsStore();
const plugins = usePluginsStore();
const ui = useUiStore();
const { t } = useI18n();

const showAccountPanel = ref(false);
const accounts = useAccountsStore();
const dailyVip = useDailyVipStore();
const accountHelp = ref<'kugou' | 'netease'>();
const musicAccounts = computed(() => [
  {
    id: 'kugou' as const, name: '酷狗音乐', icon: iconCrown, tone: 'st-tone-blue',
    connected: accounts.isLoggedIn && !dailyVip.sessionRejected,
    help: '登录后可手动领 VIP，也可在每天首次打开听屿时自动领取。领取资格、可听歌曲和音质以酷狗账号权益为准。',
  },
  {
    id: 'netease' as const, name: '网易云音乐', icon: iconNetease, tone: 'st-tone-rose',
    connected: Boolean(neteaseAccount.value),
    help: '同步喜欢的歌和收藏歌单，帮助私人 FM 推荐歌曲。听屿会识别已有的会员和限时畅听权益，保留你的音源顺序，无需看广告。',
  },
]);
async function openMusicAccount(id: 'kugou' | 'netease') {
  accountHelp.value = undefined;
  if (id === 'kugou') {
    if (!accounts.isLoggedIn || dailyVip.sessionRejected) ui.loginModalOpen = true;
    else showAccountPanel.value = !showAccountPanel.value;
  } else if (plugins.getInstalledPlugin(NETEASE_ID)) {
    if (plugins.isPluginActive(NETEASE_ID)) {
      await pluginRuntime.dispatchPluginAction(NETEASE_ID, 'switchTab', { value: 'connect' });
    }
    plugins.openPluginDetail(NETEASE_ID);
  } else {
    ui.showToast('请先在插件中心安装网易云音乐');
    emit('switch-to-plugins');
  }
}
watch(() => accounts.isLoggedIn && !dailyVip.sessionRejected, connected => {
  if (!connected) showAccountPanel.value = false;
});
const showLyricsDisplayPanel = ref(false);
const showSystemPermPanel = ref(false);
const showBgDiagPanel = ref(false);
const bgDiagLoading = ref(false);
const bgDiagReport = ref<PlaybackDiagnosticsReport | null>(null);
const showBackupPanel = ref(false);
const showUpdateRoutePanel = ref(false);
const showUpdateMorePanel = ref(false);
const showCurrentChangelog = ref(false);
const showPhilosophy = ref(false);

const importJsonText = ref('');
const importingBackup = ref(false);
const notifGranted = ref(true);
const batteryUnrestricted = ref(true);
const lockScreenPermGranted = ref(true);
const romInfo = ref<DeviceRomInfo | null>(null);
const isVivoRom = computed(() => romInfo.value?.rom === 'originos');
const cacheUsedBytes = ref(0);
const cacheMaxBytes = ref(2048 * 1024 * 1024);
const clearingCache = ref(false);
const snapshotUsedBytes = ref(0);
const snapshotPlaylistCount = ref(0);
const clearingSnapshots = ref(false);
const checkingUpdate = ref(false);
const appVersion = ref(FALLBACK_APP_VERSION);

function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

const cacheUsedLabel = computed(() => formatStorageSize(cacheUsedBytes.value));
const cacheLimitLabel = computed(() => {
  const mb = settings.audioCacheMaxMb;
  if (mb <= 0) return t('settings.cacheUnlimited');
  return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
});
const cacheUsagePercent = computed(() => {
  if (settings.audioCacheMaxMb <= 0 || cacheMaxBytes.value <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((cacheUsedBytes.value / cacheMaxBytes.value) * 100)));
});
const snapshotUsedLabel = computed(() => formatStorageSize(snapshotUsedBytes.value));

const audioEntryBadge = computed(() => {
  const qualityMap = {
    '128': t('settings.quality128'),
    '320': t('settings.quality320'),
    flac: t('settings.qualityFlac'),
    high: t('settings.qualityHigh'),
  } as const;
  const qLabel = qualityMap[settings.quality] || t('settings.qualityFlac');
  if (settings.songEffectId !== 'off') {
    return `${qLabel} · ${getSongEffectLabel(settings.songEffectId)}`;
  }
  if (settings.spatialEffectId) {
    return `${qLabel} · ${t('audio.tabSpatial')}`;
  }
  const eqLabel = t(`settings.eq.${settings.eqPreset}` as any);
  return `${qLabel} · ${eqLabel}`;
});

const audioCacheOptions = computed<Array<{ id: AudioCacheLimitMb; label: string }>>(() => [
  { id: 500, label: '500M' },
  { id: 1024, label: '1G' },
  { id: 2048, label: '2G' },
  { id: 4096, label: '4G' },
  { id: 0, label: t('settings.cacheUnlimitedShort') },
]);

const appearanceOptions = computed<Array<{ id: AppearanceMode; label: string }>>(() => [
  { id: 'system', label: t('settings.ap.system') },
  { id: 'light', label: t('settings.ap.light') },
  { id: 'dark', label: t('settings.ap.dark') },
]);

const glassPresetOptions = computed<Array<{ id: LiquidGlassPreset; label: string }>>(() => [
  { id: 'off', label: t('settings.glassPresetOff') },
  { id: 'frosted', label: t('settings.glassPresetFrosted') },
  { id: 'liquid', label: t('settings.glassPresetLiquid') },
  { id: 'crystal', label: t('settings.glassPresetCrystal') },
]);

const activeGlassPresetLabel = computed(() => {
  const found = glassPresetOptions.value.find((o) => o.id === settings.liquidGlassPreset);
  return found?.label || t('settings.glassPresetLiquid');
});

const activeGlassPresetDesc = computed(() =>
  t(`settings.glassDesc.${settings.liquidGlassPreset}` as any),
);

const lyricSizeOptions = computed<Array<{ id: LyricFontSize; label: string }>>(() => [
  { id: 'standard', label: t('settings.lyricSize.standard') },
  { id: 'large', label: t('settings.lyricSize.large') },
  { id: 'xlarge', label: t('settings.lyricSize.xlarge') },
]);

const defaultPlaylistSortOptions = computed<Array<{ id: 'default' | 'newest' | 'oldest' | 'title' | 'artist'; label: string }>>(() => [
  { id: 'default', label: '默认' },
  { id: 'newest', label: '最新' },
  { id: 'oldest', label: '最早' },
  { id: 'title', label: '歌名' },
  { id: 'artist', label: '歌手' },
]);

const lyricRenderModeOptions = computed<Array<{ id: LyricRenderMode; label: string }>>(() => [
  { id: 'karaoke', label: t('settings.lyricModeKaraoke') },
  { id: 'line', label: t('settings.lyricModeLine') },
]);

const effectiveLyricRenderMode = computed<LyricRenderMode>({
  get: () => (settings.lyricRenderMode === 'line' ? 'line' : 'karaoke'),
  set: (val) => {
    settings.lyricRenderMode = val === 'line' ? 'line' : 'karaoke';
  },
});

const lyricsSummaryBadge = computed(() => {
  const modeLabel =
    effectiveLyricRenderMode.value === 'line' ? t('settings.lyricModeLine') : t('settings.lyricModeKaraoke');
  const sizeFound = lyricSizeOptions.value.find((o) => o.id === settings.lyricFontSize);
  const sizeLabel = sizeFound?.label || t('settings.lyricSize.standard');
  return `${modeLabel} · ${sizeLabel}`;
});

const mirrorOptions = computed<Array<{ id: UpdateMirrorMode; label: string }>>(() => [
  { id: 'auto', label: t('update.channelAuto') },
  { id: 'direct', label: t('update.channelDirect') },
]);

const releaseChannelOptions = computed<Array<{ id: UpdateChannel; label: string }>>(() => [
  { id: 'stable', label: t('update.releaseStable') },
  { id: 'beta', label: t('update.releaseBeta') },
]);

const desktopLyricsColorOptions = computed<Array<{ id: DesktopLyricsColorPreset; label: string }>>(() => [
  { id: 'dynamic', label: t('settings.desktopLyricsColorDynamic') },
  { id: 'white', label: t('settings.desktopLyricsColorWhite') },
  { id: 'gold', label: t('settings.desktopLyricsColorGold') },
  { id: 'cyan', label: t('settings.desktopLyricsColorCyan') },
]);

const desktopLyricsStyleOptions = computed<Array<{ id: DesktopLyricsStyle; label: string }>>(() => [
  { id: 'glass', label: t('settings.desktopLyricsStyleGlass') },
  { id: 'clean', label: t('settings.desktopLyricsStyleClean') },
]);

const currentChangelogBody = computed(() => extractVersionChangelog(changelogMd, appVersion.value));

function selectAppearance(mode: AppearanceMode) {
  if (settings.appearance === mode) return;
  echoSystem.haptic('selection');
  settings.appearance = mode;
}

async function refreshBgDiagnostics() {
  if (bgDiagLoading.value) return;
  bgDiagLoading.value = true;
  try {
    bgDiagReport.value = await echoPlayer.getPlaybackDiagnostics();
  } finally {
    bgDiagLoading.value = false;
  }
}

function toggleBgDiagPanel() {
  echoSystem.haptic('selection');
  showBgDiagPanel.value = !showBgDiagPanel.value;
  if (showBgDiagPanel.value) {
    void refreshBgDiagnostics();
  }
}

async function handleCopyBgDiagnostics() {
  echoSystem.haptic('light');
  const rep = bgDiagReport.value ?? (await echoPlayer.getPlaybackDiagnostics());
  bgDiagReport.value = rep;
  const text = rep.formattedText || t('settings.bgDiagEmpty');
  await echoSystem.copyToClipboard(text);
  ui.showToast(t('settings.bgDiagCopiedToast'));
}

async function handleClearBgDiagnostics() {
  echoSystem.haptic('medium');
  await echoPlayer.clearPlaybackDiagnostics();
  await refreshBgDiagnostics();
  ui.showToast(t('settings.bgDiagClearedToast'));
}

async function refreshDeviceStats() {
  const [perm, overlayPerm, batteryOk, cache, snapStats, ver, rom] = await Promise.all([
    echoSystem.checkNotificationPermission(),
    echoSystem.checkLockScreenOverlayPermission(),
    echoSystem.isIgnoringBatteryOptimizations(),
    echoPlayer.getAudioCacheStats(),
    echoSystem.getSnapshotCacheStats(),
    getCurrentAppVersion(),
    echoSystem.getDeviceRomInfo(),
  ]);
  notifGranted.value = perm.granted;
  lockScreenPermGranted.value = overlayPerm;
  batteryUnrestricted.value = batteryOk;
  cacheUsedBytes.value = cache.usedBytes;
  cacheMaxBytes.value = cache.maxBytes;
  snapshotUsedBytes.value = snapStats.usedBytes;
  snapshotPlaylistCount.value = snapStats.playlistCount;
  appVersion.value = ver;
  romInfo.value = rom;
}

watch(
  () => props.active,
  (active) => {
    if (active) {
      void refreshDeviceStats();
    } else {
      showAccountPanel.value = false;
      accountHelp.value = undefined;
      showBackupPanel.value = false;
      showSystemPermPanel.value = false;
      showBgDiagPanel.value = false;
    }
  },
  { immediate: true },
);

function handleAppFocusRefresh() {
  if (props.active) {
    void refreshDeviceStats();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', handleAppFocusRefresh);
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', handleAppFocusRefresh);
}

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleAppFocusRefresh);
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleAppFocusRefresh);
  }
});

function openAudioEffectSheet() {
  echoSystem.haptic('light');
  ui.audioEffectSheetOpen = true;
}

async function handleToggleDesktopLyrics(ev: Event) {
  const input = ev.target as HTMLInputElement | null;
  const nextEnabled = Boolean(input?.checked);
  echoSystem.haptic('light');
  settings.desktopLyricsEnabled = nextEnabled;
  const res = await echoSystem.setDesktopLyricsConfig({
    enabled: nextEnabled,
    dualLine: settings.desktopLyricsDualLine,
    fontSize: settings.desktopLyricsFontSize,
    colorPreset: settings.desktopLyricsColor,
    style: settings.desktopLyricsStyle,
    showInForeground: settings.desktopLyricsShowInApp,
  });
  if (!nextEnabled) return;
  const granted =
    typeof res?.hasPermission === 'boolean'
      ? res.hasPermission
      : await echoSystem.checkLockScreenOverlayPermission();
  lockScreenPermGranted.value = granted;
  if (!granted) {
    ui.showToast(t('settings.desktopLyricsNeedPerm'), 3200);
    await echoSystem.openLockScreenPermissionSettings();
    return;
  }
  await echoSystem.previewDesktopLyrics(3500);
}

async function handlePreviewDesktopLyrics() {
  echoSystem.haptic('light');
  const granted = await echoSystem.checkLockScreenOverlayPermission();
  lockScreenPermGranted.value = granted;
  if (!granted) {
    ui.showToast(t('settings.desktopLyricsNeedPerm'), 3200);
    await echoSystem.openLockScreenPermissionSettings();
    return;
  }
  const ok = await echoSystem.previewDesktopLyrics(5000);
  ui.showToast(ok ? t('settings.desktopLyricsPreviewToast') : t('settings.desktopLyricsPreviewNativeOnly'));
}

async function handleUnlockDesktopLyrics() {
  echoSystem.haptic('light');
  await echoSystem.unlockDesktopLyrics();
  ui.showToast(t('settings.desktopLyricsUnlocked'));
}

async function handleMediaControlAction() {
  echoSystem.haptic('light');
  if (!notifGranted.value) {
    const ok = await echoSystem.requestNotificationPermission();
    notifGranted.value = ok;
    if (ok) {
      ui.showToast(t('settings.mediaControl'));
      return;
    }
  }
  await echoSystem.openAppNotificationSettings();
}

async function handleOpenAppBatterySettings() {
  echoSystem.haptic('light');
  const opened = await echoSystem.openBatteryOptimizationSettings();
  if (!opened) {
    await echoSystem.openAppDetailsSettings();
  }
}

async function handleOpenLockScreenPerm() {
  echoSystem.haptic('light');
  await echoSystem.openLockScreenPermissionSettings();
}

async function handleOpenOemBgSettings() {
  echoSystem.haptic('light');
  const res = await echoSystem.openOemBackgroundSettings();
  if (!res.opened) {
    await handleOpenAppBatterySettings();
  }
}

const addingTile = ref(false);
const tileAdded = ref(false);
async function addPlaybackTile() {
  if (addingTile.value) return;
  addingTile.value = true;
  try {
    tileAdded.value = await echoSystem.requestPlaybackTile();
    if (!tileAdded.value) ui.showToast(t('vivo.tileManual'));
  } finally {
    addingTile.value = false;
  }
}

function openComplianceReview() {
  echoSystem.haptic('light');
  // Defer opening by 1 frame so tap feedback settles before opacity-only dialog mounts (zero WebView flicker)
  requestAnimationFrame(() => {
    ui.complianceModalOpen = true;
  });
}

async function handleSelectCacheLimit(mb: AudioCacheLimitMb) {
  echoSystem.haptic('selection');
  settings.audioCacheMaxMb = mb;
  const statsRes = await echoPlayer.setAudioCacheMaxMb(mb);
  cacheUsedBytes.value = statsRes.usedBytes;
  cacheMaxBytes.value = statsRes.maxBytes;
}

async function handleClearAudioCache() {
  if (clearingCache.value) return;
  echoSystem.haptic('medium');
  clearingCache.value = true;
  try {
    await echoPlayer.clearAudioCache();
    await refreshDeviceStats();
    ui.showToast(t('settings.audioCacheCleared'));
  } finally {
    clearingCache.value = false;
  }
}

async function handleClearSnapshotCache() {
  if (clearingSnapshots.value) return;
  echoSystem.haptic('medium');
  clearingSnapshots.value = true;
  try {
    await echoSystem.clearSnapshotCache();
    await refreshDeviceStats();
    ui.showToast(t('settings.snapshotCleared'));
  } finally {
    clearingSnapshots.value = false;
  }
}

async function handleExportBackup() {
  echoSystem.haptic('light');
  try {
    const json = await exportLocalBackupJson(stats.exportSnapshot(), settings.exportSnapshot());
    await echoSystem.copyToClipboard(json);
    ui.showToast(t('settings.backupCopied'));
  } catch {
    ui.showToast('Backup failed');
  }
}

async function handleRestoreBackup() {
  if (importingBackup.value) return;
  importingBackup.value = true;
  echoSystem.haptic('medium');
  try {
    const summary = await restoreLocalBackupJson(importJsonText.value, {
      applyStats: (s) => stats.importSnapshot(s),
      applySettings: (s) => settings.importSnapshot(s),
    });
    importJsonText.value = '';
    showBackupPanel.value = false;
    ui.showToast(`Restored ${summary.totalPlays} plays & ${summary.pinnedCount} pinned sources`);
  } catch (e: any) {
    ui.showToast(e?.message || 'Restore failed', 3000);
  } finally {
    importingBackup.value = false;
  }
}

async function handleCheckUpdate() {
  if (checkingUpdate.value) return;
  echoSystem.haptic('light');
  if (UPDATE_PROMPT_DISABLED) {
    // 听屿已停用上游更新检查，避免误报上游新版本弹窗
    ui.showToast(t('settings.upToDate', { ver: appVersion.value }));
    return;
  }
  checkingUpdate.value = true;
  try {
    const res = await checkForAppUpdate({
      silent: false,
      currentVersion: appVersion.value,
      mirrorMode: settings.updateMirrorMode,
      customMirror: settings.customUpdateMirror,
      channel: settings.updateChannel,
    });
    if (res && res.hasUpdate) {
      ui.availableUpdateVersion = res.latestVersion;
      ui.updateReleaseInfo = res;
    } else {
      ui.availableUpdateVersion = '';
      const via = res?.checkedVia ? ` (${res.checkedVia})` : '';
      ui.showToast(`${t('settings.upToDate', { ver: appVersion.value })}${via}`);
    }
  } catch (e: any) {
    ui.showToast(e?.message || 'Update check failed', 3200);
  } finally {
    checkingUpdate.value = false;
  }
}

async function openGithubRepo() {
  echoSystem.haptic('light');
  await echoSystem.openExternalUrl(APP_REPO_URL);
}

async function openAuthorProfile() {
  echoSystem.haptic('light');
  await echoSystem.openExternalUrl(`https://github.com/${APP_AUTHOR}`);
}

async function openExternalLink(url: string) {
  echoSystem.haptic('light');
  await echoSystem.openExternalUrl(url);
}

async function handleCopyDiagnostics() {
  echoSystem.haptic('light');
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  const playbackDiag = await echoPlayer.getPlaybackDiagnostics().catch(() => null);
  const infoLines = [
    `App: 听屿 v${appVersion.value}`,
    `Channel: ${settings.updateChannel} (${settings.updateMirrorMode})`,
    `Theme: ${settings.appearance} / ${settings.accentMode} / Glass=${settings.liquidGlassPreset}`,
    `Quality: ${settings.quality} / EQ: ${settings.eqPreset}`,
    `DesktopLyrics: enabled=${settings.desktopLyricsEnabled}, perm=${lockScreenPermGranted.value}, style=${settings.desktopLyricsStyle}, inApp=${settings.desktopLyricsShowInApp}`,
    `Device: rom=${romInfo.value?.rom || 'unknown'}, sdk=${romInfo.value?.sdkInt || '?'}, batteryUnrestricted=${batteryUnrestricted.value}`,
    `Plugins: ${plugins.installed.filter((p) => p.enabled).length}/${plugins.installed.length} enabled`,
    `AudioCache: ${cacheUsedLabel.value} / ${cacheLimitLabel.value}`,
    `UA: ${ua}`,
  ];
  if (playbackDiag?.formattedText) {
    infoLines.push('', playbackDiag.formattedText);
  }
  await echoSystem.copyToClipboard(infoLines.join('\n'));
  ui.showToast(t('about.diagnosticsCopied'));
}
</script>

<template>
  <!-- Group 1: 外观与体验 -->
  <section class="space-y-2">
    <div class="st-group-head">
      <span class="st-group-dot st-tone-violet">
        <Icon :icon="iconPalette" class="w-3.5 h-3.5" />
      </span>
      <span class="st-group-title">{{ t('settings.groupAppearance') }}</span>
    </div>

    <div class="st-card divide-y divide-[var(--hairline)]">
      <!-- Visual 3-Card Theme Picker -->
      <div class="px-4 py-3.5 space-y-2.5" data-appearance-cards>
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-violet">
              <Icon :icon="iconPalette" class="w-4 h-4" />
            </span>
            <span class="text-[14px] font-semibold text-[var(--text-primary)] truncate">
              {{ t('settings.appearance') }}
            </span>
          </div>
          <span class="text-[11.5px] font-medium text-[var(--text-tertiary)] shrink-0">
            {{ appearanceOptions.find((o) => o.id === settings.appearance)?.label }}
          </span>
        </div>

        <div class="grid grid-cols-3 gap-2.5">
          <button
            v-for="opt in appearanceOptions"
            :key="opt.id"
            type="button"
            class="st-theme-tile am-tap"
            :class="{ 'is-selected': settings.appearance === opt.id }"
            @click="selectAppearance(opt.id)"
          >
            <div class="st-theme-preview" :class="`is-${opt.id}`">
              <!-- Split Auto Preview -->
              <template v-if="opt.id === 'system'">
                <div class="st-preview-half is-light">
                  <div class="st-mini-bar w-7 bg-[#d7dce8]" />
                  <div class="st-mini-card bg-white" />
                </div>
                <div class="st-preview-half is-dark">
                  <div class="st-mini-bar w-6 bg-[#3b4254]" />
                  <div class="st-mini-card bg-[#252730]" />
                </div>
              </template>
              <!-- Pure Light Preview -->
              <template v-else-if="opt.id === 'light'">
                <div class="st-preview-full is-light">
                  <div class="st-mini-bar w-10 bg-[#d8dde9]" />
                  <div class="st-mini-card bg-white" />
                  <div class="st-mini-pill bg-[#3456be]/20" />
                </div>
              </template>
              <!-- Pure OLED Dark Preview -->
              <template v-else>
                <div class="st-preview-full is-dark">
                  <div class="st-mini-bar w-10 bg-[#3c4152]" />
                  <div class="st-mini-card bg-[#23252d]" />
                  <div class="st-mini-pill bg-[#6b96ff]/35" />
                </div>
              </template>
              <span v-if="settings.appearance === opt.id" class="st-theme-check">
                <Icon :icon="iconCheck" class="w-2.5 h-2.5 text-white" />
              </span>
            </div>
            <span
              class="text-[11.5px] font-semibold mt-1.5 truncate"
              :class="settings.appearance === opt.id ? 'am-accent-text' : 'text-[var(--text-secondary)]'"
            >
              {{ opt.label }}
            </span>
          </button>
        </div>
      </div>

      <!-- Global 4-Tier Optical Liquid Glass Preset Picker (Live Preview) -->
      <div class="px-4 py-3.5 space-y-2.5" data-liquid-glass-card>
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-blue">
              <Icon :icon="iconSparkles" class="w-4 h-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                {{ t('settings.glassTitle') }}
              </div>
              <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                {{ t('settings.glassSub') }}
              </div>
            </div>
          </div>
          <span class="px-2.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[11.5px] font-bold am-accent-text shrink-0">
            {{ activeGlassPresetLabel }}
          </span>
        </div>

        <!-- Theme-Adaptive Realistic Optical Refraction Preview Stage -->
        <div class="st-glass-preview-stage" aria-hidden="true">
          <span class="st-glass-bloom st-glass-bloom-a" />
          <span class="st-glass-bloom st-glass-bloom-b" />
          <span class="st-glass-bloom st-glass-bloom-c" />
          <div class="relative z-10 flex items-center justify-between gap-2 w-full">
            <div class="lg-capsule h-8.5 px-3.5 rounded-full inline-flex items-center gap-2 text-[11.5px] font-semibold text-[var(--text-primary)]">
              <span class="w-2 h-2 rounded-full am-accent-bg shrink-0" />
              <span class="truncate">{{ t('settings.glassPreviewLabel') }}</span>
            </div>
            <div class="st-glass-fluid-dock">
              <span class="lg-fluid-btn h-7.5 px-2.5 rounded-full inline-flex items-center text-[11px] font-semibold text-white shrink-0">
                {{ activeGlassPresetLabel }}
              </span>
            </div>
          </div>
        </div>

        <SegmentedControl
          v-model="settings.liquidGlassPreset"
          :options="glassPresetOptions"
          data-liquid-glass-control
        />

        <p class="m-0 text-[11px] text-[var(--text-secondary)] leading-relaxed">
          {{ activeGlassPresetDesc }}
        </p>
      </div>

      <!-- Desktop-only intro preference -->
      <label v-if="isDesktopUiMode()" class="px-4 py-3 flex items-center justify-between gap-3 cursor-pointer" data-splash-animation-setting>
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="st-badge st-tone-indigo">
            <Icon :icon="iconSparkles" class="w-4 h-4" />
          </span>
          <div class="min-w-0">
            <div class="text-[14px] font-medium text-[var(--text-primary)] leading-snug">
              启动品牌动画
            </div>
            <div class="text-[11px] text-[var(--text-secondary)] leading-snug truncate mt-0.5">
              默认关闭以实现冷启动秒进主界面
            </div>
          </div>
        </div>
        <input
          v-model="settings.enableSplashAnimation"
          type="checkbox"
          class="ios-switch shrink-0"
          data-splash-animation-toggle
        />
      </label>
    </div>
  </section>

  <!-- Group 2: 播放与歌词 (Audio Entry, Folded Lyrics Display & Floating Overlay) -->
  <section class="space-y-2">
    <div class="st-group-head">
      <span class="st-group-dot st-tone-rose">
        <Icon :icon="iconHeadphones" class="w-3.5 h-3.5" />
      </span>
      <span class="st-group-title">{{ t('settings.groupLyrics') }}</span>
    </div>

    <div class="st-card divide-y divide-[var(--hairline)]">
      <!-- Single Unified Focal Entry to AudioEffectSheet -->
      <button
        type="button"
        class="w-full px-4 py-3.5 bg-transparent border-0 flex items-center justify-between gap-2.5 text-left am-tap"
        data-settings-audio-entry
        @click="openAudioEffectSheet"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="st-badge st-tone-audio-grad">
            <Icon :icon="iconAdjustments" class="w-4 h-4 text-white" />
          </span>
          <div class="min-w-0">
            <div class="text-[14.5px] font-semibold text-[var(--text-primary)] truncate">
              {{ t('settings.audioEffectEntryTitle') }}
            </div>
            <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
              {{ t('settings.audioEffectEntrySub') }}
            </div>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <span class="px-2.5 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[11px] font-semibold am-accent-text">
            {{ audioEntryBadge }}
          </span>
          <Icon :icon="iconChevronRight" class="w-4 h-4 text-[var(--text-tertiary)]" />
        </div>
      </button>

      <!-- Multi-Source Audio Priority Routing (Apple Grouped Inset) -->
      <AudioSourcePriorityCard variant="mobile" @open-plugins="emit('switch-to-plugins')" />

      <!-- Folded Lyrics Display & Style Summary Row -->
      <div data-lyrics-display-fold>
        <button
          type="button"
          class="w-full px-4 py-3 bg-transparent border-0 flex items-center justify-between gap-2.5 text-left am-row-press"
          @click="echoSystem.haptic('selection'); showLyricsDisplayPanel = !showLyricsDisplayPanel"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-rose">
              <Icon :icon="iconMessageQuote" class="w-4 h-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[14px] font-medium text-[var(--text-primary)] truncate">
                {{ t('settings.lyricsDisplayTitle') }}
              </div>
              <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                {{ t('settings.lyricsDisplaySub') }}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] text-[11px] font-medium text-[var(--text-secondary)]">
              {{ lyricsSummaryBadge }}
            </span>
            <Icon
              :icon="iconChevronDown"
              class="w-3.5 h-3.5 opacity-70 transition-transform"
              :class="{ 'rotate-180': showLyricsDisplayPanel }"
            />
          </div>
        </button>

        <SmoothCollapse :open="showLyricsDisplayPanel">
          <div class="px-4 pb-3.5 pt-0.5">
            <div class="st-inset-box divide-y divide-[var(--hairline)]">
              <div class="p-3 space-y-2">
                <div class="text-[12.5px] font-semibold text-[var(--text-secondary)]">{{ t('settings.lyricSize') }}</div>
                <SegmentedControl v-model="settings.lyricFontSize" :options="lyricSizeOptions" />
              </div>

              <div class="p-3 space-y-2" data-lyric-render-mode-setting>
                <div class="text-[12.5px] font-semibold text-[var(--text-secondary)]">{{ t('settings.lyricRenderMode') }}</div>
                <SegmentedControl v-model="effectiveLyricRenderMode" :options="lyricRenderModeOptions" />
              </div>

              <label class="p-3 flex items-center justify-between gap-3 cursor-pointer" data-romanization-setting>
                <div class="min-w-0">
                  <div class="text-[13px] font-medium text-[var(--text-primary)] leading-snug">显示音译 / 罗马音</div>
                  <div class="text-[11px] text-[var(--text-secondary)] leading-snug truncate mt-0.5">日韩等外语歌曲自动展示罗马音 / 音译辅助</div>
                </div>
                <input v-model="settings.showRomanization" type="checkbox" class="ios-switch shrink-0" />
              </label>

              <label class="p-3 flex items-center justify-between gap-3 cursor-pointer">
                <div class="min-w-0">
                  <div class="text-[13px] font-medium text-[var(--text-primary)] leading-snug">{{ t('settings.coverLyrics') }}</div>
                  <div class="text-[11px] text-[var(--text-secondary)] leading-snug truncate mt-0.5">{{ t('settings.coverLyricsSub') }}</div>
                </div>
                <input v-model="settings.showCoverLyricsPreview" type="checkbox" class="ios-switch shrink-0" />
              </label>

              <div v-if="settings.showCoverLyricsPreview" class="p-3 space-y-2" data-cover-lyric-size-setting>
                <div class="text-[12.5px] font-semibold text-[var(--text-secondary)]">封面小歌词字号</div>
                <SegmentedControl v-model="settings.coverLyricsFontSize" :options="lyricSizeOptions" />
              </div>

              <div class="p-3 space-y-2" data-default-playlist-sort-setting>
                <div class="text-[12.5px] font-semibold text-[var(--text-secondary)]">歌单默认排序（单个歌单可独立记忆）</div>
                <SegmentedControl v-model="settings.defaultPlaylistSort" :options="defaultPlaylistSortOptions" />
              </div>

              <label class="p-3 flex items-center justify-between gap-3 cursor-pointer">
                <div class="min-w-0">
                  <div class="text-[13px] font-medium text-[var(--text-primary)] leading-snug">{{ t('settings.lockLyrics') }}</div>
                  <div class="text-[11px] text-[var(--text-secondary)] leading-snug truncate mt-0.5">{{ t('settings.lockLyricsSub') }}</div>
                </div>
                <input v-model="settings.showLockScreenLyrics" type="checkbox" class="ios-switch shrink-0" />
              </label>
            </div>
          </div>
        </SmoothCollapse>
      </div>

      <!-- Native Desktop Floating Lyrics -->
      <div class="px-4 py-3 space-y-3" data-desktop-lyrics-card>
        <label class="flex items-center justify-between gap-3 cursor-pointer">
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <span class="st-badge st-tone-teal">
              <Icon :icon="iconAppWindow" class="w-4 h-4" />
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 text-[14px] font-medium text-[var(--text-primary)]">
                <span class="truncate">{{ t('settings.desktopLyrics') }}</span>
                <span
                  v-if="settings.desktopLyricsEnabled"
                  class="w-2 h-2 rounded-full shrink-0"
                  :class="lockScreenPermGranted ? 'bg-[#34c759]' : 'bg-[#ff9500]'"
                />
              </div>
              <div class="text-[11px] text-[var(--text-secondary)] leading-snug truncate mt-0.5">
                {{ t('settings.desktopLyricsSub') }}
              </div>
            </div>
          </div>
          <input
            :checked="settings.desktopLyricsEnabled"
            type="checkbox"
            class="ios-switch shrink-0"
            @change="handleToggleDesktopLyrics"
          />
        </label>

        <SmoothCollapse :open="settings.desktopLyricsEnabled">
          <div class="st-inset-box p-3 space-y-3" data-desktop-lyrics-controls>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl am-accent-bg text-[var(--accent-fg)] text-[12px] font-semibold border-0 inline-flex items-center justify-center gap-1 am-tap truncate"
                @click="handlePreviewDesktopLyrics"
              >
                <Icon :icon="iconEye" class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">{{ t('settings.btnPreviewDesktopLyrics') }}</span>
              </button>
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl bg-[var(--bg-card)] text-[var(--text-primary)] text-[12px] font-semibold border-0 inline-flex items-center justify-center gap-1 am-tap truncate shadow-xs"
                @click="lockScreenPermGranted ? handleUnlockDesktopLyrics() : handleOpenLockScreenPerm()"
              >
                <Icon :icon="iconLockOpen" class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">
                  {{ lockScreenPermGranted ? t('settings.btnUnlockDesktopLyrics') : t('settings.btnOverlayPerm') }}
                </span>
              </button>
            </div>

            <div class="space-y-1.5">
              <div class="text-[12px] font-medium text-[var(--text-secondary)]">{{ t('settings.desktopLyricsStyle') }}</div>
              <SegmentedControl v-model="settings.desktopLyricsStyle" :options="desktopLyricsStyleOptions" />
            </div>

            <label class="flex items-center justify-between gap-3 cursor-pointer">
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--text-primary)] leading-snug">{{ t('settings.desktopLyricsShowInApp') }}</div>
                <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{{ t('settings.desktopLyricsShowInAppSub') }}</div>
              </div>
              <input v-model="settings.desktopLyricsShowInApp" type="checkbox" class="ios-switch shrink-0" />
            </label>

            <label class="flex items-center justify-between gap-3 cursor-pointer">
              <div class="min-w-0">
                <div class="text-[13px] font-medium text-[var(--text-primary)] leading-snug">{{ t('settings.desktopLyricsDualLine') }}</div>
                <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">{{ t('settings.desktopLyricsDualLineSub') }}</div>
              </div>
              <input v-model="settings.desktopLyricsDualLine" type="checkbox" class="ios-switch shrink-0" />
            </label>

            <div class="space-y-1.5">
              <div class="text-[12px] font-medium text-[var(--text-secondary)]">{{ t('settings.desktopLyricsSize') }}</div>
              <SegmentedControl v-model="settings.desktopLyricsFontSize" :options="lyricSizeOptions" />
            </div>

            <div class="space-y-1.5">
              <div class="text-[12px] font-medium text-[var(--text-secondary)]">{{ t('settings.desktopLyricsColor') }}</div>
              <SegmentedControl v-model="settings.desktopLyricsColor" :options="desktopLyricsColorOptions" />
            </div>
          </div>
        </SmoothCollapse>
      </div>
    </div>
  </section>

  <section v-if="isVivoRom" class="space-y-2" data-system-shortcuts>
    <div class="st-group-head">
      <span class="st-group-dot st-tone-indigo"><Icon :icon="iconDeviceMobile" class="w-3.5 h-3.5" /></span>
      <span class="st-group-title">{{ t('vivo.actionTitle') }}</span>
    </div>
    <div class="st-card divide-y divide-[var(--hairline)]">
      <button class="system-action am-row-press" type="button" @click="handleOpenOemBgSettings">
        {{ t('vivo.openKeepAlive') }} <Icon :icon="iconChevronRight" />
      </button>
      <button class="system-action am-row-press" type="button" @click="handleOpenAppBatterySettings">
        {{ t('vivo.openBattery') }} <Icon :icon="iconChevronRight" />
      </button>
      <button class="system-action am-row-press" type="button" @click="echoSystem.openAppDetailsSettings()">
        {{ t('vivo.openAppDetails') }} <Icon :icon="iconChevronRight" />
      </button>
      <button class="system-action am-row-press" type="button" :disabled="addingTile || tileAdded" @click="addPlaybackTile">
        {{ t(tileAdded ? 'vivo.tileAdded' : 'vivo.addTile') }} <Icon :icon="tileAdded ? iconCheck : iconChevronRight" />
      </button>
    </div>
  </section>

  <!-- Group 3: 存储与系统 (Audio Cache, Snapshot Cache, System Perms & JSON Backup) -->
  <section class="space-y-2">
    <div class="st-group-head">
      <span class="st-group-dot st-tone-green">
        <Icon :icon="iconDatabase" class="w-3.5 h-3.5" />
      </span>
      <span class="st-group-title">{{ t('settings.groupSystem') }}</span>
    </div>

    <div class="st-card divide-y divide-[var(--hairline)]">
      <!-- Audio Cache -->
      <div class="px-4 py-3.5 space-y-2.5">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-green">
              <Icon :icon="iconDatabase" class="w-4 h-4" />
            </span>
            <div class="min-w-0">
              <div class="text-[14px] font-medium text-[var(--text-primary)] truncate">{{ t('settings.cacheTitle') }}</div>
              <div class="text-[11px] text-[var(--text-secondary)] tabular-nums truncate mt-0.5">
                {{ t('settings.cacheSub', { used: cacheUsedLabel, limit: cacheLimitLabel }) }}
              </div>
            </div>
          </div>
          <button
            type="button"
            class="px-3 h-7.5 rounded-full bg-[var(--bg-subtle)] text-[12px] font-semibold text-[var(--text-primary)] border-0 am-tap shrink-0"
            :disabled="clearingCache"
            @click="handleClearAudioCache"
          >
            {{ clearingCache ? t('settings.btnClearing') : t('settings.btnClear') }}
          </button>
        </div>
        <div v-if="settings.audioCacheMaxMb > 0" class="h-[6px] rounded-full bg-[var(--bg-subtle)] overflow-hidden">
          <div class="h-full rounded-full st-cache-fill transition-all duration-300" :style="{ width: `${cacheUsagePercent}%` }" />
        </div>
        <SegmentedControl
          :model-value="settings.audioCacheMaxMb"
          :options="audioCacheOptions"
          tabular-nums
          @change="handleSelectCacheLimit"
        />
      </div>

      <!-- Playlist & Home Snapshot Cache -->
      <div class="px-4 py-3 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="st-badge st-tone-amber">
            <Icon :icon="iconFolder" class="w-4 h-4" />
          </span>
          <div class="min-w-0">
            <div class="text-[14px] font-medium text-[var(--text-primary)] truncate">{{ t('settings.snapshotCacheTitle') }}</div>
            <div class="text-[11px] text-[var(--text-secondary)] tabular-nums truncate mt-0.5">
              {{ t('settings.snapshotCacheSub', { count: snapshotPlaylistCount, size: snapshotUsedLabel }) }}
            </div>
          </div>
        </div>
        <button
          type="button"
          class="px-3 h-7.5 rounded-full bg-[var(--bg-subtle)] text-[12px] font-semibold text-[var(--text-primary)] border-0 am-tap shrink-0"
          :disabled="clearingSnapshots"
          @click="handleClearSnapshotCache"
        >
          {{ clearingSnapshots ? t('settings.btnClearing') : t('settings.btnClear') }}
        </button>
      </div>

      <!-- Folded Subpanel 1: Notification & Background Keep-Alive -->
      <div>
        <button
          type="button"
          class="w-full px-4 py-3 bg-transparent border-0 flex items-center justify-between gap-2.5 text-left am-row-press"
          @click="echoSystem.haptic('selection'); showSystemPermPanel = !showSystemPermPanel"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-indigo">
              <Icon :icon="iconDeviceMobile" class="w-4 h-4" />
            </span>
            <span class="text-[14px] font-medium text-[var(--text-primary)] truncate">{{ t('settings.systemAndPermissions') }}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span
              class="px-2 py-0.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1"
              :class="
                notifGranted && batteryUnrestricted
                  ? 'pt-tone-success'
                  : 'pt-tone-warning'
              "
            >
              <span
                class="w-1.5 h-1.5 rounded-full"
                :class="notifGranted && batteryUnrestricted ? 'bg-[#34c759]' : 'bg-[#ff9500]'"
              />
              <span>{{ notifGranted && batteryUnrestricted ? t('settings.permStatusReady') : t('settings.permStatusPending') }}</span>
            </span>
            <Icon
              :icon="iconChevronDown"
              class="w-3.5 h-3.5 transition-transform opacity-70"
              :class="{ 'rotate-180': showSystemPermPanel }"
            />
          </div>
        </button>
        <SmoothCollapse :open="showSystemPermPanel">
          <div class="px-4 pb-3.5 pt-0.5 space-y-2.5">
            <div class="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {{ notifGranted ? t('settings.mediaControlSubGranted') : t('settings.mediaControlSubDenied') }}
            </div>
            <div class="grid gap-2" :class="notifGranted && !isVivoRom ? 'grid-cols-2' : 'grid-cols-1'">
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl text-[12px] font-semibold border-0 am-tap truncate"
                :class="notifGranted ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]' : 'am-accent-bg text-[var(--accent-fg)]'"
                @click="handleMediaControlAction"
              >
                {{ notifGranted ? t('settings.btnNotif') : t('common.open') }}
              </button>
              <button
                v-if="notifGranted && !isVivoRom"
                type="button"
                class="h-8.5 px-3 rounded-xl bg-[var(--bg-subtle)] text-[12px] font-semibold border-0 inline-flex items-center justify-center am-tap truncate"
                :class="batteryUnrestricted ? 'text-[var(--tone-success-fg)]' : 'text-[var(--tone-warning-fg)]'"
                @click="handleOpenAppBatterySettings"
              >
                <span class="w-1.5 h-1.5 rounded-full mr-1.5 shrink-0" :class="batteryUnrestricted ? 'bg-[#34c759]' : 'bg-[#ff9500]'" />
                <span class="truncate">{{ batteryUnrestricted ? `${t('settings.btnKeepAlive')} · 已放行` : `${t('settings.btnKeepAlive')} · 待放行` }}</span>
              </button>
            </div>
            <button
              type="button"
              class="w-full h-8.5 px-3 rounded-xl bg-[var(--bg-subtle)] text-[12px] font-semibold text-[var(--text-primary)] border-0 inline-flex items-center justify-center gap-1.5 am-tap truncate"
              v-if="!isVivoRom" data-oem-bg-settings-btn
              @click="handleOpenOemBgSettings"
            >
              <Icon :icon="iconShieldCheck" class="w-3.5 h-3.5 am-accent-text shrink-0" />
              <span class="truncate">{{ t('settings.oemBgKeepAliveBtn') }}</span>
            </button>
            <p v-if="!isVivoRom" class="m-0 text-[11px] text-[var(--text-tertiary)] leading-relaxed">
              {{ t('settings.oemBgKeepAliveHint', { rom: romInfo?.romDisplayName || 'Android' }) }}
            </p>
            <!-- Collapsible Zero-Permission Playback Flight Recorder & OS Exit Reason Audit -->
            <div class="pt-1 space-y-2" data-bg-diag-section>
              <button
                type="button"
                class="w-full h-8.5 px-3 rounded-xl bg-[var(--bg-subtle)] border-0 flex items-center justify-between gap-2 text-[12px] font-semibold text-[var(--text-primary)] am-row-press"
                data-bg-diag-toggle
                @click="toggleBgDiagPanel"
              >
                <span class="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <Icon :icon="iconActivity" class="w-3.5 h-3.5 am-accent-text shrink-0" />
                  <span class="truncate">{{ t('settings.bgDiagToggle') }}</span>
                </span>
                <Icon
                  :icon="iconChevronDown"
                  class="w-3.5 h-3.5 shrink-0 opacity-70 transition-transform duration-200"
                  :class="{ 'rotate-180': showBgDiagPanel }"
                />
              </button>

              <SmoothCollapse :open="showBgDiagPanel">
                <div class="st-inset-box p-3 space-y-2.5" data-bg-diag-panel>
                  <p class="m-0 text-[10.5px] text-[var(--text-secondary)] leading-relaxed">
                    {{ t('settings.bgDiagHint') }}
                  </p>

                  <div v-if="bgDiagReport?.live" class="flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold">
                    <span class="px-2 py-0.5 rounded-full bg-[var(--bg-card)] text-[var(--text-secondary)]">
                      {{ bgDiagReport.live.dualDeckActive ? '前台双轨混音' : '单轨无缝模式' }}
                    </span>
                    <span class="px-2 py-0.5 rounded-full bg-[var(--bg-card)] text-[var(--text-secondary)] tabular-nums">
                      目录 {{ bgDiagReport.live.catalogSize ?? 0 }} 首
                    </span>
                    <span class="px-2 py-0.5 rounded-full bg-[var(--bg-card)] text-[var(--text-secondary)] tabular-nums">
                      预解 {{ bgDiagReport.live.queuedCount ?? 0 }} 首
                    </span>
                  </div>

                  <pre
                    class="m-0 p-2.5 rounded-xl bg-[var(--bg-card)] text-[10.5px] leading-relaxed text-[var(--text-secondary)] font-mono whitespace-pre-wrap break-all max-h-48 overflow-y-auto select-text"
                    data-bg-diag-log
                  >{{ bgDiagReport?.formattedText || t('settings.bgDiagEmpty') }}</pre>

                  <div class="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      class="h-7.5 px-2 rounded-xl bg-[var(--bg-card)] text-[11.5px] font-semibold text-[var(--text-primary)] border-0 inline-flex items-center justify-center gap-1 am-tap"
                      :disabled="bgDiagLoading"
                      @click="refreshBgDiagnostics"
                    >
                      <Icon :icon="iconRefresh" class="w-3.5 h-3.5 shrink-0" :class="{ 'animate-spin': bgDiagLoading }" />
                      <span>{{ t('settings.bgDiagRefresh') }}</span>
                    </button>
                    <button
                      type="button"
                      class="h-7.5 px-2 rounded-xl am-accent-bg text-[var(--accent-fg)] text-[11.5px] font-semibold border-0 inline-flex items-center justify-center gap-1 am-tap"
                      @click="handleCopyBgDiagnostics"
                    >
                      <Icon :icon="iconCopy" class="w-3.5 h-3.5 shrink-0" />
                      <span>{{ t('settings.bgDiagCopy') }}</span>
                    </button>
                    <button
                      type="button"
                      class="h-7.5 px-2 rounded-xl bg-[var(--bg-card)] text-[11.5px] font-semibold text-[var(--text-secondary)] border-0 inline-flex items-center justify-center gap-1 am-tap"
                      @click="handleClearBgDiagnostics"
                    >
                      <Icon :icon="iconTrash" class="w-3.5 h-3.5 shrink-0" />
                      <span>{{ t('settings.bgDiagClear') }}</span>
                    </button>
                  </div>
                </div>
              </SmoothCollapse>
            </div>
          </div>
        </SmoothCollapse>
      </div>

      <!-- Folded Subpanel 2: JSON Backup & Restore -->
      <div>
        <button
          type="button"
          class="w-full px-4 py-3 bg-transparent border-0 flex items-center justify-between gap-2.5 text-left am-row-press"
          @click="echoSystem.haptic('selection'); showBackupPanel = !showBackupPanel"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="st-badge st-tone-teal">
              <Icon :icon="iconFileExport" class="w-4 h-4" />
            </span>
            <span class="text-[14px] font-medium text-[var(--text-primary)] truncate">{{ t('settings.backupEntryTitle') }}</span>
          </div>
          <Icon
            :icon="iconChevronDown"
            class="w-3.5 h-3.5 shrink-0 transition-transform opacity-70"
            :class="{ 'rotate-180': showBackupPanel }"
          />
        </button>
        <SmoothCollapse :open="showBackupPanel">
          <div class="px-4 pb-3.5 pt-0.5 space-y-2.5">
            <div class="text-[11px] text-[var(--text-secondary)] leading-snug">{{ t('settings.backupSub') }}</div>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl bg-[var(--bg-subtle)] text-[12px] font-semibold am-accent-text border-0 inline-flex items-center justify-center gap-1 am-tap truncate"
                @click="handleExportBackup"
              >
                <Icon :icon="iconFileExport" class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">{{ t('settings.btnBackup') }}</span>
              </button>
              <button
                type="button"
                class="h-8.5 px-3 rounded-xl am-accent-bg text-[var(--accent-fg)] text-[12px] font-semibold border-0 inline-flex items-center justify-center gap-1 am-tap truncate"
                :disabled="importingBackup"
                @click="handleRestoreBackup"
              >
                <Icon :icon="iconFileImport" class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">{{ importingBackup ? t('common.loading') : t('settings.btnConfirmRestore') }}</span>
              </button>
            </div>
            <textarea
              v-model="importJsonText"
              rows="3"
              :placeholder="t('settings.restorePlaceholder')"
              class="w-full rounded-xl bg-[var(--bg-subtle)] p-2.5 text-[12px] text-[var(--text-primary)] border-0 outline-none resize-none"
            />
          </div>
        </SmoothCollapse>
      </div>
    </div>
  </section>

  <section class="space-y-2" data-settings-account>
    <div class="st-group-head">
      <span class="st-group-dot st-tone-indigo"><Icon :icon="iconUser" class="w-3.5 h-3.5" /></span>
      <span class="st-group-title">音乐账号</span>
    </div>
    <div class="st-card divide-y divide-[var(--hairline)]">
      <div v-for="service in musicAccounts" :key="service.id" :data-account="service.id">
        <div class="flex items-center">
          <label :for="'account-' + service.id" class="h-14 flex items-center gap-2.5 pl-4 cursor-pointer">
            <span class="st-badge" :class="service.tone"><Icon :icon="service.icon" class="w-4 h-4" /></span>
            <span class="text-[14px] font-medium text-[var(--text-primary)]">{{ service.name }}</span>
          </label>
          <button type="button" class="w-10 h-11 grid place-items-center am-tap bg-transparent border-0"
            :class="accountHelp === service.id ? 'am-accent-text' : 'text-[var(--text-tertiary)]'"
            :aria-label="service.name + '登录用途'" :aria-expanded="accountHelp === service.id"
            @click="accountHelp = accountHelp === service.id ? undefined : service.id">
            <Icon :icon="iconInfoCircle" class="w-[15px] h-[15px]" />
          </button>
          <button type="button" :id="'account-' + service.id"
            class="h-14 flex-1 pr-4 flex justify-end items-center gap-1.5 am-row-press border-0 bg-transparent text-[var(--text-tertiary)]"
            :aria-label="(service.connected ? '管理' : '登录') + service.name"
            :aria-expanded="service.id === 'kugou' && service.connected ? showAccountPanel : undefined"
            @click="openMusicAccount(service.id)">
            <Icon v-if="service.connected" :icon="iconCheck" class="w-4 h-4 am-accent-text" />
            <Icon :icon="!service.connected ? iconLogin : service.id === 'kugou' ? iconChevronDown : iconChevronRight"
              class="w-[17px] h-[17px] transition-transform" :class="{ 'rotate-180': service.id === 'kugou' && showAccountPanel }" />
          </button>
        </div>
        <SmoothCollapse :open="accountHelp === service.id">
          <p class="m-0 pb-3 pl-[54px] pr-4 text-[12px] leading-relaxed text-[var(--text-secondary)]">{{ service.help }}</p>
        </SmoothCollapse>
        <SmoothCollapse v-if="service.id === 'kugou'" :open="showAccountPanel">
          <div class="space-y-2 px-2 pb-2"><ProfileContent account-only /></div>
        </SmoothCollapse>
      </div>
    </div>
  </section>

  <button type="button" data-settings-plugins @click="emit('switch-to-plugins')"
    class="st-card w-full flex items-center gap-3 px-4 py-3.5 text-left am-row-press">
    <span class="st-badge st-tone-indigo"><Icon :icon="iconPuzzle" class="w-4 h-4" /></span>
    <span class="flex-1 text-[14px] font-semibold text-[var(--text-primary)]">{{ t('profile.tab.plugins') }}</span>
    <Icon :icon="iconChevronRight" class="w-4 h-4 text-[var(--text-tertiary)]" />
  </button>
</template>

<style scoped>
.system-action {
  width: 100%;
  min-height: 48px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: transparent;
  color: var(--text-primary);
  font-size: 14px;
  border: 0;
}
.system-action + .system-action { border-top: 1px solid var(--hairline); }
.system-action svg { color: var(--text-tertiary); }

.st-group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px;
}

.st-group-dot {
  width: 22px;
  height: 22px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.st-group-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.st-card {
  border-radius: 22px;
  background: var(--bg-card);
  overflow: hidden;
  border: 0.5px solid var(--hairline);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}

.dark .st-card {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
}

.st-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.st-tone-violet {
  background: rgba(175, 82, 222, 0.14);
  color: #af52de;
}
.st-tone-blue {
  background: rgba(52, 120, 246, 0.14);
  color: #3478f6;
}
.st-tone-rose {
  background: rgba(250, 45, 72, 0.14);
  color: #fa2d48;
}
.st-tone-pink {
  background: rgba(236, 72, 153, 0.14);
  color: #ec4899;
}
.st-tone-teal {
  background: rgba(20, 184, 166, 0.14);
  color: #0d9488;
}
.st-tone-green {
  background: rgba(52, 199, 89, 0.15);
  color: #28a745;
}
.st-tone-amber {
  background: rgba(255, 149, 0, 0.15);
  color: #e68600;
}
.st-tone-indigo {
  background: rgba(88, 86, 214, 0.15);
  color: #5856d6;
}
.st-tone-slate {
  background: rgba(118, 118, 128, 0.15);
  color: var(--text-secondary);
}
.st-tone-audio-grad {
  background: linear-gradient(135deg, #fa2d48 0%, #6366f1 100%);
  box-shadow: 0 2px 6px rgba(99, 102, 241, 0.28);
}

.st-theme-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  background: transparent;
  border: 0;
  padding: 0;
  min-width: 0;
}

.st-theme-preview {
  position: relative;
  width: 100%;
  height: 54px;
  border-radius: 13px;
  overflow: hidden;
  border: 1.5px solid var(--hairline);
  display: flex;
  transition: border-color 180ms ease;
}

.st-theme-tile.is-selected .st-theme-preview {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px rgba(52, 86, 190, 0.16);
}

.dark .st-theme-tile.is-selected .st-theme-preview {
  box-shadow: 0 0 0 2px rgba(107, 150, 255, 0.24);
}

.st-preview-half {
  width: 50%;
  height: 100%;
  padding: 8px 5px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.st-preview-full {
  width: 100%;
  height: 100%;
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.st-preview-half.is-light,
.st-preview-full.is-light {
  background: #f2f4f9;
}

.st-preview-half.is-dark,
.st-preview-full.is-dark {
  background: #14151a;
}

.st-mini-bar {
  height: 5px;
  border-radius: 999px;
}

.st-mini-card {
  height: 16px;
  border-radius: 5px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.st-mini-pill {
  width: 24px;
  height: 6px;
  border-radius: 999px;
}

.st-theme-check {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
}

.st-inset-box {
  border-radius: 16px;
  background: var(--bg-subtle);
  overflow: hidden;
}

.st-cache-fill {
  background: linear-gradient(90deg, var(--accent) 0%, #6366f1 100%);
}

.st-glass-preview-stage {
  position: relative;
  height: 62px;
  border-radius: 16px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  overflow: hidden;
  background: linear-gradient(135deg, #edf2fb 0%, #f5f7fc 100%);
  border: 0.5px solid var(--hairline);
}

.dark .st-glass-preview-stage {
  background: linear-gradient(135deg, #0b0e18 0%, #121728 100%);
}

.st-glass-bloom {
  position: absolute;
  border-radius: 999px;
  pointer-events: none;
}

.st-glass-bloom-a {
  width: 112px;
  height: 112px;
  left: -12px;
  top: -34px;
  background: radial-gradient(circle, rgba(59, 130, 246, 0.52) 0%, rgba(59, 130, 246, 0) 70%);
}

.st-glass-bloom-b {
  width: 120px;
  height: 120px;
  left: 34%;
  bottom: -44px;
  background: radial-gradient(circle, rgba(244, 63, 94, 0.44) 0%, rgba(244, 63, 94, 0) 70%);
}

.st-glass-bloom-c {
  width: 104px;
  height: 104px;
  right: 18%;
  top: -28px;
  background: radial-gradient(circle, rgba(16, 185, 129, 0.42) 0%, rgba(16, 185, 129, 0) 70%);
}

.dark .st-glass-bloom-a {
  background: radial-gradient(circle, rgba(96, 165, 250, 0.58) 0%, rgba(96, 165, 250, 0) 70%);
}

.dark .st-glass-bloom-b {
  background: radial-gradient(circle, rgba(244, 63, 94, 0.50) 0%, rgba(244, 63, 94, 0) 70%);
}

.dark .st-glass-bloom-c {
  background: radial-gradient(circle, rgba(45, 212, 191, 0.48) 0%, rgba(45, 212, 191, 0) 70%);
}

.st-glass-fluid-dock {
  padding: 4px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(28, 39, 86, 0.88) 0%, rgba(88, 36, 108, 0.86) 100%);
  flex-shrink: 0;
}

.ml-about-hero {
  background: var(--ml-about-bg);
  border: 1px solid var(--ml-about-border);
}
.ml-about-glow {
  background: var(--ml-about-glow);
}
.ml-about-title {
  color: var(--ml-about-title);
}
.ml-about-meta-pill {
  background: var(--ml-about-meta-bg);
  color: var(--ml-about-meta-fg);
}
.ml-about-secondary-btn {
  background: var(--ml-about-btn-bg);
  border: 1px solid var(--ml-about-btn-border);
  color: var(--ml-about-btn-fg);
}
.ml-about-divider {
  border-top: 1px solid var(--ml-about-divider);
}
.ml-about-char {
  background: var(--ml-about-char-bg);
  border: 1px solid var(--ml-about-char-border);
  color: var(--ml-about-char-fg);
}
.ml-about-copy {
  color: var(--ml-about-copy);
}
</style>
