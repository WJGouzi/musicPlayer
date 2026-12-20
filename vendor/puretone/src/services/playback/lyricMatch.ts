import type { ParsedLyrics, Song } from '@/types/music';
import { isLyricText } from '@/utils/lyricClock';

export interface LyricCandidate {
  id: string;
  title: string;
  artists: string[];
  durationMs: number;
  hash?: string;
  album?: string;
  accessKey?: string;
}

const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const versions = /伴奏|纯音乐|翻唱|现场|演唱会|加速|慢速|慢版|降调|升调|片段|铃声|串烧|remix|live|acoustic|instrumental|karaoke|cover|dj/i;
function titleKey(s: string) {
  // Ignore descriptive credits but retain the version. Never fold similar Chinese characters.
  return key(s.normalize('NFKC').replace(/[（(【\[][^）)】\]]*[）)】\]]/g, part =>
    versions.test(part) ? part : ''));
}
function artistKeys(names: string[]) {
  return names.flatMap(name => name.split(/[/、&，,;；]|\bfeat\.?\s/iu)).map(key).filter(Boolean);
}

export function matchLyrics(song: Song, candidates: LyricCandidate[]) {
  const titles = [titleKey(song.title)];
  if (song.originalTitle && !versions.test(song.title)) titles.push(titleKey(song.originalTitle));
  const artists = new Set(artistKeys([song.artist, ...(song.artists?.map(a => a.name) || [])]));
  const hashes = [song.hash, song.hash320, song.hashFlac, song.hashHigh].map(h => h?.toLowerCase()).filter(Boolean);
  const expected = song.duration * 1000;
  const ranked: { item: LyricCandidate; score: number }[] = [];
  for (const item of candidates) {
    if (!item.id) continue;
    const sameHash = Boolean(item.hash && hashes.includes(item.hash.toLowerCase()));
    const delta = item.durationMs && expected ? Math.abs(item.durationMs - expected) : undefined;
    if (delta !== undefined && delta > Math.max(3000, expected * 0.025)) continue;
    const names = artistKeys(item.artists);
    const title = titleKey(item.title);
    const titleMatch = titles.includes(title);
    const artistMatch = names.some(name => artists.has(name));
    if (!sameHash && (!titleMatch || !artistMatch)) continue;
    if (sameHash && ((title && !titleMatch) || (names.length && artists.size && !artistMatch))) continue;
    const score = (sameHash ? 100 : 0) + (title === titles[0] ? 12 : 0)
      + (item.album && key(song.album) === key(item.album) ? 5 : 0)
      + (delta === undefined ? 0 : 10 - delta / 1000);
    ranked.push({ item, score });
  }
  return ranked.sort((a, b) => b.score - a.score).map(r => r.item);
}

// A short final line can be a long instrumental outro. Keep such a result as
// a fallback, but check for a fuller timeline before accepting it.
export function lyricCoverage(parsed: ParsedLyrics, durationSec: number) {
  const lines = parsed.lines.filter(l => isLyricText(l.text));
  if (!lines.length) return 0;
  const last = lines[lines.length - 1].startMs;
  if (durationSec <= 0) return lines.length >= 4 ? 1 : 0.3;
  const duration = durationSec * 1000;
  if (last > duration + Math.max(3000, duration * 0.025)) return 0;
  const extent = Math.min(1, last / (duration * 0.68));
  const density = Math.min(1, lines.length / Math.max(3, Math.min(10, Math.ceil(durationSec / 30))));
  return Math.min(extent, density);
}

type Anchor = { t: number; shift: number };
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function anchorPairs(main: ParsedLyrics, other: ParsedLyrics) {
  const index = (lrc: ParsedLyrics) => {
    const times = new Map<string, number>();
    for (const line of lrc.lines) {
      const text = key(line.text);
      if (text.length < 4 || /^(作词|作曲|编曲|制作人|发行|演唱|监制|混音|录音|词曲|出品)/.test(text)) continue;
      // Repeated choruses are ambiguous anchors.
      times.set(text, times.has(text) ? -1 : line.startMs);
    }
    return times;
  };
  const pairs: Anchor[] = [];
  const reference = index(other);
  for (const [text, t] of index(main)) {
    const target = reference.get(text);
    if (t >= 0 && target != null && target >= 0 && Math.abs(target - t) <= 6000) {
      pairs.push({ t, shift: target - t });
    }
  }
  return pairs;
}

