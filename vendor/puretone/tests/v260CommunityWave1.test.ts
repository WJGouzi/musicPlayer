import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { PlaylistSummary, Song } from '@/types/music';
import {
  buildManifestCandidateUrls,
  compareSemver,
  FALLBACK_APP_VERSION,
  isPrereleaseVersion,
} from '@/services/update/updateService';
import {
  buildFoliaMosaicColumns,
  computeActiveLineSweepRatio,
  formatTrackIndexBadge,
} from '@/utils/foliaMosaic';
import {
  mergeCloudPlaylistsWithPendingGuards,
  type PendingPlaylistGuards,
} from '@/stores/playlists';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { computeUtf8Sha256Hex, validatePluginManifest } from '@/services/plugins/registryClient';
import { useSettingsStore } from '@/stores/settings';
import { enUS, zhCN, zhTW } from '@/i18n/messages';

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

function makeSong(idx: number): Song {
  return {
    id: `song-${idx}`,
    hash: `HASH00000000000000000000000000${String(idx).padStart(2, '0')}`,
    title: `Track ${idx}`,
    artist: `Artist ${idx}`,
    album: `Album ${idx}`,
    duration: 210,
    coverUrl: `https://imge.kugou.com/cover/${idx}.jpg`,
  };
}

function makePlaylist(overrides: Partial<PlaylistSummary> = {}): PlaylistSummary {
  return {
    id: '101',
    listId: '101',
    globalCollectionId: 'gid-101',
    name: 'Test Playlist',
    coverUrl: '',
    trackCount: 0,
    isFavorite: false,
    isOwner: true,
    ...overrides,
  };
}

describe('v2.6.0 Module 1: Beta / Stable Dual Update Channels & SemVer 2.0 Pre-Release', () => {
  it('ranks SemVer 2.0 pre-releases accurately across alpha/beta/rc/stable', () => {
    expect(isPrereleaseVersion('2.6.0-beta.1')).toBe(true);
    expect(isPrereleaseVersion('2.6.0-rc.1')).toBe(true);
    expect(isPrereleaseVersion('2.6.0')).toBe(false);

    expect(compareSemver('2.6.0', '2.6.0-rc.1')).toBeGreaterThan(0);
    expect(compareSemver('2.6.0-rc.1', '2.6.0-beta.2')).toBeGreaterThan(0);
    expect(compareSemver('2.6.0-beta.2', '2.6.0-beta.1')).toBeGreaterThan(0);
    expect(compareSemver('2.6.0-beta.10', '2.6.0-beta.2')).toBeGreaterThan(0);
    expect(compareSemver('2.6.0-beta.1', '2.5.5')).toBeGreaterThan(0);
    expect(compareSemver('2.6.0-beta.1', '2.6.0-beta.1')).toBe(0);
  });

  it('switches manifest candidate URLs cleanly between stable latest.json and beta.json', () => {
    const stableUrls = buildManifestCandidateUrls('auto', '', 'stable');
    const betaUrls = buildManifestCandidateUrls('auto', '', 'beta');

    const stableManifests = stableUrls.filter((c) => c.kind === 'manifest');
    expect(stableManifests.length).toBeGreaterThan(2);
    expect(stableManifests.every((c) => c.url.includes('latest.json'))).toBe(true);
    expect(stableUrls.some((c) => c.url.includes('beta.json'))).toBe(false);
    expect(stableUrls.some((c) => c.kind === 'github-releases-list')).toBe(false);

    expect(betaUrls[0].url).toContain('beta.json');
    expect(betaUrls.filter((c) => c.url.includes('beta.json')).length).toBeGreaterThan(2);
    expect(betaUrls.some((c) => c.kind === 'github-releases-list')).toBe(true);
  });

  it('verifies CI workflow preserves both latest.json and beta.json without cross-channel overwrite', () => {
    const ci = fs.readFileSync(path.resolve(process.cwd(), '.github/workflows/android-build.yml'), 'utf8');
    expect(ci).toContain('beta.json');
    expect(ci).toContain('latest.json');
    expect(ci).toContain('IS_PRERELEASE');
    expect(ci).toContain('prerelease');
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string };
    expect(FALLBACK_APP_VERSION).toBe(pkg.version);
  });
});

