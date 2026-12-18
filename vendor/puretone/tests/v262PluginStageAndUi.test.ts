import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { computeFolia2DLayout, hitTestFoliaCanvasPoint } from '@/utils/foliaMosaic';
import { renderLyricCanvas, resolveCanvasLyricMetrics, layoutLyricLines } from '@/utils/lyricCanvasEngine';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { zhCN, zhTW, enUS } from '@/i18n/messages';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { computeUtf8Sha256Hex, validatePluginManifest } from '@/services/plugins/registryClient';
import { ALL_MELUNE_PERMISSIONS, MELUNE_EXT_PROTOCOL } from '@/services/plugins/types';
import { PLUGIN_PERMISSION_META } from '@/services/plugins/pluginUiMeta';
import type { MelunePanelBlock } from '@/services/plugins/types';
import type { Song } from '@/types/music';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

function collectBlocks(blocks: MelunePanelBlock[]): MelunePanelBlock[] {
  const out: MelunePanelBlock[] = [];
  for (const b of blocks) {
    out.push(b);
    if (b.type === 'collapsible' && Array.isArray(b.blocks)) {
      out.push(...collectBlocks(b.blocks));
    }
  }
  return out;
}

describe('v2.6.2 Unbundled Folia Plugin, Single-Canvas Mosaic, Folia Lyrics & Redesigned Plugin UIs', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    setActivePinia(createPinia());
    pluginRuntime.setSafeMode(false);
    await pluginRuntime.unloadAll();
  });

  it('decouples Folia from core components and enforces Chromium 80+ CSS & single-canvas safety', () => {
    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    // Legacy DOM-heavy Folia component must be completely removed from core
    expect(fs.existsSync(path.resolve(process.cwd(), 'src/components/FoliaMosaicStage.vue'))).toBe(false);

    const lsVue = read('src/components/LandscapeStudioStage.vue');
    expect(lsVue).toContain('activePluginMosaicStage');
    expect(lsVue).toContain('FoliaCanvasMosaicStage');
    expect(lsVue).not.toContain('FoliaMosaicStage.vue');
    // Blocking out-in Transition removed around stage swap so corner HUD switches immediately
    expect(lsVue).not.toContain('<Transition name="ls-stage-fade" mode="out-in">');
    expect(lsVue).toContain('z-index: 50;');

    const canvasVue = read('src/components/FoliaCanvasMosaicStage.vue');
    expect(canvasVue).toContain('<canvas');
    expect(canvasVue).toContain('traceRoundedRect');
    expect(canvasVue).not.toContain('ctx.roundRect');
    expect(canvasVue).not.toContain('will-change');
    expect(canvasVue).not.toContain('background-clip: text');
    expect(canvasVue).not.toContain('aspect-ratio');
    expect(canvasVue).not.toContain(':global(.dark)');
    expect(canvasVue).not.toContain('v-html');

    const rendererVue = read('src/components/PluginPanelRenderer.vue');
    for (const attr of [
      'data-plugin-segmented',
      'data-plugin-hero-banner',
      'data-plugin-filter-chips',
      'data-plugin-search-bar',
      'data-plugin-media-grid',
      'data-plugin-stepper',
    ]) {
      expect(rendererVue).toContain(attr);
    }
    expect(rendererVue).not.toContain('aspect-ratio');
    expect(rendererVue).not.toContain('aspect-square');
    expect(rendererVue).not.toContain(':global(.dark)');
    expect(rendererVue).not.toContain('v-html');
  });

  it('supports seamless 0px mosaic gaps and exact single-canvas hit testing', () => {
    const songs: Song[] = Array.from({ length: 12 }, (_, i) => ({
      id: `s_${i}`,
      hash: `H${i}`,
      title: `Track ${i}`,
      artist: `Artist ${i % 3}`,
      album: `Album ${i % 2}`,
      duration: 200,
      coverUrl: `https://example.com/${i}.jpg`,
    }));

    const layout = computeFolia2DLayout(songs, 2, 110, 0);
    expect(layout).not.toBeNull();
    expect(layout!.gap).toBe(0);
    expect(layout!.stride).toBe(110);
    expect(layout!.hero.width).toBe(220);

    const heroHit = hitTestFoliaCanvasPoint(layout, 0, 0, layout!.hero.x + 20, layout!.hero.y + 20);
    expect(heroHit?.kind).toBe('hero');

    const cell0 = layout!.cells[0];
    const tileHit = hitTestFoliaCanvasPoint(layout, 0, 0, cell0.x + 15, cell0.y + 15);
    expect(tileHit?.kind).toBe('tile');
    if (tileHit?.kind === 'tile') {
      expect(tileHit.cell.key).toBe(cell0.key);
    }
  });

  it('gates landscape.stage and lyric.style behind explicit permissions', async () => {
    expect(ALL_MELUNE_PERMISSIONS).toContain('landscape.stage');
    expect(ALL_MELUNE_PERMISSIONS).toContain('lyric.style');
    expect(PLUGIN_PERMISSION_META['landscape.stage'].label.length).toBeGreaterThan(0);
    expect(PLUGIN_PERMISSION_META['lyric.style'].label.length).toBeGreaterThan(0);

    const unauthorizedCode = `
      module.exports = defineMelunePlugin({
        setup(ctx) {
          ctx.registerLandscapeStage({ id: 'mosaic', label: 'X', engine: 'folia-canvas-mosaic' });
        },
      });
    `;
    const sha = computeUtf8Sha256Hex(unauthorizedCode);
    const loaded = await pluginRuntime.loadPlugin({
      manifest: validatePluginManifest({
        protocol: MELUNE_EXT_PROTOCOL,
        id: 'test-unauthorized-stage',
        name: 'NoStage',
        version: '1.0.0',
        author: 'Test',
        description: 'Test',
        sha256: sha,
        permissions: ['storage'],
      }),
      code: unauthorizedCode,
      sourceUrl: 'https://example.com/no-stage.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: ['storage'],
    });
    expect(loaded).toBe(false);
    expect(pluginRuntime.getRegisteredLandscapeStages()).toHaveLength(0);
  });

  it('supports authorized landscape stage preset plugins and clean karaoke/line Canvas lyrics', async () => {
    const inlineCode = `
      module.exports = defineMelunePlugin({
        setup(ctx) {
          ctx.registerLandscapeStage({ id: 'mosaic', label: '封面矩阵', engine: 'folia-canvas-mosaic', opaque: true, options: { gap: 2 } });
        },
      });
    `;
    const ok = await pluginRuntime.loadPlugin({
      manifest: validatePluginManifest({
        protocol: MELUNE_EXT_PROTOCOL,
        id: 'test-folia-inline',
        name: 'InlineFolia',
        version: '1.0.0',
        author: 'Test',
        description: 'Inline fixture',
        sha256: computeUtf8Sha256Hex(inlineCode),
        permissions: ['landscape.stage'],
      }),
      code: inlineCode,
      sourceUrl: 'https://example.com/inline-folia.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: ['landscape.stage'],
    });
    expect(ok).toBe(true);
    expect(pluginRuntime.hasLandscapeStagePreset('mosaic')).toBe(true);

    const karaokeMetrics = resolveCanvasLyricMetrics({
      fontSize: 'standard',
      viewportHeight: 800,
      renderMode: 'karaoke',
    });
    expect(karaokeMetrics.mainFont).toContain('700 ');

    const doc = layoutLyricLines(
      [{ startMs: 1000, endMs: 4000, text: 'Clean Canvas Lyrics Test' }],
      {
        viewportWidth: 360,
        viewportHeight: 720,
        fontSize: 'standard',
        showTranslation: false,
        renderMode: 'karaoke',
      },
      (text) => text.length * 14,
    );
    const mockCtx = {
      font: '',
      textBaseline: 'top',
      textAlign: 'left',
      fillStyle: '',
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    renderLyricCanvas({
      ctx: mockCtx,
      doc,
      viewportWidth: 360,
      viewportHeight: 720,
      scrollY: 0,
      activeIndex: 0,
      nowMs: 1500,
      alphas: new Float32Array([1]),
      renderMode: 'karaoke',
    });
    expect(mockCtx.fillText).toHaveBeenCalled();

    await pluginRuntime.unloadPlugin('test-folia-inline');
    expect(pluginRuntime.hasLandscapeStagePreset('mosaic')).toBe(false);
  });

  it('loads real melune-folia v3.0.0 plugin bundle when sibling repo is present and switches dual tabs cleanly', async () => {
    const pluginDir = path.resolve(process.cwd(), '../melune-plugins/plugins/melune-folia');
    if (!fs.existsSync(pluginDir)) return;
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(pluginDir, 'melune-plugin.json'), 'utf8'));
    const code = fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8');
    const manifest = validatePluginManifest({ ...manifestRaw, sha256: computeUtf8Sha256Hex(code) });

    let curStage = 'studio';
    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.7.0-beta.3',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      getLandscapeStage: () => curStage,
      setLandscapeStage: (id) => {
        curStage = id;
      },
    });

    const ok = await pluginRuntime.loadPlugin({
      manifest,
      code,
      sourceUrl: 'https://example.com/melune-folia.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: manifest.permissions,
    });
    expect(ok).toBe(true);
    expect(pluginRuntime.hasLandscapeStagePreset('mosaic')).toBe(true);
    expect(pluginRuntime.hasLyricStylePreset('folia')).toBe(false);

    // Switch to landscape tab using exact PluginPanelRenderer payload shape ({ id: blk.id, value: opt.id })
    await pluginRuntime.dispatchPluginAction('melune-folia', 'switchUiTab', {
      id: 'folia-ui-tab',
      value: 'landscape',
    });
    await pluginRuntime.dispatchPluginAction('melune-folia', 'setGap', { gap: 0 });
    const mosaicStage = pluginRuntime.getRegisteredLandscapeStages().find((s) => s.id === 'mosaic');
    expect(mosaicStage?.options?.gap).toBe(0);

    await pluginRuntime.unloadPlugin('melune-folia');
    expect(pluginRuntime.hasLandscapeStagePreset('mosaic')).toBe(false);
  });

  it('loads real melune-local-music v2.2.0 with 2-tab player-first UI & optional manual track matching', async () => {
    const pluginDir = path.resolve(process.cwd(), '../melune-plugins/plugins/melune-local-music');
    if (!fs.existsSync(pluginDir)) return;
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(pluginDir, 'melune-plugin.json'), 'utf8'));
    const code = fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8');
    const manifest = validatePluginManifest({ ...manifestRaw, sha256: computeUtf8Sha256Hex(code) });

    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.6.2',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      checkLocalAudioPermission: async () => true,
      requestLocalAudioPermission: async () => true,
      scanLocalAudio: async () => ({
        granted: true,
        total: 2,
        folders: [{ name: 'Music', count: 2 }],
        tracks: [
          {
            id: 'loc_1',
            mediaStoreId: 1,
            contentUri: 'content://media/external/audio/media/1',
            title: '七里香',
            artist: '周杰伦',
            album: '七里香',
            duration: 299,
            sizeBytes: 30000000,
            fileName: '01. 周杰伦 - 七里香 [FLAC].flac',
            folder: 'Music',
            mimeType: 'audio/flac',
            format: 'FLAC',
            dateAdded: 1700000000,
          },
          {
            id: 'loc_2',
            mediaStoreId: 2,
            contentUri: 'content://media/external/audio/media/2',
            title: '晴天',
            artist: '周杰伦',
            album: '叶惠美',
            duration: 269,
            sizeBytes: 9000000,
            fileName: '晴天.mp3',
            folder: 'Music',
            mimeType: 'audio/mpeg',
            format: 'MP3',
            dateAdded: 1700000001,
          },
        ],
      }),
    });

    const ok = await pluginRuntime.loadPlugin({
      manifest,
      code,
      sourceUrl: 'https://example.com/local-music.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: manifest.permissions,
    });
    expect(ok).toBe(true);

    await pluginRuntime.dispatchPluginAction('melune-local-music', 'scanNow');
    const libView = await pluginRuntime.renderPluginPanel('melune-local-music');
    expect(libView).not.toBeNull();
    const blocks = collectBlocks(libView!.sections.flatMap((s) => s.blocks));
    expect(blocks.some((b) => b.type === 'segmented')).toBe(true);
    expect(blocks.some((b) => b.type === 'filter-chips')).toBe(true);
    expect(blocks.some((b) => b.type === 'track-list' && b.items.length === 2)).toBe(true);

    // Switch category to Artists -> renders circular media-grid
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'setCategory', { category: 'artists' });
    const artistsView = await pluginRuntime.renderPluginPanel('melune-local-music');
    const artistBlocks = collectBlocks(artistsView!.sections.flatMap((s) => s.blocks));
    const grid = artistBlocks.find((b) => b.type === 'media-grid');
    expect(grid?.type).toBe('media-grid');
    if (grid?.type === 'media-grid') {
      expect(grid.circle).toBe(true);
      expect(grid.items[0].title).toBe('周杰伦');
    }

    // Drill down into album & test single-track manual search & binding
    const searchSpy = vi.spyOn(kugouApi, 'searchSongs').mockResolvedValue({
      total: 1,
      songs: [
        {
          id: 'kg_1',
          hash: 'KGHASH11111111111111111111111111',
          title: '七里香',
          artist: '周杰伦',
          album: '七里香',
          duration: 299,
          coverUrl: 'https://img.example/qlx.jpg',
        },
      ],
    });
    const playedLists: Song[][] = [];
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'openManualFix', { trackId: 'loc_1' });
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'runManualSearch', { value: '七里香 周杰伦' });
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'bindManualCandidate', { index: 0 });
    expect(searchSpy).toHaveBeenCalled();

    // Switch back to Library -> Songs & verify enriched badge + cover propagates & offline contentUri stays intact
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'switchMainTab', { value: 'library' });
    await pluginRuntime.dispatchPluginAction('melune-local-music', 'setCategory', { category: 'songs' });
    const enrichedView = await pluginRuntime.renderPluginPanel('melune-local-music');
    const listBlk = collectBlocks(enrichedView!.sections.flatMap((s) => s.blocks)).find((b) => b.type === 'track-list');
    expect(listBlk?.type).toBe('track-list');
    if (listBlk?.type === 'track-list') {
      expect(listBlk.items[0].coverUrl).toBe('https://img.example/qlx.jpg');
      expect(listBlk.items[0].badgeTone).toBe('accent');
    }
    searchSpy.mockRestore();
    void playedLists;
  });

  it('loads real melune-playlist-import v2.0.0 with 3-step stepper, preview curation, swap & openPlaylist navigation', async () => {
    const pluginDir = path.resolve(process.cwd(), '../melune-plugins/plugins/melune-playlist-import');
    if (!fs.existsSync(pluginDir)) return;
    const manifestRaw = JSON.parse(fs.readFileSync(path.join(pluginDir, 'melune-plugin.json'), 'utf8'));
    const code = fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8');
    const manifest = validatePluginManifest({ ...manifestRaw, sha256: computeUtf8Sha256Hex(code) });

    const createdPlaylists: Array<{ name: string; listId: string }> = [];
    const addedSongs: Song[] = [];
    const openedPlaylists: string[] = [];

    const searchSpy = vi.spyOn(kugouApi, 'searchSongs').mockImplementation(async (kw) => {
      if (kw.includes('晴天')) {
        return {
          total: 1,
          songs: [
            {
              id: 'kg_qt',
              hash: 'HASH_QT_0001',
              title: '晴天',
              artist: '周杰伦',
              album: '叶惠美',
              duration: 269,
              coverUrl: 'https://img.example/qt.jpg',
            },
          ],
        };
      }
      return {
        total: 1,
        songs: [
          {
            id: 'kg_dx',
            hash: 'HASH_DX_0002',
            title: '稻香',
            artist: '周杰伦',
            album: '魔杰座',
            duration: 223,
            coverUrl: 'https://img.example/dx.jpg',
          },
        ],
      };
    });

    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.6.2',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      listUserPlaylists: async () => [],
      createUserPlaylist: async (name) => {
        const created = { id: 'list_888', listId: 'list_888', globalCollectionId: 'gc_888', name, trackCount: 0 };
        createdPlaylists.push({ name, listId: 'list_888' });
        return created;
      },
      addTracksToUserPlaylist: async (_listId, tracks) => {
        addedSongs.push(...tracks);
        return tracks.length;
      },
      refreshUserPlaylists: async () => [],
      openPlaylist: (id) => {
        openedPlaylists.push(id);
      },
    });

    const ok = await pluginRuntime.loadPlugin({
      manifest,
      code,
      sourceUrl: 'https://example.com/playlist-import.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: manifest.permissions,
    });
    expect(ok).toBe(true);

    // Step 1: Switch platform & parse plain text playlist
    await pluginRuntime.dispatchPluginAction('melune-playlist-import', 'switchPlatform', { value: 'text' });
    await pluginRuntime.dispatchPluginAction('melune-playlist-import', 'startImportParse', {
      value: '晴天 - 周杰伦\n稻香 - 周杰伦',
    });

    // Step 2: Preview stepper activeIndex=1, toggle exclude 1st track, confirm import 1 track
    const previewView = await pluginRuntime.renderPluginPanel('melune-playlist-import');
    const pvBlocks = collectBlocks(previewView!.sections.flatMap((s) => s.blocks));
    expect(pvBlocks.some((b) => b.type === 'stepper' && b.activeIndex === 1)).toBe(true);
    const trackList = pvBlocks.find((b) => b.type === 'track-list');
    expect(trackList?.type).toBe('track-list');
    if (trackList?.type === 'track-list') {
      expect(trackList.items).toHaveLength(2);
      expect(trackList.items.every((it) => it.checked === true)).toBe(true);
    }

    await pluginRuntime.dispatchPluginAction('melune-playlist-import', 'toggleIncludeItem', { index: 0 });
    await pluginRuntime.dispatchPluginAction('melune-playlist-import', 'confirmImport');

    expect(createdPlaylists).toHaveLength(1);
    expect(addedSongs).toHaveLength(1);
    expect(addedSongs[0].title).toBe('稻香');

    // Step 3: Done stepper & openCreatedPlaylist jump
    const doneView = await pluginRuntime.renderPluginPanel('melune-playlist-import');
    const doneBlocks = collectBlocks(doneView!.sections.flatMap((s) => s.blocks));
    expect(doneBlocks.some((b) => b.type === 'stepper' && b.activeIndex === 2)).toBe(true);
    await pluginRuntime.dispatchPluginAction('melune-playlist-import', 'openCreatedPlaylist');
    expect(openedPlaylists).toEqual(['list_888']);

    // Check trilingual i18n keys for clean lyric modes
    expect(zhCN['settings.lyricModeKaraoke'].length).toBeGreaterThan(0);
    expect(zhTW['settings.lyricModeKaraoke'].length).toBeGreaterThan(0);
    expect(enUS['settings.lyricModeKaraoke'].length).toBeGreaterThan(0);

    searchSpy.mockRestore();
  });
});
