import { echoPlayer } from '@/native/echoPlayer';
import { nativeHttpRequest } from '@/native/echoHttp';
import type { ResolvedStream } from './urlResolver';

// Check the URL we will actually play, including provider headers. A positive
// verdict for another URL, quality or account is insufficient.
const readable = new Map<string, number>();
const checking = new Map<string, Promise<boolean>>();
const keyOf = (stream: ResolvedStream, intro = true) =>
  JSON.stringify([stream.url, stream.headers, stream.quality, stream.cacheKey, intro]);

export function hasReadableStream(stream?: ResolvedStream | null) {
  return !!stream && (readable.get(keyOf(stream)) ?? 0) > Date.now();
}

export function invalidateStreamProbe(stream?: ResolvedStream | null) {
  if (!stream) return;
  readable.delete(keyOf(stream));
  readable.delete(keyOf(stream, false));
}

async function checkBytes(stream: ResolvedStream): Promise<boolean> {
  const response = await nativeHttpRequest({
    method: 'GET', url: stream.url, headers: { ...stream.headers, Range: 'bytes=0-511' },
    audioProbe: true, responseType: 'base64', connectTimeoutMs: 2000, readTimeoutMs: 2500, callTimeoutMs: 3500,
  });
  // A transient provider error should not poison the library verdict.
  if (response.status === 408 || response.status === 429 || response.status >= 500) throw new Error('暂时无法读取音频');
  if (![200, 206].includes(response.status) || !response.body) return false;
  const type = response.headers['content-type']?.toLowerCase() || '';
  if (/text\/|html|json|xml/.test(type)) return false;
  const head = atob(response.body);
  if (head.length < 4 || /^\s*[<{\[]/.test(head)) return false;
  // Some CDNs send a plain-text error with a 200 status and an audio MIME type.
  return /^(ID3|fLaC|OggS|RIFF|ADIF|FORM|wvpk|MAC )/.test(head) || /[^\x09-\x0d\x20-\x7e]/.test(head);
}

// List browsing can still use a cheap header check. It cannot satisfy a
// playback admission request, even if it resolved the exact same URL.
export function probeIntro(stream: ResolvedStream, refresh = false) {
  return probeStream(stream, refresh, true);
}

async function check(stream: ResolvedStream, intro: boolean) {
  if (intro) {
    const { url, quality, cacheKey, headers } = stream;
    const result = await echoPlayer.verifyAudioIntro?.({ url, quality, cacheKey, headers });
    if (typeof result === 'boolean') return result;
  }
  if (stream.cacheKey && stream.url.startsWith('https://melune.local.cache/')) return true;
  return checkBytes(stream);
}

export function probeStream(stream: ResolvedStream, refresh = false, intro = false): Promise<boolean> {
  if (!stream.url || /试听/.test(stream.sourceTag)) return Promise.resolve(false);
  if (!/^https?:\/\//i.test(stream.url)) return Promise.resolve(false);
  const key = keyOf(stream, intro);
  if (!refresh && (hasReadableStream(stream) || (readable.get(key) ?? 0) > Date.now())) return Promise.resolve(true);
  const pending = checking.get(key);
  if (pending) return pending;
  readable.delete(key);
  const task = check(stream, intro).then(ok => {
    if (ok) {
      // Keep the same decoded intro for the resolver's five-minute URL
      // lifetime. Changed URLs, credentials or explicit refreshes always recheck.
      readable.set(key, Date.now() + (intro ? 300_000 : 120_000));
      if (readable.size > 160) readable.delete(readable.keys().next().value!);
    }
    return ok;
  }).finally(() => checking.delete(key));
  checking.set(key, task);
  return task;
}
