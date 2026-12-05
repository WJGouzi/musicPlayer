import 'dart:convert';
import 'dart:io';

import 'package:audio_metadata_reader/audio_metadata_reader.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as p;

import 'track.dart';

const audioExtensions = ['mp3', 'flac', 'm4a', 'wav'];
const _recordVersion = 2;

Future<String?> readEmbeddedLyrics(Uri file) =>
    compute(_readLyrics, file.toFilePath());

String? _readLyrics(String path) {
  try {
    return _nonEmpty(readMetadata(File(path)).lyrics);
  } on Exception {
    // Older or damaged files can still be playable without readable lyrics.
    return null;
  }
}

class SelectedAudio {
  const SelectedAudio(this.name, this.openRead);

  final String name;
  final Stream<List<int>> Function() openRead;
}

class ImportResult {
  const ImportResult(this.added, this.duplicates, this.failures);

  final int added;
  final int duplicates;
  final List<({String fileName, String reason})> failures;
}

class LocalLibrary extends ChangeNotifier {
  LocalLibrary(this.directory);

  final Directory directory;
  final List<Track> _tracks = [];
  Future<void> _pending = Future.value();

  List<Track> get tracks => List.unmodifiable(_tracks);

  Future<void> load() => _run(() async {
    await directory.create(recursive: true);
    final tracks = <Track>[];
    await for (final entry in directory.list(followLinks: false)) {
      final id = p.basename(entry.path);
      if (entry is! Directory) continue;
      if (id.startsWith('.import-') || id.startsWith('.remove-')) {
        await _discard(entry);
        continue;
      }
      if (!RegExp(r'^[a-f0-9]{64}$').hasMatch(id)) continue;
      try {
        final track = await _readTrack(entry, id);
        if (track != null) tracks.add(track);
      } on FormatException {
        // An unreadable record must not hide the rest of the library.
      } on FileSystemException {
        // A missing record or audio file is unavailable.
      }
    }
    _tracks
      ..clear()
      ..addAll(tracks);
    _sort();
    notifyListeners();
  });

  Future<ImportResult> importFiles(List<SelectedAudio> selection) =>
      _run(() async {
        var added = 0;
        var duplicates = 0;
        final failures = <({String fileName, String reason})>[];
        for (final file in selection) {
          try {
            final track = await _import(file);
            if (track == null) {
              duplicates++;
            } else {
              _tracks.add(track);
              added++;
            }
          } on FormatException catch (error) {
            failures.add((fileName: file.name, reason: error.message));
          } on FileSystemException catch (error) {
            final reason = error.osError?.errorCode == 28
                ? '存储空间不足'
                : '无法读取或保存音频';
            failures.add((fileName: file.name, reason: reason));
          } on Exception {
            failures.add((fileName: file.name, reason: '无法读取此文件'));
          }
        }
        if (added > 0) {
          _sort();
          notifyListeners();
        }
        return ImportResult(added, duplicates, List.unmodifiable(failures));
      });

  Future<void> remove(Track track) => _run(() async {
    if (track.source != TrackSource.local ||
        !_tracks.any((item) => item.key == track.key)) {
      return;
    }
    final source = Directory(p.join(directory.path, track.id));
    if (await source.exists()) {
      final trash = await directory.createTemp('.remove-');
      try {
        await source.rename(p.join(trash.path, 'track'));
      } on FileSystemException {
        await _discard(trash);
        rethrow;
      }
      await _discard(trash);
    }
    _tracks.removeWhere((item) => item.key == track.key);
    notifyListeners();
  });

  Future<T> _run<T>(Future<T> Function() task) {
    final result = _pending.then((_) => task());
    _pending = result.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    return result;
  }

  void _sort() => _tracks.sort(
    (a, b) => a.title.toLowerCase().compareTo(b.title.toLowerCase()),
  );

  Future<Track?> _import(SelectedAudio file) async {
    final extension = p
        .extension(file.name)
        .toLowerCase()
        .replaceFirst('.', '');
    if (!audioExtensions.contains(extension)) {
      throw const FormatException('此文件格式不受支持');
    }
    final staging = await directory.createTemp('.import-');
    try {
      final audio = File(p.join(staging.path, 'audio.$extension'));
      final output = await audio.open(mode: FileMode.write);
      try {
        await for (final chunk in file.openRead()) {
          await output.writeFrom(chunk);
        }
      } finally {
        await output.close();
      }
      if (await audio.length() == 0) throw const FormatException('文件为空');

      final digest = await sha256.bind(audio.openRead()).first;
      final id = digest.toString();
      final destination = Directory(p.join(directory.path, id));
      if (await destination.exists()) {
        if (_tracks.any((track) => track.id == id)) return null;
        throw const FormatException('此音频的曲库记录无法读取');
      }

      final tags = await compute(_readTags, audio.path);
      final title = tags.title ?? p.basenameWithoutExtension(file.name);
      if (tags.cover case final bytes?) {
        await File(p.join(staging.path, 'cover')).writeAsBytes(bytes);
      }
      await File(p.join(staging.path, 'track.json')).writeAsString(
        jsonEncode({
          'version': _recordVersion,
          'title': title,
          'artist': tags.artist,
          'genre': tags.genre,
          'name': file.name,
          'extension': extension,
          'durationMs': tags.duration?.inMilliseconds,
          'hasCover': tags.cover != null,
        }),
        flush: true,
      );
      await staging.rename(destination.path);
      return _makeTrack(
        destination,
        id,
        title: title,
        artist: tags.artist,
        genre: tags.genre,
        fileName: file.name,
        extension: extension,
        durationMs: tags.duration?.inMilliseconds,
        hasCover: tags.cover != null,
      );
    } finally {
      await _discard(staging);
    }
  }

