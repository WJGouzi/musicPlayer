import pako from 'pako';
import { Buffer } from 'buffer';
import type { LyricLine, LyricWord, ParsedLyrics, Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import { nativeHttpRequest } from '@/native/echoHttp';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { alignLyrics, corroborates, lyricCoverage, matchLyrics, type LyricCandidate } from './lyricMatch';

// Positive LRC offsets advance the lyrics relative to the audio.
function fileOffset(text: string, fallback = 0) {
  const tag = /\[offset:\s*([+-]?\d+)\s*\]/i.exec(text);
  return tag ? Number(tag[1]) : fallback;
}

// Standard KuGou KRC XOR decryption key (16 bytes)
const KRC_XOR_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

/**
 * Decode Base64-encoded encrypted KuGou KRC payload -> UTF-8 KRC text
 */
export function decodeKrcBase64(base64Content: string): string {
  const raw = Buffer.from(base64Content.trim(), 'base64');
  // KRC starts with 4-byte magic header "krc1"
  if (raw.length < 5) return raw.toString('utf8');
  const isMagic = raw[0] === 0x6b && raw[1] === 0x72 && raw[2] === 0x63 && raw[3] === 0x31;
  if (!isMagic) {
    // Already plain text / LRC encoded in base64
    return raw.toString('utf8');
  }
  const decrypted = new Uint8Array(raw.length - 4);
  for (let i = 0; i < decrypted.length; i += 1) {
    decrypted[i] = raw[i + 4] ^ KRC_XOR_KEY[i % KRC_XOR_KEY.length];
  }
  const inflated = pako.inflate(decrypted);
  return Buffer.from(inflated).toString('utf8').replace(/^\uFEFF/, '');
}

interface KrcLanguageTrack {
  type: number; // 0 = romanization/transliteration, 1 = translation
  lyricContent: string[][];
}

function parseKrcLanguageHeader(krcText: string): { translations: string[]; romanizations: string[] } {
  const m = /\[language:([A-Za-z0-9+/=]+)\]/i.exec(krcText);
  if (!m) return { translations: [], romanizations: [] };
  try {
    const jsonStr = Buffer.from(m[1], 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr) as { content?: KrcLanguageTrack[] };
    const tracks = Array.isArray(parsed?.content) ? parsed.content : [];
    const translations: string[] = [];
    const romanizations: string[] = [];
    for (const track of tracks) {
      if (!Array.isArray(track?.lyricContent)) continue;
      if (track.type === 1) {
        for (const row of track.lyricContent) {
          translations.push(Array.isArray(row) ? row.join('').trim() : String(row || '').trim());
        }
      } else if (track.type === 0) {
        for (const row of track.lyricContent) {
          romanizations.push(Array.isArray(row) ? row.join(' ').trim() : String(row || '').trim());
        }
      }
    }
    return { translations, romanizations };
  } catch {
    return { translations: [], romanizations: [] };
  }
}

/**
 * Parse decoded KRC text into word-by-word LyricLine[] with translations
 */
export function parseKrcText(krcText: string): ParsedLyrics {
  const cleaned = String(krcText || '').replace(/^\uFEFF/, '');
  const { translations, romanizations } = parseKrcLanguageHeader(cleaned);
  const rawLines = cleaned.split(/\r?\n/);
  const offset = fileOffset(cleaned);

  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;

  const lines: LyricLine[] = [];
  let lyricIdx = 0;

  for (const raw of rawLines) {
    const m = lineRe.exec(raw.trim());
    if (!m) continue;
    const lineStart = Number(m[1]) - offset;
    const lineDur = Number(m[2]);
    const body = m[3] || '';

    const words: LyricWord[] = [];
    let fullText = '';
    wordRe.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(body)) !== null) {
      const wOffset = Number(wm[1]);
      const wDur = Number(wm[2]);
      const wText = wm[3] || '';
      if (wText.length > 0) {
        words.push({
          startMs: Math.max(0, lineStart + wOffset),
          durationMs: Math.max(40, wDur),
          text: wText,
        });
        fullText += wText;
      }
    }

    const trimmedText = (fullText || body.replace(/<[^>]+>/g, '')).trim();
    const translation = translations[lyricIdx] || undefined;
    const romanization = romanizations[lyricIdx] || undefined;
    lyricIdx += 1;

    if (!trimmedText) continue;
    lines.push({
      startMs: Math.max(0, lineStart),
      endMs: Math.max(200, lineStart + lineDur),
      text: trimmedText,
      translation: translation && translation !== '//' ? translation : undefined,
      romanization: romanization && romanization !== '//' ? romanization : undefined,
      words: words.length > 0 ? words : undefined,
    });
  }

  lines.sort((a, b) => a.startMs - b.startMs);
  return {
    lines,
    hasWordTiming: lines.some((l) => Boolean(l.words && l.words.length > 0)),
    hasTranslation: lines.some((l) => Boolean(l.translation)),
    hasRomanization: lines.some((l) => Boolean(l.romanization)),
    source: 'kugou-krc',
  };
}

