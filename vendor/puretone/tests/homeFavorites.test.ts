import { describe, expect, it } from 'vitest';
import { favoritePages, favoritesSwipe } from '@/utils/homeFavorites';

describe('home favorites preview', () => {
  it('keeps the playlist order and caps the preview at five columns of three', () => {
    const all = Array.from({ length: 23 }, (_, index) => index + 1);
    const groups = favoritePages(all);
    expect(groups).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12], [13, 14, 15]]);
    expect(all).toHaveLength(23);
  });

  it('does not add blank columns to a short or empty collection', () => {
    expect(favoritePages([])).toEqual([]);
    expect(favoritePages([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(favoritePages([1, 2, 3, 4])).toEqual([[1, 2, 3], [4]]);
    expect(favoritesSwipe(0, 0, -120, 0)).toBe(0);
    expect(favoritesSwipe(0, 1, -120, 0)).toBe('more');
    expect(favoritesSwipe(1, 2, -120, 0)).toBe('more');
  });

  it('advances one page per swipe and opens the full playlist only on the next forward swipe', () => {
    const count = favoritePages(Array.from({ length: 35 })).length;
    for (let page = 0; page < 4; page++) expect(favoritesSwipe(page, count, -380, 5)).toBe(page + 1);
    expect(favoritesSwipe(4, count, -110, 10)).toBe('more');
    expect(favoritesSwipe(4, count, 90, -3)).toBe(3);
    expect(favoritesSwipe(3, count, -80, 2)).toBe(4);
    expect(favoritesSwipe(0, count, 120, 10)).toBe(0);
  });

  it('ignores short, diagonal and vertical gestures at either end', () => {
    for (const page of [0, 4]) {
      expect(favoritesSwipe(page, 5, -20, 0)).toBe(page);
      expect(favoritesSwipe(page, 5, -55, 50)).toBe(page);
      expect(favoritesSwipe(page, 5, -100, -280)).toBe(page);
    }
  });
});
