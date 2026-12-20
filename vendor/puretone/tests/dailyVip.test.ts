import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDailyVipStore, vipDay } from '@/stores/dailyVip';
import { useAccountsStore } from '@/stores/accounts';
import { useNetworkStore } from '@/stores/network';
import {
  getActiveKugouSessionSnapshot, kugouApi, type KugouApiResponse, setActiveKugouAuth,
} from '@/services/kugou/kugouEngine';

const db = vi.hoisted(() => new Map<string, string>());
vi.mock('@/native/echoSystem', () => ({
  echoSystem: {
    kvGetJson: async (key: string, fallback: unknown) => db.has(key) ? JSON.parse(db.get(key)!) : fallback,
    kvSetJson: async (key: string, value: unknown) => { db.set(key, JSON.stringify(value)); },
    kvDelete: async (key: string) => { db.delete(key); },
  },
}));

const ok = (data: Record<string, unknown> = {}): KugouApiResponse => ({
  status: 200, body: { status: 1, error_code: 0, data },
});
const error = (code: number) => ({ status: 502, body: { status: 0, error_code: code } });
const profile = (userid = '101') => ({
  userid, token: 'demo-' + userid, vipToken: 'old-vip', nickname: 'Demo', avatar: '', addedAt: 0, lastUsedAt: 0,
});
async function boot() {
  setActivePinia(createPinia());
  const accounts = useAccountsStore();
  const vip = useDailyVipStore();
  await accounts.hydrate({ deferNetworkRefresh: true });
  await vip.hydrate();
  return { accounts, vip, network: useNetworkStore() };
}

