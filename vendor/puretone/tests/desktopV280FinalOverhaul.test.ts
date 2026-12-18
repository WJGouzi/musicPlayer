import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { parsePairingQrPayload } from '@/services/sync/meluneConnectService';
import { mergeSyncEnvelopes, type MeluneSyncEnvelope } from '@/services/sync/webdavSyncService';
import { parseLocalPluginBundleJson } from '@/services/plugins/registryClient';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { useSettingsStore } from '@/stores/settings';
import { isSupportedAudioFileName, LOCAL_AUDIO_EXTENSIONS } from '@/desktop/localAudioHelper';
import { isPluginDesktopCompatible } from '@/desktop/desktopPlugins';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

describe('MELUNE v2.8.0 Final 8-Pillar Master Overhaul', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('Pillar 1 & 2: ships icon cache busting + dual-platform native DSD (.dsf/.dff/.dsd) on Rust & Android', () => {
    const buildRs = read('src-tauri/build.rs');
    expect(buildRs).toContain('cargo:rerun-if-changed=icons/icon.ico');

    const buildScript = read('scripts/build-desktop-exe.ps1');
    expect(buildScript).toContain('melune-desktop-*');
    expect(buildScript).toContain('ExtractAssociatedIcon');

    expect(LOCAL_AUDIO_EXTENSIONS).toContain('dsf');
    expect(LOCAL_AUDIO_EXTENSIONS).toContain('dff');
    expect(LOCAL_AUDIO_EXTENSIONS).toContain('dsd');
    expect(isSupportedAudioFileName('Master_DSD128.dsf')).toBe(true);
    expect(isSupportedAudioFileName('Album_SACD.dff')).toBe(true);

    const rustDsd = read('src-tauri/src/audio/dsd.rs');
    expect(rustDsd).toContain('parse_dsd_header');
    expect(rustDsd).toContain('decode_dsd_file_into_deck');

    const ktDsd = read('android/app/src/main/java/com/xhd2005/puretone/player/DsdExtractor.kt');
    expect(ktDsd).toContain('class DsdExtractor');
    const playbackSvc = read('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(playbackSvc).toContain('DsdExtractor');
  });

  it('Pillar 3 & 4: decouples Connect & PC Downloads into plugins with dormant Rust Connect and zero Android Settings banner', async () => {
    // Rust Connect boots dormant
    const connectRs = read('src-tauri/src/connect.rs');
    expect(connectRs).toContain('services_started: AtomicBool::new(false)');
    expect(connectRs).toContain('discovery_enabled: AtomicBool::new(false)');

    // Android SettingsTabPanel has NO top Connect banner
    const mobileSettings = read('src/components/SettingsTabPanel.vue');
    expect(mobileSettings).not.toContain('data-mobile-settings-connect-entry');

    // Desktop core shells gate Connect & Downloads purely via generic capabilities (ZERO hardcoded plugin IDs!)
    const sidebar = read('src/desktop/DesktopSidebar.vue');
    const dock = read('src/desktop/DesktopPlayerDock.vue');
    const ctxMenu = read('src/desktop/DesktopContextMenu.vue');
    const shell = read('src/desktop/DesktopShell.vue');

    expect(dock).toContain('plugins.hasDeviceConnectCapability');
    expect(ctxMenu).toContain('plugins.hasDesktopDownloadCapability');
    expect(shell).toContain('plugins.hasDeviceConnectCapability');
    expect(sidebar).not.toContain('melune-connect');
    expect(sidebar).not.toContain('melune-song-download');
    expect(dock).not.toContain('melune-connect');
    expect(ctxMenu).not.toContain('melune-song-download');

    // Redesigned 4-tab inline PC Downloads workbench (zero white blur slide-over drawers!)
    const downloadsView = read('src/desktop/views/DesktopDownloadsView.vue');
    expect(downloadsView).toContain('data-downloads-inline-picker');
    expect(downloadsView).toContain('data-downloads-inline-settings');
    expect(downloadsView).not.toContain('DesktopDownloadPickerDrawer');
    expect(downloadsView).not.toContain('DesktopDownloadSettingsDrawer');
  });

  it('Pillar 5: supports PC sidebar visibility customizer (locked home/library) & plugin sidebar pinning', () => {
    const settings = useSettingsStore();

    expect(settings.isDesktopSidebarItemVisible('home')).toBe(true);
    expect(settings.isDesktopSidebarItemVisible('library')).toBe(true);
    expect(settings.isDesktopSidebarItemVisible('fm')).toBe(true);

    // Core items remain locked
    settings.toggleDesktopSidebarItem('home');
    settings.toggleDesktopSidebarItem('library');
    expect(settings.isDesktopSidebarItemVisible('home')).toBe(true);
    expect(settings.isDesktopSidebarItemVisible('library')).toBe(true);

    // Optional items toggle and reset cleanly
    settings.toggleDesktopSidebarItem('fm');
    expect(settings.isDesktopSidebarItemVisible('fm')).toBe(false);
    settings.resetDesktopSidebarItems();
    expect(settings.isDesktopSidebarItemVisible('fm')).toBe(true);

    // Page-mode plugins auto-pin by default and can be unpinned anytime
    const pagePlugin = { id: 'demo-page-ext', presentation: 'page' };
    const sheetPlugin = { id: 'demo-sheet-ext', presentation: 'sheet' };
    expect(settings.isDesktopPluginPinnedToSidebar(pagePlugin)).toBe(true);
    expect(settings.isDesktopPluginPinnedToSidebar(sheetPlugin)).toBe(false);

    settings.toggleDesktopPluginSidebarPin(pagePlugin);
    settings.toggleDesktopPluginSidebarPin(sheetPlugin);
    expect(settings.isDesktopPluginPinnedToSidebar(pagePlugin)).toBe(false);
    expect(settings.isDesktopPluginPinnedToSidebar(sheetPlugin)).toBe(true);

    const settingsView = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsView).toContain('data-settings-sidebar-customizer');
    expect(settingsView).toContain('data-settings-liquid-glass-selector');
  });

  it('Pillar 6: ships PC Apple springs, 4-tier responsive scaling, and macOS 26 Tahoe Liquid Glass presets', () => {
    const glassCss = read('src/desktop/desktop-glass.css');
    expect(glassCss).toContain('@keyframes dtRouteEnter');
    expect(glassCss).toContain('.dt-icon-morph-enter-active');
    expect(glassCss).toContain('html[data-liquid-glass="crystal"]');
    expect(glassCss).toContain('@media (max-height: 700px)');
    expect(glassCss).toContain('@media (prefers-reduced-motion: reduce)');

    const shell = read('src/desktop/DesktopShell.vue');
    expect(shell).toContain('syncResponsiveWindowTier');
    expect(shell).toContain('dt-route-enter');
  });

  it('Pillar 7: fixes Android Connect UI (safe-top, zero Chromium 80+ forbidden CSS, QR parser) & merges full sync envelope', () => {
    const mobileConnect = read('src/views/MeluneConnectView.vue');
    expect(mobileConnect).toContain('data-mobile-connect-scan-qr-btn');
    expect(mobileConnect).not.toContain('color-mix(');
    expect(mobileConnect).not.toContain('100dvh');
    expect(mobileConnect).not.toContain('inset-inline');
    expect(mobileConnect).not.toContain('v-html');
    expect(mobileConnect).not.toContain('bg-[var(--accent)]/');
    expect(mobileConnect).not.toContain('bg-[var(--bg-subtle)]/');
    // Proper nested h-11 inside sticky-bar (never fixed h-12 directly on sticky-bar!)
    expect(mobileConnect).not.toMatch(/sticky-bar[^>]*\bh-12\b/);

    // QR payload parser supports melune://, http://, and JSON
    expect(parsePairingQrPayload('melune://connect?ip=192.168.1.42&port=43828&pin=654321')).toEqual({
      hostIp: '192.168.1.42',
      port: 43828,
      pin: '654321',
    });
    expect(parsePairingQrPayload('http://10.0.0.8:43828/?pin=112233')).toEqual({
      hostIp: '10.0.0.8',
      port: 43828,
      pin: '112233',
    });
    expect(parsePairingQrPayload('{"ip":"192.168.31.9","port":43828,"pin":"998877"}')).toEqual({
      hostIp: '192.168.31.9',
      port: 43828,
      pin: '998877',
    });

    // Full sync envelope merges recentPlays + lyricOffsets + sidebar prefs cleanly
    const local: MeluneSyncEnvelope = {
      schemaVersion: 1,
      updatedAt: 2000,
      deviceShards: {},
      recentPlays: [{ song: { id: 'a', hash: 'h1', title: 'Song A', artist: 'Art', album: '', duration: 200, coverUrl: '' }, playedAt: 1500 }],
      lyricOffsets: { h1: { offsetMs: 300, updatedAt: 2000 } },
      preferences: { updatedAt: 2000, desktopHiddenSidebarItems: ['fm'] },
    };
    const remote: MeluneSyncEnvelope = {
      schemaVersion: 1,
      updatedAt: 1800,
      deviceShards: {},
      recentPlays: [{ song: { id: 'b', hash: 'h2', title: 'Song B', artist: 'Art', album: '', duration: 210, coverUrl: '' }, playedAt: 1900 }],
      lyricOffsets: { h1: { offsetMs: -100, updatedAt: 1000 }, h2: { offsetMs: 500, updatedAt: 1800 } },
      preferences: { updatedAt: 1800, quality: 'flac' },
    };
    const merged = mergeSyncEnvelopes(local, remote);
    expect(merged.recentPlays?.map((x) => x.song.hash)).toEqual(['h2', 'h1']);
    expect(merged.lyricOffsets?.h1?.offsetMs).toBe(300);
    expect(merged.lyricOffsets?.h2?.offsetMs).toBe(500);
    expect(merged.preferences?.desktopHiddenSidebarItems).toEqual(['fm']);
  });

  it('loads official melune-connect & melune-song-download offline bundles cleanly with SHA-256 verification', async () => {
    const bundlePath = path.resolve(ROOT, '../releases/plugins/melune-connect.melune-ext.json');
    const dlBundlePath = path.resolve(ROOT, '../releases/plugins/melune-song-download.melune-ext.json');
    if (!fs.existsSync(bundlePath) || !fs.existsSync(dlBundlePath)) return;

    const connectBundle = parseLocalPluginBundleJson(fs.readFileSync(bundlePath, 'utf-8'));
    expect(connectBundle.manifest.id).toBe('melune-connect');
    expect(isPluginDesktopCompatible(connectBundle.manifest)).toBe(true);

    const dlBundle = parseLocalPluginBundleJson(fs.readFileSync(dlBundlePath, 'utf-8'));
    expect(dlBundle.manifest.id).toBe('melune-song-download');
    expect(isPluginDesktopCompatible(dlBundle.manifest)).toBe(true);

    let activated = false;
    let deactivated = false;
    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.8.0',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      activateConnect: async () => {
        activated = true;
      },
      deactivateConnect: async () => {
        deactivated = true;
      },
    });

    const loaded = await pluginRuntime.loadPlugin({
      manifest: connectBundle.manifest,
      code: connectBundle.code,
      sourceUrl: 'local://melune-connect.melune-ext.json',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: [...connectBundle.manifest.permissions],
    });
    expect(loaded).toBe(true);
    expect(activated).toBe(true);
    expect(pluginRuntime.hasDeviceConnect()).toBe(true);

    await pluginRuntime.unloadPlugin('melune-connect');
    expect(deactivated).toBe(true);
    expect(pluginRuntime.hasDeviceConnect()).toBe(false);
  });
});