describe('v2.6.0 Module 3: Folia Landscape Cover Mosaic Gallery', () => {
  it('formats track index badges cleanly across 1-digit, 2-digit, and 4-digit indices', () => {
    expect(formatTrackIndexBadge(0)).toBe('01');
    expect(formatTrackIndexBadge(8)).toBe('09');
    expect(formatTrackIndexBadge(9)).toBe('10');
    expect(formatTrackIndexBadge(1081)).toBe('1082');
    expect(formatTrackIndexBadge(-5)).toBe('01');
  });

  it('wraps small queues without black holes and slices large queues around currentIndex', () => {
    const smallQueue = [makeSong(1), makeSong(2), makeSong(3)];
    const smallCols = buildFoliaMosaicColumns(smallQueue, 1, 10, 3);
    expect(smallCols).toHaveLength(10);
    expect(smallCols.every((c) => c.tiles.length === 3)).toBe(true);
    expect(smallCols.some((c) => c.tiles.some((t) => t.isCurrent && t.queueIndex === 1))).toBe(true);

    const bigQueue = Array.from({ length: 120 }, (_, i) => makeSong(i));
    const bigCols = buildFoliaMosaicColumns(bigQueue, 75, 12, 3);
    expect(bigCols).toHaveLength(12);
    const flatIndices = bigCols.flatMap((c) => c.tiles.map((t) => t.queueIndex));
    expect(flatIndices).toHaveLength(36);
    expect(flatIndices).toContain(75);
    expect(Math.min(...flatIndices)).toBeGreaterThanOrEqual(50);
    expect(Math.max(...flatIndices)).toBeLessThanOrEqual(100);
  });

  it('computes accurate KRC word-level and LRC line-level sweep ratios', () => {
    const krcLine = {
      startMs: 1000,
      endMs: 3000,
      text: '你好世界',
      words: [
        { startMs: 1000, durationMs: 500, text: '你好' },
        { startMs: 1500, durationMs: 500, text: '世界' },
      ],
    };
    expect(computeActiveLineSweepRatio(krcLine, 900)).toBe(0);
    expect(computeActiveLineSweepRatio(krcLine, 1500)).toBeCloseTo(0.5, 2);
    expect(computeActiveLineSweepRatio(krcLine, 1750)).toBeCloseTo(0.75, 2);
    expect(computeActiveLineSweepRatio(krcLine, 2200)).toBe(1);

    const lrcLine = { startMs: 2000, endMs: 6000, text: 'Simple line' };
    expect(computeActiveLineSweepRatio(lrcLine, 4000)).toBeCloseTo(0.5, 2);
  });

  it('verifies FoliaCanvasMosaicStage & plugin-gated LandscapeStudioStage integration and Chromium 80 safety', () => {
    const mosaicVue = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FoliaCanvasMosaicStage.vue'), 'utf8');
    expect(mosaicVue).toContain('data-folia-mosaic-stage');
    expect(mosaicVue).toContain('data-folia-canvas');
    expect(mosaicVue).toContain('data-folia-recenter-btn');
    expect(mosaicVue).not.toContain('aspect-ratio');
    expect(mosaicVue).not.toContain(':global(.dark)');
    expect(mosaicVue).not.toContain('color-mix(');
    expect(mosaicVue).not.toContain('background-clip: text');

    const lsVue = fs.readFileSync(path.resolve(process.cwd(), 'src/components/LandscapeStudioStage.vue'), 'utf8');
    expect(lsVue).toContain('FoliaCanvasMosaicStage');
    expect(lsVue).toContain("mode === 'mosaic' && activePluginMosaicStage");
    expect(lsVue).toContain('settings.landscapeDefaultMode');
    expect(lsVue).toContain('data-landscape-mosaic');
  });
});

