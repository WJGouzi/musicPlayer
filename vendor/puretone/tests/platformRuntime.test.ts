import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __setMeluneRuntimeForTest,
  getMeluneRuntime,
  isAndroidRuntime,
  isDesktopRuntime,
  isNativeAppRuntime,
} from '@/platform/runtime';
import { isNativePlatform, nativeHttpCancel, nativeHttpRequest } from '@/native/echoHttp';
import { echoPlayer } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';

afterEach(() => {
  __setMeluneRuntimeForTest(null, null);
});

describe('MELUNE Cross-Platform Runtime & Tauri v2 Bridges', () => {
  it('defaults to web runtime in Vitest and switches cleanly to tauri/android', () => {
    expect(getMeluneRuntime()).toBe('web');
    expect(isDesktopRuntime()).toBe(false);
    expect(isAndroidRuntime()).toBe(false);
    expect(isNativeAppRuntime()).toBe(false);

    __setMeluneRuntimeForTest('tauri');
    expect(getMeluneRuntime()).toBe('tauri');
    expect(isDesktopRuntime()).toBe(true);
    expect(isAndroidRuntime()).toBe(false);
    expect(isNativeAppRuntime()).toBe(true);
    expect(isNativePlatform()).toBe(true);

    __setMeluneRuntimeForTest('android');
    expect(isAndroidRuntime()).toBe(true);
    expect(isDesktopRuntime()).toBe(false);
    expect(isNativeAppRuntime()).toBe(true);
  });

  it('routes echoHttp requests and cancellations through Tauri Rust IPC', async () => {
    const invoke = vi.fn(async (cmd: string): Promise<any> => {
      if (cmd === 'echo_http_request') {
        return {
          status: 200,
          url: 'https://example.kugou.com/api',
          headers: { 'content-type': 'application/json' },
          setCookies: ['a=1; Path=/', 'b=2; Path=/'],
          body: '{"ok":true}',
          bodyEncoding: 'utf8',
        };
      }
      return undefined;
    });
    const listen = vi.fn(async () => () => {});
    const convertFileSrc = vi.fn((p: string) => `asset://local/${p}`);
    __setMeluneRuntimeForTest('tauri', { invoke, listen, convertFileSrc });

    const res = await nativeHttpRequest({
      requestId: 'req_42',
      method: 'GET',
      url: 'https://example.kugou.com/api',
    });

    expect(res.status).toBe(200);
    expect(res.setCookies).toHaveLength(2);
    expect(invoke).toHaveBeenCalledWith(
      'echo_http_request',
      expect.objectContaining({
        options: expect.objectContaining({ requestId: 'req_42', method: 'GET' }),
      }),
    );

    await nativeHttpCancel('req_42');
    expect(invoke).toHaveBeenCalledWith('echo_http_cancel', { requestId: 'req_42' });
  });

  it('routes echoPlayer playback, EQ, device switcher, and event listeners to Rust audio engine', async () => {
    const unlistenSpy = vi.fn();
    const invoke = vi.fn(async (cmd: string): Promise<any> => {
      if (cmd === 'echo_player_list_devices') {
        return [{ id: 'DAC-1', name: 'FiiO K7 DAC', isDefault: false, isSelected: true }];
      }
      if (cmd === 'echo_player_set_device') {
        return { ok: true };
      }
      if (cmd === 'echo_player_cache_stats') {
        return { usedBytes: 123456, maxBytes: 2048 * 1024 * 1024, maxMb: 2048 };
      }
      return undefined;
    });
    const listen = vi.fn(async () => unlistenSpy);
    __setMeluneRuntimeForTest('tauri', {
      invoke,
      listen,
      convertFileSrc: (p) => p,
    });

    await echoPlayer.setEqBands([5, 4, 2, 0, -1, -2, 0, 1, 3, 5]);
    expect(invoke).toHaveBeenCalledWith('echo_player_set_eq_bands', {
      bands: [5, 4, 2, 0, -1, -2, 0, 1, 3, 5],
    });

    const devices = await echoPlayer.listAudioOutputDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0].name).toBe('FiiO K7 DAC');

    const switched = await echoPlayer.setAudioOutputDevice('DAC-1');
    expect(switched).toBe(true);

    const cacheStats = await echoPlayer.getAudioCacheStats();
    expect(cacheStats.usedBytes).toBe(123456);

    const stopListen = await echoPlayer.onTimeUpdate(() => {});
    expect(listen).toHaveBeenCalledWith('echo-player://time-update', expect.any(Function));
    stopListen();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it('routes echoSystem KV, local audio scan cover URLs, and streaming downloads to Tauri Rust IPC', async () => {
    const kv = new Map<string, string>();
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<any> => {
      if (cmd === 'echo_sys_kv_set') {
        kv.set(String(args?.key), String(args?.value));
        return undefined;
      }
      if (cmd === 'echo_sys_kv_get') {
        return { value: kv.get(String(args?.key)) ?? null };
      }
      if (cmd === 'echo_sys_scan_local_audio') {
        return {
          granted: true,
          total: 1,
          folders: [{ name: 'FLAC', path: 'D:/Music/FLAC', count: 1 }],
          tracks: [
            {
              id: 'local_1',
              contentUri: 'file://D:/Music/FLAC/song.flac',
              title: '晴天',
              artist: '周杰伦',
              album: '叶惠美',
              duration: 269,
              sizeBytes: 31457280,
              fileName: 'song.flac',
              folder: 'FLAC',
              mimeType: 'audio/flac',
              format: 'FLAC',
              dateAdded: 1700000000,
              coverFilePath: 'C:/cache/local_covers/abc.jpg',
            },
          ],
        };
      }
      return undefined;
    });
    const convertFileSrc = vi.fn((p: string) => `http://asset.localhost/${encodeURIComponent(p)}`);
    __setMeluneRuntimeForTest('tauri', {
      invoke,
      listen: async () => () => {},
      convertFileSrc,
    });

    await echoSystem.kvSetJson('settings.v1', { desktopAmbientTint: true });
    const loaded = await echoSystem.kvGetJson<{ desktopAmbientTint: boolean }>('settings.v1', {
      desktopAmbientTint: false,
    });
    expect(loaded.desktopAmbientTint).toBe(true);

    const scan = await echoSystem.scanLocalAudio({ minDurationSec: 15 });
    expect(scan.granted).toBe(true);
    expect(scan.tracks).toHaveLength(1);
    expect(scan.tracks[0].coverUrl).toContain('asset.localhost');
    expect(convertFileSrc).toHaveBeenCalledWith('C:/cache/local_covers/abc.jpg');
  });
});
