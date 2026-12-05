import 'package:http/http.dart' as http;

import 'catalog_request.dart';
import 'song_language.dart';
import 'track.dart';

class HotSongsEdition {
  const HotSongsEdition({required this.updatedAt, required this.tracks});

  final DateTime updatedAt;
  final List<Track> tracks;
}

class HifiveHotCatalog {
  HifiveHotCatalog({required this.client, required String endpoint})
    : _endpoint = catalogHttpsUri(endpoint);

  static final _trackId = RegExp(r'^[A-Za-z0-9_-]+$');
  final http.Client client;
  final Uri? _endpoint;

  bool get enabled => _endpoint != null;

  Future<HotSongsEdition> edition() async {
    final endpoint = _endpoint;
    if (endpoint == null) throw const CatalogException('当前版本尚未配置网络热歌');
    final data = await requestCatalogData(client, endpoint, '网络热歌');
    if (data is! Map<String, dynamic> || data['tracks'] is! List) {
      throw const CatalogException('网络热歌返回的数据无法读取');
    }
    final updatedAt = DateTime.tryParse(catalogText(data['updatedAt']) ?? '');
    if (updatedAt == null) {
      throw const CatalogException('网络热歌缺少更新时间');
    }
    final tracks = <String, Track>{};
    for (final item
        in (data['tracks'] as List).whereType<Map<String, dynamic>>()) {
      final id = catalogText(item['id']);
      final title = catalogText(item['title']);
      final artist = catalogText(item['artist']);
      final recordingVersion = catalogText(item['recordingVersion']);
      if (id == null ||
          !_trackId.hasMatch(id) ||
          title == null ||
          artist == null ||
          recordingVersion == null ||
          item['recordingVerified'] != true ||
          item['fullPlaybackAllowed'] != true) {
        continue;
      }
      final duration = item['durationSeconds'];
      tracks.putIfAbsent(
        id,
        () => Track(
          source: TrackSource.hifive,
          id: id,
          title: title,
          artist: artist,
          genre: catalogText(item['genre']),
          language: SongLanguage.fromLabel(catalogText(item['language'])),
          description: catalogText(item['description']),
          lyrics: item['lyricsDisplayAllowed'] == true
              ? catalogText(item['lyrics'])
              : null,
          recordingVersion: recordingVersion,
          duration: duration is int && duration > 0
              ? Duration(seconds: duration)
              : null,
          artwork: catalogHttpsUri(item['coverUrl']),
          sourcePage: catalogHttpsUri(item['sourceUrl']),
        ),
      );
    }
    return HotSongsEdition(
      updatedAt: updatedAt,
      tracks: List.unmodifiable(tracks.values),
    );
  }

  Future<Uri> streamUri(Track track, {required Future<void> cancelled}) async {
    final endpoint = _endpoint;
    if (endpoint == null ||
        track.source != TrackSource.hifive ||
        !_trackId.hasMatch(track.id)) {
      throw const CatalogException('当前曲目没有可用的网络热歌来源');
    }
    final path = [...endpoint.pathSegments];
    if (path.lastOrNull == '') path.removeLast();
    final data = await requestCatalogData(
      client,
      endpoint.replace(pathSegments: [...path, track.id, 'stream']),
      '网络热歌',
      cancelled: cancelled,
    );
    final uri =
        data is Map<String, dynamic> && data['fullPlaybackAllowed'] == true
        ? catalogHttpsUri(data['url'])
        : null;
    if (uri == null) throw const CatalogException('该版本暂无可用的完整音频');
    return uri;
  }
}
