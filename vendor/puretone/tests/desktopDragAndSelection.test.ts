import { describe, expect, it } from 'vitest';
import type { PlaylistSummary, Song } from '@/types/music';
import {
  canDropSongsIntoPlaylist,
  computeDesktopTableSelection,
  filterDropSongsForCloudPlaylist,
} from '@/desktop/useDesktopDragToPlaylist';

const mkSong = (id: string, hash = `h_${id}`, resolvedUrl = ''): Song => ({
  id,
  hash,
  title: `Song ${id}`,
  artist: 'Artist',
  album: 'Album',
  duration: 210,
  coverUrl: '',
  resolvedUrl,
});

describe('Apple Music Desktop SongTable Multi-Select & Drag-to-Playlist', () => {
  it('supports single-click, Ctrl/Cmd toggle, and Shift range selection accurately', () => {
    const ids = ['s0', 's1', 's2', 's3', 's4'];

    // Single click selects s1
    const r1 = computeDesktopTableSelection({
      orderedIds: ids,
      currentSelected: new Set(),
      lastAnchorId: '',
      clickedId: 's1',
      shiftKey: false,
      metaOrCtrlKey: false,
    });
    expect([...r1.selected]).toEqual(['s1']);
    expect(r1.nextAnchorId).toBe('s1');

    // Shift-click s3 selects contiguous range [s1, s2, s3]
    const r2 = computeDesktopTableSelection({
      orderedIds: ids,
      currentSelected: r1.selected,
      lastAnchorId: r1.nextAnchorId,
      clickedId: 's3',
      shiftKey: true,
      metaOrCtrlKey: false,
    });
    expect([...r2.selected]).toEqual(['s1', 's2', 's3']);

    // Ctrl-click s2 unselects s2 while preserving s1 and s3
    const r3 = computeDesktopTableSelection({
      orderedIds: ids,
      currentSelected: r2.selected,
      lastAnchorId: r2.nextAnchorId,
      clickedId: 's2',
      shiftKey: false,
      metaOrCtrlKey: true,
    });
    expect([...r3.selected]).toEqual(['s1', 's3']);
  });

  it('guards drop target permissions and strips offline local files from cloud playlist drops', () => {
    const owned: PlaylistSummary = {
      id: 'pl_owned',
      listId: '2',
      globalCollectionId: 'gc_owned',
      name: '深夜编码',
      coverUrl: '',
      trackCount: 10,
      isOwner: true,
    };
    const collected: PlaylistSummary = {
      id: 'pl_other',
      listId: '99',
      globalCollectionId: 'gc_other',
      name: '他人精选',
      coverUrl: '',
      trackCount: 50,
      isOwner: false,
    };

    const cloudSong = mkSong('1', 'ABCDEF123456');
    const localSong = mkSong('local_99', '', 'file://D:/Music/demo.flac');

    expect(canDropSongsIntoPlaylist(owned, [cloudSong])).toBe(true);
    expect(canDropSongsIntoPlaylist(collected, [cloudSong])).toBe(false);
    expect(canDropSongsIntoPlaylist(owned, [])).toBe(false);

    const filtered = filterDropSongsForCloudPlaylist([cloudSong, localSong]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('1');
  });
});
