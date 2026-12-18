import { describe, expect, it, vi } from 'vitest';
import { echoSystem } from '@/native/echoSystem';
import { getCurrentAppVersion } from '@/services/update/updateService';
import { advancePulseTime, createPulseScene, T_END, T_OUT } from '@/components/pulseScene';
import { expectedRelease } from './expectedRelease';

const plugin = vi.hoisted(() => ({ getLaunchFlags: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => plugin,
}));

describe('mobile launch intro', () => {
  it('lets children read the version before bootstrap without consuming launch flags', async () => {
    plugin.getLaunchFlags.mockResolvedValue({ versionName: '1.2.3' });
    expect(await getCurrentAppVersion()).toBe('1.2.3');
    await echoSystem.getLaunchFlags({ consumeLaunch: true });
    expect(plugin.getLaunchFlags.mock.calls).toEqual([[{ consumeLaunch: false }], [{ consumeLaunch: true }]]);
  });

  it('reports the release version if the native launch flags are unavailable', async () => {
    plugin.getLaunchFlags.mockRejectedValueOnce(new Error('bridge unavailable'));
    expect(await echoSystem.getLaunchFlags()).toMatchObject(expectedRelease);
  });

  it('keeps normal frame timing but does not skip the logo on a long frame', () => {
    expect(advancePulseTime(0, 16)).toBeCloseTo(0.016);
    expect(advancePulseTime(2.9, 1800)).toBeCloseTo(3.1);
  });

  it('draws the wave, then the requested brand and slogan, and fades into the live app', () => {
    const text: string[] = [];
    const gradient = { addColorStop() {} };
    const ctx = {
      canvas: { style: { opacity: '' } },
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      measureText: () => ({ width: 10 }), fillText: (c: string) => text.push(c),
      stroke: vi.fn(),
    };
    const scene = createPulseScene(new Proxy(ctx, {
      get: (target, key) => Reflect.get(target, key) ?? (() => {}),
    }) as unknown as CanvasRenderingContext2D);
    scene.render(1.1);
    expect(ctx.stroke).toHaveBeenCalled();
    expect(text).toHaveLength(0);
    scene.render(T_OUT);
    expect(text.join('')).toBe('听屿TINGYU MUSIC每一刻，都有节拍');
    expect(ctx.canvas.style.opacity).toBe('1');
    expect(T_END).toBe(4.6);
    scene.render(T_END);
    expect(ctx.canvas.style.opacity).toBe('0');
  });
});
