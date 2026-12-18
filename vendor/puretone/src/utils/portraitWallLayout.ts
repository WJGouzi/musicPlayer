export type PortraitWallTab = 'playlists' | 'albums' | 'artists' | 'queue';

export interface PortraitWallTileItem {
  id: string;
  title: string;
  subtitle: string;
  coverUrl: string;
  kind: PortraitWallTab;
  shape?: 'square' | 'circle';
  queueIndex?: number;
  playlistId?: string;
  albumId?: string;
  albumName?: string;
  artistId?: string;
  artistName?: string;
  songIndex?: number;
  active?: boolean;
}

export interface PortraitWallGridSpec {
  cellSize: number;
  gap: number;
  pitchX: number;
  pitchY: number;
  virtualCols: number;
  radius: number;
}

export interface PortraitWallVisibleCell {
  col: number;
  row: number;
  itemIndex: number;
  x: number;
  y: number;
  drawSize?: number;
  scale?: number;
  alpha?: number;
  item: PortraitWallTileItem;
}

/**
 * Computes responsive brick-staggered square cell geometry for the single-canvas
 * Portrait Cover Wall so 3 main columns + subtle left/right edge peeks appear across mobile screens.
 */
export function resolvePortraitWallGridSpec(
  viewportWidth: number,
  gapPx = 8,
  itemCount = 1,
): PortraitWallGridSpec {
  const safeW = Math.max(240, Number(viewportWidth) || 390);
  const safeGap = Math.max(0, Math.min(14, Number(gapPx) || 0));
  const cellSize = Math.round(Math.max(88, Math.min(142, (safeW - safeGap * 2) / 3.24)));
  const pitchX = cellSize + safeGap;
  const pitchY = cellSize + safeGap;
  const virtualCols = Math.max(4, Math.ceil(Math.sqrt(Math.max(1, itemCount) * 1.35)) + 1);
  const radius = safeGap === 0 ? 0 : Math.round(Math.max(12, Math.min(20, cellSize * 0.145)));

  return {
    cellSize,
    gap: safeGap,
    pitchX,
    pitchY,
    virtualCols,
    radius,
  };
}

/**
 * Computes all visible brick-staggered tiles inside `[0, viewportW] x [0, viewportH]`
 * given continuous camera scroll offset `(panX, panY)`. Tiles wrap seamlessly in every direction.
 */
export function computeVisiblePortraitWallCells(
  items: readonly PortraitWallTileItem[],
  spec: PortraitWallGridSpec,
  panX: number,
  panY: number,
  viewportW: number,
  viewportH: number,
): PortraitWallVisibleCell[] {
  const count = items.length;
  if (!count || spec.pitchX <= 0 || spec.pitchY <= 0) return [];

  const rowStart = Math.floor(-panY / spec.pitchY) - 1;
  const rowEnd = Math.ceil((viewportH - panY) / spec.pitchY) + 1;
  const result: PortraitWallVisibleCell[] = [];

  for (let row = rowStart; row <= rowEnd; row += 1) {
    const staggerX = Math.abs(row % 2) === 1 ? spec.pitchX * 0.44 : 0;
    const colStart = Math.floor(-(panX + staggerX) / spec.pitchX) - 1;
    const colEnd = Math.ceil((viewportW - panX - staggerX) / spec.pitchX) + 1;

    for (let col = colStart; col <= colEnd; col += 1) {
      const x = panX + staggerX + col * spec.pitchX;
      const y = panY + row * spec.pitchY;
      // Prime-stride modular wrap prevents adjacent duplicate covers on small playlists
      const linearIdx = row * spec.virtualCols + col + Math.floor(row / 3) * 2;
      const itemIndex = ((linearIdx % count) + count) % count;
      result.push({
        col,
        row,
        itemIndex,
        x,
        y,
        item: items[itemIndex],
      });
    }
  }

  return result;
}

const SQRT_PI_HALF = Math.sqrt(Math.PI) * 0.5;
const WATCH_HEX_ROOT3_HALF = Math.sqrt(3) * 0.5;

/** Abramowitz & Stegun 7.1.26 rational approximation to erf(x) (error < 1.5e-7). */
function approxErf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t);
  return sign * (1 - poly * Math.exp(-ax * ax));
}

/**
 * Apple Watch–style spherical dome hexagonal cluster with guaranteed ZERO circle overlap:
 * Because radial screen displacement is the exact integral of `s(r)`, both radial & tangential
 * center-to-center spacing scale strictly >= diameter / 0.84 everywhere on screen!
 */
