import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { computeUtf8Sha256Hex, validatePluginManifest } from '@/services/plugins/registryClient';
import { useUiStore } from '@/stores/ui';
import { computeCoverFlowCanvasCard, projectCoverFlowCardPoint } from '@/utils/heroMorph';
import {
  getTargetLineAlpha,
  layoutLyricLines,
  renderLyricCanvas,
  resolveCanvasLyricMetrics,
} from '@/utils/lyricCanvasEngine';
import {
  computeVisiblePortraitWallCells,
  hitTestPortraitWallCell,
  resolvePortraitWallGridSpec,
  type PortraitWallTileItem,
} from '@/utils/portraitWallLayout';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('v2.6.4-beta.2 Pinhole Rounded 3D CoverFlow, Distinct Folia Lyrics & Portrait Cover Wall', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    setActivePinia(createPinia());
    pluginRuntime.setSafeMode(false);
    await pluginRuntime.unloadAll();
  });

  it('uses continuous pinhole perspective projection & rounded quad rendering across all CoverFlow offsets', () => {
    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    const center = computeCoverFlowCanvasCard(0, 180, 480, 220);
    const tl = projectCoverFlowCardPoint(center, -1, -1);
    const br = projectCoverFlowCardPoint(center, 1, 1);
    expect(br.x - tl.x).toBeCloseTo(180, 1);
    expect(br.y - tl.y).toBeCloseTo(180, 1);

    const nearRight = computeCoverFlowCanvasCard(0.05, 180, 480, 220);
    expect(nearRight.leftH).toBeGreaterThan(nearRight.rightH);
    expect(Math.abs(nearRight.leftH - center.leftH)).toBeLessThan(12);

    const midWing = computeCoverFlowCanvasCard(3, 180, 480, 220);
    expect(midWing.alpha).toBeGreaterThan(0.5);
    const farOuter = computeCoverFlowCanvasCard(5, 180, 480, 220);
    expect(farOuter.alpha).toBeLessThan(0.5);

    const cfVue = read('src/components/CoverFlowStage.vue');
    expect(cfVue).toContain('data-coverflow-deck');
    expect(cfVue).toContain('perspective(920px)');
    expect(cfVue).toContain('rotateY(');
    expect(cfVue).toContain('is-idle-hidden');
    expect(cfVue).not.toContain('preserve-3d');
    expect(cfVue).not.toContain('getReflectionCanvas');
    expect(cfVue).not.toContain('drawPerspectiveTiltedCard');
    expect(cfVue).not.toContain('will-change');
    expect(cfVue).not.toContain('v-html');
    expect(cfVue).not.toContain('aspect-ratio');
    expect(cfVue).not.toContain('color-mix(');
    expect(cfVue).not.toContain(':global(.dark)');
  });

  it('renders clean active/adjacent lyric contrast & paused redraw sync', () => {
    const karaokeMetrics = resolveCanvasLyricMetrics({
      fontSize: 'standard',
      viewportHeight: 820,
      renderMode: 'karaoke',
    });
    expect(karaokeMetrics.mainFontSize).toBeGreaterThan(22);
    expect(getTargetLineAlpha(0, 0, false)).toBe(1);
    expect(getTargetLineAlpha(2, 0, false)).toBeLessThan(getTargetLineAlpha(1, 0, false));

    const doc = layoutLyricLines(
      [
        { startMs: 0, endMs: 2000, text: 'First Unfocused Line' },
        { startMs: 2000, endMs: 5000, text: 'Focused Active Line' },
      ],
      {
        viewportWidth: 360,
        viewportHeight: 720,
        fontSize: 'standard',
        showTranslation: false,
        renderMode: 'line',
      },
      (t) => t.length * 14,
    );
    const fillCalls: string[] = [];
    const mockCtx = {
      font: '',
      textBaseline: 'top',
      textAlign: 'left',
      fillStyle: '',
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(() => fillCalls.push(String(mockCtx.fillStyle))),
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
      activeIndex: 1,
      nowMs: 2500,
      alphas: new Float32Array([0.48, 1]),
      renderMode: 'line',
    });
    expect(fillCalls.some((c) => c.includes('1.000'))).toBe(true);

    const krcVue = fs.readFileSync(path.resolve(process.cwd(), 'src/components/KrcLyricsView.vue'), 'utf8');
    expect(krcVue).toContain('snapToActive || !player.isPlaying');
  });

  it('lays out staggered infinite portrait cover tiles & integrates overlay shortcuts cleanly', async () => {
    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

    const items: PortraitWallTileItem[] = Array.from({ length: 16 }, (_, i) => ({
      id: `item-${i}`,
      title: `Track ${i}`,
      subtitle: `Artist ${i}`,
      coverUrl: `https://example.com/${i}.jpg`,
      kind: 'queue',
      queueIndex: i,
    }));

    const spec = resolvePortraitWallGridSpec(390, 8, items.length);
    expect(spec.cellSize).toBeGreaterThanOrEqual(105);
    expect(spec.radius).toBeGreaterThanOrEqual(14);

    const cells = computeVisiblePortraitWallCells(items, spec, 12, 90, 390, 844);
    expect(cells.length).toBeGreaterThanOrEqual(15);
    const firstRowCells = cells.filter((c) => c.row === 0);
    const secondRowCells = cells.filter((c) => c.row === 1);
    expect(firstRowCells.length).toBeGreaterThan(0);
    expect(secondRowCells.length).toBeGreaterThan(0);
    // Odd row brick-staggers horizontally
    expect(secondRowCells[0].x).not.toBe(firstRowCells[0].x);

    const sampleCell = cells[4];
    const hit = hitTestPortraitWallCell(cells, spec.cellSize, sampleCell.x + 12, sampleCell.y + 12);
    expect(hit?.item.id).toBe(sampleCell.item.id);

    const ui = useUiStore();
    ui.openPortraitCoverWall('albums');
    expect(ui.portraitCoverWallOpen).toBe(true);
    expect(ui.portraitCoverWallTab).toBe('albums');
    expect(ui.closeTopOverlay()).toBe(true);
    expect(ui.portraitCoverWallOpen).toBe(false);

    const wallVue = read('src/components/FoliaPortraitWallStage.vue');
    expect(wallVue).toContain('data-folia-portrait-wall');
    expect(wallVue).toContain('data-portrait-wall-tabs');
    expect(wallVue).toContain('data-portrait-wall-mini');
    expect(wallVue).toContain('touch-action: none');
    expect(wallVue).not.toContain('will-change');
    expect(wallVue).not.toContain('v-html');
    expect(wallVue).not.toContain('aspect-ratio');
    expect(wallVue).not.toContain('color-mix(');
    expect(wallVue).not.toContain(':global(.dark)');

    const foliaDir = path.resolve(process.cwd(), '../melune-plugins/plugins/melune-folia');
    if (fs.existsSync(foliaDir)) {
      const manifestRaw = JSON.parse(fs.readFileSync(path.join(foliaDir, 'melune-plugin.json'), 'utf8'));
      const code = fs.readFileSync(path.join(foliaDir, 'index.js'), 'utf8');
      const manifest = validatePluginManifest({ ...manifestRaw, sha256: computeUtf8Sha256Hex(code) });
      const openedTabs: string[] = [];

      pluginRuntime.setHostBridge({
        getAppVersion: () => '2.6.4-beta.2',
        getActiveAccount: () => null,
        listAccounts: () => [],
        getAuthForUser: () => null,
        refreshAccount: async () => {},
        showToast: () => {},
        openPortraitCoverWall: (tab) => {
          openedTabs.push(tab || 'albums');
          return true;
        },
      });

      await pluginRuntime.loadPlugin({
        manifest,
        code,
        sourceUrl: 'https://example.com/melune-folia.js',
        enabled: true,
        installedAt: Date.now(),
        updatedAt: Date.now(),
        grantedPermissions: manifest.permissions,
      });

      await pluginRuntime.dispatchPluginAction('melune-folia', 'openPortraitCoverWall', {});
      expect(openedTabs).toEqual(['albums']);
    }
  });
});