function fitTimeline(pairs: Anchor[], duration: number) {
  if (pairs.length < 5 || pairs[pairs.length - 1].t - pairs[0].t < Math.min(45000, duration * .4)) return;
  const slopes: number[] = [];
  // Limit the pair count for lengthy recordings.
  const stride = Math.max(1, Math.floor(pairs.length / 50));
  for (let i = 0; i < pairs.length; i += stride) {
    for (let j = i + stride; j < pairs.length; j += stride) {
      const span = pairs[j].t - pairs[i].t;
      if (span >= 20000) slopes.push((pairs[j].shift - pairs[i].shift) / span);
    }
  }
  if (!slopes.length) return;
  const drift = median(slopes);
  if (Math.abs(drift) > .02) return;
  const offset = median(pairs.map(p => p.shift - p.t * drift));
  const shift = (time: number) => offset + time * drift;
  if (Math.max(Math.abs(offset), Math.abs(shift(duration))) > 5000) return;
  const good = pairs.filter(p => Math.abs(p.shift - shift(p.t)) <= 220);
  if (good.length < Math.max(5, pairs.length * .8)) return;
  return { shift, good };
}

// Preserve manual offsets separately. Apply the same fitted clock to each
// timestamp and karaoke syllable, never spread a song across the whole file.
export function alignLyrics(main: ParsedLyrics, reference: ParsedLyrics, durationSec: number, trusted: boolean) {
  const duration = durationSec * 1000;
  if (!duration || main.source === reference.source) return main;
  const fit = fitTimeline(anchorPairs(main, reference), duration);
  if (!fit) return main;
  const { shift, good } = fit;
  const skew = Math.max(Math.abs(shift(0)), Math.abs(shift(duration)));
  const correct = trusted && skew >= 300;
  const time = (ms: number) => correct ? Math.max(0, Math.round(ms + shift(ms))) : ms;
  const lines = main.lines.map(l => ({
    ...l, startMs: time(l.startMs), endMs: time(l.endMs),
    words: l.words?.map(w => ({ ...w, startMs: time(w.startMs),
      durationMs: Math.max(1, time(w.startMs + w.durationMs) - time(w.startMs)) })),
  }));
  let filled = false;
  // Only fill a bounded hole surrounded by confirmed identical lines.
  for (let i = 1; i < good.length; i++) {
    const a = good[i - 1], b = good[i];
    if (b.t - a.t < 9000 || main.lines.some(l => l.startMs > a.t && l.startMs < b.t)) continue;
    const from = a.t + a.shift, to = b.t + b.shift;
    const middle = reference.lines.filter(l => l.startMs > from + 600 && l.startMs < to - 600 && isLyricText(l.text));
    if (!middle.length) continue;
    const mapTime = (ms: number) => Math.round(time(a.t) + (ms - from) * (time(b.t) - time(a.t)) / (to - from));
    const prev = lines.find(l => l.startMs === time(a.t));
    if (prev && prev.words?.some(w => w.startMs + w.durationMs > mapTime(middle[0].startMs))) continue;
    if (prev) prev.endMs = Math.min(prev.endMs, mapTime(middle[0].startMs));
    for (const l of middle) {
      lines.push({ ...l, startMs: mapTime(l.startMs), endMs: Math.min(time(b.t), mapTime(l.endMs)), words: undefined });
    }
    filled = true;
  }
  if (!filled && !correct) return main;
  lines.sort((a,b) => a.startMs - b.startMs);
  return { ...main, lines, hasTranslation: lines.some(l => l.translation), hasRomanization: lines.some(l => l.romanization) };
}

// If two different catalogues disagree, require a third, independent timeline
// to agree with the proposed correction before moving the current lyrics.
export function corroborates(main: ParsedLyrics, reference: ParsedLyrics, third: ParsedLyrics, durationSec: number) {
  if (new Set([main.source.split('-')[0], reference.source.split('-')[0], third.source.split('-')[0]]).size < 3) return false;
  const fit = fitTimeline(anchorPairs(reference, third), durationSec * 1000);
  return !!fit && Math.abs(fit.shift(0)) < 220 && Math.abs(fit.shift(durationSec * 1000)) < 220;
}
