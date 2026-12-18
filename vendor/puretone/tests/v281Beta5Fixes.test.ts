import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import {
  dedupeConnectPeers,
  PAUSE_CONTINUE_WINDOW_MS,
  type PairedConnectHost,
} from '@/services/sync/meluneConnectService';
import type { ConnectPeerInfo } from '@/platform/tauriBridges';
import {
  findPlaylistDuplicates,
  readTableSortPref,
  writeTableSortPref,
} from '@/desktop/playlistUtils';
import { sanitizeDesktopImmersiveMode } from '@/desktop/desktopState';
import { normalizeCoverUrl } from '@/services/playback/playlistCoverResolver';
import type { Song } from '@/types/music';

function makeSong(overrides: Partial<Song>): Song {
  return {
    id: overrides.id || 's1',
    hash: overrides.hash ?? 'h1',
    title: overrides.title || 'Track',
    artist: overrides.artist || 'Artist',
    album: overrides.album || 'Album',
    duration: overrides.duration ?? 210,
    coverUrl: overrides.coverUrl || '',
    ...overrides,
  };
}

describe('v2.8.1-beta.5 Connect 2.0 deduplication & Continue-Playing', () => {
  it('deduplicates legacy random deviceId vs persisted deviceId on same hostIp:port', () => {
    const paired: PairedConnectHost[] = [
      {
        deviceId: 'legacy-random-pc-001',
        deviceName: 'HAYDEN · 听屿 PC',
        platform: 'windows',
        hostIp: '10.70.161.177',
        port: 43828,
        token: 'tok-old',
        lastSeenAt: 1000,
      },
    ];
    const discovered: ConnectPeerInfo[] = [
      {
        deviceId: 'persisted-pc-002',
        deviceName: 'HAYDEN · 听屿 PC',
        platform: 'windows',
        hostIp: '10.70.161.177',
        port: 43828,
        accountFp: 'fp1',
        paired: false,
        lastSeenMs: 2000,
      },
    ];
    const peers = dedupeConnectPeers(paired, discovered, 'self-android-1');
    expect(peers).toHaveLength(1);
    expect(peers[0].deviceId).toBe('persisted-pc-002');
    expect(peers[0].isPaired).toBe(true);
    expect(peers[0].isLiveDiscovered).toBe(true);
  });

  it('deduplicates same deviceName + platform across IP change and filters out selfDeviceId', () => {
    const paired: PairedConnectHost[] = [
      {
        deviceId: 'old-ip-pc',
        deviceName: 'HAYDEN · 听屿 PC',
        platform: 'windows',
        hostIp: '192.168.1.10',
        port: 43828,
        token: 'tok',
        lastSeenAt: 1000,
      },
    ];
    const discovered: ConnectPeerInfo[] = [
      {
        deviceId: 'new-ip-pc',
        deviceName: 'HAYDEN · 听屿 PC',
        platform: 'windows',
        hostIp: '192.168.1.99',
        port: 43828,
        accountFp: 'fp1',
        paired: false,
        lastSeenMs: 2000,
      },
      {
        deviceId: 'self-android-1',
        deviceName: 'My Phone',
        platform: 'android-phone',
        hostIp: '192.168.1.50',
        port: 43828,
        accountFp: 'fp1',
        paired: false,
        lastSeenMs: 2000,
      },
    ];
    const peers = dedupeConnectPeers(paired, discovered, 'self-android-1');
    expect(peers).toHaveLength(1);
    expect(peers[0].hostIp).toBe('192.168.1.99');
  });

  it('uses a 15-minute Continue-Playing grace window for recently paused peers', () => {
    expect(PAUSE_CONTINUE_WINDOW_MS).toBe(15 * 60 * 1000);
  });
});

