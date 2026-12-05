import 'audius_catalog.dart';
import 'preferences.dart';
import 'song_pool.dart';
import 'track.dart';

class DiscoveryPager {
  DiscoveryPager(this.catalog, this.preferences, {required this.personalized})
    : _pages = [
        if ((personalized
                ? preferredAudiusGenres(preferences.likedTracks).firstOrNull
                : null)
            case final String genre)
          _PageCursor(offset: 20, genre: genre),
        _PageCursor(offset: 30),
        _PageCursor(offset: 0, recent: true),
      ];

  final AudiusCatalog catalog;
  final AppPreferences preferences;
  final bool personalized;
  final List<_PageCursor> _pages;

  Future<List<Track>> next(Set<String> seen) async {
    // Filtered or duplicate pages can happen at changing chart positions.
    for (var attempt = 0; attempt < 5; attempt++) {
      final cursor = _pages.firstOrNull;
      if (cursor == null) return const [];
      final page = await catalog.continuationPage(
        cursor.offset,
        genre: cursor.genre,
        recent: cursor.recent,
      );
      final previousCount = cursor.ids.length;
      cursor.ids.addAll(page.ids);
      if (page.ids.length < page.limit || previousCount == cursor.ids.length) {
        _pages.removeAt(0);
      }
      cursor.offset += page.limit;
      final excluded = {...seen, ...preferences.dislikedKeys};
      final chart = multilingualChart(page.tracks, disliked: excluded);
      if (chart.isEmpty) continue;
      return personalized
          ? rankRecommendations(
              chart,
              liked: preferences.likedTracks,
              disliked: excluded,
            ).tracks
          : chart;
    }
    if (_pages.isEmpty) return const [];
    throw const CatalogException('暂未找到新的歌曲，请重试');
  }
}

class _PageCursor {
  _PageCursor({required this.offset, this.genre, this.recent = false});

  int offset;
  final String? genre;
  final bool recent;
  final ids = <Object?>{};
}
