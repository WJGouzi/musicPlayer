import type { Song } from '@/types/music';

// Keep version information such as Live, acoustic and remix. A title on its own
// isn't enough to identify a recording across two catalogues.
function textKey(value: string) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/\.(flac|mp3|wav|ogg|m4a)$/i, '').replace(/[^\p{L}\p{N}]/gu, '');
}

function recording(song: Song) {
  const artist = String(song.artist || '').split(/[、/&,，;；]/).map(textKey).filter(Boolean).sort().join('/');
  const title = textKey(song.originalTitle || song.title);
  return artist && title && artist !== '未知歌手' ? artist + ':' + title : '';
}

export function sameRecording(a: Song, b: Song) {
  if (a.id && a.id === b.id) return true;
  if (a.hash && b.hash && a.hash.toLowerCase() === b.hash.toLowerCase()) return true;
  const tag = recording(a);
  return Boolean(tag && tag === recording(b) && (!a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 4));
}

export function mergeFavorites(device: Song[], remote: Song[]) {
  if (!remote.length) return device;
  const ids = new Set<string>();
  const groups = new Map<string, Song[]>();
  const add = (s: Song) => {
    if (s.id) ids.add(s.id);
    const key = recording(s);
    if (!key) return;
    const entries = groups.get(key) || [];
    entries.push(s);
    groups.set(key, entries);
  };
  device.forEach(add);
  const merged = device.slice();
  for (const song of remote) {
    if (ids.has(song.id) || groups.get(recording(song))?.some(old => sameRecording(old, song))) continue;
    add(song);
    merged.push(song);
  }
  return merged;
}
