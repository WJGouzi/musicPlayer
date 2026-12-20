import { kugouApi } from '@/services/kugou/kugouEngine';

export function isFutureDate(dateStr?: string): boolean {
  if (!dateStr) return false;
  // The concept service returns Beijing wall time without a time-zone suffix.
  const normalized = String(dateStr).trim().replace(/\//g, '-').replace(' ', 'T');
  const ts = Date.parse(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(normalized) ? normalized + '+08:00' : normalized);
  return ts > Date.now();
}

/** Only report the active concept/listening entitlement, never an unrelated membership. */
export async function fetchVipExpiryText(auth: { token: string; userid: string }): Promise<string> {
  const res = await kugouApi.getBatchUnionVipInfo(auth.userid, auth);
  const list = res?.body?.data?.busi_vip?.[auth.userid];
  if (!Array.isArray(list)) return '';
  const active = list.filter(item => Number(item?.is_vip) === 1 && isFutureDate(item.vip_end_time));
  const tier = active.find(item => item.product_type === 'tvip') ?? active.find(item => item.busi_type === 'concept');
  return tier?.vip_end_time || '';
}

export function requiresVerification(res: any): boolean {
  const body = res?.body ?? res?.response?.data;
  return Number(body?.error_code ?? body?.errcode) === 20028 ||
    Boolean(res?.headers?.['ssa-code'] || res?.headers?.['SSA-CODE'] || body?.ssaCode || body?.ssa_code ||
      body?.data?.event_id || body?.event_id);
}
