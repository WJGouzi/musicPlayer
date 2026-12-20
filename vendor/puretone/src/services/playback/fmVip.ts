import { getActivePinia } from 'pinia';
import { useAccountsStore } from '@/stores/accounts';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import type { Song, AudioQuality } from '@/types/music';
import { neteaseAccount, NETEASE_ID } from './neteaseUsage';
import { confirmVipPlay, hasListeningMembership, sameFmRecording } from './vipUsage';
import { buildAudioCacheKey, classifyAudioSourceBucket, qualitiesUpTo, resolvePlayableStream, type ResolvedStream } from './urlResolver';

interface Candidate {
  stream: ResolvedStream;
  provider: string;
  verified: boolean;
}
interface Comparison {
  owner: string;
  preferred: AudioQuality;
  started: number;
  candidates: Candidate[];
  result: Promise<void>;
}
const comparisons = new WeakMap<ResolvedStream, Comparison>();
// A rapid series of skips can invalidate multiple prefetch windows while
// their HTTP calls are still pending. Don't queue more work behind them.
const inFlight = new Set<Comparison>();
const MAX_COMPARISONS = 4;
const MAX_AGE_MS = 8000;
const providers: Record<string, string> = {
  official: 'kugou', netease: NETEASE_ID, qqmusic: 'melune-qq-music', qishui: 'melune-qishui-music',
};

function identities() {
  const account = getActivePinia() ? useAccountsStore() : null;
  const kg = account?.isLoggedIn && hasListeningMembership(account.activeAccount) ? account.activeUserId : '';
  const ne = neteaseAccount.value?.session || '';
  return { kg, ne, owner: [account?.activeUserId || '', kg, account?.activeAccount?.tvipEndTime || '', ne].join(':') };
}

// Selection is synchronous. Re-rank already prepared streams if the user
// reorders providers, without altering the active player or its VIP proof.
export function fmStreamChoice(base: ResolvedStream, priority: readonly string[] = []) {
  const entry = comparisons.get(base);
  if (!entry || entry.owner !== identities().owner) return base;
  const order = (provider: string) => {
    const i = priority.indexOf(provider);
    return i === -1 ? priority.length : i;
  };
  let best = entry.candidates[0];
  for (const option of entry.candidates.slice(1)) {
    const quality = option.stream.quality;
    if (quality !== best.stream.quality) {
      if (qualitiesUpTo(quality).includes(best.stream.quality)) best = option;
    } else if (option.verified !== best.verified ? option.verified : order(option.provider) < order(best.provider)) {
      best = option;
    }
  }
  return best.stream;
}

function eligible(stream: ResolvedStream, floor: AudioQuality, preferred: AudioQuality) {
  return stream.url && classifyAudioSourceBucket(stream.sourceTag, stream.isUnblocked) !== 'trial' &&
    qualitiesUpTo(preferred).includes(stream.quality) && qualitiesUpTo(stream.quality).includes(floor);
}

async function verify(song: Song, stream: ResolvedStream) {
  const check = stream.vipCheck;
  if (!check || check.quality !== stream.quality) return false;
  const { kg, ne } = identities();
  if (check.version === 'netease') return check.session === ne && !!(await pluginRuntime.confirmNetease(check));
  return check.userid === kg && confirmVipPlay(song, check);
}

async function compare(song: Song, base: ResolvedStream, kg: string, ne: string, entry: Comparison) {
  const { preferred, candidates } = entry;
  const active = () => comparisons.get(base) === entry && entry.owner === identities().owner &&
    Date.now() - entry.started < MAX_AGE_MS;
  const add = async (track: Song, stream: ResolvedStream, provider: string) => {
    if (!active() || !eligible(stream, base.quality, preferred)) return;
    const check = stream.vipCheck;
    if (check?.version === 'netease' && check.session !== ne) return;
    if (check && check.version !== 'netease' && check.userid !== kg) return;
    if (track !== song && check && check.version !== 'netease') {
      const { id, hash, title, artist, duration, albumId, mixSongId } = track;
      stream = { ...stream, vipCheck: { ...check, recording: { id, hash, title, artist, duration, albumId, mixSongId } } };
    }
    // A full higher-quality stream is useful even before VIP status is known.
    const candidate = { stream, provider, verified: false };
    candidates.push(candidate);
    candidate.verified = await verify(track, stream).catch(() => false);
    return candidate.verified && stream.quality === preferred;
  };
  async function kugouVersion() {
    const tracks = song.hash && !song.sourcePluginId ? [song] :
      (await kugouApi.searchSongs(song.title + ' ' + song.artist, 1, 8)).songs.filter(row => row.hash && sameFmRecording(song, row));
    const tried = new Set<string>();
    for (const track of tracks) {
      const key = track.hash.toLowerCase();
      if (tried.has(key)) continue;
      if (tried.size === 2 || !active()) break;
      tried.add(key);
      const stream = await resolvePlayableStream(track, preferred, { officialOnly: true }).catch(() => null);
      if (stream && await add(track, stream, 'kugou')) break;
    }
  }
  async function neteaseVersion() {
    const stream = await pluginRuntime.resolveFallbackAudio(song, preferred, {
      onlyPluginId: NETEASE_ID, fmFloor: base.quality,
    });
    if (!stream) return;
    await add(song, { ...stream, isUnblocked: true,
      cacheKey: buildAudioCacheKey(song, stream.quality, stream.sourceTag, true) }, NETEASE_ID);
  }
  const origin = candidates[0];
  await Promise.allSettled([
    verify(song, base).then(ok => { origin.verified = ok; }),
    origin.provider !== 'kugou' && kugouVersion(),
    ne && (origin.provider !== NETEASE_ID || base.quality !== preferred) && neteaseVersion(),
  ]);
}

// Only prefetch workers wait for comparisons. A slow provider can finish
// later and improve a future selection, never replace audio already playing.
export async function preferFmVip(song: Song, base: ResolvedStream, budgetMs = 1350, preferred = base.quality,
  priority: readonly string[] = []): Promise<ResolvedStream> {
  const kind = classifyAudioSourceBucket(base.sourceTag, base.isUnblocked);
  if (base.pinned || song.localFilePath || song.isCloudTrack || !base.url ||
      ['trial', 'cloud', 'local'].includes(kind) || (typeof navigator !== 'undefined' && navigator.onLine === false)) return base;
  const { kg, ne, owner } = identities();
  if (!kg && !ne) return base;
  if (kind === 'official' && !ne) return base;
  let entry = comparisons.get(base);
  if (!entry || entry.owner !== owner || entry.preferred !== preferred ||
      (entry.candidates.length === 1 && Date.now() - entry.started > 15_000)) {
    for (const job of inFlight) {
      if (Date.now() - job.started >= MAX_AGE_MS || job.owner !== owner) inFlight.delete(job);
    }
    if (inFlight.size >= MAX_COMPARISONS) return base;
    const candidates = [{ stream: base, provider: providers[kind] || kind, verified: false }];
    entry = { owner, preferred, started: Date.now(), candidates, result: Promise.resolve() };
    comparisons.set(base, entry);
    const task = entry;
    inFlight.add(task);
    task.result = compare(song, base, kg, ne, task).finally(() => inFlight.delete(task));
  }
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    if (budgetMs > 0) await Promise.race([
      entry.result,
      new Promise<void>(resolve => { deadline = setTimeout(resolve, budgetMs); }),
    ]);
    return fmStreamChoice(base, priority);
  } finally {
    clearTimeout(deadline);
  }
}
