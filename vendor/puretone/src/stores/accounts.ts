import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { AccountProfile, VipTierStatus } from '@/types/music';
export type { AccountProfile, VipTierStatus };
import { echoSystem } from '@/native/echoSystem';
import {
  fixCoverUrl,
  isKugouAuthExpiredResponse,
  kugouApi,
  setActiveKugouAuth,
  setKugouAuthExpiredHandler,
  setKugouRenewalHandler,
  setKugouVerificationHandler,
  type KugouApiResponse,
  type VerificationChallenge,
} from '@/services/kugou/kugouEngine';
import { fetchVipExpiryText, isFutureDate } from '@/services/kugou/accountProfileHelpers';

const STORAGE_KEY = 'accounts.v1';

interface PersistedAccounts {
  accounts: AccountProfile[];
  activeUserId: string;
}

function parseVipTiers(vipData: Record<string, any> | null, fallbackListenExpiry: string) {
  const busiList: any[] = Array.isArray(vipData?.busi_vip) ? vipData!.busi_vip : [];

  const findTier = (pred: (item: any) => boolean): VipTierStatus => {
    const matched = busiList.find(pred);
    if (!matched) return { active: false };
    const end = String(matched.vip_end_time || matched.end_time || '').trim();
    const active = Number(matched.is_vip) === 1 && (!end || isFutureDate(end));
    return { active, endTime: active ? end || undefined : undefined };
  };

  // KuGou Concept Edition populates su_vip_end_time even for non-SVIP accounts,
  // so strictly trust busi_vip.is_vip === 1 for legacy fields and focus UI on Concept + Listen VIP.
  const svip = findTier((b) => /svip|super/i.test(String(b?.product_type || b?.busi_type || '')));
  const luxuryVip = findTier((b) => /^vip$/i.test(String(b?.product_type || '')) || /luxury|music/i.test(String(b?.busi_type || '')));

  let conceptVip = findTier((b) => b?.product_type !== 'tvip' && /concept|youth/i.test(String(b?.busi_type || b?.product_type || '')));
  if (!conceptVip.active && vipData?.m_end_time) {
    const end = String(vipData.m_end_time).trim();
    if (isFutureDate(end)) conceptVip = { active: true, endTime: end };
  }

  let listenVip = findTier((b) => /tvip|roam|listen|changting/i.test(String(b?.product_type || b?.busi_type || '')));
  const listenFallback = [fallbackListenExpiry, vipData?.tvip_end_time, vipData?.roam_end_time]
    .map(value => String(value || '').trim()).find(isFutureDate);
  if ((!listenVip.active || !listenVip.endTime) && listenFallback) {
    listenVip = { active: true, endTime: listenFallback };
  }

  return { svip, luxuryVip, conceptVip, listenVip };
}

