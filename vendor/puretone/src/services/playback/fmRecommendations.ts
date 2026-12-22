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
  if (!text || /^(?:未知歌曲|unknown(?: track)?)$/i.test(text)) return '';
  const bare = text.replace(/[【([][^】)\]]*[】)\]]/gu, ' ').trim();
  // A trailing 《...》 often names a series, while a leading one names the song.
  const work = bare.match(/^(?:翻唱|改编|二创|cover)?\s*《([^》]+)》/u)?.[1] || bare;
  return work
    .replace(/^([\p{L}\p{N}]{6,})\s*(?:《|[丨|／/]|[-–—]\s*[\p{Script=Han}\p{Script=Katakana}]).*$/u, '$1')
    .replace(/(?:[丨|/·—–-]|\s)*(?:合唱|对唱|弹唱|吉他弹唱|吉他|翻弹|治愈|粤语|国语|日语|英文|英语|清唱|重制|重录|重新编曲|全新编曲|超燃|完整版|纯享|慢摇|加长|加快|降调|升调|变速|戏腔|深情|抒情|无损|原版伴奏|电音|车载|加速|慢放|降速|伴奏|钢琴|弦乐|小提琴|萨克斯|古筝|音乐盒|现场|片段|翻奏|乐器|鼓点|男女合唱|女版|男版|抖音热播)(?:版(?:本)?|ver\.?)?$/iu, (tail, offset) =>
      offset > 0 && (/^[丨|/·—–\s-]/u.test(tail) || /版(?:本)?$|ver\.?$/iu.test(tail)) ? '' : tail)
    .replace(/(?:剧情版|原声版|完整版|演奏版|日文版|中文版|中文填词|主题曲版|纯享版).*$/u, '')
    .replace(/^(?:(?:翻唱|翻自|二创|改编|纯音乐|钢琴版|cover(?: of)?|dj版?)\s*[-:：·\s]+)+/iu, '')
    .replace(/(?:\s*[-–—/:·|]+\s*|\s+)(?:cover\b|remix\b|live\b|dj\b|acoustic\b|sped up|slowed|feat\.?).*$/iu, '')
    .replace(/(?:翻唱|翻自|改编自|原唱|二创|混音版|现场版|伴奏版?|纯音乐版?|钢琴版|抖音版|加速版|降速版|慢速版|女声版|男声版|dj版|remix版).*$/iu, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

// Preserve aliases supplied by the catalogue and explicit translations. Never use a
// soundtrack/series credit or an arbitrary parenthetical remark as an alias.
export function fmWorkKeys(song: Pick<Song, 'title' | 'originalTitle'>): string[] {
  const keys = new Set([fmWorkKey(song.title)]);
  if (song.originalTitle) keys.add(fmWorkKey(song.originalTitle));
  const title = String(song.title || '').normalize('NFKC');
  const original = title.match(/(?:原曲|改编自|翻自|翻唱自|原名|又名)\s*[:：]?\s*《([^》]+)》/u);
  if (original) keys.add(fmWorkKey(original[1]));
  const translation = title.match(/^(.+?)\s*[(]([^()]+)[)]$/u);
  if (translation && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(translation[1]) &&
      /^\p{Script=Han}{4,}$/u.test(translation[2]) && !/版$|插曲|主题曲/u.test(translation[2])) {
    keys.add(fmWorkKey(translation[2]));
  }
  keys.delete('');
  return [...keys];
}

export function filterFmVersions(songs: Song[], blocked: Song[]): Song[] {
  const seen = new Set(blocked.flatMap(fmWorkKeys));
  return songs.filter(song => {
    const keys = fmWorkKeys(song);
    if (keys.some(key => seen.has(key))) return false;
    keys.forEach(key => seen.add(key));
    return true;
  });
}

// Track recommendations separately from play counts. Even a skipped entry
// should not come back in a new FM session under another provider or singer.
export class FmRecommendationHistory {
  readonly recordings = new Set<string>();
  readonly works = new Set<string>();

  restore(recordings: string[], works: string[]) {
    this.recordings.clear();
    this.works.clear();
    for (const key of recordings) {
      if (typeof key !== 'string' || !key) continue;
      this.recordings.add(key);
      // Older versions only persisted hash/id/mix and meta:artist:title.
      if (!works.length && key.startsWith('meta:')) {
        const title = fmWorkKey(key.slice(key.lastIndexOf(':') + 1));
        if (title) this.works.add(title);
      }
    }
    for (const key of works) if (typeof key === 'string' && key) this.works.add(key);
    this.trim();
  }

  has(song: Song) {
    return fmWorkKeys(song).some(key => this.works.has(key)) ||
      getFmSongKeys(song).some(key => this.recordings.has(key) ||
        (key.startsWith('hash:') && this.recordings.has(key.slice(5))));
  }

  remember(song: Song) {
    for (const key of getFmSongKeys(song)) this.recordings.add(key);
    for (const key of fmWorkKeys(song)) this.works.add(key);
    this.trim();
  }

  private trim() {
    // A recording can take seven slots. Keep the work window independent
    // so extra quality hashes never displace titles from this history.
    while (this.recordings.size > 2400) this.recordings.delete(this.recordings.values().next().value!);
    while (this.works.size > 3000) this.works.delete(this.works.values().next().value!);
  }
}
