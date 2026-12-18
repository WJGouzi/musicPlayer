import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  computeRelativeLuminance,
  resolveAccentForeground,
} from '@/services/playback/coverPalette';
import { parseFloorReplyContent } from '@/utils/commentFormat';
import { useDesktopStore } from '@/desktop/desktopState';
import { usePlayerStore } from '@/stores/player';
import {
  createOverlayScrollbarController,
  OVERLAY_SCROLLBAR_ATTR,
} from '@/desktop/useDesktopOverlayScrollbars';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

function walkVueFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkVueFiles(full));
    else if (entry.name.endsWith('.vue')) out.push(full);
  }
  return out;
}

describe('MELUNE Desktop Round 6 Refinements & Guardrails', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('computes WCAG relative luminance & switches bright accents to dark ink across all desktop views', () => {
    expect(computeRelativeLuminance('#ffffff')).toBeCloseTo(1, 3);
    expect(computeRelativeLuminance('#000000')).toBeCloseTo(0, 3);
    expect(resolveAccentForeground('#f5e24b')).toBe('#0f172a');
    expect(resolveAccentForeground('#ffe652')).toBe('#0f172a');
    expect(resolveAccentForeground('#5ef2ff')).toBe('#0f172a');
    expect(resolveAccentForeground('#3456be')).toBe('#ffffff');
    expect(resolveAccentForeground('#fa2d48')).toBe('#ffffff');

    const desktopVueFiles = walkVueFiles(path.join(ROOT, 'src', 'desktop'));
    const offenders: string[] = [];
    for (const file of desktopVueFiles) {
      const src = fs.readFileSync(file, 'utf-8');
      if (src.includes('bg-[var(--accent)] text-white') || src.includes('am-accent-bg text-white')) {
        offenders.push(path.relative(ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('exposes global climaxRange + jumpToClimax and wires climax markers into Dock & Immersive Stage', () => {
    const player = usePlayerStore();
    expect(player.climaxRange).toBeNull();
    expect(player.jumpToClimax()).toBe(false);

    player.climaxRange = { startMs: 84_000, endMs: 125_000 };
    expect(player.jumpToClimax()).toBe(true);

    const dockSrc = read('src/desktop/DesktopPlayerDock.vue');
    expect(dockSrc).toContain('data-climax-segment');
    expect(dockSrc).toContain('data-climax-marker-start');
    expect(dockSrc).toContain('desktop.climax.tooltip');

    const stageSrc = read('src/desktop/DesktopImmersiveStage.vue');
    expect(stageSrc).toContain('data-climax-segment');
    expect(stageSrc).toContain('data-stage-jump-climax-btn');
    expect(stageSrc).toContain('player.jumpToClimax()');
  });

  it('strips duplicated //@parentUser floor reply suffixes cleanly in DesktopRightInspector', () => {
    const parsed = parseFloorReplyContent(
      '家驹得每首歌都是极品//@冰天雪地:有没有人感觉到前奏是绝品啊',
      {
        parentUserName: '冰天雪地',
        parentContent: '有没有人感觉到前奏是绝品啊',
      },
    );
    expect(parsed.body).toBe('家驹得每首歌都是极品');
    expect(parsed.replyToUser).toBeUndefined();
    expect(parsed.quotedSnippet).toBeUndefined();

    const inspectorSrc = read('src/desktop/DesktopRightInspector.vue');
    expect(inspectorSrc).toContain('parseFloorReplyContent');
    expect(inspectorSrc).toContain('getParsedFloorReply(c, r)');
    expect(inspectorSrc).not.toContain('replaceKugouEmoticons(r.content)');
  });

  it('guarantees scrollable roots and pb-28 dock clearance on Replay, Settings, and all detail views', () => {
    const replaySrc = read('src/desktop/views/DesktopReplayView.vue');
    expect(replaySrc).toContain('overflow-y-auto dt-scroll');
    expect(replaySrc).toContain('pb-28');

    const settingsSrc = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsSrc).toContain('overflow-y-auto dt-scroll');
    expect(settingsSrc).toContain('pb-28');

    const tableSrc = read('src/desktop/DesktopSongTable.vue');
    expect(tableSrc).toContain('pb-28');
  });

  it('replaces narrow Settings horizontal scrollbar with permanent sticky vertical adaptive rail', () => {
    const settingsSrc = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsSrc).toContain('data-settings-vertical-rail');
    expect(settingsSrc).toContain('width: 56px;');
    expect(settingsSrc).toContain('width: 212px;');
    expect(settingsSrc).toContain('.dt-rail-tooltip');
    expect(settingsSrc).not.toContain('dt-settings-nav flex gap-1 overflow-x-auto');
  });

  it('uses silky full-screen slide-up/slide-down GPU sheet transitions keeping FluidCoverBackground alive during collapse', () => {
    const stageSrc = read('src/desktop/DesktopImmersiveStage.vue');
    expect(stageSrc).toContain('STAGE_ENTER_EASING');
    expect(stageSrc).toContain('STAGE_LEAVE_EASING');
    expect(stageSrc).toContain('translate3d(0, 100%, 0)');
    expect(stageSrc).toContain('desktop.immersiveOpen || leavingStage');
    expect(stageSrc).not.toContain('spawnFlyingCoverGhost');
  });

  it('implements EchoMusic anchored dock popovers and non-blocking sidebar import popover', () => {
    const desktop = useDesktopStore();
    expect(desktop.activeDockPopover).toBe('none');
    desktop.toggleDockPopover('audioFx');
    expect(desktop.activeDockPopover).toBe('audioFx');
    desktop.toggleDockPopover('playbackOptions');
    expect(desktop.activeDockPopover).toBe('playbackOptions');
    desktop.closeDockPopover();
    expect(desktop.activeDockPopover).toBe('none');

    const fxPopoverSrc = read('src/desktop/components/DesktopAudioFxPopover.vue');
    expect(fxPopoverSrc).toContain('data-desktop-audiofx-popover');
    expect(fxPopoverSrc).toContain('data-audiofx-song-grid');
    expect(fxPopoverSrc).toContain("id: 'song'");
    expect(fxPopoverSrc).toContain("id: 'eq'");
    expect(fxPopoverSrc).toContain("id: 'spatial'");
    expect(fxPopoverSrc).toContain("id: 'market'");

    const playbackPopoverSrc = read('src/desktop/components/DesktopPlaybackOptionsPopover.vue');
    expect(playbackPopoverSrc).toContain('data-desktop-playback-options-popover');

    const importSrc = read('src/desktop/components/DesktopImportPlaylistModal.vue');
    expect(importSrc).not.toContain('bg-black/50 backdrop-blur-md');

    const dockSrc = read('src/desktop/DesktopPlayerDock.vue');
    expect(dockSrc).toContain('DesktopAudioFxPopover');
    expect(dockSrc).toContain('DesktopPlaybackOptionsPopover');
    expect(dockSrc).not.toContain('ui.audioEffectSheetOpen = true');
  });

  it('hides idle desktop scrollbars and reveals thumbs smoothly only while scrolling', () => {
    vi.useFakeTimers();
    const attrs = new Map<string, string>();
    const fakeEl = {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => {
        attrs.set(k, v);
      },
      removeAttribute: (k: string) => {
        attrs.delete(k);
      },
    } as unknown as HTMLElement;

    const controller = createOverlayScrollbarController(null, 850);
    controller.markScrolling(fakeEl);
    expect(fakeEl.getAttribute(OVERLAY_SCROLLBAR_ATTR)).toBe('true');

    vi.advanceTimersByTime(600);
    expect(fakeEl.getAttribute(OVERLAY_SCROLLBAR_ATTR)).toBe('true');

    vi.advanceTimersByTime(300);
    expect(fakeEl.getAttribute(OVERLAY_SCROLLBAR_ATTR)).toBeNull();
    controller.unmount();
    vi.useRealTimers();

    const glassCss = read('src/desktop/desktop-glass.css');
    expect(glassCss).toContain('scrollbar-width: none !important;');
    expect(glassCss).toContain('.dt-floating-scrollbar');
    expect(glassCss).toContain('.dt-floating-scrollbar-thumb');

    const shellSrc = read('src/desktop/DesktopShell.vue');
    expect(shellSrc).toContain('useDesktopOverlayScrollbars()');
  });

  it('applies Apple Music editorial shelves and typography tokens across Home and detail headers', () => {
    const homeSrc = read('src/desktop/views/DesktopHomeView.vue');
    expect(homeSrc).toContain('DesktopHorizontalShelf');
    expect(homeSrc).toContain('dt-apple-title');

    const shelfSrc = read('src/desktop/components/DesktopHorizontalShelf.vue');
    expect(shelfSrc).toContain('dt-no-scrollbar');
    expect(shelfSrc).toContain('data-desktop-horizontal-shelf');
  });
});
