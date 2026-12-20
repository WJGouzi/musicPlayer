import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { echoSystem } from '@/native/echoSystem';
import { useAccountsStore } from './accounts';
import { useNetworkStore } from './network';
import { isKugouAuthExpiredResponse, kugouApi, type KugouApiResponse } from '@/services/kugou/kugouEngine';
import { requiresVerification } from '@/services/kugou/accountProfileHelpers';

const STORAGE_KEY = 'accounts.dailyVip.v1';
type Result = 'pending' | 'claimed' | 'already' | 'verify' | 'failed' | 'expired';
interface RecordForDay { day: string; result: Result; loginAt?: number }
interface Preferences {
  enabled: boolean;
  records: Record<string, RecordForDay>;
}

// KuGou's receipt date follows the mainland China calendar, even when travelling.
export function vipDay(now = Date.now()) {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

function classify(res: KugouApiResponse | null): Result {
  if (!res) return 'failed';
  if (requiresVerification(res)) return 'verify';
  if (isKugouAuthExpiredResponse(res)) return 'expired';
  const body = res.body;
  const code = Number(body?.error_code ?? body?.errcode ?? 0);
  if (code === 131001) return 'already';
  return res.status === 200 && Number(body?.status) === 1 && code === 0 ? 'claimed' : 'failed';
}

export const useDailyVipStore = defineStore('dailyVip', () => {
  const accounts = useAccountsStore();
  const network = useNetworkStore();
  const enabled = ref(true);
  const records = ref<Preferences['records']>({});
  const day = ref(vipDay());
  const running = ref(new Map<string, 'silent' | 'retry'>());
  const storageError = ref(false);
  const syncRevision = ref(0);
  const user = computed(() => accounts.activeAccount?.userid || '');
  const busy = computed(() => running.value.has(user.value));
  const result = computed(() => {
    const record = records.value[user.value];
    return record?.day === day.value ? record.result : undefined;
  });
  const received = computed(() => result.value === 'claimed' || result.value === 'already');
  // A rejected token can still be present in local storage after restarting the app.
  const sessionRejected = computed(() => accounts.sessionExpired || (
    result.value === 'expired' && records.value[user.value]?.loginAt === accounts.activeAccount?.addedAt
  ));
  const showOnProfile = computed(() => {
    if (!accounts.isLoggedIn || sessionRejected.value || accounts.storageError || storageError.value) return true;
    // Keep the retry button in place while it is busy. A normal background
    // request also writes 'pending', but should never push down the profile.
    if (busy.value) return running.value.get(user.value) === 'retry';
    return result.value === 'verify' || result.value === 'failed' || result.value === 'pending';
  });
  let ready = false;

  async function hydrate() {
    const saved = await echoSystem.kvGetJson<Preferences | null>(STORAGE_KEY, null);
    enabled.value = saved?.enabled !== false;
    records.value = saved?.records || {};
    ready = true;
  }

  async function persist() {
    try {
      await echoSystem.kvSetJson(STORAGE_KEY, { enabled: enabled.value, records: records.value });
      storageError.value = false;
    } catch {
      storageError.value = true;
    }
  }

  async function claim(manual = false) {
    day.value = vipDay();
    const target = accounts.activeAccount;
    const allowed = () => ready && accounts.isLoggedIn && accounts.activeAccount === target &&
      network.isOnline && (manual || (enabled.value && (typeof document === 'undefined' || !document.hidden)));
    if (!target || !allowed() || busy.value) return;
    const uid = target.userid;
    // An invalid session may be retried after a new explicit login only.
    if (sessionRejected.value || (!manual && result.value && result.value !== 'expired')) return;

    running.value.set(uid, manual && showOnProfile.value ? 'retry' : 'silent');
    try {
      await accounts.waitForProfile(target);
      if (!allowed()) return;
      day.value = vipDay();
      if (!received.value) {
        const today = day.value;
        // Persist before sending. Even if the process exits during the request,
        // only an explicit manual retry may send another request for this day.
        records.value[uid] = { day: today, result: 'pending' };
        await persist();
        if (!allowed() || vipDay() !== today) {
          delete records.value[uid];
          await persist();
          return;
        }
        const res = await kugouApi.claimDayVip(today, {
          userid: uid, token: target.token,
        }).catch((err: unknown) => err as KugouApiResponse);
        const status = classify(res);
        records.value[uid] = { day: today, result: status, loginAt: target.addedAt };
        await persist();
        if (accounts.activeAccount !== target) return;
        if (status === 'expired') accounts.markSessionExpired();
        if (status !== 'claimed' && status !== 'already') return;
      }
      // Confirm entitlement from the account service. The receipt itself must
      // never set the VIP badge or extend playback rights locally.
      await accounts.refreshAccountProfile(uid, true);
      if (accounts.activeAccount === target) syncRevision.value++;
    } finally {
      running.value.delete(uid);
    }
  }

  async function setEnabled(value: boolean) {
    enabled.value = value;
    await persist();
    if (value) await claim();
  }

  return { enabled, busy, result, received, sessionRejected, showOnProfile, storageError, syncRevision, hydrate, claim, setEnabled };
});
