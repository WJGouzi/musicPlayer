import type { AccountProfile, AudioQuality, Song } from '@/types/music';
import { isFutureDate, requiresVerification } from '@/services/kugou/accountProfileHelpers';
import { callKugouRoute, type KugouApiResponse } from '@/services/kugou/kugouEngine';

// Ephemeral provenance for an authenticated official URL, never a grant of access.
type Recording = Pick<Song, 'id'|'hash'|'title'|'artist'|'duration'|'albumId'|'mixSongId'>;

export function sameFmRecording(a: Recording, b: Recording) {
  const text = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const artists = (s: string) => s.split(/[/、&,，;；]/).map(text).filter(Boolean).sort().join('/');
  return Boolean(a.title && a.artist && a.duration && b.duration && Math.abs(a.duration - b.duration) <= 3 &&
    text(a.title) === text(b.title) && artists(a.artist) === artists(b.artist));
}

export interface VipStreamCheck {
  // Only carried in memory from the signed v5 tracker response.
  musicPackage?: true;
  recording?: Recording;
  userid: string;
  hash: string;
  quality: AudioQuality;
  version: 5 | 6;
}

export function hasListeningMembership(account?: AccountProfile | null): boolean {
  if (!account?.token) return false;
  const tiers = account.vipTiers;
  return isFutureDate(account.tvipEndTime) || Boolean(tiers && Object.values(tiers).some(
    tier => tier?.active && (!tier.endTime || isFutureDate(tier.endTime)),
  ));
}

function payload(body: Record<string, any>) {
  return (Array.isArray(body.data) ? body.data[0] : body.data) ?? body;
}

function preview(row: Record<string, any>) {
  return [row.is_try_listen, row.is_free_part, row.free_part, row.trans_param?.is_free_part]
    .some(v => Number(v) === 1) || Number(row.priv_status) === 10 || row.info?.tracker_type === 'part';
}

function musicPackageOnly(row: Record<string, any>) {
  const tracker = row.tracker_through;
  return tracker?.musicpack_advance === 1 && tracker.all_quality_free === 0 && tracker.identity_block === 0;
}

export function officialCheck(
  response: KugouApiResponse, hash: string, quality: AudioQuality, version: 5 | 6, url: string,
): VipStreamCheck | undefined {
  const { playbackUserId: userid, body } = response;
  if (!userid || response.status !== 200 || !body || !hash || !url || requiresVerification(response)) return;
  const row = payload(body);
  if (Number(body.status ?? row.status) !== 1 || Number(row.status ?? 1) !== 1 ||
      Number(row._errno || 0) !== 0 || [body, row].some(r =>
    preview(r) || Number(r.error_code || r.errcode || 0) !== 0 || Number(r.is_buy) === 1 ||
    Number(r.is_purchased) === 1 || r.fail_process?.length || Number(r.fail_process) > 0)) return;
  const urls = row.url ?? body.url;
  if (version === 6 && Array.isArray(urls) && urls.length > 1) {
    const index = ['128', '320', 'flac', 'high'].indexOf(quality);
    if (urls[index] !== url) return; // index fallback, not the requested quality
  }
  const returned = String(row.hash || body.hash || '').toLowerCase();
  if (returned && returned !== hash.toLowerCase()) return;
  if (quality === '128') {
    if (version !== 5 || !returned || !musicPackageOnly(row) || Number(row.priv_status) !== 1 ||
        !(Array.isArray(urls) ? urls.includes(url) : urls === url)) return;
    return { userid, hash, quality, version, musicPackage: true };
  }
  return { userid, hash, quality, version };
}

export function isFullPlayback(song: Song, durationMs: number): boolean {
  const expected = song.duration * 1000;
  return expected > 0 && durationMs > 0 && Math.abs(expected - durationMs) <= Math.max(2000, expected * 0.02);
}

