export type OrientationTransitionPhase = 'idle' | 'fading-out' | 'rotating' | 'revealing';

/** Wait after 2x rAF so Chromium GPU/Viz commits the resized texture before native curtain fades out. */
export const GPU_SETTLE_DELAY_MS = 90;

/** Fallback wait ceiling for desktop/tablet viewports whose aspect ratio does not flip. */
export const ROTATION_WAIT_CEILING_MS = 380;

export const DEFAULT_CURTAIN_FLUID_COLORS: readonly [string, string, string, string] = [
  '#233b86',
  '#192458',
  '#0e1638',
  '#241948',
];

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Sanitizes cover palette colors passed to the native Android FluidTransitionCurtainView so
 * malformed values never break shader construction or flash a solid fallback.
 */
export function normalizeFluidCurtainColors(
  colors?: readonly string[] | null,
): [string, string, string, string] {
  const out: [string, string, string, string] = [...DEFAULT_CURTAIN_FLUID_COLORS];
  if (!Array.isArray(colors)) return out;
  for (let i = 0; i < 4; i += 1) {
    const raw = typeof colors[i] === 'string' ? colors[i].trim() : '';
    if (HEX_COLOR_RE.test(raw)) {
      out[i] = raw;
    }
  }
  return out;
}

/**
 * Checks whether the current WebView viewport dimensions already match the requested orientation.
 */
export function doesViewportMatchOrientation(
  width: number,
  height: number,
  targetLandscape: boolean,
): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  return targetLandscape ? width > height : height >= width;
}

/**
 * Maps orientation choreography phases to pure-GPU CSS state classes so portrait <-> landscape
 * never mounts Canvas at stale dimensions or flashes black/white mid-rotation.
 */
export function computeOrientationStageClass(phase: OrientationTransitionPhase): string {
  switch (phase) {
    case 'fading-out':
      return 'is-rot-fading-out';
    case 'rotating':
      return 'is-rot-hidden';
    case 'revealing':
      return 'is-rot-revealing';
    default:
      return '';
  }
}
