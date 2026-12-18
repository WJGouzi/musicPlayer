import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  DESKTOP_EXCLUDED_PLUGIN_IDS,
  getDesktopHiddenMobileCount,
  getDesktopVisibleInstalledPlugins,
  getDesktopVisibleRegistryPlugins,
  isPluginDesktopCompatible,
} from '@/desktop/desktopPlugins';
import { useDesktopDownloadStore } from '@/desktop/desktopDownloadStore';
import { useDesktopStore } from '@/desktop/desktopState';
import { useSettingsStore } from '@/stores/settings';
import { MESSAGES } from '@/i18n/messages';
import type { InstalledMelunePlugin, MelunePluginManifest, SavedPluginRegistry } from '@/services/plugins/types';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

function walkFiles(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function makeManifest(overrides: Partial<MelunePluginManifest> & { id: string }): MelunePluginManifest {
  return {
    protocol: 'melune-ext/v1',
    name: overrides.name || overrides.id,
    version: '1.0.0',
    author: 'MELUNE',
    description: 'Test extension',
    sha256: '0000000000000000000000000000000000000000000000000000000000000000',
    permissions: [],
    entry: 'index.js',
    ...overrides,
  };
}

describe('MELUNE Desktop Round 8 — Editorial Redesign, Plugin Isolation & Native Download Core', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('strictly isolates Android-only & PC-native-superseded plugins while keeping cross-platform plugins', () => {
    const allowedIds = [
      'melune-connect',
      'melune-song-download',
      'melune-smart-unblock',
      'melune-lyric-cleaner',
      'melune-daily-checkin',
      'melune-team-vip',
      'custom-desktop-helper',
    ];
    for (const id of allowedIds) {
      expect(isPluginDesktopCompatible(makeManifest({ id }))).toBe(true);
    }

    const blockedIds = [
      'melune-audio-match',
      'melune-folia',
      'melune-local-music',
      'melune-playlist-import',
    ];
    for (const id of blockedIds) {
      expect(DESKTOP_EXCLUDED_PLUGIN_IDS.has(id)).toBe(true);
      expect(isPluginDesktopCompatible(makeManifest({ id }))).toBe(false);
    }

    // Platform array & excluded Android permissions enforcement
    expect(isPluginDesktopCompatible(makeManifest({ id: 'android-only-ext', platforms: ['android'] }))).toBe(false);
    expect(isPluginDesktopCompatible(makeManifest({ id: 'desktop-ext', platforms: ['desktop'] }))).toBe(true);
    expect(isPluginDesktopCompatible(makeManifest({ id: 'hybrid-ext', platforms: ['android', 'desktop'] }))).toBe(true);
    expect(
      isPluginDesktopCompatible(makeManifest({ id: 'stage-ext', permissions: ['landscape.stage'] })),
    ).toBe(false);
    expect(
      isPluginDesktopCompatible(makeManifest({ id: 'local-ext', permissions: ['media.local'] })),
    ).toBe(false);
    expect(
      isPluginDesktopCompatible(makeManifest({ id: 'dl-ext', hostPermissions: ['media.download'] })),
    ).toBe(true);

    const installed: InstalledMelunePlugin[] = [
      {
        manifest: makeManifest({ id: 'melune-smart-unblock' }),
        code: '',
        enabled: true,
        sourceUrl: 'https://example.com/unblock.js',
        grantedPermissions: [],
        installedAt: 1,
        updatedAt: 1,
      },
      {
        manifest: makeManifest({ id: 'melune-audio-match' }),
        code: '',
        enabled: true,
        sourceUrl: 'https://example.com/match.js',
        grantedPermissions: [],
        installedAt: 2,
        updatedAt: 2,
      },
    ];
    const visibleInstalled = getDesktopVisibleInstalledPlugins(installed);
    expect(visibleInstalled.map((p) => p.manifest.id)).toEqual(['melune-smart-unblock']);

    const registries: SavedPluginRegistry[] = [
      {
        id: 'reg-official',
        url: 'https://example.com/reg.json',
        name: 'Official',
        addedAt: 1,
        plugins: [
          makeManifest({ id: 'melune-smart-unblock' }),
          makeManifest({ id: 'melune-lyric-cleaner' }),
          makeManifest({ id: 'melune-audio-match' }),
          makeManifest({ id: 'melune-song-download' }),
          makeManifest({ id: 'melune-folia' }),
        ],
      },
      {
        id: 'reg-mirror',
        url: 'https://example.com/mirror.json',
        name: 'Mirror',
        addedAt: 2,
        plugins: [
          makeManifest({ id: 'melune-smart-unblock' }), // duplicate should be deduped
          makeManifest({ id: 'melune-folia' }), // duplicate hidden should be deduped
        ],
      },
    ];
    expect(getDesktopVisibleRegistryPlugins(registries).map((e) => e.manifest.id)).toEqual([
      'melune-smart-unblock',
      'melune-lyric-cleaner',
      'melune-song-download',
    ]);
    expect(getDesktopHiddenMobileCount(registries)).toBe(2);
  });

  it('enforces zero hardcoded plugin IDs or mobile plugin UI imports across src/desktop (while leaving Android untouched)', () => {
    const desktopRoot = path.join(ROOT, 'src', 'desktop');
    const files = walkFiles(desktopRoot, ['.vue', '.ts']);
    const forbiddenTokens = [
      'melune-audio-match',
      'melune-folia',
      'melune-local-music',
      'melune-playlist-import',
      'melune-song-download',
      'hasMediaDownloader',
      'enqueueMediaDownload',
      '<PluginHubTab',
      'PluginDetailSheet',
    ];

    for (const file of files) {
      if (file.endsWith('desktopPlugins.ts')) continue;
      const content = fs.readFileSync(file, 'utf-8');
      for (const token of forbiddenTokens) {
        expect(content, `${path.relative(ROOT, file)} must not reference ${token}`).not.toContain(token);
      }
    }

    // Android mobile components stay 100% intact
    expect(fs.existsSync(path.join(ROOT, 'src/components/PluginHubTab.vue'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'src/components/PluginDetailSheet.vue'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'src/components/FoliaCanvasMosaicStage.vue'))).toBe(true);
  });

  it('fixes Fullscreen Stage animation with @before-enter offscreen lock, double-rAF spring, 55ms heavy defer, and independent motion setting', () => {
    const settings = useSettingsStore();
    expect(settings.desktopImmersiveMotion).toBe(true);

    const stageSrc = read('src/desktop/DesktopImmersiveStage.vue');
    expect(stageSrc).toContain('@before-enter="onStageBeforeEnter"');
    expect(stageSrc).toContain('requestAnimationFrame');
    expect(stageSrc).toContain('stageContentReady');
    expect(stageSrc).toContain(':static-mode="!stageContentReady"');
    expect(stageSrc).toContain('settings.desktopImmersiveMotion');
    expect(stageSrc).toContain('translate3d(0, 100%, 0)');

    const shellSrc = read('src/desktop/DesktopShell.vue');
    expect(shellSrc).toContain('dt-workspace-depth');
    expect(shellSrc).toContain('is-stage-open');

    const css = read('src/desktop/desktop-glass.css');
    expect(css).toContain('.dt-workspace-depth.is-stage-open');
    expect(css).toContain('scale(0.972)');

    const settingsViewSrc = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsViewSrc).toContain('data-settings-immersive-motion-toggle');
    expect(settingsViewSrc).toContain('getDesktopVisibleInstalledPlugins');
  });

  it('provides Native PC Download Store queue management, /desktop/downloads route, and direct ContextMenu wiring', async () => {
    const store = useDesktopDownloadStore();
    const song = {
      id: 's1',
      hash: 'HASH_ROUND8_DOWNLOAD_001',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      duration: 269,
      coverUrl: '',
    };

    // Enqueue creates a task (in non-desktop Vitest runtime runTask fails gracefully with error message)
    const added = await store.enqueueSongs([song], 'flac');
    expect(added).toBe(1);
    expect(store.tasks.length).toBe(1);
    expect(store.tasks[0].song.title).toBe('晴天');
    expect(store.tasks[0].quality).toBe('flac');

    // Manually mark as downloading to test dedup & cancel
    const taskId = store.tasks[0].id;
    store.tasks[0].status = 'downloading';
    expect(store.activeCount).toBe(1);
    const dupAdded = await store.enqueueSongs([song], 'flac');
    expect(dupAdded).toBe(0);

    await store.cancelTask(taskId);
    expect(store.tasks[0].status).toBe('cancelled');
    expect(store.activeCount).toBe(0);

    store.clearFinished();
    expect(store.tasks.length).toBe(0);

    const routerSrc = read('src/router/index.ts');
    expect(routerSrc).toContain("path: '/desktop/downloads'");
    expect(routerSrc).toContain("name: 'desktop-downloads'");

    const contextMenuSrc = read('src/desktop/DesktopContextMenu.vue');
    expect(contextMenuSrc).toContain('useDesktopDownloadStore');
    expect(contextMenuSrc).toContain('plugins.hasDesktopDownloadCapability');
    expect(contextMenuSrc).not.toContain('melune-song-download');
  });

  it('delivers edge-to-edge full-width bottom player bar, slimmed sidebar footer, Raycast Ctrl+K Command Palette & Apple Music editorial tokens', () => {
    const desktop = useDesktopStore();
    expect(desktop.commandPaletteOpen).toBe(false);
    desktop.openCommandPalette();
    expect(desktop.commandPaletteOpen).toBe(true);
    desktop.toggleCommandPalette();
    expect(desktop.commandPaletteOpen).toBe(false);

    const dockSrc = read('src/desktop/DesktopPlayerDock.vue');
    expect(dockSrc).toContain('<footer');
    expect(dockSrc).toContain('data-desktop-player-dock');
    expect(dockSrc).toContain('h-[70px]');

    const sidebarSrc = read('src/desktop/DesktopSidebar.vue');
    expect(sidebarSrc).toContain('data-sidebar-footer-nav');
    expect(sidebarSrc).toContain('data-sidebar-extensions-section');
    expect(sidebarSrc).not.toContain('melune-song-download');
    expect(sidebarSrc).not.toContain('melune-connect');

    const titlebarSrc = read('src/desktop/DesktopTitlebar.vue');
    expect(titlebarSrc).toContain('DesktopSearchPopover');
    expect(titlebarSrc).not.toContain('desktop.openCommandPalette()');

    const searchPopoverSrc = read('src/desktop/DesktopSearchPopover.vue');
    expect(searchPopoverSrc).toContain('data-desktop-inline-search');

    const shellSrc = read('src/desktop/DesktopShell.vue');
    expect(shellSrc).toContain('desktop.requestFocusSearch()');
    expect(shellSrc).not.toContain('<DesktopCommandPalette');

    const pluginsViewSrc = read('src/desktop/views/DesktopPluginsView.vue');
    expect(pluginsViewSrc).toContain('data-desktop-plugins-view');
    expect(pluginsViewSrc).toContain('PluginPanelRenderer');
    expect(pluginsViewSrc).toContain('getDesktopVisibleInstalledPlugins');

    const css = read('src/desktop/desktop-glass.css');
    expect(css).toContain('#101114');
    expect(css).toContain('#16171c');
    expect(css).toContain('var(--lg-capsule-bg');
    expect(css).toContain('.dt-page-header');
    expect(css).toContain('.dt-ghost-btn');

    // WCAG guard across ALL src/desktop/**/*.vue
    const vueFiles = walkFiles(path.join(ROOT, 'src', 'desktop'), ['.vue']);
    for (const vf of vueFiles) {
      const content = fs.readFileSync(vf, 'utf-8');
      expect(content, `${path.relative(ROOT, vf)} violates accent fg contrast`).not.toContain(
        'bg-[var(--accent)] text-white',
      );
      expect(content, `${path.relative(ROOT, vf)} violates accent fg contrast`).not.toContain(
        'am-accent-bg text-white',
      );
    }

    // Tri-lingual i18n coverage
    for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
      const dict = MESSAGES[locale];
      expect(dict['desktop.nav.downloads']).toBeTruthy();
      expect(dict['desktop.settings.immersiveMotion']).toBeTruthy();
      expect(dict['desktop.downloads.title']).toBeTruthy();
      expect(dict['desktop.ext.title']).toBeTruthy();
      expect(dict['desktop.cmdk.inputPlaceholder']).toBeTruthy();
    }
  });
});