export function computeVisibleWatchHoneycombCells(
  items: readonly PortraitWallTileItem[],
  spec: PortraitWallGridSpec,
  panX: number,
  panY: number,
  viewportW: number,
  viewportH: number,
): PortraitWallVisibleCell[] {
  const count = items.length;
  if (!count || spec.cellSize <= 0 || viewportW <= 0 || viewportH <= 0) return [];

  const step = spec.cellSize * 1.14;
  const hexPitchX = step;
  const hexPitchY = step * WATCH_HEX_ROOT3_HALF;
  const baseDiameter = step * 0.84;

  const vcx = viewportW * 0.5;
  const vcy = viewportH * 0.5;
  const sigma = Math.max(145, Math.min(viewportW, viewportH) * 0.56);
  const domeBase = 0.42;
  const domeBoost = 0.72; // peak scale at exact center = 1.14

  // Tightened world lattice padding still populates corner edges while trimming off-screen erf() work
  const worldPad = step * 2.4;
  const rowStart = Math.floor((-worldPad - panY) / hexPitchY) - 1;
  const rowEnd = Math.ceil((viewportH + worldPad - panY) / hexPitchY) + 1;
  const result: PortraitWallVisibleCell[] = [];
  let maxScale = -1;
  let maxScaleIdx = -1;

  for (let row = rowStart; row <= rowEnd; row += 1) {
    const staggerX = Math.abs(row % 2) === 1 ? hexPitchX * 0.5 : 0;
    const colStart = Math.floor((-worldPad - panX - staggerX) / hexPitchX) - 1;
    const colEnd = Math.ceil((viewportW + worldPad - panX - staggerX) / hexPitchX) + 1;

    for (let col = colStart; col <= colEnd; col += 1) {
      const worldCx = panX + staggerX + col * hexPitchX + step * 0.5;
      const worldCy = panY + row * hexPitchY + step * 0.5;
      const dx = worldCx - vcx;
      const dy = worldCy - vcy;
      const r = Math.hypot(dx, dy);

      const u = r / sigma;
      const s = domeBase + domeBoost * Math.exp(-u * u);
      const rScreen = domeBase * r + domeBoost * sigma * SQRT_PI_HALF * approxErf(u);
      const ratio = r > 1e-4 ? rScreen / r : domeBase + domeBoost;

      const drawSize = baseDiameter * s;
      const cx = vcx + dx * ratio;
      const cy = vcy + dy * ratio;
      const x = cx - drawSize * 0.5;
      const y = cy - drawSize * 0.5;

      if (x + drawSize < -12 || x > viewportW + 12 || y + drawSize < -12 || y > viewportH + 12) {
        continue;
      }

      const normDist = Math.hypot(dx * ratio, dy * ratio) / Math.max(200, Math.hypot(vcx, vcy));
      const alpha = Math.max(0.18, Math.min(1, 1.12 - normDist * 0.72));

      // Co-prime 2D lattice mixing avoids adjacent duet duplicates when count is small
      const linearIdx = row * spec.virtualCols + col * 3 + Math.floor(row / 2) * 5;
      const itemIndex = ((linearIdx % count) + count) % count;
      if (s > maxScale) {
        maxScale = s;
        maxScaleIdx = result.length;
      }
      result.push({
        col,
        row,
        itemIndex,
        x,
        y,
        drawSize,
        scale: s,
        alpha,
        item: items[itemIndex],
      });
    }
  }

  // O(N) peak-element placement avoids per-frame O(N log N) sort (erf projection has zero overlap)
  if (maxScaleIdx >= 0 && maxScaleIdx < result.length - 1) {
    const peak = result[maxScaleIdx];
    result[maxScaleIdx] = result[result.length - 1];
    result[result.length - 1] = peak;
  }
  return result;
}

export function hitTestPortraitWallCell(
  cells: readonly PortraitWallVisibleCell[],
  cellSize: number,
  px: number,
  py: number,
): PortraitWallVisibleCell | null {
  for (let i = cells.length - 1; i >= 0; i -= 1) {
    const c = cells[i];
    const s = c.drawSize ?? cellSize;
    if (c.item.shape === 'circle') {
      const cx = c.x + s * 0.5;
      const cy = c.y + s * 0.5;
      if (Math.hypot(px - cx, py - cy) <= s * 0.52) {
        return c;
      }
    } else if (px >= c.x && px <= c.x + s && py >= c.y && py <= c.y + s) {
      return c;
    }
  }
  return null;
}
