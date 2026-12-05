import 'dart:convert';

import 'package:http/http.dart' as http;

import 'catalog_request.dart';
import 'song_language.dart';
import 'track.dart';

export 'catalog_request.dart' show CatalogException;

class AudiusDiscoverySnapshot {
  const AudiusDiscoverySnapshot._(this.updatedAt, this.tracks);

  final DateTime updatedAt;
  final List<Track> tracks;

  static AudiusDiscoverySnapshot? read(
    String contents, {
    required DateTime now,
  }) {
    try {
      final data = jsonDecode(contents);
      if (data is! Map<String, dynamic> || data['tracks'] is! List) return null;
      final updatedAt = DateTime.tryParse(catalogText(data['updatedAt']) ?? '');
      if (updatedAt == null ||
          now.difference(updatedAt) > const Duration(days: 14)) {
        return null;
      }
      final tracks = _parseTracks(data['tracks'])
          .where((track) => track.isDiscoverySong)
          .toList();
      return tracks.isEmpty
          ? null
          : AudiusDiscoverySnapshot._(updatedAt, tracks);
    } on FormatException {
      return null;
    }
  }
}

class AudiusCatalog {
  AudiusCatalog({
    required this.client,
    required this.apiKey,
    required this.allowAnonymous,
  });

  final http.Client client;
  final String apiKey;
  final bool allowAnonymous;

  bool get enabled => apiKey.isNotEmpty || allowAnonymous;

  static const _chartTimeout = Duration(seconds: 18);

  Future<List<Track>> trending({String? genre}) => _tracks('trending', {
    'time': 'week',
    'limit': genre == null ? '30' : '20',
    'genre': ?genre,
  }, timeout: _chartTimeout);

  Future<List<Track>> search(String query) =>
      _tracks('search', {'query': query, 'limit': '40'});

  Future<({List<Track> tracks, List<Object?> ids, int limit})> continuationPage(
    int offset, {
    String? genre,
    bool recent = false,
  }) async {
    const limit = 24;
    final data = await _get('tracks/${recent ? 'latest' : 'trending'}', {
      'offset': '$offset',
      'limit': '$limit',
      if (!recent) 'time': 'week',
      'genre': ?genre,
    });
    final tracks = _parseTracks(data);
    final ids = [
      for (final item in (data as List).whereType<Map>()) item['id'],
    ];
    return (tracks: tracks, ids: ids, limit: limit);
  }

  Future<List<Track>> popularInLanguage(SongLanguage language) async {
    final query = switch (language) {
      SongLanguage.chinese => 'mandopop',
      SongLanguage.english => 'english vocals',
      SongLanguage.other => 'español',
      SongLanguage.unknown => throw ArgumentError.value(language),
    };
    final tracks = await _tracks('search', {
      'query': query,
      'sort_method': 'popular',
      'limit': '24',
    }, timeout: _chartTimeout);
    return tracks
        .where(
          (track) =>
              track.discoveryLanguage == language && track.isDiscoverySong,
        )
        .toList();
  }

  Future<Uri> streamUri(Track track, {Future<void>? cancelled}) async {
    // Audius returns a fresh HTTPS URL so the native player needs no API header.
    final data = await _get('tracks/${track.id}/stream', {
      'no_redirect': 'true',
      if (apiKey.isNotEmpty) 'api_key': apiKey,
    }, cancelled: cancelled);
    final uri = catalogHttpsUri(data);
    if (uri == null) throw const CatalogException('Audius 暂无可用音频');
    return uri;
  }

  Future<List<Track>> _tracks(
    String endpoint,
    Map<String, String> parameters, {
    Duration? timeout,
  }) async {
    return _parseTracks(
      await _get('tracks/$endpoint', parameters, timeout: timeout),
    );
  }

  Future<Object?> _get(
    String path,
    Map<String, String> parameters, {
    Future<void>? cancelled,
    Duration? timeout,
  }) async {
    if (!enabled) throw const CatalogException('当前版本尚未配置 Audius API Key');
    final uri = Uri.https('api.audius.co', '/v1/$path', {
      'app_name': 'Tingyu',
      ...parameters,
    });
    return requestCatalogData(
      client,
      uri,
      'Audius',
      headers: {if (apiKey.isNotEmpty) 'x-api-key': apiKey},
      cancelled: cancelled,
      timeout: timeout ?? const Duration(seconds: 8),
    );
  }
}

List<Track> _parseTracks(Object? data) {
  if (data is! List) throw const CatalogException('Audius 返回的数据无法读取');
  final tracks = <String, Track>{};
  for (final item in data.whereType<Map<String, dynamic>>()) {
    final track = _toTrack(item);
    if (track != null) tracks.putIfAbsent(track.id, () => track);
  }
  return tracks.values.toList(growable: false);
}

Track? _toTrack(Map<String, dynamic> json) {
  final access = json['access'];
  if (json['is_streamable'] != true ||
      json['is_available'] == false ||
      json['is_delete'] == true ||
      json['is_unlisted'] == true ||
      json['is_stream_gated'] == true ||
      _hasRestriction(json['stream_conditions']) ||
      _hasRestriction(json['allowed_api_keys']) ||
      _hasRestriction(json['access_authorities']) ||
      (access is Map && access['stream'] == false)) {
    return null;
  }
  final id = catalogText(json['id']);
  final title = catalogText(json['title']);
  if (id == null || !RegExp(r'^[A-Za-z0-9]+$').hasMatch(id) || title == null) {
    return null;
  }
  final user = json['user'];
  final artwork = json['artwork'];
  final permalink = catalogText(json['permalink']);
  final seconds = json['duration'];
  return Track(
    source: TrackSource.audius,
    id: id,
    title: title,
    artist: user is Map ? catalogText(user['name']) : null,
    genre: catalogText(json['genre']),
    language:
        SongLanguage.fromLabel(catalogText(json['language'])) ??
        _taggedLanguage(json['tags']),
    description: catalogText(json['description']),
    duration: seconds is num && seconds > 0
        ? Duration(seconds: seconds.toInt())
        : null,
    artwork: artwork is Map
        ? catalogHttpsUri(
            artwork['480x480'] ?? artwork['150x150'] ?? artwork['1000x1000'],
          )
        : null,
    sourcePage:
        permalink != null &&
            permalink.startsWith('/') &&
            !permalink.startsWith('//')
        ? Uri.https('audius.co').resolve(permalink)
        : null,
    license: catalogText(json['license']),
  );
}

SongLanguage? _taggedLanguage(Object? raw) {
  final tags = switch (raw) {
    String value => value.split(','),
    List values => values.whereType<String>(),
    _ => const <String>[],
  };
  final languages = tags
      .map(SongLanguage.fromLabel)
      .whereType<SongLanguage>()
      .toSet();
  return languages.length == 1 ? languages.single : null;
}

bool _hasRestriction(Object? value) => switch (value) {
  null || false => false,
  Map() => value.isNotEmpty,
  List() => value.isNotEmpty,
  _ => true,
};