/**
 * Parse standard LRC (supporting optional interleaved bilingual translation and romanization/transliteration tracks)
 */
export function parseLrcText(
  lrcText: string,
  translationLrc?: string,
  source: ParsedLyrics['source'] = 'kugou-lrc',
  romanizationLrc?: string,
): ParsedLyrics {
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const entries = new Map<number, string[]>();
  const romaMap = new Map<number, string>();
  const baseOffset = fileOffset(lrcText);

  const parseTimestampedMap = (text: string, onEntry: (startMs: number, content: string) => void) => {
    const offset = fileOffset(text, baseOffset);
    for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const matches = [...raw.matchAll(timeRe)];
      if (!matches.length) continue;
      const content = raw.replace(timeRe, '').trim();
      if (!content || content === '//') continue;
      for (const m of matches) {
        const min = Number(m[1]) || 0;
        const sec = Number(m[2]) || 0;
        const ms = Number(String(m[3] || '0').padEnd(3, '0').slice(0, 3)) || 0;
        const startMs = min * 60000 + sec * 1000 + ms - offset;
        onEntry(startMs, content);
      }
    }
  };

  parseTimestampedMap(lrcText, (startMs, content) => {
    const bucket = entries.get(startMs) ?? [];
    if (!bucket.includes(content)) bucket.push(content);
    entries.set(startMs, bucket);
  });
  const sortedTimes = Array.from(entries.keys()).sort((a, b) => a - b);
  // Translation tracks sometimes differ by a few milliseconds. Never promote
  // an orphaned translation into a separate original lyric.
  const originalTime = (time: number) => {
    if (entries.has(time)) return time;
    let nearest: number | undefined;
    let distance = 151;
    for (const start of sortedTimes) {
      if (start > time + 150) break;
      if (Math.abs(start - time) < distance) {
        distance = Math.abs(start - time);
        nearest = start;
      }
    }
    return nearest;
  };
  if (translationLrc) {
    parseTimestampedMap(translationLrc, (startMs, content) => {
      const original = originalTime(startMs);
      if (original === undefined) return;
      const bucket = entries.get(original)!;
      if (!bucket.includes(content)) bucket.push(content);
    });
  }
  if (romanizationLrc) {
    parseTimestampedMap(romanizationLrc, (startMs, content) => {
      const original = originalTime(startMs);
      if (original !== undefined && !romaMap.has(original)) romaMap.set(original, content);
    });
  }

  const lines: LyricLine[] = sortedTimes.map((startMs, idx) => {
    const texts = entries.get(startMs)!;
    const nextStart = sortedTimes[idx + 1] ?? startMs + 4000;
    const roma = romaMap.get(startMs);
    return {
      startMs: Math.max(0, startMs),
      endMs: Math.max(300, startMs + 300, nextStart),
      text: texts[0],
      translation: texts.length > 1 ? texts[1] : undefined,
      romanization: roma && roma !== texts[0] ? roma : undefined,
    };
  });

  return {
    lines,
    hasWordTiming: false,
    hasTranslation: lines.some((l) => Boolean(l.translation)),
    hasRomanization: lines.some((l) => Boolean(l.romanization)),
    source,
  };
}