describe('v2.6.0 Module 5: Playlist Bottom Sheets & 0ms Optimistic Sync Guards', () => {
  it('preserves newly created playlists and optimistic track counts against stale KuGou cloud responses', () => {
    const now = 1_700_000_000_000;
    const fav = makePlaylist({ id: 'fav', listId: 'fav', name: '我喜欢', isFavorite: true, trackCount: 50 });
    const oldCreated = makePlaylist({ id: '200', listId: '200', name: '老歌单', trackCount: 12 });
    const brandNew = makePlaylist({
      id: '305',
      listId: '305',
      globalCollectionId: 'gid-305',
      name: '深夜歌单',
      trackCount: 0,
    });

    const guards: PendingPlaylistGuards = {
      created: [{ playlist: brandNew, expiresAt: now + 25_000 }],
      counts: {
        '305': {
          minCount: 3,
          fallbackCoverUrl: 'https://imge.kugou.com/cover/first.jpg',
          expiresAt: now + 25_000,
        },
        '200': {
          maxCount: 10,
          expiresAt: now + 25_000,
        },
      },
      deleted: [{ id: '999', listId: '999', expiresAt: now + 25_000 }],
    };

    // Stale cloud returns WITHOUT brandNew, WITH stale higher count on '200', and STILL contains deleted '999'
    const staleCloud = [
      fav,
      oldCreated,
      makePlaylist({ id: '999', listId: '999', name: '已删除歌单', trackCount: 4 }),
    ];

    const merged = mergeCloudPlaylistsWithPendingGuards(staleCloud, guards, now + 1000);
    expect(merged.map((p) => p.id)).toEqual(['fav', '305', '200']);
    expect(merged[1].name).toBe('深夜歌单');
    expect(merged[1].trackCount).toBe(3);
    expect(merged[1].coverUrl).toBe('https://imge.kugou.com/cover/first.jpg');
    expect(merged[2].trackCount).toBe(10);

    // Even when cloud finally returns '305' with stale trackCount=0 and empty cover, guard keeps count=3 + cover!
    const catchingUpCloud = [fav, { ...brandNew, trackCount: 0, coverUrl: '' }, oldCreated];
    const merged2 = mergeCloudPlaylistsWithPendingGuards(catchingUpCloud, guards, now + 2000);
    expect(merged2.filter((p) => p.id === '305')).toHaveLength(1);
    expect(merged2.find((p) => p.id === '305')?.trackCount).toBe(3);
    expect(merged2.find((p) => p.id === '305')?.coverUrl).toBe('https://imge.kugou.com/cover/first.jpg');

    // Once TTL expires (after 26s), cloud becomes source of truth cleanly
    const afterExpiry = mergeCloudPlaylistsWithPendingGuards(catchingUpCloud, guards, now + 26_000);
    expect(afterExpiry.find((p) => p.id === '305')?.trackCount).toBe(0);
    expect(afterExpiry.find((p) => p.id === '200')?.trackCount).toBe(12);
  });

  it('unifies LibraryView & PlaylistDetailView editors to lg-modal bottom sheets and .ios-switch', () => {
    const libVue = fs.readFileSync(path.resolve(process.cwd(), 'src/views/LibraryView.vue'), 'utf8');
    expect(libVue).toContain('data-playlist-editor-sheet');
    expect(libVue).not.toContain('name="lg-dialog"');
    expect(libVue).toContain('--ime-height');

    const detailVue = fs.readFileSync(path.resolve(process.cwd(), 'src/views/PlaylistDetailView.vue'), 'utf8');
    expect(detailVue).toContain('data-playlist-edit-sheet');
    expect(detailVue).not.toContain('name="lg-dialog"');
    expect(detailVue).toContain('playlistMutationSeq');

    const addSheetVue = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AddToPlaylistSheet.vue'), 'utf8');
    expect(addSheetVue).toContain('class="ios-switch');
    expect(addSheetVue).not.toContain('accent-[var(--accent)] w-4 h-4');
  });
});

