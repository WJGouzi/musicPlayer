import type { Song } from '@/types/music';

export type DesktopTableSortColumn = 'default' | 'title' | 'artist' | 'album' | 'duration';
export type DesktopTableSortDir = 'asc' | 'desc';

export interface DesktopTableSortPref {
  column: DesktopTableSortColumn;
  dir: DesktopTableSortDir;
}

const SORT_STORAGE_PREFIX = 'melune.desktop.tableSort.v1:';

export function readTableSortPref(persistKey: string): DesktopTableSortPref {
  const clean = String(persistKey || '').trim();
  if (!clean || typeof localStorage === 'undefined') {
    return { column: 'default', dir: 'asc' };
  }
  try {
    const raw = localStorage.getItem(`${SORT_STORAGE_PREFIX}${clean}`);
    if (!raw) return { column: 'default', dir: 'asc' };
    const parsed = JSON.parse(raw) as Partial<DesktopTableSortPref>;
    const validCols: DesktopTableSortColumn[] = ['default', 'title', 'artist', 'album', 'duration'];
    const col = validCols.includes(parsed.column as DesktopTableSortColumn)
      ? (parsed.column as DesktopTableSortColumn)
      : 'default';
    const dir: DesktopTableSortDir = parsed.dir === 'desc' ? 'desc' : 'asc';
    return { column: col, dir };
  } catch {
    return { column: 'default', dir: 'asc' };
  }
}

export function writeTableSortPref(
  persistKey: string,
  column: DesktopTableSortColumn,
  dir: DesktopTableSortDir,
): void {
  const clean = String(persistKey || '').trim();
  if (!clean || typeof localStorage === 'undefined') return;
  try {
    if (column === 'default') {
      localStorage.removeItem(`${SORT_STORAGE_PREFIX}${clean}`);
    } else {
      localStorage.setItem(`${SORT_STORAGE_PREFIX}${clean}`, JSON.stringify({ column, dir }));
    }
  } catch {
    // ignore storage quota errors
  }
}

export interface PlaylistDuplicateGroup {
  key: string;
  keep: Song;
  duplicates: Song[];
}

export interface PlaylistDuplicateReport {
  groups: PlaylistDuplicateGroup[];
  duplicateSongs: Song[];
}

function normalizeTrackMeta(raw?: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim();
}

function songQualityScore(song: Song): number {
  let score = 0;
  if (song.hashHigh) score += 4;
  if (song.hashFlac) score += 3;
  if (song.hash320) score += 2;
  if (song.album) score += 1;
  if (!song.isGray) score += 2;
  return score;
}

/**
 * Finds duplicate songs within a playlist by exact audio hash OR normalized `title::artist`.
 * For each duplicate group, retains the highest-quality (or earliest) copy and flags redundant copies.
 */
export function findPlaylistDuplicates(songs: readonly Song[]): PlaylistDuplicateReport {
  const hashMap = new Map<string, Song[]>();
  const metaMap = new Map<string, Song[]>();
  const buckets: Array<{ key: string; items: Song[] }> = [];

  for (const s of songs) {
    const h = String(s.hash || '').trim().toLowerCase();
    const t = normalizeTrackMeta(s.title);
    const a = normalizeTrackMeta(s.artist);
    const metaKey = t ? `meta:${t}::${a}` : '';

    let targetList: Song[] | undefined;
    if (h && hashMap.has(h)) {
      targetList = hashMap.get(h);
    } else if (metaKey && metaMap.has(metaKey)) {
      targetList = metaMap.get(metaKey);
    }

    if (targetList) {
      targetList.push(s);
      if (h && !hashMap.has(h)) hashMap.set(h, targetList);
      if (metaKey && !metaMap.has(metaKey)) metaMap.set(metaKey, targetList);
    } else {
      const items = [s];
      buckets.push({ key: h || metaKey || s.id, items });
      if (h) hashMap.set(h, items);
      if (metaKey) metaMap.set(metaKey, items);
    }
  }

  const groups: PlaylistDuplicateGroup[] = [];
  const duplicateSongs: Song[] = [];

  for (const b of buckets) {
    if (b.items.length < 2) continue;
    let keepIdx = 0;
    let bestScore = songQualityScore(b.items[0]);
    for (let i = 1; i < b.items.length; i += 1) {
      const sc = songQualityScore(b.items[i]);
      if (sc > bestScore) {
        bestScore = sc;
        keepIdx = i;
      }
    }
    const keep = b.items[keepIdx];
    const duplicates = b.items.filter((_, idx) => idx !== keepIdx);
    groups.push({ key: b.key, keep, duplicates });
    duplicateSongs.push(...duplicates);
  }

  return { groups, duplicateSongs };
}