async function neteaseJson(path: string) {
  const res = await nativeHttpRequest({
    method: 'GET', url: 'https://music.163.com/api/' + path,
    headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' },
    readTimeoutMs: 4000, callTimeoutMs: 5500,
  });
  if (res.status !== 200) return null;
  return JSON.parse(res.body);
}

async function neteaseTrack(id: string): Promise<ParsedLyrics | null> {
  if (!/^[1-9]\d*$/.test(id)) return null;
  const data = await neteaseJson('song/lyric?id=' + id + '&lv=1&tv=1&rv=1');
  const orig = String(data?.lrc?.lyric || '').trim();
  return orig ? parseLrcText(orig, data.tlyric?.lyric, 'netease', data.romalrc?.lyric) : null;
}

async function neteaseMatches(song: Song): Promise<LyricCandidate[]> {
  const kw = encodeURIComponent((song.title + ' ' + song.artist).trim());
  const result = await neteaseJson('search/get/web?s=' + kw + '&type=1&offset=0&limit=30');
  const rows = result?.result?.songs;
  if (!Array.isArray(rows)) return [];
  return matchLyrics(song, rows.map(row => ({
    id: String(row.id || ''), title: row.name || '', album: row.album?.name || row.al?.name,
    artists: (row.artists || row.ar || []).map((a: { name: string }) => a.name || ''),
    durationMs: Number(row.duration || row.dt || 0),
  })));
}

async function kugouMatches(song: Song) {
  const keyword = (song.artist + ' - ' + song.title).trim();
  const res = await kugouApi.searchLyric(keyword, song.hash, Math.round(song.duration * 1000),
    song.sourcePluginId ? undefined : song.mixSongId);
  const rows = res?.body?.candidates;
  if (!Array.isArray(rows)) return [];
  const candidates = rows.filter(row => row.id && row.accesskey).map(row => {
    const duration = Number(row.duration || row.timelength || 0);
    return {
      id: String(row.id), accessKey: String(row.accesskey), title: row.song || row.songname || '',
      artists: [row.singer || row.singername || ''], hash: row.hash, album: row.album,
      durationMs: duration < 10000 ? duration * 1000 : duration,
    };
  });
  return matchLyrics(song, candidates);
}

async function kugouTrack(candidate: LyricCandidate) {
  const dl = await kugouApi.downloadLyric(candidate.id, candidate.accessKey!, 'krc');
  if (!dl?.body?.content) return null;
  const text = decodeKrcBase64(dl.body.content);
  return /\[\d+,\d+\]/.test(text) ? parseKrcText(text) : parseLrcText(text);
}

async function lrclibTrack(song: Song) {
  const url = 'https://lrclib.net/api/get?track_name=' + encodeURIComponent(song.title)
    + '&artist_name=' + encodeURIComponent(song.artist)
    + (song.duration > 0 ? '&duration=' + Math.round(song.duration) : '');
  const res = await nativeHttpRequest({
    method: 'GET', url, headers: { 'User-Agent': 'EchoMusicMobile/1.0' },
    readTimeoutMs: 4000, callTimeoutMs: 5500,
  });
  if (res.status !== 200) return null;
  const data = JSON.parse(res.body);
  if (!data?.syncedLyrics || !matchLyrics(song, [{
    id: String(data.id || ''), title: data.trackName || data.name || '',
    artists: [data.artistName || ''], durationMs: Number(data.duration) * 1000,
  }]).length) return null;
  return parseLrcText(data.syncedLyrics, undefined, 'lrclib');
}

