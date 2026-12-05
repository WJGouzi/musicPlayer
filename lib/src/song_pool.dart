import 'song_language.dart';
import 'track.dart';

/// Interleave the available catalogs while preserving each catalog's ordering.
List<Track> mergeSongPool(List<List<Track>> catalogs) {
  final iterators = [
    for (final catalog in catalogs)
      if (catalog.isNotEmpty) catalog.iterator,
  ];
  final tracks = <String, Track>{};
  while (iterators.isNotEmpty) {
    iterators.removeWhere((items) {
      if (!items.moveNext()) return true;
      final track = items.current;
      tracks.putIfAbsent(track.key, () => track);
      return false;
    });
  }
  return tracks.values.toList(growable: false);
}

/// Preserve popularity within each language. Keep unclassified chart tracks
/// available in the mix without letting them dominate the first screen.
List<Track> multilingualChart(
  Iterable<Track> ranked, {
  Iterable<Track> fallback = const [],
  Set<String> disliked = const {},
}) {
  final groups = {
    for (final language in SongLanguage.values) language: <Track>[],
  };
  final seen = <String>{...disliked};
  for (final track in ranked) {
    if (track.isDiscoverySong && seen.add(track.key)) {
      groups[track.discoveryLanguage]!.add(track);
    }
  }
  for (final language in [
    SongLanguage.chinese,
    SongLanguage.english,
    SongLanguage.other,
  ]) {
    final tracks = groups[language]!;
    if (tracks.isNotEmpty) continue;
    tracks.addAll(
      fallback
          .where(
            (track) =>
                track.discoveryLanguage == language &&
                track.isDiscoverySong &&
                seen.add(track.key),
          )
          .take(2),
    );
  }

  return mergeSongPool([
    for (final language in SongLanguage.values) groups[language]!,
  ]);
}

/// Rank similar tracks with no feedback first and retain the input
/// order (chart rank before unranked tracks) for equally relevant songs.
({List<Track> tracks, bool personalized}) rankRecommendations(
  Iterable<Track> candidates, {
  required List<Track> liked,
  required Set<String> disliked,
}) {
  final likedKeys = liked.map((track) => track.key).toSet();
  final artists = _count(liked.map((track) => track.artist));
  final genres = _count(liked.map((track) => track.genre));
  final seen = <String>{};
  final ranked = <({Track track, int score, int position})>[];
  for (final track in candidates) {
    if (disliked.contains(track.key) || !seen.add(track.key)) continue;
    final score = likedKeys.contains(track.key)
        ? -1
        : 4 * (artists[_normalize(track.artist)] ?? 0).clamp(0, 3) +
              (genres[_normalize(track.genre)] ?? 0).clamp(0, 3);
    ranked.add((track: track, score: score, position: ranked.length));
  }
  ranked.sort((a, b) {
    final difference = b.score.compareTo(a.score);
    return difference == 0 ? a.position.compareTo(b.position) : difference;
  });
  final similar = [
    for (final item in ranked)
      if (item.score > 0) item.track,
  ];
  final explore = [
    for (final item in ranked)
      if (item.score == 0) item.track,
  ];
  final likedTracks = [
    for (final item in ranked)
      if (item.score < 0) item.track,
  ];
  return (
    tracks: [
      for (
        var index = 0;
        index * 2 < similar.length || index < explore.length;
        index++
      ) ...[
        ...similar.skip(index * 2).take(2),
        if (index < explore.length) explore[index],
      ],
      ...likedTracks,
    ],
    personalized: similar.isNotEmpty,
  );
}

/// Limit additional catalog requests to the genres with the most Audius likes.
List<String> preferredAudiusGenres(List<Track> liked) {
  final labels = <String, String>{};
  final audiusGenres = liked
      .where((track) => track.source == TrackSource.audius)
      .map((track) => track.genre)
      .whereType<String>()
      .toList();
  for (final genre in audiusGenres) {
    labels.putIfAbsent(_normalize(genre), () => genre);
  }
  final genres = _count(audiusGenres);
  final priority = genres.keys.toList()
    ..sort((a, b) {
      final difference = genres[b]!.compareTo(genres[a]!);
      return difference == 0 ? a.compareTo(b) : difference;
    });
  return [for (final genre in priority.take(3)) labels[genre]!];
}

Map<String, int> _count(Iterable<String?> values) {
  final counts = <String, int>{};
  for (final value in values) {
    final key = _normalize(value);
    if (key.isNotEmpty) {
      counts.update(key, (count) => count + 1, ifAbsent: () => 1);
    }
  }
  return counts;
}

String _normalize(String? value) => value?.trim().toLowerCase() ?? '';
