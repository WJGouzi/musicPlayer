import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  DEFAULT_DESKTOP_PLUGIN_REGISTRY_URL,
  getDesktopPluginPlatformScope,
  isPluginDesktopCompatible,
} from '@/desktop/desktopPlugins';
import {
  cleanTrackSearchTitle,
  normalizeAlbumBucket,
  propagateSharedAlbumCovers,
} from '@/desktop/desktopCoverHydrator';
import { localTrackToSong } from '@/desktop/localAudioHelper';
import { serializeParsedLyricsToLrc, useDesktopDownloadStore } from '@/desktop/desktopDownloadStore';
import { MESSAGES } from '@/i18n/messages';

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

describe('MELUNE Desktop Round 9 — Native Rounded Corners, Cover Art Restoration & 5-App Polish', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('wires Windows 11 native DWM rounded corners, reveal-in-folder & 3-tier Rust local cover extraction', () => {
    const libRs = read('src-tauri/src/lib.rs');
    expect(libRs).toContain('DWMWA_WINDOW_CORNER_PREFERENCE');
    expect(libRs).toContain('DWMWCP_ROUND');
    expect(libRs).toContain('apply_windows_rounded_corners');
    expect(libRs).toContain('echo_sys_reveal_in_folder');
    expect(libRs).toContain('local_media::echo_sys_read_cover_data_url');

    const localMediaRs = read('src-tauri/src/local_media.rs');
    expect(localMediaRs).toContain('pub cover_data_url: Option<String>');
    expect(localMediaRs).toContain('extract_embedded_cover_all_tags');
    expect(localMediaRs).toContain('find_sidecar_cover');
    expect(localMediaRs).toContain('pub fn echo_sys_read_cover_data_url');
  });

  it('establishes Spotify x Apple Music inset 14px rounded canvas, 4-tier tokens & cross-app motion system', () => {
    const css = read('src/desktop/desktop-glass.css');
    expect(css).toContain('--dt-radius-panel: 16px');
    expect(css).toContain('--dt-radius-card: 12px');
    expect(css).toContain('--dt-radius-control: 10px');
    expect(css).toContain('.dt-canvas-panel');
    expect(css).toContain('.dt-ambient-top-glow');
    expect(css).toContain('.dt-dock-cover-aura');
    expect(css).toContain('.dt-window-rim');

    const shellSrc = read('src/desktop/DesktopShell.vue');
    expect(shellSrc).toContain('data-desktop-inset-workspace');
    expect(shellSrc).toContain('data-desktop-rounded-canvas');
    expect(shellSrc).toContain('dt-window-rim');

    const inspectorSrc = read('src/desktop/DesktopRightInspector.vue');
    expect(inspectorSrc).toContain('data-inspector-now-playing-card');

    const tableSrc = read('src/desktop/DesktopSongTable.vue');
    expect(tableSrc).toContain('data-row-quick-play-next');
    expect(tableSrc).toContain('data-row-quick-download');
    expect(tableSrc).toContain('data-batch-download-btn');

    const dockSrc = read('src/desktop/DesktopPlayerDock.vue');
    expect(dockSrc).toContain('data-dock-cover-aura');
    expect(dockSrc).toContain('data-dock-hover-bubble');
  });

  it('maintains conflict-free dual-registry PC plugin catalog while isolating Android-only plugins', () => {
    expect(DEFAULT_DESKTOP_PLUGIN_REGISTRY_URL).toContain('melune-desktop-registry.json');
    expect(getDesktopPluginPlatformScope({ platforms: ['desktop'] })).toBe('desktop-only');
    expect(getDesktopPluginPlatformScope({ platforms: ['android', 'desktop'] })).toBe('cross-platform');
    expect(getDesktopPluginPlatformScope({ platforms: undefined })).toBe('cross-platform');

    const siblingDesktopRegistry = path.resolve(ROOT, '..', 'melune-plugins', 'melune-desktop-registry.json');
    if (fs.existsSync(siblingDesktopRegistry)) {
      const parsed = JSON.parse(fs.readFileSync(siblingDesktopRegistry, 'utf-8'));
      expect(parsed.protocol).toBe('melune-registry/v1');
      expect(Array.isArray(parsed.plugins)).toBe(true);
      expect(parsed.plugins.length).toBeGreaterThanOrEqual(4);
      for (const plugin of parsed.plugins) {
        expect(isPluginDesktopCompatible(plugin), `${plugin.id} in desktop registry must be desktop-compatible`).toBe(
          true,
        );
      }
    }

    const pluginsViewSrc = read('src/desktop/views/DesktopPluginsView.vue');
    expect(pluginsViewSrc).toContain('ensureDesktopRegistryLoaded');
    expect(pluginsViewSrc).toContain('data-desktop-ext-scope-badge');
  });

  it('restores Local Music & Cloud Disk covers with shared album propagation, DataURL priority & 4-view Local Library', () => {
    expect(cleanTrackSearchTitle('01. 周杰伦 - 晴天 [FLAC].flac')).toBe('周杰伦 - 晴天');
    expect(cleanTrackSearchTitle('光辉岁月 (Hi-Res).wav')).toBe('光辉岁月');
    expect(normalizeAlbumBucket('本地音乐')).toBe('');
    expect(normalizeAlbumBucket('叶惠美')).toBe('叶惠美');

    const propagated = propagateSharedAlbumCovers([
      { id: 't1', album: '叶惠美', coverDataUrl: 'data:image/jpeg;base64,AAA' },
      { id: 't2', album: '叶惠美', coverUrl: '' },
      { id: 't3', album: '本地音乐', coverUrl: '' },
    ]);
    expect(propagated).toEqual({ t2: 'data:image/jpeg;base64,AAA' });

    const songFromDataUrl = localTrackToSong({
      id: 'loc1',
      contentUri: 'file://C:/Music/test.flac',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      duration: 269,
      sizeBytes: 30_000_000,
      fileName: '晴天.flac',
      folder: 'Music',
      mimeType: 'audio/flac',
      format: 'FLAC',
      dateAdded: 1,
      coverFilePath: 'C:/cache/cover.jpg',
      coverDataUrl: 'data:image/jpeg;base64,INLINE_OK',
    });
    expect(songFromDataUrl.coverUrl).toBe('data:image/jpeg;base64,INLINE_OK');

    const localViewSrc = read('src/desktop/views/DesktopLocalMusicView.vue');
    expect(localViewSrc).toContain('data-local-view-switcher');
    expect(localViewSrc).toContain('data-local-albums-grid');
    expect(localViewSrc).toContain('data-local-artists-grid');
    expect(localViewSrc).toContain('data-local-folders-grid');
    expect(localViewSrc).toContain('data-local-match-covers-btn');

    const cloudViewSrc = read('src/desktop/views/DesktopCloudView.vue');
    expect(cloudViewSrc).toContain('hydrateCloudSongCovers');
    expect(cloudViewSrc).toContain('data-cloud-item-cover');
    expect(cloudViewSrc).toContain(':src="item.coverUrl"');

    const kugouEngineSrc = read('src/services/kugou/kugouEngine.ts');
    expect(kugouEngineSrc).toContain('batchFetchAudioCovers');
    expect(kugouEngineSrc).toContain("'/images/audio'");
  });

  it('provides flagship Download Manager preferences, LRC export, Replay/Settings visual parity & WCAG/i18n coverage', () => {
    const lrc = serializeParsedLyricsToLrc(
      {
        hasWordTiming: false,
        hasTranslation: true,
        source: 'kugou-krc',
        lines: [
          { startMs: 12340, endMs: 16000, text: '故事的小黄花', translation: 'The little yellow flower' },
          { startMs: 65050, endMs: 70000, text: '从出生那年就飘着' },
        ],
      },
      { title: '晴天', artist: '周杰伦', album: '叶惠美' },
    );
    expect(lrc).toContain('[ti:晴天]');
    expect(lrc).toContain('[00:12.34]故事的小黄花');
    expect(lrc).toContain('[00:12.34]The little yellow flower');
    expect(lrc).toContain('[01:05.05]从出生那年就飘着');

    const dl = useDesktopDownloadStore();
    expect(dl.preferredQuality).toBe('flac');
    expect(dl.embedTags).toBe(true);
    expect(dl.writeLrc).toBe(true);
    dl.setPreferredQuality('320');
    dl.setEmbedTags(false);
    dl.setWriteLrc(false);
    expect(dl.preferredQuality).toBe('320');
    expect(dl.embedTags).toBe(false);
    expect(dl.writeLrc).toBe(false);

    const downloadsViewSrc = read('src/desktop/views/DesktopDownloadsView.vue');
    expect(downloadsViewSrc).toContain('data-downloads-overview-strip');
    expect(downloadsViewSrc).toContain('data-downloads-quality-selector');
    expect(downloadsViewSrc).toContain('data-downloads-embed-tags-toggle');
    expect(downloadsViewSrc).toContain('data-downloads-write-lrc-toggle');
    expect(downloadsViewSrc).toContain('data-downloads-link-local-btn');

    const replayViewSrc = read('src/desktop/views/DesktopReplayView.vue');
    expect(replayViewSrc).toContain('data-replay-identity-hero');
    expect(replayViewSrc).toContain('data-replay-top-tracks');

    const settingsViewSrc = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsViewSrc).toContain('dt-ambient-top-glow');
    expect(settingsViewSrc).toContain('rounded-[16px]');

    // WCAG contrast guard across ALL src/desktop/**/*.vue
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

    // Tri-lingual Round 9 i18n coverage
    for (const locale of ['zh-CN', 'zh-TW', 'en'] as const) {
      const dict = MESSAGES[locale];
      expect(dict['desktop.ext.scopeDesktopOnly']).toBeTruthy();
      expect(dict['desktop.local.viewAlbums']).toBeTruthy();
      expect(dict['desktop.local.matchCovers']).toBeTruthy();
      expect(dict['desktop.downloads.prefWriteLrc']).toBeTruthy();
      expect(dict['desktop.account.topTracksTitle']).toBeTruthy();
      expect(dict['desktop.table.batchDownload']).toBeTruthy();
    }
  });
});
