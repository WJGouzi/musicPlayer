import { expectedRelease } from './expectedRelease';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'vue/compiler-sfc';
import { zhCN, zhTW, enUS } from '@/i18n/messages';
import { FALLBACK_APP_VERSION } from '@/services/update/updateService';
import { extractVersionChangelog } from '@/utils/changelogParser';

const read = (relPath: string) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
const exists = (relPath: string) => fs.existsSync(path.resolve(process.cwd(), relPath));

describe('MELUNE v2.7.2-beta.3 UX Refinement, Audio Split & /fm Page', () => {
  it('compiles all modified/new v2.7.2-beta.3 SFCs cleanly with strict Chromium 80+ CSS rules', () => {
    const files = [
      'src/App.vue',
      'src/views/HomeView.vue',
      'src/views/RankingsView.vue',
      'src/views/PersonalFmView.vue',
      'src/components/AudioEffectSheet.vue',
      'src/components/SettingsTabPanel.vue',
    ];
    for (const rel of files) {
      const src = read(rel);
      const parsed = parse(src, { filename: rel });
      expect(parsed.errors, `${rel} SFC parse errors`).toEqual([]);
      expect(src, `${rel} must not use :global(.dark)`).not.toContain(':global(.dark)');
      expect(src, `${rel} must not use color-mix(`).not.toContain('color-mix(');
      expect(src, `${rel} must not use oklch(`).not.toContain('oklch(');
      expect(src, `${rel} must not use v-html`).not.toContain('v-html');
      expect(src, `${rel} must not use raw aspect-ratio:`).not.toContain('aspect-ratio:');
    }
  });

  it('removes over-engineered LockscreenLyricsActivity while preserving silent MediaSession LRC metadata', () => {
    expect(exists('android/app/src/main/java/com/xhd2005/puretone/ui/LockscreenLyricsActivity.kt')).toBe(false);
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).not.toContain('LockscreenLyricsActivity');

    const serviceKt = read('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(serviceKt).not.toContain('LockscreenLyricsActivity');
    expect(serviceKt).not.toContain('screenOffReceiver');
    expect(serviceKt).toContain('fun formatTimelineToLrc');
    expect(serviceKt).toContain('ucar.media.metadata.LYRICS_WHOLE');

    const settingsPanel = read('src/components/SettingsTabPanel.vue');
    expect(settingsPanel).not.toContain('immersiveLockscreenLyrics');
    expect(settingsPanel).not.toContain('data-immersive-lockscreen-card');
  });

  it('splits AudioEngineSettingsPanel back to Settings, renames leveling balanced -> 标准, and streamlines AudioEffectSheet', () => {
    expect(zhCN['settings.levelingPreset.balanced']).toBe('标准');
    expect(zhTW['settings.levelingPreset.balanced']).toBe('標準');
    expect(enUS['settings.levelingPreset.balanced']).toBe('Standard');

    const settingsPanel = read('src/components/SettingsTabPanel.vue');
    expect(settingsPanel).toContain('data-settings-audio-entry');
    expect(settingsPanel).not.toContain('<AudioEngineSettingsPanel');

    const fxSheet = read('src/components/AudioEffectSheet.vue');
    expect(fxSheet).toContain('<AudioEngineSettingsPanel');
    expect(fxSheet).not.toContain('data-audio-tab-basic');
    expect(fxSheet).toContain('data-audio-quality-strip');
    expect(fxSheet).toContain('data-audio-tab-song-effect');
    expect(fxSheet).toContain('data-audio-tab-engine');
    expect(fxSheet).toContain('data-audio-tab-eq');
    expect(fxSheet).toContain('data-audio-tab-spatial');
    expect(fxSheet).toContain('data-headphone-brands-toggle');
    expect(fxSheet).toContain('v-if="settings.spatialEffectId"');
  });

  it('fixes Rankings classify mapping, moves Toast to top safe area, makes Home cards compact & symmetric, and adds /fm page without accidental auto-play', () => {
    const engine = read('src/services/kugou/kugouEngine.ts');
    expect(engine).toContain('const classifyNum = Number(row.classify || 0)');
    expect(engine).toContain("'热门榜'");
    expect(engine).toContain("'曲风榜'");
    expect(engine).not.toContain("row.zone || '官方榜'");

    const appVue = read('src/App.vue');
    expect(appVue).toContain('top-[calc(var(--safe-top)+12px)]');
    expect(appVue).not.toContain('bottom-[calc(var(--safe-bottom)+92px)]');

    const homeVue = read('src/views/HomeView.vue');
    expect(homeVue).toContain('height: 142px;');
    expect(homeVue).toContain('@click="player.openPersonalFmPlayer()"');
    expect(homeVue).toContain('data-home-fm-play-btn');
    expect(homeVue).not.toContain('data-home-fm-mode-btn');
    expect(homeVue).not.toContain('PersonalFmSheet');

    expect(exists('src/components/PersonalFmSheet.vue')).toBe(false);
    const router = read('src/router/index.ts');
    expect(router).toContain("path: '/fm'");
    expect(router).toContain('PersonalFmEntry.vue');
    expect(router).not.toContain('PersonalFmView.vue');
  });

  it('aligns v2.7.2-beta.3 (versionCode 48) across package.json, build.gradle, updateService & CHANGELOG.md', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string };
    expect(pkg.version).toBe(expectedRelease.versionName);
    expect(FALLBACK_APP_VERSION).toBe(expectedRelease.versionName);
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain(`versionCode ${expectedRelease.versionCode}`);
    expect(gradle).toContain(`versionName "${expectedRelease.versionName}"`);

    const notes = extractVersionChangelog(read('CHANGELOG.md'), '2.7.2-beta.3');
    expect(notes).toContain('PersonalFmView.vue');
    expect(notes).toContain('tx6_bj_kmr');
  });

  it('keeps queue source persisted so FM / Daily / Short-Video cards stay linked after background restart', () => {
    // 1. PersistedQueue carries the queue source, and it is written on every flush.
    const player = read('src/stores/player.ts');
    expect(player).toContain('source?: string;');
    expect(player).toContain("const effectiveSource = playMode.value === 'fm' ? 'fm' : queueSource.value;");
    expect(player).toContain('source: effectiveSource,');

    // 2. Hydrate restores queueSource (FM always maps to the fm source).
    expect(player).toContain('queueSource.value =');
    expect(player).toMatch(/savedQueue\.playMode === 'fm' \? 'fm' : typeof savedQueue\.source === 'string'/);

    // 3. Home FM card + play toggle derive from the shared source of truth, not a transient playMode.
    const home = read('src/views/HomeView.vue');
    expect(home).toContain(
      "const fmIsCurrentSource = computed(() => player.queueSource === 'fm' || player.playMode === 'fm');",
    );
    expect(home).toContain('const fmPlaying = computed(() => fmIsCurrentSource.value && player.isPlaying);');
    expect(home).toMatch(/function toggleFmPlay\(\)[\s\S]*?if \(fmPlaying\.value\)/);
    expect(home).not.toContain("const fmPlaying = computed(() => player.playMode === 'fm' && player.isPlaying);");

    // 4. FM page shows the live playing interface (not the idle picker) while FM is the current source.
    const fmPage = read('src/views/PersonalFmView.vue');
    expect(fmPage).toContain(
      "const fmIsCurrentSource = computed(() => player.queueSource === 'fm' || player.playMode === 'fm');",
    );
    expect(fmPage).toContain('const isFmActive = computed(() => fmIsCurrentSource.value && Boolean(player.currentSong));');
    expect(fmPage).not.toContain("const isFmActive = computed(() => player.playMode === 'fm'");
  });
});
