import type { Song } from '@/types/music';
import { normalizeTrackText } from './trackUtils';

// A recording can have different IDs/hashes across providers and quality tiers.
export function getFmSongKeys(song: Song): string[] {
  const keys = new Set<string>();
  for (const hash of [song.hash, song.hash320, song.hashFlac, song.hashHigh]) {
    const value = String(hash || '').trim().toLowerCase();
    if (value) keys.add(`hash:${value}`);
  }
  if (Number(song.mixSongId) > 0) keys.add(`mix:${song.mixSongId}`);
  if (song.id) keys.add(`id:${String(song.id).trim().toLowerCase()}`);
  const title = normalizeTrackText(song.title);
  const artist = normalizeTrackText(song.artist);
  if (title && artist) keys.add(`meta:${artist}:${title}`);
  return [...keys];
}

export function filterFreshFmSongs(
  songs: Song[],
  blocked: Song[] = [],
  history: ReadonlySet<string> = new Set(),
): Song[] {
  const used = new Set(history);
  for (const song of blocked) getFmSongKeys(song).forEach(key => used.add(key));
  return songs.filter(song => {
    const keys = getFmSongKeys(song);
    // Unprefixed hashes were persisted by the previous recommendation filter.
    const duplicate = keys.some(key => used.has(key) || (key.startsWith('hash:') && used.has(key.slice(5))));
    // Remember aliases even for rejected duplicates, so later copies cannot leak through.
    keys.forEach(key => used.add(key));
    return keys.length > 0 && !duplicate;
  });
}

// FM only. Keep recording identity (hearts, dislikes and library entries) separate
// from work identity so a cover cannot remove a user's original from Favorites.
export function fmWorkKey(title: string): string {
  const text = String(title || '').normalize('NFKC').toLowerCase().replace(/<[^>]+>/g, '').trim();
  const bare = text.replace(/[【([][^】)\]]*[】)\]]/gu, ' ').trim();
  // A trailing 《...》 often names a series, while a leading one names the song.
  const work = bare.match(/^(?:翻唱|改编|二创|cover)?\s*《([^》]+)》/u)?.[1] || bare;
  return work
    .replace(/^([\p{L}\p{N}]{6,})\s*(?:《|[丨|／/]|[-–—]\s*[\p{Script=Han}\p{Script=Katakana}]).*$/u, '$1')
    .replace(/(?:剧情版|原声版|完整版|演奏版|日文版|中文版|中文填词|主题曲版|纯享版).*$/u, '')
    .replace(/^(?:(?:翻唱|翻自|二创|改编|纯音乐|钢琴版|cover(?: of)?|dj版?)\s*[-:：·\s]+)+/iu, '')
    .replace(/(?:\s*[-–—/:·|]+\s*|\s+)(?:cover\b|remix\b|live\b|dj\b|acoustic\b|sped up|slowed|feat\.?).*$/iu, '')
    .replace(/(?:翻唱|翻自|改编自|原唱|二创|混音版|现场版|伴奏版?|纯音乐版?|钢琴版|抖音版|加速版|降速版|慢速版|女声版|男声版|dj版|remix版).*$/iu, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function filterFmVersions(songs: Song[], blocked: Song[]): Song[] {
  const seen = new Set(blocked.map(song => fmWorkKey(song.title)));
  return songs.filter(song => {
    const work = fmWorkKey(song.title);
    if (!work) return true;
    if (seen.has(work)) return false;
    seen.add(work);
    return true;
  });
}
