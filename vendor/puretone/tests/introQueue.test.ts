import { describe, expect, it, vi } from 'vitest';
import { preparationLimit, PreparationPool } from '@/services/playback/streamPreparation';
import { probeIntro, probeStream } from '@/services/playback/streamProbe';

const mocks = vi.hoisted(() => ({ intro: vi.fn(), request: vi.fn() }));
vi.mock('@/native/echoPlayer', () => ({ echoPlayer: { verifyAudioIntro: mocks.intro } }));
vi.mock('@/native/echoHttp', () => ({ nativeHttpRequest: mocks.request }));

const stream = {
  quality: '320' as const, sourceTag: 'music', url: 'https://example.invalid/intro',
  headers: { Referer: 'https://example.invalid/' }, cacheKey: 'intro-key', isUnblocked: false,
};

describe('intro admission', () => {
  it('does not let a light preview or a different URL substitute for decoded audio', async () => {
    mocks.request.mockResolvedValue({ status: 206, body: btoa('ID3test'), headers: {} });
    expect(await probeStream(stream)).toBe(true);
    mocks.intro.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await probeIntro(stream)).toBe(false);
    expect(await Promise.all([probeIntro(stream), probeIntro(stream)])).toEqual([true, true]);
    expect(await probeIntro(stream)).toBe(true);
    expect(await probeIntro({ ...stream, url: stream.url + '?expired' })).toBe(false);
    expect(mocks.intro).toHaveBeenCalledTimes(3);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it('uses the same 2/6/8 budget across new arrivals and the upcoming window', async () => {
    expect(preparationLimit(false)).toBe(6);
    expect(preparationLimit(false, { downlink: 10, rtt: 60 })).toBe(8);
    expect(preparationLimit(true, { downlink: 10 })).toBe(2);
    expect(preparationLimit(false, { effectiveType: '3g' })).toBe(2);
    expect(preparationLimit(false, { saveData: true })).toBe(2);
    let cap = 6;
    const pool = new PreparationPool(() => cap);
    const started: number[] = [];
    const finish = new Map<number, () => void>();
    const work = (id: number) => pool.run(async () => {
      started.push(id);
      await new Promise<void>(done => finish.set(id, done));
    }, id === 9);
    const pending = Array.from({ length: 10 }, (_, i) => work(i));
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    cap = 2;
    for (let i = 0; i < 4; i++) finish.get(i)!();
    await new Promise(done => setTimeout(done, 0));
    expect(started).toHaveLength(6);
    finish.get(4)!();
    await new Promise(done => setTimeout(done, 0));
    expect(started.at(-1)).toBe(9);
    cap = 8;
    finish.get(5)!();
    await new Promise(done => setTimeout(done, 0));
    expect(started).toHaveLength(10);
    finish.forEach(done => done());
    await Promise.all(pending);
  });
});
