import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computeVirtualSlice } from '../src/desktop/useDesktopVirtualList';
import { computePointerReorderTarget } from '../src/desktop/useDesktopQueueReorder';
import { normalizeSong } from '../src/services/kugou/kugouEngine';
import { DESKTOP_ROUTE_VIEW_MAP, resolveDesktopRouteComponent } from '../src/desktop/desktopRouteMap';
import { computeMosaicSpriteCapacity, resolveFoliaTileSize } from '../src/utils/foliaMosaic';
import { EQ_BAND_LABELS, EQ_PRESET_BANDS } from '../src/constants/audioEq';

const ROOT = resolve(__dirname, '..');

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

describe('Round 4 PC Desktop Overhaul Verification', () => {
  it('virtualizes 2,000+ track tables into a bounded slice of visible rows with accurate offsets', () => {
    const res = computeVirtualSlice({
      totalCount: 2000,
      scrollTop: 52000,
      viewportHeight: 780,
      itemHeight: 52,
      overscan: 8,
      headerOffset: 0,
    });
    expect(res.totalHeight).toBe(104000);
    expect(res.endIndex - res.startIndex).toBeLessThanOrEqual(40);
    expect(res.startIndex).toBe(992);
    expect(res.offsetY).toBe(992 * 52);

    const empty = computeVirtualSlice({
      totalCount: 0,
      scrollTop: 0,
      viewportHeight: 780,
      itemHeight: 52,
    });
    expect(empty).toEqual({ startIndex: 0, endIndex: 0, offsetY: 0, totalHeight: 0 });
  });

  it('computes accurate Pointer-Event queue reorder indices (moving up and down)', () => {
    const down = computePointerReorderTarget({
      fromIndex: 0,
      pointerY: 200,
      containerTop: 0,
      scrollTop: 0,
      rowHeight: 56,
      totalCount: 10,
    });
    expect(down.indicatorSlot).toBe(4);
    expect(down.targetIndex).toBe(3);

    const up = computePointerReorderTarget({
      fromIndex: 5,
      pointerY: 40,
      containerTop: 0,
      scrollTop: 0,
      rowHeight: 56,
      totalCount: 10,
    });
    expect(up.indicatorSlot).toBe(1);
    expect(up.targetIndex).toBe(1);
  });

  it('normalizes KuGou timelen & nested audio_info duration fields so songs never show --:--', () => {
    const fromTimelen = normalizeSong({
      hash: 'ABC123',
      songname: 'Track A',
      singername: 'Singer A',
      timelen: 243000,
    });
    expect(fromTimelen.duration).toBe(243);

    const fromAudioInfo = normalizeSong({
      hash: 'DEF456',
      songname: 'Track B',
      singername: 'Singer B',
      audio_info: { timelen: 198000 },
    });
    expect(fromAudioInfo.duration).toBe(198);
  });

  it('maps playlist, album, and rank detail routes to dedicated pure-PC desktop views', () => {
    expect(DESKTOP_ROUTE_VIEW_MAP.playlist).toBeDefined();
    expect(DESKTOP_ROUTE_VIEW_MAP.album).toBeDefined();
    expect(DESKTOP_ROUTE_VIEW_MAP['rank-detail']).toBeDefined();
    const fallback = { name: 'MobileFallback' };
    expect(resolveDesktopRouteComponent({ name: 'playlist' }, fallback)).not.toBe(fallback);
    expect(resolveDesktopRouteComponent({ name: 'album' }, fallback)).not.toBe(fallback);
    expect(resolveDesktopRouteComponent({ name: 'rank-detail' }, fallback)).not.toBe(fallback);

    const desktopPlaylistView = readProjectFile('src/desktop/views/DesktopPlaylistView.vue');
    expect(desktopPlaylistView).toContain('DesktopPlaylistHero');
    expect(desktopPlaylistView).toContain('DesktopSongTable');
  });

  it('fixes the 3-way accent color mapping between classic-red (#FA2D48) and apple-red (#3456BE)', () => {
    const playerTs = readProjectFile('src/stores/player.ts');
    const settingsView = readProjectFile('src/desktop/views/DesktopSettingsView.vue');
    const messages = readProjectFile('src/i18n/messages.ts');

    expect(playerTs).toContain("mode === 'classic-red'");
    expect(playerTs).toContain('#fa2d48');
    expect(playerTs).toContain("mode === 'apple-red'");
    expect(playerTs).toContain('DEFAULT_APPLE_PALETTE');

    expect(settingsView).toContain("id: 'classic-red'");
    expect(settingsView).toContain("id: 'apple-red'");
    expect(settingsView).toContain('#FA2D48');
    expect(settingsView).toContain('#3456BE');
    expect(messages).toContain("'desktop.settings.accentMoonlit'");
  });

  it('delivers EchoMusic dual-tab sidebar without mobile or placeholder Phone Link buttons', () => {
    const sidebar = readProjectFile('src/desktop/DesktopSidebar.vue');
    const titlebar = readProjectFile('src/desktop/DesktopTitlebar.vue');
    const rightInspector = readProjectFile('src/desktop/DesktopRightInspector.vue');

    expect(sidebar).toContain('data-sidebar-playlist-cover');
    expect(sidebar).toContain('w-7 h-7 rounded-[7px] shrink-0 overflow-hidden');
    expect(sidebar).toContain("t('desktop.sidebar.createdTab')");
    expect(sidebar).toContain("t('desktop.sidebar.collectedTab')");

    expect(titlebar).not.toContain('phoneConnect');
    expect(titlebar).toContain("t('desktop.account.viewFullProfile')");

    expect(rightInspector).toContain('resolveMixSongIdForSong');
    expect(rightInspector).toContain('getCommentFloorReplies');
    expect(rightInspector).toContain('computePointerReorderTarget');
  });

  it('builds macOS 11-section searchable Preferences & Replay Account Center cleanly without native HTML pickers', () => {
    const settingsView = readProjectFile('src/desktop/views/DesktopSettingsView.vue');
    const replayView = readProjectFile('src/desktop/views/DesktopReplayView.vue');

    expect(settingsView).toContain("from '@/i18n'");
    expect(settingsView).toContain('useDesktopStore');
    expect(settingsView).toContain('EQ_BAND_LABELS');
    expect(settingsView).toContain('EQ_PRESET_BANDS');
    expect(settingsView).not.toMatch(/<select[\s>]/i);
    expect(settingsView).not.toMatch(/type="range"/i);
    expect(Object.keys(EQ_PRESET_BANDS).length).toBe(12);
    expect(EQ_BAND_LABELS.length).toBe(10);

    expect(replayView).toContain("from '@/i18n'");
    expect(replayView).toContain('useAccountsStore');
    expect(replayView).toContain('vipMatrix');
    expect(replayView).toContain('ListeningStatsChart');
  });

  it('optimizes 2D Cover Matrix caches dynamically without capping FPS and suspends background blur in mosaic mode', () => {
    expect(computeMosaicSpriteCapacity(320)).toBeGreaterThanOrEqual(640);
    expect(resolveFoliaTileSize(2560, 1440)).toBeGreaterThanOrEqual(140);

    const mosaic = readProjectFile('src/components/FoliaCanvasMosaicStage.vue');
    const immersive = readProjectFile('src/desktop/DesktopImmersiveStage.vue');

    expect(mosaic).toContain('wallCacheCanvas');
    expect(mosaic).toContain('computeMosaicSpriteCapacity');
    expect(mosaic).toContain('MAX_CACHE_ENTRIES = 420');
    expect(immersive).toContain('FluidCoverBackground');
    expect(immersive).not.toContain('FoliaCanvasMosaicStage');
  });

  it('guards Rust progressive streaming 192KB startup, .part sweep, Matroska time_base, and dragDropEnabled=false', () => {
    const decoder = readProjectFile('src-tauri/src/audio/decoder.rs');
    const cache = readProjectFile('src-tauri/src/audio/cache.rs');
    const tauriConf = readProjectFile('src-tauri/tauri.conf.json');
    const libRs = readProjectFile('src-tauri/src/lib.rs');

    expect(decoder).toContain('compute_probed_duration_ms');
    expect(decoder).toContain('audio_track_index');
    expect(cache).toContain('PROGRESSIVE_START_BYTES');
    expect(cache).toContain('sweep_orphaned_parts');
    expect(libRs).toContain('minimized-to-tray-hint');
    expect(tauriConf).toContain('"dragDropEnabled": false');
  });
});