describe('v2.6.0 Modules 2 & 4: Desktop Lyrics, Collapsible Settings & Plugin kugou.playlist Bridge', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    setActivePinia(createPinia());
  });

  it('enforces kugou.playlist permission isolation and exposes playlist + playTracks host APIs', async () => {
    const createSpy = vi.fn(async (name: string) => ({
      id: 'pl-88',
      listId: 'pl-88',
      globalCollectionId: 'gid-88',
      name,
      trackCount: 0,
      isOwner: true,
    }));
    const addSpy = vi.fn(async (_listId: string, tracks: Song[]) => tracks.length);
    const playSpy = vi.fn(async () => {});

    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.6.0',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      createUserPlaylist: createSpy,
      addTracksToUserPlaylist: addSpy,
      listUserPlaylists: async () => [],
      refreshUserPlaylists: async () => [],
      playTracks: playSpy,
    });

    // 1. Unauthorized plugin MUST be blocked from ctx.kugou.createPlaylist
    const unauthCode = `
      module.exports = defineMelunePlugin({
        setup(ctx) {
          ctx.registerPanel({
            render() { return { sections: [] }; },
            async onAction(action) {
              if (action === 'try_create') {
                await ctx.kugou.createPlaylist('非法歌单');
              }
            }
          });
        }
      });
    `;
    const unauthSha = computeUtf8Sha256Hex(unauthCode);
    await pluginRuntime.loadPlugin({
      manifest: validatePluginManifest({
        protocol: 'melune-ext/v1',
        id: 'test-unauth-pl',
        name: '未授权',
        version: '1.0.0',
        author: 'test',
        description: 'test',
        sha256: unauthSha,
        permissions: ['ui.panel'],
      }),
      code: unauthCode,
      sourceUrl: 'https://example.com/unauth.js',
      enabled: true,
      installedAt: 1,
      updatedAt: 1,
      grantedPermissions: ['ui.panel'],
    });
    await pluginRuntime.dispatchPluginAction('test-unauth-pl', 'try_create');
    expect(createSpy).not.toHaveBeenCalled();

    // 2. Authorized plugin with hostPermissions: ['kugou.playlist', 'player.control'] succeeds cleanly
    const authCode = `
      module.exports = defineMelunePlugin({
        setup(ctx) {
          ctx.registerPanel({
            render() { return { sections: [] }; },
            async onAction(action) {
              if (action === 'do_import') {
                const pl = await ctx.kugou.createPlaylist('我的导入歌单');
                await ctx.kugou.addTracksToPlaylist(pl.listId, [{ id: '1', hash: 'ABC', title: 'S', artist: 'A', album: '', duration: 200, coverUrl: '' }]);
                await ctx.player.playTracks([{ id: '1', hash: 'ABC', title: 'S', artist: 'A', album: '', duration: 200, coverUrl: '' }], 0);
              }
            }
          });
        }
      });
    `;
    const authSha = computeUtf8Sha256Hex(authCode);
    const authManifest = validatePluginManifest({
      protocol: 'melune-ext/v1',
      id: 'test-auth-pl',
      name: '歌单测试',
      version: '1.0.0',
      author: 'test',
      description: 'test',
      sha256: authSha,
      permissions: ['ui.panel'],
      hostPermissions: ['kugou.playlist', 'player.control'],
    });
    expect(authManifest.permissions).toContain('kugou.playlist');
    expect(authManifest.permissions).toContain('player.control');

    await pluginRuntime.loadPlugin({
      manifest: authManifest,
      code: authCode,
      sourceUrl: 'https://example.com/auth.js',
      enabled: true,
      installedAt: 1,
      updatedAt: 1,
      grantedPermissions: authManifest.permissions,
    });
    await pluginRuntime.dispatchPluginAction('test-auth-pl', 'do_import');
    expect(createSpy).toHaveBeenCalledWith('我的导入歌单', false);
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(1);

    await pluginRuntime.unloadPlugin('test-unauth-pl');
    await pluginRuntime.unloadPlugin('test-auth-pl');
  });

  it('persists v2.6.0 settings & gates collapsible Settings cards, multiline plugin inputs, and native overlay hooks', () => {
    const settings = useSettingsStore();
    expect(settings.updateChannel).toBe('stable');
    expect(settings.desktopLyricsEnabled).toBe(false);
    expect(settings.desktopLyricsDualLine).toBe(true);
    expect(settings.desktopLyricsColor).toBe('dynamic');
    expect(settings.landscapeDefaultMode).toBe('studio');

    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    const settingsVue = read('src/components/SettingsTabPanel.vue');
    expect(settingsVue).toContain('data-desktop-lyrics-card');
    expect(settingsVue).toContain('v-if="settings.desktopLyricsEnabled"');
    expect(settingsVue).toContain('handlePreviewDesktopLyrics');

    const updateModalVue = read('src/components/UpdateModal.vue');
    expect(updateModalVue).toContain('data-update-beta-badge');

    const panelRendererVue = read('src/components/PluginPanelRenderer.vue');
    expect(panelRendererVue).toContain('data-plugin-multiline-input');
    expect(panelRendererVue).toContain('blk.multiline');

    const mainActivityKt = read('android/app/src/main/java/com/xhd2005/puretone/MainActivity.kt');
    expect(mainActivityKt).toContain('DesktopLyricsOverlayManager.setAppInForeground');

    const overlayKt = read('android/app/src/main/java/com/xhd2005/puretone/overlay/DesktopLyricsOverlayManager.kt');
    expect(overlayKt).toContain('FLAG_NOT_TOUCHABLE');
    expect(overlayKt).toContain('ACTION_UNLOCK_DESKTOP_LYRICS');
    expect(overlayKt).toContain('shouldOverlayBeVisible');

    expect(fs.existsSync(path.resolve(process.cwd(), 'docs/ROADMAP.md'))).toBe(true);
  });

  it('ships complete v2.6.0 i18n keys across zh-CN, zh-TW, and en', () => {
    const keys = [
      'np.landscapeMosaic',
      'np.mosaicNowPlaying',
      'np.mosaicNoLyrics',
      'settings.desktopLyrics',
      'settings.desktopLyricsSub',
      'settings.btnPreviewDesktopLyrics',
      'settings.btnUnlockDesktopLyrics',
      'settings.btnOverlayPerm',
      'settings.desktopLyricsDualLine',
      'settings.desktopLyricsSize',
      'settings.desktopLyricsColor',
      'settings.desktopLyricsColorDynamic',
      'settings.desktopLyricsColorWhite',
      'settings.desktopLyricsColorGold',
      'settings.desktopLyricsColorCyan',
      'update.releaseChannelLabel',
      'update.releaseStable',
      'update.releaseBeta',
      'update.releaseStableHint',
      'update.releaseBetaHint',
      'update.routeLabel',
    ] as const;

    for (const k of keys) {
      expect(zhCN[k].trim().length).toBeGreaterThan(0);
      expect(zhTW[k].trim().length).toBeGreaterThan(0);
      expect(enUS[k].trim().length).toBeGreaterThan(0);
    }
  });
});
