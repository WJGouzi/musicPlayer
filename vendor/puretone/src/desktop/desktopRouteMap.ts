import { defineAsyncComponent, type Component } from 'vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';

const DesktopHomeView = defineAsyncComponent(() => import('./views/DesktopHomeView.vue'));
const DesktopLibraryView = defineAsyncComponent(() => import('./views/DesktopLibraryView.vue'));
const DesktopSearchView = defineAsyncComponent(() => import('./views/DesktopSearchView.vue'));
const DesktopFmView = defineAsyncComponent(() => import('./views/DesktopFmView.vue'));
const DesktopRankingsView = defineAsyncComponent(() => import('./views/DesktopRankingsView.vue'));
const DesktopDailyView = defineAsyncComponent(() => import('./views/DesktopDailyView.vue'));
const DesktopNewSongsView = defineAsyncComponent(() => import('./views/DesktopNewSongsView.vue'));
const DesktopRecentView = defineAsyncComponent(() => import('./views/DesktopRecentView.vue'));
const DesktopArtistView = defineAsyncComponent(() => import('./views/DesktopArtistView.vue'));
const DesktopPlaylistView = defineAsyncComponent(() => import('./views/DesktopPlaylistView.vue'));
const DesktopAlbumView = defineAsyncComponent(() => import('./views/DesktopAlbumView.vue'));
const DesktopRankDetailView = defineAsyncComponent(() => import('./views/DesktopRankDetailView.vue'));

export const DESKTOP_ROUTE_VIEW_MAP: Record<string, Component> = {
  home: DesktopHomeView,
  library: DesktopLibraryView,
  search: DesktopSearchView,
  fm: DesktopFmView,
  rankings: DesktopRankingsView,
  daily: DesktopDailyView,
  'new-songs': DesktopNewSongsView,
  recent: DesktopRecentView,
  artist: DesktopArtistView,
  playlist: DesktopPlaylistView,
  album: DesktopAlbumView,
  'rank-detail': DesktopRankDetailView,
};

/**
 * Maps shared Vue Router routes to dedicated native PC desktop views while keeping
 * all existing mobile `src/views/*.vue` components 100% untouched for Android.
 */
export function resolveDesktopRouteComponent(
  route: Pick<RouteLocationNormalizedLoaded, 'name'>,
  fallbackComponent: Component | undefined,
): Component | undefined {
  const key = typeof route?.name === 'string' ? route.name : '';
  if (key && DESKTOP_ROUTE_VIEW_MAP[key]) {
    return DESKTOP_ROUTE_VIEW_MAP[key];
  }
  return fallbackComponent;
}