  Future<Track?> _readTrack(Directory folder, String id) async {
    final json = jsonDecode(
      await File(p.join(folder.path, 'track.json')).readAsString(),
    );
    if (json is! Map<String, dynamic>) return null;
    final title = json['title'];
    final name = json['name'];
    final extension = json['extension'];
    final artist = json['artist'];
    final genre = json['genre'];
    final storedDuration = json['durationMs'];
    if (title is! String || name is! String || extension is! String) {
      return null;
    }
    final audio = File(p.join(folder.path, 'audio.$extension'));
    if (!audioExtensions.contains(extension) || !await audio.exists()) {
      return null;
    }
    final correctedDuration = extension == 'mp3' && json['version'] == 1
        ? _readMp3FrameDuration(audio)?.inMilliseconds
        : null;
    return _makeTrack(
      folder,
      id,
      title: title,
      artist: artist is String ? artist : null,
      genre: genre is String ? genre : null,
      fileName: name,
      extension: extension,
      durationMs:
          correctedDuration ?? (storedDuration is int ? storedDuration : null),
      hasCover: json['hasCover'] == true,
    );
  }
}

Track _makeTrack(
  Directory folder,
  String id, {
  required String title,
  required String? artist,
  required String? genre,
  required String fileName,
  required String extension,
  required int? durationMs,
  required bool hasCover,
}) => Track(
  source: TrackSource.local,
  id: id,
  title: title,
  artist: artist,
  genre: genre,
  fileName: fileName,
  duration: durationMs != null && durationMs > 0
      ? Duration(milliseconds: durationMs)
      : null,
  artwork: hasCover ? File(p.join(folder.path, 'cover')).uri : null,
  fileUri: File(p.join(folder.path, 'audio.$extension')).uri,
);

typedef _Tags = ({
  String? title,
  String? artist,
  String? genre,
  Duration? duration,
  Uint8List? cover,
});

_Tags _readTags(String path) {
  try {
    final file = File(path);
    final tags = readMetadata(file, getImage: true);
    final image = tags.pictures.firstOrNull?.bytes;
    final frameDuration = p.extension(path) == '.mp3'
        ? _readMp3FrameDuration(file)
        : null;
    return (
      title: _nonEmpty(tags.title),
      artist: _nonEmpty(tags.artist),
      genre: _nonEmpty(tags.genres.firstOrNull),
      duration: frameDuration ?? tags.duration,
      cover: image != null && image.length <= 8 * 1024 * 1024 ? image : null,
    );
  } catch (_) {
    // Decoders may still play audio whose tags are absent or malformed.
    return (
      title: null,
      artist: null,
      genre: null,
      duration: null,
      cover: null,
    );
  }
}

Duration? _readMp3FrameDuration(File audio) {
  try {
    final reader = audio.openSync();
    try {
      final id3 = reader.readSync(10);
      var frameStart = 0;
      if (id3.length == 10 &&
          ascii.decode(id3.take(3).toList(), allowInvalid: true) == 'ID3') {
        var tagSize = 0;
        for (final byte in id3.skip(6)) {
          if (byte > 127) return null;
          tagSize = (tagSize << 7) | byte;
        }
        final footer = id3[3] == 4 && id3[5] & 16 != 0 ? 10 : 0;
        frameStart = 10 + tagSize + footer;
      }
      reader.setPositionSync(frameStart);
      final header = reader.readSync(4);
      if (header.length < 4 ||
          header[0] != 0xff ||
          (header[1] & 0xe0) != 0xe0 ||
          ((header[1] >> 1) & 3) != 1) {
        return null;
      }
      final version = (header[1] >> 3) & 3;
      final rateIndex = (header[2] >> 2) & 3;
      if (version == 1 || rateIndex == 3) return null;
      final mono = header[3] >> 6 == 3;
      final mpeg1 = version == 3;
      final sideInfoSize = mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
      final crcSize = header[1] & 1 == 0 ? 2 : 0;
      reader.setPositionSync(frameStart + 4 + crcSize + sideInfoSize);
      final info = reader.readSync(12);
      if (info.length < 12 || info[7] & 1 == 0) return null;

      // Info stores the frame count for CBR files, as Xing does for VBR files.
      final marker = ascii.decode(info.take(4).toList(), allowInvalid: true);
      if (marker != 'Info' && marker != 'Xing') return null;
      final frames = ByteData.sublistView(info).getUint32(8);
      if (frames == 0) return null;
      final mpeg1Rate = const [44100, 48000, 32000][rateIndex];
      final sampleRate =
          mpeg1Rate ~/
          switch (version) {
            3 => 1,
            2 => 2,
            _ => 4,
          };
      return Duration(
        microseconds: frames * (mpeg1 ? 1152 : 576) * 1000000 ~/ sampleRate,
      );
    } finally {
      reader.closeSync();
    }
  } on FileSystemException {
    return null;
  }
}

String? _nonEmpty(String? value) {
  final text = value?.trim();
  return text == null || text.isEmpty ? null : text;
}

Future<void> _discard(Directory directory) async {
  try {
    if (await directory.exists()) await directory.delete(recursive: true);
  } on FileSystemException {
    // Hidden staging folders are retried at startup.
  }
}