// Stop as soon as the matching recording has a usable full timeline. Only
// investigate other providers for missing, suspect or manually rejected lyrics.
async function* lyricCandidates(song: Song, directId: string) {
  if (directId) yield neteaseTrack(directId).catch(() => null);
  const kg = await kugouMatches(song).catch(() => []);
  for (const row of kg.slice(0, 3)) yield kugouTrack(row).catch(() => null);
  const ne = await neteaseMatches(song).catch(() => []);
  for (const row of ne.filter(t => t.id !== directId).slice(0, 2)) {
    yield neteaseTrack(row.id).catch(() => null);
  }
  yield lrclibTrack(song).catch(() => null);
}

const lyricsCache = new Map<string, ParsedLyrics>();
export function clearLyricsCache(): void {
  lyricsCache.clear();
}

function sameLines(a: ParsedLyrics, b: ParsedLyrics) {
  return a.lines.length === b.lines.length && a.lines.every((l, i) =>
    l.startMs === b.lines[i].startMs && l.text === b.lines[i].text) && a.hasWordTiming === b.hasWordTiming;
}

export async function fetchLyricsForSong(song: Song, options: {
  neteaseId?: string; alternate?: boolean;
} = {}): Promise<ParsedLyrics> {
  const directId = options.neteaseId || /^ncm_(\d+)$/.exec(song.id)?.[1] || '';
  const cacheKey = JSON.stringify([song.sourcePluginId, directId, song.id, song.hash?.toLowerCase(),
    song.artist, song.title, song.album, song.duration]);
  const cached = lyricsCache.get(cacheKey);
  if (cached && !options.alternate) return pluginRuntime.applyLyricFilters(cached, song);
  let best = cached;
  let coverage = cached ? lyricCoverage(cached, song.duration) : 0;
  for await (const result of lyricCandidates(song, directId)) {
    if (!result || (cached && sameLines(cached, result))) continue;
    const score = lyricCoverage(result, song.duration);
    if (score <= 0 || (score < 1 && score <= coverage)) continue;
    best = result;
    coverage = score;
    if (score === 1) break;
  }
  if (!best) return { lines: [], hasWordTiming: false, hasTranslation: false, source: 'none' };
  if (coverage === 1) {
    lyricsCache.set(cacheKey, best);
    if (lyricsCache.size > 100) lyricsCache.delete(lyricsCache.keys().next().value!);
  }
  return pluginRuntime.applyLyricFilters(best, song);
}

// Called only after active playback, never for prefetch, fast skips or posters.
export async function autoAlignPlaybackLyrics(
  song: Song, main: ParsedLyrics, directId: string, valid: () => boolean,
): Promise<ParsedLyrics> {
  if (!valid() || main.lines.length < 5 || !song.duration) return main;
  const isKg = main.source.startsWith('kugou');
  let reference: ParsedLyrics | null = null;
  let trusted = false;
  if (!isKg) {
    const match = (await kugouMatches(song).catch(() => []))[0];
    if (!valid() || !match) return main;
    reference = await kugouTrack(match).catch(() => null);
    trusted = Boolean(reference?.hasWordTiming && !main.hasWordTiming &&
      Math.abs(match.durationMs - song.duration * 1000) < 1000);
  } else {
    const id = directId || (await neteaseMatches(song).catch(() => []))[0]?.id;
    if (!valid() || !id) return main;
    reference = await neteaseTrack(id).catch(() => null);
    trusted = Boolean(directId);
  }
  if (!reference || !valid() || lyricCoverage(reference, song.duration) < 1) return main;
  const other = await pluginRuntime.applyLyricFilters(reference, song);
  if (!valid()) return main;
  const aligned = alignLyrics(main, other, song.duration, true);
  if (trusted || aligned === main) return aligned;
  const filled = alignLyrics(main, other, song.duration, false);
  if (main.source === 'lrclib' || aligned.lines[0].startMs === main.lines[0].startMs &&
      aligned.lines.at(-1)?.startMs === main.lines.at(-1)?.startMs) return filled;
  const third = await lrclibTrack(song).catch(() => null);
  return third && valid() && corroborates(main, other, third, song.duration) ? aligned : filled;
}
