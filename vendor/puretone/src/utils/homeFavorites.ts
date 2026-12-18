/** Three tracks per column, plus up to four forward swipes from the initial column. */
export const FAVORITES_PER_PAGE = 3;
const MAX_PAGES = 5;

export function favoritePages<T>(songs: readonly T[]): T[][] {
  const pages: T[][] = [];
  for (let offset = 0; offset < songs.length && pages.length < MAX_PAGES; offset += FAVORITES_PER_PAGE) {
    pages.push(songs.slice(offset, offset + FAVORITES_PER_PAGE));
  }
  return pages;
}

/** An intentional forward swipe past the last preview opens the full playlist. */
export function favoritesSwipe(page: number, count: number, dx: number, dy: number): number | 'more' {
  if (!count || Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.3) return page;
  if (dx > 0) return Math.max(0, page - 1);
  return page + 1 < count ? page + 1 : 'more';
}
