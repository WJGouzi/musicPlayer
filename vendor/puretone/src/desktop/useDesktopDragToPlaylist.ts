import type { PlaylistSummary, Song } from '@/types/music';

export const MELUNE_DRAG_MIME = 'application/x-melune-songs';

/**
 * Pure Shift/Ctrl multi-selection helper for Apple Music style DesktopSongTable.
 */
export function computeDesktopTableSelection(params: {
  orderedIds: readonly string[];
  currentSelected: ReadonlySet<string>;
  lastAnchorId: string;
  clickedId: string;
  shiftKey: boolean;
  metaOrCtrlKey: boolean;
}): { selected: Set<string>; nextAnchorId: string } {
  const { orderedIds, currentSelected, lastAnchorId, clickedId, shiftKey, metaOrCtrlKey } = params;

  if (shiftKey && lastAnchorId) {
    const a = orderedIds.indexOf(lastAnchorId);
    const b = orderedIds.indexOf(clickedId);
    if (a >= 0 && b >= 0) {
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      const next = metaOrCtrlKey ? new Set(currentSelected) : new Set<string>();
      for (let i = start; i <= end; i += 1) {
        next.add(orderedIds[i]);
      }
      return { selected: next, nextAnchorId: lastAnchorId };
    }
  }

  if (metaOrCtrlKey) {
    const next = new Set(currentSelected);
    if (next.has(clickedId)) {
      next.delete(clickedId);
    } else {
      next.add(clickedId);
    }
    return { selected: next, nextAnchorId: clickedId };
  }

  return {
    selected: new Set<string>([clickedId]),
    nextAnchorId: clickedId,
  };
}

/**
 * Check whether a sidebar playlist can accept dropped tracks (user-owned or Favorite playlist).
 */
export function canDropSongsIntoPlaylist(playlist: PlaylistSummary | null | undefined, songs: readonly Song[]): boolean {
  if (!playlist || songs.length === 0) return false;
  if (playlist.isOwner === false) return false;
  return Boolean(playlist.listId || playlist.id || playlist.isFavorite);
}

/**
 * Filter out non-cloud local files that cannot be persisted into KuGou cloud playlists.
 */
export function filterDropSongsForCloudPlaylist(songs: readonly Song[]): Song[] {
  return songs.filter((s) => {
    const hash = String(s.hash || '').trim();
    const id = String(s.id || '').trim();
    return Boolean(hash && !id.startsWith('local_') && !s.resolvedUrl?.startsWith('file://'));
  });
}
