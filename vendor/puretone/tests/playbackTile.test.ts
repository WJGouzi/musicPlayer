import { beforeEach, describe, expect, it, vi } from 'vitest';
import { echoSystem } from '@/native/echoSystem';

const plugin = vi.hoisted(() => ({
  native: vi.fn(() => true),
  requestPlaybackTile: vi.fn(),
  checkOriginPlayer: vi.fn(),
  openOriginSettings: vi.fn(),
}));

describe('Origin Player settings', () => {
  it('reads status without changing the opt-in and allows disabling restore', async () => {
    plugin.native.mockReturnValue(true);
    plugin.checkOriginPlayer.mockResolvedValue({ state: 'listed' });
    expect((await echoSystem.checkOriginPlayer())?.state).toBe('listed');
    expect(plugin.checkOriginPlayer).toHaveBeenCalledWith({});
    await echoSystem.checkOriginPlayer(false);
    expect(plugin.checkOriginPlayer).toHaveBeenLastCalledWith({ enable: false });
  });

  it('requests a metadata refresh separately from auto-restore and permission changes', async () => {
    plugin.native.mockReturnValue(true);
    plugin.checkOriginPlayer.mockResolvedValue({ state: 'listed', session: 'sent' });
    expect((await echoSystem.checkOriginPlayer(undefined, true))?.session).toBe('sent');
    expect(plugin.checkOriginPlayer).toHaveBeenLastCalledWith({ resend: true });
  });

  it('keeps source management separate from the user-initiated permission request', async () => {
    plugin.openOriginSettings.mockResolvedValueOnce({ opened: true }).mockRejectedValueOnce(new Error('unsupported'));
    expect(await echoSystem.openOriginSettings()).toBe(true);
    expect(plugin.openOriginSettings).toHaveBeenCalledWith({ permission: false });
    expect(await echoSystem.openOriginSettings(true)).toBe(false);
    expect(plugin.openOriginSettings).toHaveBeenLastCalledWith({ permission: true });
  });
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: plugin.native },
  registerPlugin: () => plugin,
}));

describe('Quick Settings playback tile', () => {
  beforeEach(() => {
    plugin.native.mockReturnValue(true);
    plugin.requestPlaybackTile.mockReset();
  });

  it('reports success only when the system confirms the tile is present', async () => {
    plugin.requestPlaybackTile.mockResolvedValueOnce({ added: false }).mockResolvedValueOnce({ added: true });
    expect(await echoSystem.requestPlaybackTile()).toBe(false);
    expect(await echoSystem.requestPlaybackTile()).toBe(true);
  });

  it('allows manual setup when the ROM does not support the system dialog', async () => {
    plugin.requestPlaybackTile.mockRejectedValueOnce(new Error('Unsupported'));
    expect(await echoSystem.requestPlaybackTile()).toBe(false);
  });

  it('does not invoke the plugin in the web preview', async () => {
    plugin.native.mockReturnValue(false);
    expect(await echoSystem.requestPlaybackTile()).toBe(false);
    expect(plugin.requestPlaybackTile).not.toHaveBeenCalled();
  });
});