beforeEach(() => {
  db.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T15:59:00Z'));
  vi.spyOn(kugouApi, 'claimDayVip').mockResolvedValue(ok());
  vi.spyOn(kugouApi, 'getUserDetail').mockResolvedValue(ok({ nickname: 'Demo' }));
  vi.spyOn(kugouApi, 'getUserVipDetail').mockResolvedValue(ok({ busi_vip: [] }));
  vi.spyOn(kugouApi, 'getBatchUnionVipInfo').mockResolvedValue(ok({ busi_vip: {} }));
  vi.spyOn(kugouApi, 'refreshToken').mockResolvedValue(ok({ vip_token: 'new-vip' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setActiveKugouAuth(null);
});

describe('Daily VIP and remembered sessions', () => {
  it('recognizes an active free concept TVIP with no independent vip_token and keeps the login stable', async () => {
    const { accounts, vip } = await boot();
    const end = '2026-12-21 20:11:00';
    const entitlement = { product_type: 'tvip', busi_type: 'concept', is_vip: 1, is_paid_vip: 0, vip_end_time: end };
    vi.mocked(kugouApi.getUserVipDetail).mockResolvedValue(ok({ vip_type: 0, is_vip: 0, busi_vip: [entitlement] }));
    vi.mocked(kugouApi.getBatchUnionVipInfo).mockRejectedValue(error(20017));
    vi.mocked(kugouApi.refreshToken).mockResolvedValue(ok({ userid: '101', token: 'updated', vip_type: 0, vip_token: '' }));
    await accounts.addOrUpdateAccount({ ...profile(), vipToken: undefined });
    await accounts.waitForProfile(accounts.activeAccount!);
    expect(accounts.activeAccount?.vipTiers?.listenVip).toMatchObject({ active: true, endTime: end });
    expect(accounts.activeAccount?.vipTiers?.conceptVip?.active).toBe(false);
    expect(kugouApi.refreshToken).not.toHaveBeenCalled();
    await vip.claim();
    expect(getActiveKugouSessionSnapshot()).toMatchObject({ userid: '101', token: 'updated', vipToken: '' });
    const next = await boot();
    await next.accounts.refreshAccountProfile();
    expect(kugouApi.refreshToken).toHaveBeenCalledTimes(1);
    expect(next.accounts.activeAccount?.tvipEndTime).toBe(end);
    expect(next.accounts.isLoggedIn).toBe(true);
  });

  it('keeps the profile clear during automatic claims and restores the card only when needed', async () => {
    const { accounts, vip, network } = await boot();
    expect(vip.showOnProfile).toBe(true);
    await accounts.addOrUpdateAccount(profile());
    network.setOnline(false);
    expect(vip.showOnProfile).toBe(false);
    network.setOnline(true);
    let finish!: (r: KugouApiResponse) => void;
    vi.mocked(kugouApi.claimDayVip).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const request = vip.claim();
    await vi.advanceTimersByTimeAsync(0);
    expect(vip.result).toBe('pending');
    expect(vip.showOnProfile).toBe(false);
    // A process restarted with an incomplete request needs the retry button.
    const restarted = await boot();
    expect(restarted.vip.showOnProfile).toBe(true);
    finish(ok());
    await request;
    expect(vip.showOnProfile).toBe(false);
    const restored = await boot();
    expect(restored.vip.showOnProfile).toBe(false);
    restored.accounts.markSessionExpired();
    expect(restored.vip.showOnProfile).toBe(true);
    expect(restored.vip.sessionRejected).toBe(true);
  });

  it('keeps account-specific errors visible during a retry and hides them after recovery', async () => {
    const { accounts, vip } = await boot();
    await accounts.addOrUpdateAccount(profile());
    vi.mocked(kugouApi.claimDayVip).mockRejectedValueOnce(error(20028));
    await vip.claim();
    expect(vip.showOnProfile).toBe(true);
    await accounts.addOrUpdateAccount(profile('202'));
    expect(vip.showOnProfile).toBe(false);
    await accounts.switchAccount('101');
    expect(vip.showOnProfile).toBe(true);
    const retry = vip.claim(true);
    expect(vip.busy).toBe(true);
    expect(vip.showOnProfile).toBe(true);
    await retry;
    expect(vip.showOnProfile).toBe(false);
    accounts.storageError = true;
    expect(vip.showOnProfile).toBe(true);
    accounts.storageError = false;
    expect(vip.showOnProfile).toBe(false);
    await accounts.removeAccount('101');
    await accounts.removeAccount('202');
    expect(vip.showOnProfile).toBe(true);
  });

  it('skips guests, background starts and offline opens, then claims once on foreground/reconnect', async () => {
    const { accounts, vip, network } = await boot();
    await vip.claim();
    await accounts.addOrUpdateAccount(profile());
    vi.stubGlobal('document', { hidden: true });
    await vip.claim();
    vi.unstubAllGlobals();
    network.setOnline(false);
    await vip.claim();
    expect(kugouApi.claimDayVip).not.toHaveBeenCalled();
    network.setOnline(true);
    await Promise.all([vip.claim(), vip.claim(), vip.claim(true)]);
    expect(kugouApi.claimDayVip).toHaveBeenCalledExactlyOnceWith('2026-12-18', { userid: '101', token: 'demo-101' });
    expect(vip.received).toBe(true);
    expect(accounts.activeAccount?.isVip).toBe(false);
    expect(getActiveKugouSessionSnapshot().vipToken).toBe('new-vip');
  });

  it('restores login, suppresses same-day submissions across relaunches, rolls over at midnight in China', async () => {
    const { accounts, vip } = await boot();
    await accounts.addOrUpdateAccount(profile());
    await vip.claim();
    const again = await boot();
    expect(again.accounts.isLoggedIn).toBe(true);
    await again.vip.claim();
    await again.vip.claim(true);
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(vipDay()).toBe('2026-12-19');
    await again.vip.claim();
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(2);
    expect(kugouApi.claimDayVip).toHaveBeenLastCalledWith('2026-12-19', expect.objectContaining({ userid: '101' }));
    await again.accounts.removeAccount('101');
    expect((await boot()).accounts.isLoggedIn).toBe(false);
    expect(getActiveKugouSessionSnapshot().token).toBe('');
  });

  it('honours a saved opt-out, allows manual claim, accepts the already-received error and checks real expiry', async () => {
    const first = await boot();
    await first.vip.setEnabled(false);
    await first.accounts.addOrUpdateAccount(profile());
    const { accounts, vip } = await boot();
    expect(vip.enabled).toBe(false);
    expect(vip.showOnProfile).toBe(false);
    await vip.claim();
    expect(kugouApi.claimDayVip).not.toHaveBeenCalled();
    vi.mocked(kugouApi.claimDayVip).mockRejectedValueOnce(error(131001));
    vi.mocked(kugouApi.getBatchUnionVipInfo).mockResolvedValue(ok({
      busi_vip: { '101': [{ product_type: 'tvip', is_vip: 1, vip_end_time: '2026-12-19 23:59:59' }] },
    }));
    await vip.claim(true);
    expect(vip.result).toBe('already');
    expect(vip.showOnProfile).toBe(false);
    expect(accounts.activeAccount?.tvipEndTime).toBe('2026-12-19 23:59:59');
    await vip.setEnabled(true);
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(1);
  });

  it.each([
    [error(20028), 'verify'],
    [error(50001), 'failed'],
    [new Error('timeout'), 'failed'],
    [{ status: 200, body: {} }, 'failed'],
    [error(20018), 'expired'],
  ])('does not report failures as success or loop on resume (%s)', async (response, status) => {
    const { accounts, vip } = await boot();
    await accounts.addOrUpdateAccount(profile());
    vi.mocked(kugouApi.claimDayVip).mockRejectedValueOnce(response);
    await vip.claim();
    expect(vip.result).toBe(status);
    expect(vip.showOnProfile).toBe(true);
    expect(vip.received).toBe(false);
    await vip.claim();
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(1);
    if (status === 'expired') {
      expect(accounts.sessionExpired).toBe(true);
      await accounts.addOrUpdateAccount(profile());
    }
    await vip.claim(true);
    expect(vip.result).toBe('claimed');
  });

  it('does not automatically try an invalid session again on restart', async () => {
    const { accounts, vip } = await boot();
    await accounts.addOrUpdateAccount(profile());
    vi.mocked(kugouApi.claimDayVip).mockRejectedValueOnce(error(20018));
    await vip.claim();
    const next = await boot();
    await next.vip.claim();
    expect(next.vip.sessionRejected).toBe(true);
    expect(next.vip.showOnProfile).toBe(true);
    await next.vip.claim(true);
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(1);
    await next.accounts.addOrUpdateAccount({ ...profile(), addedAt: Date.now() + 1000 });
    await next.vip.claim();
    expect(next.vip.received).toBe(true);
    expect(next.vip.showOnProfile).toBe(false);
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(2);
  });

  it('keeps claim responses separate across account switches', async () => {
    const { accounts, vip } = await boot();
    await accounts.addOrUpdateAccount(profile());
    let complete!: (r: KugouApiResponse) => void;
    const waiting = new Promise<KugouApiResponse>(resolve => { complete = resolve; });
    vi.mocked(kugouApi.claimDayVip).mockReturnValueOnce(waiting);
    const claim = vip.claim();
    await vi.advanceTimersByTimeAsync(0);
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(1);
    await accounts.addOrUpdateAccount(profile('202'));
    await vip.claim();
    complete(error(20018));
    await claim;
    expect(vip.result).toBe('claimed');
    expect(accounts.isLoggedIn).toBe(true);
    expect(getActiveKugouSessionSnapshot().userid).toBe('202');
    expect(kugouApi.claimDayVip).toHaveBeenCalledTimes(2);
  });

  it('renews an expired session once, saves the replacement and uses it for the claim', async () => {
    const { accounts, vip } = await boot();
    vi.mocked(kugouApi.getUserDetail).mockRejectedValueOnce(error(20018));
    vi.mocked(kugouApi.refreshToken).mockResolvedValueOnce(ok({ token: 'renewed', t1: 'next' }));
    await accounts.addOrUpdateAccount(profile());
    await vip.claim();
    expect(kugouApi.claimDayVip).toHaveBeenCalledWith(vipDay(), { userid: '101', token: 'renewed' });
    expect(getActiveKugouSessionSnapshot().vipToken).toBe('new-vip');
    expect((await boot()).accounts.activeAccount).toMatchObject({ token: 'renewed', t1: 'next' });
  });

  it('does not carry the old VIP grant across a login rotation without a replacement grant', async () => {
    const { accounts } = await boot();
    vi.mocked(kugouApi.getUserDetail).mockRejectedValueOnce(error(20018));
    vi.mocked(kugouApi.refreshToken).mockResolvedValueOnce(ok({ token: 'renewed' }));
    await accounts.addOrUpdateAccount(profile());
    await accounts.waitForProfile(accounts.activeAccount!);
    expect(getActiveKugouSessionSnapshot().token).toBe('renewed');
    expect(getActiveKugouSessionSnapshot().vipToken).toBe('');
    expect((await boot()).accounts.activeAccount?.vipToken).toBeUndefined();
  });

  it('asks for reauthentication if a rejected session cannot be renewed', async () => {
    const { accounts, vip } = await boot();
    vi.mocked(kugouApi.getUserDetail).mockRejectedValue(error(20018));
    vi.mocked(kugouApi.refreshToken).mockRejectedValue(error(20018));
    await accounts.addOrUpdateAccount(profile());
    await vip.claim();
    expect(accounts.isLoggedIn).toBe(false);
    expect(kugouApi.claimDayVip).not.toHaveBeenCalled();
  });
});
