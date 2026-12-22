import { describe, expect, it } from 'vitest';
import type { Song } from '@/types/music';
import { FmRecommendationHistory, filterFreshFmSongs, getFmSongKeys } from '@/services/playback/fmRecommendations';

const song = (hash: string, title = hash, artist = 'Singer', mixSongId?: number): Song =>
  ({ id: hash, hash, title, artist, album: '', coverUrl: '', duration: 180, mixSongId });

describe('Personal FM song-level discovery filtering', () => {
  it('keeps a work across source changes after its recording aliases expire and the app restarts', () => {
    const history = new FmRecommendationHistory();
    history.remember(song('first', '红色高跟鞋', '蔡健雅'));
    for (let i = 1; i <= 1000; i++) {
      history.remember({ ...song('track' + i), hash320: 'high' + i, hashFlac: 'flac' + i });
    }
    expect(history.recordings.has('hash:first')).toBe(false);
    const restored = new FmRecommendationHistory();
    restored.restore([...history.recordings], [...history.works]);
    expect(restored.has(song('other', '红色高跟鞋（Live）', '另一歌手'))).toBe(true);
    expect(restored.has(song('fresh', '新歌', '蔡健雅'))).toBe(false);
  });

  it('migrates old artist and title keys and keeps both windows bounded', () => {
    const history = new FmRecommendationHistory();
    history.restore(['legacy', 'meta:白允y:把回忆拼好给你'], []);
    expect(history.has(song('other', '把回忆拼好给你', '苏星婕'))).toBe(true);
    expect(history.has(song('legacy'))).toBe(true);
    for (let i = 0; i < 3010; i++) history.remember(song('track' + i));
    expect(history.works.size).toBe(3000);
    expect(history.recordings.size).toBe(2400);
    expect(history.has(song('track0'))).toBe(false);
  });

  it('excludes liked originals even when another source uses a different hash', () => {
    const liked = song('liked', 'My Song', 'Singer', 12);
    expect(filterFreshFmSongs([
      liked, song('other-source', 'My Song', 'Singer'), song('similar', 'New Song'),
    ], [liked]).map(s => s.hash)).toEqual(['similar']);
  });

  it('deduplicates consecutive copies by metadata, song ID and quality hashes', () => {
    const first = { ...song('a', 'Track'), hashFlac: 'flac-a', mixSongId: 42 };
    expect(filterFreshFmSongs([
      first, song('b', ' Track '), song('c', 'Other title', 'Other artist', 42),
      song('flac-a', 'Changed metadata'), song('d', 'Fresh'),
    ]).map(s => s.hash)).toEqual(['a', 'd']);
  });

  it('blocks recent recommendations across batches and preserves legacy hash history', () => {
    const previous = song('old-source', 'Previous');
    const history = new Set([...getFmSongKeys(previous), 'legacy-hash']);
    expect(filterFreshFmSongs([
      song('new-source', 'Previous'), song('legacy-hash'), song('new', 'New'),
    ], [], history).map(s => s.hash)).toEqual(['new']);
  });

  it('does not collapse different songs by the same artist or different artists with the same title', () => {
    const tracks = [song('a', 'One'), song('b', 'Two'), song('c', 'One', 'Another singer')];
    expect(filterFreshFmSongs(tracks)).toEqual(tracks);
  });

  it('does not identify missing titles and artists as the same song', () => {
    expect(filterFreshFmSongs([song('a', '', ''), song('b', '', '')])).toHaveLength(2);
  });

  it('does not mutate the caller history or blocked queue', () => {
    const history = new Set<string>();
    const queue = [song('queued')];
    filterFreshFmSongs([song('fresh')], queue, history);
    expect(history.size).toBe(0);
    expect(queue).toHaveLength(1);
  });
});
