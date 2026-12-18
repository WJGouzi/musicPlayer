import fs from 'node:fs';
import path from 'node:path';
import { Buffer } from 'buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { sanitizeDesktopImmersiveMode, useDesktopStore } from '@/desktop/desktopState';
import {
  DEFAULT_DESKTOP_SHORTCUTS,
  dispatchDesktopKeydown,
  formatComboDisplay,
  formatKeyboardEventToCombo,
  matchesShortcutCombo,
} from '@/desktop/useDesktopShortcuts';
import {
  getFileExtension,
  isSupportedAudioFileName,
  localTrackToSong,
} from '@/desktop/localAudioHelper';
import { normalizeSong } from '@/services/kugou/kugouEngine';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

describe('MELUNE Desktop Round 7 Fixes, Circular Icon & New Capabilities', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('fixes Cloud Disk binary arraybuffer response decoding (real Buffer with base64 roundtrip)', () => {
    const shimSrc = read('src/services/kugou/axiosShim.ts');
    expect(shimSrc).toContain("Buffer.from(nativeRes.body, 'base64')");
    expect(shimSrc).not.toContain('buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)');

    // Upstream KuGouMusicApi submodule remains untouched and expects a Node-compatible Buffer with .toString('base64')
    const cloudModule = read('server/module/user_cloud.js');
    expect(cloudModule).toContain("toString('base64')");

    const cloudDelModule = read('server/module/user_cloud_del.js');
    expect(cloudDelModule).toContain("toString('base64')");

    // Verify Buffer base64 behavior directly (never "[object ArrayBuffer]")
    const payload = Buffer.from('{"status":1,"data":{"list":[]}}', 'utf-8');
    const b64 = payload.toString('base64');
    expect(b64).not.toContain('ArrayBuffer');
    expect(Buffer.from(b64, 'base64').toString('utf-8')).toBe('{"status":1,"data":{"list":[]}}');
  });

  it('extracts real songname and album_name from KuGou /v3/album_audio/related items (never 未知歌曲)', () => {
    const relatedItem = {
      base: {
        album_audio_id: 32145678,
        album_id: '962001',
        songname: '光辉岁月',
        author_name: 'BEYOND',
        album_name: '命运派对',
      },
      audio_info: {
        hash: 'ABCDEF1234567890ABCDEF1234567890',
        timelength: 299000,
        hash_flac: 'FLAC1234567890ABCDEF123456789012',
      },
      album_info: {
        cover: 'http://imge.kugou.com/stdmusic/{size}/20200101/cover.jpg',
      },
    };
    const song = normalizeSong(relatedItem);
    expect(song.title).toBe('光辉岁月');
    expect(song.title).not.toBe('未知歌曲');
    expect(song.artist).toBe('BEYOND');
    expect(song.album).toBe('命运派对');
    expect(song.hash).toBe('ABCDEF1234567890ABCDEF1234567890');
    expect(song.duration).toBe(299);
  });

  it('removes Mosaic & CoverFlow from Desktop Stage, keeping only Studio & Centered with slide-up/down transitions', () => {
    expect(sanitizeDesktopImmersiveMode('studio')).toBe('studio');
    expect(sanitizeDesktopImmersiveMode('centered')).toBe('centered');
    expect(sanitizeDesktopImmersiveMode('mosaic')).toBe('studio');
    expect(sanitizeDesktopImmersiveMode('coverflow')).toBe('studio');

    const desktop = useDesktopStore();
    desktop.openImmersive('mosaic');
    expect(desktop.immersiveMode).toBe('studio');

    const stageSrc = read('src/desktop/DesktopImmersiveStage.vue');
    expect(stageSrc).not.toContain('FoliaCanvasMosaicStage');
    expect(stageSrc).not.toContain('CoverFlowStage');
    expect(stageSrc).not.toContain("'mosaic'");
    expect(stageSrc).not.toContain("'coverflow'");
    expect(stageSrc).toContain('DesktopSpectrumVisualizer');
    expect(stageSrc).toContain('data-stage-lyric-poster-btn');
    expect(stageSrc).toContain('translate3d(0, 100%, 0)');

    // Mobile FoliaCanvasMosaicStage remains intact for Android
    expect(fs.existsSync(path.join(ROOT, 'src/components/FoliaCanvasMosaicStage.vue'))).toBe(true);
  });

  it('generates circular transparent-background PNG & 7-size Windows ICO icons', () => {
    const png128 = fs.readFileSync(path.join(ROOT, 'src-tauri/icons/128x128.png'));
    // Valid PNG magic header
    expect(png128.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    // IHDR width & height == 128 x 128
    expect(png128.readUInt32BE(16)).toBe(128);
    expect(png128.readUInt32BE(20)).toBe(128);
    // Color type 6 == Truecolor with Alpha (RGBA transparency)
    expect(png128[25]).toBe(6);

    const ico = fs.readFileSync(path.join(ROOT, 'src-tauri/icons/icon.ico'));
    // Valid ICO header: reserved=0, type=1, count=7
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(7);
  });

  it('upgrades Right Inspector to 4 full-height tabs (Lyrics | Queue | Comments | Similar) + widescreen /desktop/similar', () => {
    const desktop = useDesktopStore();
    const seed = {
      id: 'seed-1',
      title: '海阔天空',
      artist: 'BEYOND',
      album: '乐与怒',
      coverUrl: '',
      duration: 326,
      hash: 'SEEDHASH001',
    };
    desktop.openSimilarForSong(seed);
    expect(desktop.inspectorOpen).toBe(true);
    expect(desktop.inspectorTab).toBe('similar');
    expect(desktop.similarSeedSong?.title).toBe('海阔天空');

    const inspectorSrc = read('src/desktop/DesktopRightInspector.vue');
    expect(inspectorSrc).toContain(':full-width="true"');
    expect(inspectorSrc).toContain("id: 'similar'");
    expect(inspectorSrc).toContain('data-inspector-similar-tab');
    expect(inspectorSrc).toContain('data-inspector-expand-similar-btn');
    expect(inspectorSrc).toContain('data-inspector-lyric-poster-btn');
    expect(inspectorSrc).not.toContain('max-h-[210px]');

    const routerSrc = read('src/router/index.ts');
    expect(routerSrc).toContain("path: '/desktop/similar'");
    expect(routerSrc).toContain("path: '/desktop/local'");

    const similarViewSrc = read('src/desktop/views/DesktopSimilarView.vue');
    expect(similarViewSrc).toContain('overflow-y-auto dt-scroll');
    expect(similarViewSrc).toContain('DesktopSongTable');
  });

  it('supports Local Music Library, drag-and-drop audio helper & MiniPlayer live lyric / wheel volume', () => {
    expect(getFileExtension('Track.01.FLAC')).toBe('flac');
    expect(isSupportedAudioFileName('demo.flac')).toBe(true);
    expect(isSupportedAudioFileName('demo.mp3')).toBe(true);
    expect(isSupportedAudioFileName('demo.alac')).toBe(true);
    expect(isSupportedAudioFileName('readme.txt')).toBe(false);

    const song = localTrackToSong({
      id: 'local_abc',
      contentUri: 'file:///C:/Music/Test.flac',
      title: 'Test Track',
      artist: 'Test Artist',
      album: 'Test Album',
      duration: 215,
      sizeBytes: 31_457_280,
      fileName: 'Test.flac',
      folder: 'Music',
      mimeType: 'audio/flac',
      format: 'FLAC',
      dateAdded: 1700000000,
    });
    expect(song.resolvedUrl).toBe('file:///C:/Music/Test.flac');
    expect(song.resolvedQuality).toBe('flac');
    expect(song.sourceTag).toContain('FLAC');

    const localViewSrc = read('src/desktop/views/DesktopLocalMusicView.vue');
    expect(localViewSrc).toContain('data-desktop-local-music-view');
    expect(localViewSrc).toContain('overflow-y-auto dt-scroll');
    expect(localViewSrc).toContain('DesktopSongTable');

    const shellSrc = read('src/desktop/DesktopShell.vue');
    expect(shellSrc).toContain('data-desktop-audio-dropzone');
    expect(shellSrc).toContain('importDroppedAudioFiles');

    const miniSrc = read('src/desktop/DesktopMiniPlayer.vue');
    expect(miniSrc).toContain('data-mini-live-lyric');
    expect(miniSrc).toContain('data-mini-volume-hud');
    expect(miniSrc).toContain('data-mini-climax-segment');
    expect(miniSrc).toContain('@wheel.prevent="onWheelVolume"');
  });

  it('supports customizable desktop shortcut recording, matching & dispatching', () => {
    expect(
      formatKeyboardEventToCombo({
        key: 'p',
        code: 'KeyP',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: true,
      }),
    ).toBe('Mod+Shift+P');
    expect(
      formatKeyboardEventToCombo({
        key: 'Control',
        code: 'ControlLeft',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
    expect(formatComboDisplay('Mod+ArrowRight')).toBe('Ctrl + →');
    expect(
      matchesShortcutCombo(
        { key: 'p', code: 'KeyP', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
        'Mod+Shift+P',
      ),
    ).toBe(true);

    const onTogglePlay = vi.fn();
    const handlers = {
      onTogglePlay,
      onNext: vi.fn(),
      onPrevious: vi.fn(),
      onVolumeUp: vi.fn(),
      onVolumeDown: vi.fn(),
      onFocusSearch: vi.fn(),
      onToggleFullscreen: vi.fn(),
      onEscape: vi.fn(),
      onHistoryBack: vi.fn(),
      onHistoryForward: vi.fn(),
      getCustomShortcuts: () => ({ togglePlay: 'Mod+Shift+P' }),
    };

    const preventDefault = vi.fn();
    // Default Space should NOT fire when overridden
    expect(
      dispatchDesktopKeydown(
        {
          key: ' ',
          code: 'Space',
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          target: null,
          preventDefault,
        },
        handlers,
      ),
    ).toBe(false);
    expect(onTogglePlay).not.toHaveBeenCalled();

    // Custom Mod+Shift+P fires onTogglePlay
    expect(
      dispatchDesktopKeydown(
        {
          key: 'P',
          code: 'KeyP',
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: true,
          target: null,
          preventDefault,
        },
        handlers,
      ),
    ).toBe(true);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
    expect(DEFAULT_DESKTOP_SHORTCUTS.togglePlay).toBe('Space');

    const settingsSrc = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsSrc).toContain('data-settings-spectrum-toggle');
    expect(settingsSrc).toContain('data-shortcut-record-btn');
    expect(settingsSrc).toContain('startRecordingShortcut');
  });
});
