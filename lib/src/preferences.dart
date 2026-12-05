import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'catalog_request.dart' show catalogHttpsUri, catalogText;
import 'track.dart';

enum TrackFeedback { like, dislike }

enum AppTheme {
  forest('森林墨'),
  midnight('午夜墨'),
  blue('克莱因蓝');

  const AppTheme(this.label);
  final String label;
}

class AppPreferences extends ChangeNotifier {
  AppPreferences() : _file = null;
  AppPreferences._(this._file);

  final File? _file;
  Future<void> _pending = Future.value();
  AppTheme _theme = AppTheme.midnight;
  Map<String, Track> _liked = {};
  Set<String> _disliked = {};
  Map<String, String> _lyrics = {};

  AppTheme get theme => _theme;
  List<Track> get likedTracks => _liked.values.toList().reversed.toList();
  Set<String> get dislikedKeys => Set.unmodifiable(_disliked);
  String? lyricsFor(Track track) => _lyrics[track.key];

  TrackFeedback? feedbackFor(Track track) {
    if (_liked.containsKey(track.key)) return TrackFeedback.like;
    if (_disliked.contains(track.key)) return TrackFeedback.dislike;
    return null;
  }

  static Future<AppPreferences> load(File file) async {
    final preferences = AppPreferences._(file);
    try {
      final values = jsonDecode(await file.readAsString());
      if (values is Map<String, dynamic>) {
        preferences._theme =
            AppTheme.values
                .where((v) => v.name == values['theme'])
                .firstOrNull ??
            AppTheme.midnight;
        if (values['likedTracks'] case final List records) {
          for (final record in records.whereType<Map<String, dynamic>>()) {
            final track = _readLikedTrack(record);
            if (track != null) preferences._liked[track.key] = track;
          }
        }
        if (values['dislikedKeys'] case final List keys) {
          preferences._disliked.addAll(keys.whereType<String>());
          preferences._disliked.removeAll(preferences._liked.keys);
        }
        if (values['lyrics'] case final Map<String, dynamic> lyrics) {
          for (final entry in lyrics.entries) {
            if (entry.value case final String text) {
              preferences._lyrics[entry.key] = text;
            }
          }
        }
      }
    } on FormatException {
      // A corrupt preferences file can be replaced on the next change.
    } on FileSystemException {
      // On a first launch there is no preferences file yet.
    }
    return preferences;
  }

  Future<void> update(AppTheme theme) => _run(() async {
    if (theme == _theme) return;
    await _save(theme, _liked, _disliked);
  });

  Future<void> toggleFeedback(Track track, TrackFeedback feedback) => _run(() {
    final key = track.key;
    final current = feedbackFor(track);
    final liked = Map.of(_liked)..remove(key);
    final disliked = Set.of(_disliked)..remove(key);
    if (current != feedback) {
      switch (feedback) {
        case TrackFeedback.like:
          liked[key] = track;
        case TrackFeedback.dislike:
          disliked.add(key);
      }
    }
    return _save(_theme, liked, disliked);
  });

  Future<void> _save(
    AppTheme theme,
    Map<String, Track> liked,
    Set<String> disliked, {
    Map<String, String>? lyrics,
  }) async {
    if (_file case final file?) {
      final temporary = File('${file.path}.tmp');
      await temporary.writeAsString(
        jsonEncode({
          'theme': theme.name,
          'likedTracks': liked.values.map(_writeLikedTrack).toList(),
          'dislikedKeys': disliked.toList(),
          'lyrics': lyrics ?? _lyrics,
        }),
        flush: true,
      );
      await temporary.rename(file.path);
    }
    _theme = theme;
    _liked = liked;
    _disliked = disliked;
    if (lyrics != null) _lyrics = lyrics;
    notifyListeners();
  }

  Future<void> saveLyrics(Track track, String text) => _run(
    () =>
        _save(_theme, _liked, _disliked, lyrics: {..._lyrics, track.key: text}),
  );

  Future<void> _run(Future<void> Function() change) {
    final operation = _pending.then((_) => change());
    _pending = operation.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return operation;
  }
}

Map<String, Object?> _writeLikedTrack(Track track) => {
  'source': track.source.name,
  'id': track.id,
  'title': track.title,
  'artist': track.artist,
  'genre': track.genre,
  'description': track.description,
  'recordingVersion': track.recordingVersion,
  'durationMs': track.duration?.inMilliseconds,
  if (track.artwork?.scheme == 'https') 'artwork': track.artwork.toString(),
  'sourcePage': track.sourcePage?.toString(),
  'license': track.license,
};

Track? _readLikedTrack(Map<String, dynamic> record) {
  final source = TrackSource.values
      .where((source) => source.name == record['source'])
      .firstOrNull;
  final id = catalogText(record['id']);
  final title = catalogText(record['title']);
  if (source == null || id == null || title == null) return null;
  if (source == TrackSource.audius && !RegExp(r'^[A-Za-z0-9]+$').hasMatch(id)) {
    return null;
  }
  final duration = record['durationMs'];
  return Track(
    source: source,
    id: id,
    title: title,
    artist: catalogText(record['artist']),
    genre: catalogText(record['genre']),
    description: catalogText(record['description']),
    recordingVersion: catalogText(record['recordingVersion']),
    duration: duration is int && duration > 0
        ? Duration(milliseconds: duration)
        : null,
    artwork: catalogHttpsUri(record['artwork']),
    sourcePage: catalogHttpsUri(record['sourcePage']),
    license: catalogText(record['license']),
  );
}
