import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import {
  formatDownloadBaseFileName,
  useDesktopDownloadStore,
} from '@/desktop/desktopDownloadStore';
import type { Song } from '@/types/music';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const ROOT = resolve(__dirname, '..');

function readRel(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8');
}

function collectFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full, ext));
    } else if (full.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

describe('Round 10 — Apple HIG Concentric Geometry & Floating Player Dock', () => {
  it('defines unified Apple HIG 16px/12px/10px concentric radii in desktop-glass.css', () => {
    const css = readRel('src/desktop/desktop-glass.css');
    expect(css).toContain('--dt-radius-panel: 16px;');
    expect(css).toContain('--dt-radius-card: 12px;');
    expect(css).toContain('--dt-radius-control: 10px;');
    expect(css).toContain('--dt-radius-pill: 9999px;');
    expect(css).toContain('.dt-player-dock');
    expect(css).toContain('border-radius: var(--dt-radius-panel);');
  });

  it('upgrades DesktopPlayerDock to a floating frosted capsule with circular utility icons', () => {
    const dock = readRel('src/desktop/DesktopPlayerDock.vue');
    expect(dock).toContain('data-desktop-floating-dock-capsule');
    expect(dock).toContain('rounded-[18px]');
    // Utility buttons strictly use rounded-full circles rather than square/rounded-xl tiles
    expect(dock).not.toMatch(/dt-dock-util-btn[^"]*rounded-xl/);
    expect(dock).toMatch(/dt-dock-util-btn[^"]*rounded-full/);
  });

  it('unifies DesktopTitlebar controls and Spotlight search pill to rounded-full', () => {
    const tb = readRel('src/desktop/DesktopTitlebar.vue');
    expect(tb).toContain('rounded-full');
    expect(tb).not.toMatch(/data-desktop-titlebar-search[^>]*rounded-xl/);
  });
});

describe('Round 10 — Personal FM Instant Queue Switching & Upcoming Queue Preview', () => {
  it('guards rapid FM switches with a monotonic sequence token in player store', () => {
    const playerSrc = readRel('src/stores/player.ts');
    expect(playerSrc).toContain('fmSwitchSeq');
    expect(playerSrc).toContain('const opSeq = ++fmSwitchSeq;');
    expect(playerSrc).toContain('if (opSeq !== fmSwitchSeq) return;');
  });

  it('replaces active FM queue immediately on mode/pool click and renders upcoming FM preview', () => {
    const fm = readRel('src/desktop/views/DesktopFmView.vue');
    expect(fm).toContain('player.activeFmMode');
    expect(fm).toContain('player.activeFmPoolId');
    expect(fm).toContain('player.activeFmStationId');
    // Both mode & pool selectors invoke startRoamChannel immediately
    expect(fm).toMatch(/function selectRoamMode[\s\S]*?startRoamChannel\(mode,\s*selectedPoolId\.value\)/);
    expect(fm).toMatch(/function selectRoamPool[\s\S]*?startRoamChannel\(selectedMode\.value,\s*poolId\)/);
    expect(fm).toContain('data-desktop-fm-queue-preview');
    expect(fm).toContain('data-fm-refresh-batch-btn');
    expect(fm).toContain('refreshCurrentFmBatch');
  });
});

describe('Round 10 — Apple ID x Replay Minimalist Personal Center', () => {
  it('replaces gaudy colored gradient VIP boxes with minimalist Apple ID circular avatar and inset rows', () => {
    const replay = readRel('src/desktop/views/DesktopReplayView.vue');
    expect(replay).toContain('data-replay-identity-hero');
    expect(replay).toContain('data-replay-metrics-grid');
    expect(replay).toContain('data-replay-vip-list');
    expect(replay).toContain('data-replay-top-tracks');
    expect(replay).toContain('rounded-full');
    expect(replay).not.toContain('from-amber-400');
    expect(replay).not.toContain('from-rose-400');
    expect(replay).not.toContain('from-indigo-400');
    expect(replay).not.toContain('from-emerald-400');
  });
});

describe('Round 10 — Native PC Download Manager (echo-music-download v2.4.5 Parity)', () => {
  const sampleSong = (idx: number): Song => ({
    id: `song-${idx}`,
    hash: `HASH_${idx}`,
    title: `Night Echo ${idx}`,
    artist: `Artist ${idx}`,
    album: 'Moonlit Album',
    duration: 215,
    coverUrl: '',
  });

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('formats filenames cleanly according to all 3 naming policies', () => {
    const s = sampleSong(1);
    expect(formatDownloadBaseFileName(s, 'artist-title')).toBe('Artist 1 - Night Echo 1');
    expect(formatDownloadBaseFileName(s, 'title-artist')).toBe('Night Echo 1 - Artist 1');
    expect(formatDownloadBaseFileName(s, 'title')).toBe('Night Echo 1');
  });

  it('supports adding paused tasks, deduplicating existing downloads, and batch pause/resume/remove', async () => {
    const store = useDesktopDownloadStore();
    const s1 = sampleSong(1);
    const s2 = sampleSong(2);

    const added = await store.enqueueSongs([s1, s2], {
      quality: 'flac',
      startPaused: true,
      subfolder: 'Late Night',
    });
    expect(added).toBe(2);
    expect(store.pausedCount).toBe(2);
    expect(store.activeTasks.every((t) => t.status === 'paused')).toBe(true);
    expect(store.tasks[0].subfolder).toBe('Late Night');

    // Mark s1 as completed and verify skipExisting deduplicates it cleanly
    store.tasks.find((t) => t.song.hash === s1.hash)!.status = 'done';
    expect(store.isSongAlreadyDownloaded(s1)).toBe(true);
    expect(store.isSongAlreadyDownloaded(s2)).toBe(false);

    const reAdded = await store.enqueueSongs([s1], { skipExisting: true, startPaused: true });
    expect(reAdded).toBe(0);

    // Batch remove cleans up selected tasks
    const s2TaskId = store.tasks.find((t) => t.song.hash === s2.hash)!.id;
    store.batchRemove([s2TaskId]);
    expect(store.tasks.some((t) => t.id === s2TaskId)).toBe(false);
  });

  it('wires inline 4-tab workbench, compact overview capsules, inline picker, and inline policy settings', () => {
    const view = readRel('src/desktop/views/DesktopDownloadsView.vue');

    expect(view).toContain('data-downloads-overview-strip');
    expect(view).toContain('data-downloads-tabs');
    expect(view).toContain('data-downloads-batch-toggle');
    expect(view).toContain('data-download-unblock-retry-btn');
    expect(view).toContain('data-downloads-inline-picker');
    expect(view).toContain('data-downloads-inline-settings');
    expect(view).toContain('submitPickerEnqueue(true)');
    expect(view).toContain('submitPickerEnqueue(false)');
    expect(view).toContain('data-downloads-quality-selector');
    expect(view).toContain('data-downloads-embed-tags-toggle');
    expect(view).toContain('data-downloads-write-lrc-toggle');
    expect(view).toContain('data-downloads-link-local-btn');
    expect(view).not.toContain('DesktopDownloadPickerDrawer');
    expect(view).not.toContain('DesktopDownloadSettingsDrawer');
  });
});

describe('Round 10 — macOS 7-Category Settings & Native Save Backup Center', () => {
  it('registers native echo_sys_save_text_file command in Rust Tauri backend and TypeScript bridges', () => {
    const libRs = readRel('src-tauri/src/lib.rs');
    const bridge = readRel('src/platform/tauriBridges.ts');
    const sys = readRel('src/native/echoSystem.ts');

    expect(libRs).toContain('async fn echo_sys_save_text_file');
    expect(libRs).toContain('echo_sys_save_text_file,');
    expect(bridge).toContain("tauriInvoke<{ saved: boolean; path?: string }>('echo_sys_save_text_file'");
    expect(sys).toContain('async saveBackupJsonFile(');
  });

  it('consolidates DesktopSettingsView into 6 balanced macOS categories with Storage Bar & Dual Backup Center', () => {
    const settingsView = readRel('src/desktop/views/DesktopSettingsView.vue');
    const categoryMatches = settingsView.match(/id:\s*'(appearance|window|playback|eq|lyrics|storage)'/g) || [];
    expect(categoryMatches.length).toBeGreaterThanOrEqual(6);
    // Eliminates redundant empty plugins category pane and hardcoded English "Cache Limit"
    expect(settingsView).not.toContain("id: 'plugins'");
    expect(settingsView).not.toContain('>Cache Limit<');
    expect(settingsView).toContain('data-settings-storage-bar');
    expect(settingsView).toContain('data-settings-backup-card');
    expect(settingsView).toContain('data-backup-export-file-btn');
    expect(settingsView).toContain('data-backup-paste-input');
    expect(settingsView).toContain('data-backup-paste-apply-btn');
    expect(settingsView).toContain('echoSystem.saveBackupJsonFile');
  });
});

describe('Round 10 — WCAG Contrast & Tri-Lingual i18n Integrity', () => {
  it('has ZERO bg-[var(--accent)] text-white contrast violations across all desktop Vue files', () => {
    const vueFiles = collectFiles(join(ROOT, 'src/desktop'), '.vue');
    const bad: string[] = [];
    for (const file of vueFiles) {
      const src = readFileSync(file, 'utf8');
      if (/bg-\[var\(--accent\)\][^"\n]*text-white/.test(src) || /am-accent-bg[^"\n]*text-white/.test(src)) {
        bad.push(file);
      }
    }
    expect(bad).toEqual([]);
  });

  it('provides all Round 10 keys across zh-CN, zh-TW, and enUS locales', () => {
    const requiredKeys = [
      'desktop.fm.queuePreviewTitle',
      'desktop.fm.refreshBatch',
      'desktop.downloads.addFromPlaylist',
      'desktop.downloads.pickerTitle',
      'desktop.downloads.pickerSummary',
      'desktop.downloads.retryUnblock',
      'desktop.downloads.settingsDrawerTitle',
      'desktop.settings.storageOverviewTitle',
      'desktop.settings.cacheLimit',
      'desktop.settings.backupCenterTitle',
      'desktop.settings.backupPasteTitle',
      'desktop.settings.backupApplyPasteBtn',
    ] as const;

    for (const key of requiredKeys) {
      expect(zhCN[key], `zhCN missing ${key}`).toBeTruthy();
      expect(zhTW[key], `zhTW missing ${key}`).toBeTruthy();
      expect(enUS[key], `enUS missing ${key}`).toBeTruthy();
    }
  });
});