export const useAccountsStore = defineStore('accounts', () => {
  const accounts = ref<AccountProfile[]>([]);
  const activeUserId = ref<string>('');
  const refreshing = ref(false);
  const storageError = ref(false);
  const sessionExpired = ref(false);
  const sessionExpiredReason = ref('');

  const pendingChallenge = ref<VerificationChallenge | null>(null);
  let challengeResolver: ((ok: boolean) => void) | null = null;

  const activeAccount = computed<AccountProfile | null>(
    () => accounts.value.find((a) => a.userid === activeUserId.value) || accounts.value[0] || null,
  );
  const isLoggedIn = computed(() => Boolean(activeAccount.value?.token) && !sessionExpired.value);

  function markSessionExpired(reason?: string) {
    if (!activeAccount.value?.token) return;
    sessionExpired.value = true;
    sessionExpiredReason.value = String(reason || '').trim() || '登录状态已过期，请重新登录';
  }

  function clearSessionExpired() {
    sessionExpired.value = false;
    sessionExpiredReason.value = '';
  }

  function syncActiveAuth() {
    const acc = activeAccount.value;
    setActiveKugouAuth(
      acc
        ? {
            token: acc.token,
            userid: acc.userid,
            t1: acc.t1,
            vipType: acc.vipType || 0,
            vipToken: acc.vipToken,
          }
        : null,
    );
  }

  async function persist() {
    try {
      if (accounts.value.length === 0) await echoSystem.kvDelete(STORAGE_KEY);
      else await echoSystem.kvSetJson(STORAGE_KEY, {
        accounts: accounts.value,
        activeUserId: activeUserId.value,
      });
      storageError.value = false;
    } catch {
      storageError.value = true;
    }
  }

  async function hydrate(options: { deferNetworkRefresh?: boolean } = {}) {
    const saved = await echoSystem.kvGetJson<PersistedAccounts>(STORAGE_KEY, {
      accounts: [],
      activeUserId: '',
    });
    accounts.value = Array.isArray(saved.accounts) ? saved.accounts : [];
    activeUserId.value = saved.activeUserId || accounts.value[0]?.userid || '';
    syncActiveAuth();

    // Silent risk-control: KuGou occasionally returns a security-verification challenge
    // (e.g. errCode 20028). Instead of interrupting playback with the verification modal,
    // auto-reject the challenge so only that request fails while everything else keeps working.
    setKugouVerificationHandler(() => Promise.resolve(false));
    setKugouRenewalHandler(async (userid, token) => {
      const target = activeAccount.value;
      if (!target || target.userid !== userid || target.token !== token) return false;
      await waitForProfile(target);
      if (target !== activeAccount.value) return false;
      if (target.token !== token) return true;
      const renewed = await renewSession(target);
      if (target !== activeAccount.value) return false;
      syncActiveAuth();
      await persist();
      return renewed;
    });
    setKugouAuthExpiredHandler((reason) => {
      markSessionExpired(reason);
    });

    if (activeAccount.value && !options.deferNetworkRefresh) {
      void refreshAccountProfile(activeAccount.value.userid);
    }
  }

  function resolveVerification(passed: boolean) {
    const fn = challengeResolver;
    challengeResolver = null;
    pendingChallenge.value = null;
    fn?.(passed);
  }

  async function addOrUpdateAccount(profile: AccountProfile) {
    const idx = accounts.value.findIndex((a) => a.userid === profile.userid);
    if (idx >= 0) {
      accounts.value[idx] = { ...accounts.value[idx], ...profile, lastUsedAt: Date.now() };
    } else {
      accounts.value.unshift({ ...profile, addedAt: Date.now(), lastUsedAt: Date.now() });
    }
    activeUserId.value = profile.userid;
    clearSessionExpired();
    syncActiveAuth();
    void refreshAccountProfile(profile.userid);
    await persist();
  }

  async function switchAccount(userid: string) {
    const target = accounts.value.find((a) => a.userid === userid);
    if (!target) return;
    target.lastUsedAt = Date.now();
    activeUserId.value = target.userid;
    clearSessionExpired();
    syncActiveAuth();
    void refreshAccountProfile(userid);
    await persist();
  }

  async function removeAccount(userid: string) {
    accounts.value = accounts.value.filter((a) => a.userid !== userid);
    if (activeUserId.value === userid) {
      activeUserId.value = accounts.value[0]?.userid || '';
      clearSessionExpired();
    }
    syncActiveAuth();
    await persist();
  }

  async function updateVipExpiry(userid: string, expiryText: string) {
    const acc = accounts.value.find((a) => a.userid === userid);
    if (!acc || !expiryText) return;
    acc.tvipEndTime = expiryText;
    acc.vipEndTime = expiryText;
    acc.isVip = true;
    if (acc.vipTiers) {
      acc.vipTiers.listenVip = { active: true, endTime: expiryText };
    }
    await persist();
  }

  // Share refreshes across startup, foreground, login and profile views. A fresh
  // login replaces the profile object, so an older response cannot update it.
  const refreshingProfiles = new Map<AccountProfile, Promise<void>>();

  async function refreshAccountProfile(userid?: string, afterClaim = false): Promise<void> {
    const target = accounts.value.find(a => a.userid === (userid || activeUserId.value));
    if (!target?.token) return;
    const pending = refreshingProfiles.get(target);
    if (pending) {
      if (!afterClaim) return pending;
      await pending;
      if (target !== activeAccount.value) return;
    }
    const task = loadProfile(target, afterClaim).finally(() => {
      refreshingProfiles.delete(target);
      refreshing.value = refreshingProfiles.size > 0;
    });
    refreshingProfiles.set(target, task);
    return task;
  }

  async function waitForProfile(target: AccountProfile) {
    await refreshingProfiles.get(target);
  }

  const rotations = new WeakMap<AccountProfile, Promise<boolean>>();
  function renewSession(target: AccountProfile): Promise<boolean> {
    const pending = rotations.get(target);
    if (pending) return pending;
    const next = rotateLogin(target).finally(() => rotations.delete(target));
    rotations.set(target, next);
    return next;
  }

  async function rotateLogin(target: AccountProfile): Promise<boolean> {
    try {
      const res = await kugouApi.refreshToken({ token: target.token, userid: target.userid, t1: target.t1 });
      const data = res?.body?.data ?? res?.body;
      if (res?.status !== 200 || !data || Number(res.body.status) !== 1 ||
          Number(res.body.error_code || res.body.errcode || 0) !== 0 ||
          (data.userid && String(data.userid) !== target.userid)) return false;
      // A renewed login and a playback grant are separate. Do not reuse
      // the previous grant after the account session has rotated.
      const nextToken = String(data.token || '').trim();
      const grant = data.vip_token ?? res.body.vip_token;
      if (grant !== undefined || (nextToken && nextToken !== target.token)) {
        target.vipToken = String(grant || '').trim() || undefined;
      }
      if (data.t1) target.t1 = String(data.t1);
      if (data.vip_type !== undefined) target.vipType = Number(data.vip_type);
      if (nextToken) target.token = nextToken;
      return Boolean(nextToken);
    } catch {
      return false;
    }
  }

  async function loadProfile(target: AccountProfile, afterClaim: boolean) {
    refreshing.value = true;
    const stillSaved = () => accounts.value.includes(target);
    const fetchDetails = () => {
      const auth = { token: target.token, userid: target.userid };
      // KuGou also rejects promises with a structured auth error.
      const asResponse = (err: unknown) => isKugouAuthExpiredResponse(err as KugouApiResponse) ? err as KugouApiResponse : null;
      return Promise.all([
        kugouApi.getUserDetail(auth).catch(asResponse),
        kugouApi.getUserVipDetail(auth).catch(asResponse),
        fetchVipExpiryText(auth).catch(() => ''),
      ]);
    };

    let [detailRes, vipRes, expiry] = await fetchDetails();
    if (!stillSaved()) return;
    const expired = () => isKugouAuthExpiredResponse(detailRes) || isKugouAuthExpiredResponse(vipRes);
    const needsRenewal = expired();
    if (needsRenewal) {
      const renewed = await renewSession(target);
      if (!stillSaved()) return;
      if (renewed) [detailRes, vipRes, expiry] = await fetchDetails();
      if (!stillSaved()) return;
      if (!renewed || expired()) {
        if (target === activeAccount.value) markSessionExpired();
        return;
      }
    }

    const data = detailRes?.body?.data;
    if (data && typeof data === 'object') {
      if (target === activeAccount.value) clearSessionExpired();
      if (data.nickname) target.nickname = String(data.nickname);
      if (data.pic) target.avatar = fixCoverUrl(String(data.pic), 240);
      if (data.vip_type !== undefined) target.vipType = Number(data.vip_type);
      if (data.p_grade !== undefined) target.pGrade = Number(data.p_grade);
      if (data.friends !== undefined) target.friends = Number(data.friends);
      if (data.follows !== undefined) target.follows = Number(data.follows);
      if (data.fans !== undefined) target.fans = Number(data.fans);
      if (data.n_visitors !== undefined || data.visitors !== undefined) {
        target.visitors = Number(data.n_visitors ?? data.visitors ?? 0);
      }
      if (data.gender !== undefined) target.gender = Number(data.gender);
      if (data.province) target.province = String(data.province);
      if (data.city) target.city = String(data.city);
      if (data.rtime) target.registerTime = Number(data.rtime);
      if (data.duration !== undefined) target.listenDurationMin = Number(data.duration);
    }

    const vipData = vipRes?.body?.data;
    if ((vipData && typeof vipData === 'object') || expiry) {
      const tiers = parseVipTiers(vipData, expiry);
      target.vipTiers = tiers;
      target.tvipEndTime = expiry || tiers.listenVip.endTime || tiers.conceptVip.endTime;
      target.vipEndTime = target.tvipEndTime || tiers.luxuryVip.endTime || tiers.svip.endTime;
      target.isVip = Boolean(target.tvipEndTime || Object.values(tiers).some(tier => tier.active));
    }
    // A valid concept TVIP can play through v5 with the ordinary login. Its
    // empty vip_token is not an expired session. Refresh once after a claim.
    const listening = target.vipTiers?.listenVip;
    const hasTvip = listening?.active && (!listening.endTime || isFutureDate(listening.endTime));
    if (!needsRenewal && (afterClaim || (!target.vipToken && !hasTvip))) await renewSession(target);
    if (!stillSaved()) return;
    if (target === activeAccount.value) syncActiveAuth();
    await persist();
  }

  return {
    accounts,
    activeUserId,
    activeAccount,
    isLoggedIn,
    sessionExpired,
    sessionExpiredReason,
    refreshing,
    storageError,
    pendingChallenge,
    markSessionExpired,
    clearSessionExpired,
    hydrate,
    resolveVerification,
    addOrUpdateAccount,
    switchAccount,
    removeAccount,
    updateVipExpiry,
    refreshAccountProfile,
    waitForProfile,
  };
});
