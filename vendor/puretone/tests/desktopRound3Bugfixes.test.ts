import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const ROOT = resolve(__dirname, '..');

function readText(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

describe('MELUNE Desktop Round 3 — Bugfixes, macOS HIG, i18n & PC Plugins Guardrails', () => {
  it('wraps sidebar <PlaylistCover> inside a fixed-size container so Tailwind w-full never stretches covers', () => {
    const src = readText('src/desktop/DesktopSidebar.vue');
    expect(src).toContain('data-sidebar-playlist-cover');
    expect(src).toContain('class="w-7 h-7 rounded-[7px] shrink-0 overflow-hidden');
    // Ensure PlaylistCover itself is NOT given class="w-6 h-6 ..." directly where w-full would override it
    expect(src).not.toMatch(/<PlaylistCover[\s\S]*?class="w-6 h-6/);
  });

  it('fixes Windows touch-laptop dead lyric clicks and supports light theme + hover seek preview', () => {
    const lyricsView = readText('src/components/KrcLyricsView.vue');
    expect(lyricsView).not.toContain("'ontouchstart' in window");
    expect(lyricsView).toContain('lastTouchEndAt');
    expect(lyricsView).toContain("theme?: 'dark' | 'light'");
    expect(lyricsView).toContain('@mousemove="onCanvasMouseMove"');

    const engine = readText('src/utils/lyricCanvasEngine.ts');
    expect(engine).toContain("theme?: 'dark' | 'light'");
    expect(engine).toContain('hoverIndex?: number');
    expect(engine).toContain("theme === 'light'");

    const inspector = readText('src/desktop/DesktopRightInspector.vue');
    expect(inspector).toContain(":theme=\"settings.isDark ? 'dark' : 'light'\"");
  });

  it('eliminates ALL mobile bottom sheets on desktop by centering .lg-scrim with spring scale-fade', () => {
    const css = readText('src/desktop/desktop-glass.css');
    expect(css).toContain('body.is-desktop-mode .lg-scrim');
    expect(css).toContain('justify-content: center !important');
    expect(css).toContain('body.is-desktop-mode .lg-modal-enter-from > .lg-sheet-slide');
    expect(css).toContain('scale(0.955)');
    expect(css).toContain('.dt-page-enter-active');
    expect(css).toContain('is-lyrics-overlay-window');
  });

  it('provides 60fps rAF progress interpolation and post-seek lock in both Dock and Immersive Stage', () => {
    const dock = readText('src/desktop/DesktopPlayerDock.vue');
    expect(dock).toContain('requestAnimationFrame');
    expect(dock).toContain('player.getInterpolatedTimeMs()');
    expect(dock).toContain('postSeekLockUntil');
    expect(dock).toContain('@pointercancel="onScrubCancel"');

    const stage = readText('src/desktop/DesktopImmersiveStage.vue');
    expect(stage).toContain('requestAnimationFrame');
    expect(stage).toContain('player.getInterpolatedTimeMs()');
    expect(stage).toContain('@pointerdown="onScrubDown"');
  });

  it('includes complete matching desktop.* i18n keys across zh-CN, zh-TW, and en-US and wires core PC views', () => {
    const zhKeys = Object.keys(zhCN).filter((k) => k.startsWith('desktop.'));
    expect(zhKeys.length).toBeGreaterThanOrEqual(100);
    for (const key of zhKeys) {
      expect((zhTW as Record<string, string>)[key], `Missing zhTW key: ${key}`).toBeTruthy();
      expect((enUS as Record<string, string>)[key], `Missing enUS key: ${key}`).toBeTruthy();
    }

    const desktopFiles = [
      'src/desktop/DesktopSidebar.vue',
      'src/desktop/DesktopTitlebar.vue',
      'src/desktop/DesktopPlayerDock.vue',
      'src/desktop/DesktopRightInspector.vue',
      'src/desktop/DesktopImmersiveStage.vue',
      'src/desktop/DesktopContextMenu.vue',
      'src/desktop/DesktopSongTable.vue',
      'src/desktop/DesktopSearchPopover.vue',
      'src/desktop/DesktopPlaylistHero.vue',
      'src/desktop/DesktopMiniPlayer.vue',
      'src/desktop/DesktopLyricsOverlayWindow.vue',
      'src/desktop/views/DesktopHomeView.vue',
      'src/desktop/views/DesktopSearchView.vue',
      'src/desktop/views/DesktopLibraryView.vue',
      'src/desktop/views/DesktopFmView.vue',
      'src/desktop/views/DesktopRankingsView.vue',
      'src/desktop/views/DesktopDailyView.vue',
      'src/desktop/views/DesktopNewSongsView.vue',
      'src/desktop/views/DesktopRecentView.vue',
      'src/desktop/views/DesktopSettingsView.vue',
      'src/desktop/views/DesktopPluginsView.vue',
      'src/desktop/views/DesktopReplayView.vue',
    ];

    for (const file of desktopFiles) {
      const src = readText(file);
      expect(src, `${file} must import useI18n`).toContain("from '@/i18n'");
    }
  });

  it('ships MiniPlayer and dedicated Floating Desktop Lyrics overlay window mounted cleanly in main.ts', () => {
    expect(existsSync(resolve(ROOT, 'src/desktop/DesktopMiniPlayer.vue'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'src/desktop/DesktopLyricsOverlayWindow.vue'))).toBe(true);

    const mainTs = readText('src/main.ts');
    expect(mainTs).toContain("windowRole === 'desktop-lyrics'");
    expect(mainTs).toContain('DesktopLyricsOverlayWindow.vue');

    const shell = readText('src/desktop/DesktopShell.vue');
    expect(shell).toContain('<DesktopMiniPlayer v-if="desktop.miniPlayerMode" />');
    expect(shell).toContain('<KeepAlive');
    expect(shell).toContain('echoPlayer.setVolume');
  });

  it('upgrades plugin runtime with ctx.env.isDesktop, media.openFolder, and desktop PluginPageView', () => {
    const types = readText('src/services/plugins/types.ts');
    expect(types).toContain("export type MelunePluginPlatform = 'android' | 'desktop'");
    expect(types).toContain('platforms?: MelunePluginPlatform[]');
    expect(types).toContain('openFolder?: (path?: string) => Promise<boolean>');

    const runtime = readText('src/services/plugins/pluginRuntime.ts');
    expect(runtime).toContain('const isDesktop = isDesktopUiMode()');
    expect(runtime).toContain("platform: isDesktop ? 'desktop' : 'android'");
    expect(runtime).toContain('openFolder: async');

    const pluginPage = readText('src/views/PluginPageView.vue');
    expect(pluginPage).toContain('v-if="!isDesktop" class="sticky-bar"');
  });
});