// The catalogue flag by itself can mean purchase, free listening or a different tier.
export function restrictedTier(body: Record<string, any>, check: VipStreamCheck): boolean {
  const qualities = body?.quality_vip?.[0]?.qualities;
  if (!Array.isArray(qualities) || Number(body.status ?? 1) !== 1 || Number(body.error_code || body.errcode || 0) !== 0) return false;
  // The summary prefers OGG. v5 can return the MP3 instead. Require the
  // actual file in the guest catalogue, never transfer rights between formats.
  if (check.quality === '128') {
    const resource = payload(body);
    const summary = qualities.find(q => q.quality === '128');
    if (check.version !== 5 || check.musicPackage !== true || !summary?.exists || summary.free_listen ||
        Number(resource._errno || 0) !== 0 || !Array.isArray(resource.relate_goods)) return false;
    const item = resource.relate_goods.find((q: Record<string, any>) =>
      q.quality === '128' && String(q.hash || '').toLowerCase() === check.hash.toLowerCase());
    return !!item && !Number(item.free_listen) && item.status === 0 && item.fail_process === 12 &&
      [8, 10].includes(item.privilege) && item.pay_type === 3;
  }
  const row = qualities.find(q => q.quality === check.quality && String(q.hash).toLowerCase() === check.hash.toLowerCase());
  return Boolean(row?.exists && row.need_vip === true && row.obtainable === false && !row.free_listen &&
    row.require_vip_type === 'concept' && [8, 10].includes(Number(row.privilege)) && Number(row.pay_type) === 3);
}

export function guestRestricted(res: KugouApiResponse, hash: string, requirePackage = false): boolean {
  const body = res?.body;
  if (!body || requiresVerification(res) || res.status !== 200) return false;
  const row = payload(body);
  if ([body, row].some(r => Number(r.error_code || r.errcode || r._errno || 0) !== 0)) return false;
  const status = Number(body.status ?? row.status);
  if (status !== 1 && status !== 2) return false;
  const returned = String(row.hash || body.hash || '').toLowerCase();
  if (returned && returned !== hash.toLowerCase()) return false;
  const process = row.fail_process ?? body.fail_process;
  const trial = preview(row) || preview(body);
  const hasAddress = [body, row, row.info].some(r => r && [
    r.url, r.tracker_url, r.en_tracker_url, r.play_url, r.playUrl, r.backupUrl, r.backup_url, r.backupUrls,
  ].some(value => Array.isArray(value) ? value.some(Boolean) : Boolean(value)));
  if (hasAddress && !trial) return false;
  const vipPrompt = Number(row.buy_vip_code ?? body.buy_vip_code) > 0 ||
    (Array.isArray(process) && process.some(p => ['vip', 'buy_vip'].includes(String(p).toLowerCase())));
  // v5 names the music package and single purchase together. A lone
  // 'buy', a login challenge or a generic refusal is not member evidence.
  const packageDenied = Array.isArray(process) && process.length === 2 &&
    process.includes('pkg') && process.includes('buy') && musicPackageOnly(row);
  if (requirePackage) return status === 2 && !hasAddress && packageDenied;
  // v6 may succeed as a request while only the exact selected tier is denied.
  const tierDenied = status === 1 && !!returned && row.status === 0 && row.fail_process === 12 &&
    row.pay_type === 3 && [8, 10].includes(row.privilege) && row.info?.tracker_status === 2 &&
    row.info?.tracker_type === 'none' && Array.isArray(row.info.tracker_url) && !row.info.tracker_url.length;
  return trial || tierDenied || (status === 2 && (vipPrompt || packageDenied));
}

// Used for preflight and again for the exact media item after playback starts.
// Never use the guest response as a playback URL or mutate the active session.
export async function checkKugouAccess(song: Song, check: VipStreamCheck) {
  if (!song.hash || song.isCloudTrack || song.sourcePluginId || song.localFilePath || !check.hash) return '音源信息不完整';
  const guest = { skipAuth: true, skipVerification: true };
  try {
    const catalog = await callKugouRoute('/privilege/lite', { hash: song.hash, album_id: song.albumId }, guest);
    if (catalog.status !== 200 || requiresVerification(catalog)) return '酷狗目录核验失败';
    if (!restrictedTier(catalog.body, check)) return '未确认此音质需要会员';
    const params = { hash: check.hash, quality: check.quality, album_audio_id: song.mixSongId };
    const result = await (check.version === 6
      ? callKugouRoute('/song/url/new', params, guest)
      : callKugouRoute('/song/url', { ...params, album_id: song.albumId }, guest)
    ).catch((e: unknown) => e as KugouApiResponse);
    if (result?.status !== 200 || requiresVerification(result)) return '游客核验失败';
    return guestRestricted(result, check.hash, check.quality === '128') ? '酷狗 VIP' : '未确认游客受限';
  } catch {
    return '酷狗核验失败';
  }
}

export async function confirmVipPlay(song: Song, check: VipStreamCheck): Promise<boolean> {
  return await checkKugouAccess(song, check) === '酷狗 VIP';
}
