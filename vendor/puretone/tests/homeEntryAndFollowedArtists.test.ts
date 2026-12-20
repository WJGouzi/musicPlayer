import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBlockedArtistsStore } from '@/stores/blockedArtists';
import { useFollowedArtistsStore } from '@/stores/followedArtists';
import { useHomeGreetingStore } from '@/stores/homeGreeting';

const mocks = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  return {
    kv, request: vi.fn(), toast: vi.fn(),
    save: vi.fn(async (key: string, value: unknown) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
  };
});
vi.mock('@/native/echoSystem', () => ({
  echoSystem: {
    kvGetJson: async (key: string, fallback: unknown) => mocks.kv.get(key) ?? fallback,
    kvSetJson: mocks.save,
    haptic: vi.fn(),
  },
}));
vi.mock('@/native/echoHttp', () => ({ nativeHttpRequest: mocks.request }));
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ showToast: mocks.toast }) }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ locale: 'zh-CN' }) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.kv.clear();
  mocks.request.mockReset();
  setActivePinia(createPinia());
});
afterEach(() => { vi.useRealTimers(); });

const response = (hitokoto: string) => ({ status: 200, body: JSON.stringify({ hitokoto }) });
const first = '山随平野尽，江入大荒流。';
const second = '海上生明月，天涯共此时。';

describe('Home entry sentences', () => {
  it('rejects emoji, ignores punctuation-only repeats across restarts and saves only fingerprints', async () => {
    mocks.request.mockResolvedValueOnce(response(first))
      .mockResolvedValueOnce(response(first.slice(0, -1)))
      .mockResolvedValueOnce(response(second + '🎧'))
      .mockResolvedValueOnce(response(second));
    const greeting = useHomeGreetingStore();
    await greeting.refresh();
    expect(greeting.text).toBe(first);
    setActivePinia(createPinia());
    const next = useHomeGreetingStore();
    const request = next.refresh();
    await vi.runAllTimersAsync();
    await request;
    expect(next.text).toBe(second);
    expect(mocks.request).toHaveBeenCalledTimes(4);
    expect([...mocks.kv.values()]).toEqual([[expect.any(Number), expect.any(Number)]]);
  });

  it('drops a late response after returning to the app', async () => {
    let complete!: (result: unknown) => void;
    mocks.request.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }))
      .mockResolvedValueOnce(response(second));
    const greeting = useHomeGreetingStore();
    const previous = greeting.refresh();
    await vi.advanceTimersByTimeAsync(2);
    const next = greeting.refresh();
    await vi.runAllTimersAsync();
    await next;
    complete(response(first));
    await previous;
    expect(greeting.text).toBe(second);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('does not reuse old text after an offline or malformed response', async () => {
    mocks.request.mockResolvedValueOnce(response(first)).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ status: 200, body: '<html>' })
      .mockResolvedValueOnce(response('<script>test</script>'));
    const greeting = useHomeGreetingStore();
    await greeting.refresh();
    const next = greeting.refresh();
    await vi.runAllTimersAsync();
    await next;
    expect(greeting.text).toBe('');
  });
});

describe('Device follows', () => {
  const artist = { id: '203', name: '歌手', avatar: 'cover.png' };
  it('restores local follows and removes only the selected artist, even with identical names', async () => {
    const list = useFollowedArtistsStore();
    await list.toggle(artist);
    await list.toggle({ ...artist, id: '204' });
    setActivePinia(createPinia());
    const restored = useFollowedArtistsStore();
    await restored.hydrate();
    expect(restored.follows('203')).toBe(true);
    expect(restored.artists).toHaveLength(2);
    await restored.toggle(artist);
    expect(restored.follows('203')).toBe(false);
    expect(restored.artists[0].id).toBe('204');
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('handles rapid taps and rolls back an unsuccessful write', async () => {
    const list = useFollowedArtistsStore();
    await Promise.all([list.toggle(artist), list.toggle(artist)]);
    expect(list.artists).toEqual([artist]);
    mocks.save.mockRejectedValueOnce(new Error('no space'));
    await list.toggle(artist);
    expect(list.artists).toEqual([artist]);
    expect(list.saving).toBe(false);
    expect(mocks.toast).toHaveBeenCalledOnce();
  });
});

describe('Device artist blocks', () => {
  const singer = { id: '203', name: '主唱' };

  it('persists a single block across rapid taps and restarts, separately from follows', async () => {
    const list = useBlockedArtistsStore();
    await useFollowedArtistsStore().toggle({ ...singer, avatar: '' });
    await Promise.all([list.toggle(singer), list.toggle(singer)]);
    setActivePinia(createPinia());
    const restored = useBlockedArtistsStore();
    await restored.hydrate();
    expect(restored.has(singer.id)).toBe(true);
    await restored.toggle(singer);
    expect(restored.has(singer.id)).toBe(false);
    const followed = useFollowedArtistsStore();
    await followed.hydrate();
    expect(followed.follows(singer.id)).toBe(true);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('does not publish an unsuccessful block to the player', async () => {
    const list = useBlockedArtistsStore();
    mocks.save.mockRejectedValueOnce(new Error('disk full'));
    await expect(list.toggle(singer)).rejects.toThrow('disk full');
    expect(list.has(singer.id)).toBe(false);
    expect(list.saving).toBe(false);
  });
});