describe('v2.8.1-beta.5 PC EchoMusic upgrades', () => {
  const memStore = new Map<string, string>();
  beforeEach(() => {
    memStore.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
        setItem: (k: string, v: string) => {
          memStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          memStore.delete(k);
        },
        clear: () => {
          memStore.clear();
        },
      },
    });
  });

  it('finds exact-hash and normalized title/artist duplicates while keeping highest quality copy', () => {
    const lowCopy = makeSong({ id: 'a1', fileId: 101, hash: 'h_low', title: '梦的点滴 (Live)', artist: '松たか子' });
    const hiResCopy = makeSong({
      id: 'a2',
      fileId: 102,
      hash: 'h_hires',
      hashHigh: 'h_hires',
      title: '梦的点滴',
      artist: '松たか子',
    });
    const exactDup = makeSong({ id: 'a3', fileId: 103, hash: 'h_hires', title: '梦的点滴', artist: '松たか子' });
    const uniqueSong = makeSong({ id: 'b1', fileId: 104, hash: 'h_unique', title: '夜曲', artist: '周杰伦' });

    const report = findPlaylistDuplicates([lowCopy, hiResCopy, exactDup, uniqueSong]);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0].keep.id).toBe('a2');
    expect(report.duplicateSongs.map((s) => s.id)).toEqual(['a1', 'a3']);
  });

  it('persists and clears table column sort preference per playlist key', () => {
    writeTableSortPref('pl-fav', 'artist', 'desc');
    expect(readTableSortPref('pl-fav')).toEqual({ column: 'artist', dir: 'desc' });
    expect(readTableSortPref('pl-other')).toEqual({ column: 'default', dir: 'asc' });

    writeTableSortPref('pl-fav', 'default', 'asc');
    expect(readTableSortPref('pl-fav')).toEqual({ column: 'default', dir: 'asc' });
  });

  it('accepts studio, centered, and vinyl desktop immersive modes', () => {
    expect(sanitizeDesktopImmersiveMode('studio')).toBe('studio');
    expect(sanitizeDesktopImmersiveMode('centered')).toBe('centered');
    expect(sanitizeDesktopImmersiveMode('vinyl')).toBe('vinyl');
    expect(sanitizeDesktopImmersiveMode('unknown')).toBe('studio');
  });

  it('preserves LAN/loopback HTTP cover URLs while upgrading public HTTP URLs to HTTPS', () => {
    expect(normalizeCoverUrl('http://127.0.0.1:5199/promo-art/cover-01.png')).toBe(
      'http://127.0.0.1:5199/promo-art/cover-01.png',
    );
    expect(normalizeCoverUrl('http://192.168.1.24:43828/api/v1/nas/cover?id=1')).toBe(
      'http://192.168.1.24:43828/api/v1/nas/cover?id=1',
    );
    expect(normalizeCoverUrl('http://imge.kugou.com/stdmusic/{size}/a.jpg', 400)).toBe(
      'https://imge.kugou.com/stdmusic/400/a.jpg',
    );
  });
});

describe('v2.8.1-beta.5 NowPlayingSheet & WebView2 architectural regression guards', () => {
  it('guards setSlotEl against redundant re-render layout resets and enforces deferred-commit cover swipe', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/NowPlayingSheet.vue'),
      'utf8',
    );
    expect(src).toContain('if (slotEls[id] === nextEl) return;');
    expect(src).toContain("el.style.display = 'none'");
    expect(src).toContain('ringPostCommitFreeze');
    expect(src).toContain('@touchcancel.passive="onCoverTouchCancel"');
    // Connect footer icon must NOT turn into a solid white block solely on hasLivePeers
    expect(src).not.toContain("'is-on': ui.connectSheetOpen || connect.hasLivePeers");
  });

  it('disables Windows WebView2 native FluentOverlayScrollbar in tauri.conf.json', () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'src-tauri/tauri.conf.json'),
      'utf8',
    );
    expect(raw).toContain('--hide-scrollbars');
    expect(raw).toContain('--disable-features=FluentOverlayScrollbar');
  });
});
