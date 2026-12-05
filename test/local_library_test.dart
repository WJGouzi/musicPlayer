import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:tingyu/src/local_library.dart';

void main() {
  late Directory root;
  late LocalLibrary library;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('tingyu_library_test');
    library = LocalLibrary(Directory(p.join(root.path, 'library')));
    await library.load();
  });

  tearDown(() async {
    library.dispose();
    await root.delete(recursive: true);
  });

  test('R02 streams four valid files, reads tags and restores copies after restart', () async {
    final result = await library.importFiles([
      for (final extension in audioExtensions) _tone('sample.$extension'),
    ]);
    expect(result.added, 4);
    expect(result.failures, isEmpty);
    final mp3 = library.tracks.singleWhere(
      (track) => track.fileName == 'sample.mp3',
    );
    expect(mp3.artist, 'Tingyu');
    expect(mp3.title, 'Tingyu QA tone');
    final reopened = LocalLibrary(library.directory);
    addTearDown(reopened.dispose);
    await reopened.load();
    expect(
      reopened.tracks.map((track) => track.id).toSet(),
      library.tracks.map((track) => track.id).toSet(),
    );
    for (final track in reopened.tracks) {
      final original = File(
        'test/fixtures/tone${p.extension(track.fileName!)}',
      );
      expect(
        await File.fromUri(track.fileUri!).readAsBytes(),
        await original.readAsBytes(),
      );
    }
  });

  test('R02 deduplicates content, retains same names and isolates partial copy failures', () async {
    final wavBytes = await File('test/fixtures/tone.wav').readAsBytes();
    final modified = [...wavBytes]..[wavBytes.length - 1] ^= 1;
    final result = await library.importFiles([
      _tone('same.wav'),
      _tone('renamed.wav'),
      SelectedAudio(
        'broken.mp3',
        () => Stream.error(const FileSystemException('Test failure')),
      ),
      SelectedAudio(
        'full.mp3',
        () => Stream.error(
          const FileSystemException('Disk full', '', OSError('No space', 28)),
        ),
      ),
      SelectedAudio('same.wav', () => Stream.value(modified)),
      SelectedAudio('empty.flac', () => const Stream.empty()),
    ]);
    expect(result.added, 2);
    expect(result.duplicates, 1);
    expect(
      result.failures.map((failure) => failure.fileName),
      unorderedEquals(['broken.mp3', 'full.mp3', 'empty.flac']),
    );
    expect(
      result.failures
          .singleWhere((failure) => failure.fileName == 'full.mp3')
          .reason,
      '存储空间不足',
    );
    expect(
      library.tracks.every((track) => track.fileName == 'same.wav'),
      isTrue,
    );
    expect(
      await library.directory
          .list()
          .where((entry) => p.basename(entry.path).startsWith('.'))
          .toList(),
      isEmpty,
    );
  });

  test(
    'R03 removes only the app copy and clears the restored library entry',
    () async {
      final original = await File('test/fixtures/tone.mp3')
          .copy(p.join(root.path, 'source.mp3'));
      await library.importFiles([
        SelectedAudio('source.mp3', original.openRead),
      ]);
      final track = library.tracks.single;
      await library.remove(track);
      expect(await original.exists(), isTrue);
      expect(await File.fromUri(track.fileUri!).exists(), isFalse);
      await library.load();
      expect(library.tracks, isEmpty);
    },
  );

  test(
    'R02 uses the filename for missing tags and reports unsupported formats',
    () async {
      final tagged = await File('test/fixtures/tone.wav').readAsBytes();
      // Keep this fixture's RIFF header, PCM format and data, omitting LIST metadata.
      final wave = Uint8List.fromList([
        ...tagged.take(36),
        ...tagged.skip(110),
      ]);
      ByteData.sublistView(wave).setUint32(4, wave.length - 8, Endian.little);
      final result = await library.importFiles([
        SelectedAudio('untagged.wav', () => Stream.value(wave)),
        SelectedAudio('unsupported.txt', () => Stream.value(wave)),
      ]);
      expect(result.added, 1);
      expect(result.failures.single, (
        fileName: 'unsupported.txt',
        reason: '此文件格式不受支持',
      ));
      expect(library.tracks.single.title, 'untagged');
      expect(library.tracks.single.artwork, isNull);
    },
  );
  test(
    'R02 reads MP3 duration from the frame count, including legacy imports',
    () async {
      await library.importFiles([_tone('counted.mp3')]);
      final mp3 = library.tracks.single;
      expect(mp3.duration!.inMilliseconds, 391);

      final index = File(
        p.join(File.fromUri(mp3.fileUri!).parent.path, 'track.json'),
      );
      final record =
          jsonDecode(await index.readAsString()) as Map<String, dynamic>;
      record['version'] = 1;
      record['durationMs'] = 220;
      await index.writeAsString(jsonEncode(record));
      await library.load();
      expect(library.tracks.single.duration!.inMilliseconds, 391);
    },
  );

  test('R02 copies embedded artwork and restores it offline', () async {
    final cover = base64Decode(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXdcAAAAASUVORK5CYII=',
    );
    final audio = await File('test/fixtures/tone.mp3').readAsBytes();
    final picture = [0, ...ascii.encode('image/png'), 0, 3, 0, ...cover];
    final frame = [
      ...ascii.encode('APIC'),
      0,
      0,
      0,
      picture.length,
      0,
      0,
      ...picture,
    ];
    final tagged = [
      ...ascii.encode('ID3'),
      4,
      0,
      0,
      0,
      0,
      0,
      frame.length,
      ...frame,
      ...audio.skip(89),
    ];
    final result = await library.importFiles([
      SelectedAudio('embedded.mp3', () => Stream.value(tagged)),
    ]);
    expect(result.added, 1);
    await library.load();
    expect(
      await File.fromUri(library.tracks.single.artwork!).readAsBytes(),
      cover,
    );
  });

  test(
    'R11 reads original UTF-8 lyrics from previously imported MP3 files',
    () async {
      const lyrics = '海风经过\n夜の窓 · 봄 · Café';
      final audio = await File('test/fixtures/tone.mp3').readAsBytes();
      final body = [3, ...ascii.encode('zho'), 0, ...utf8.encode(lyrics)];
      final frame = [
        ...ascii.encode('USLT'),
        0,
        0,
        0,
        body.length,
        0,
        0,
        ...body,
      ];
      final tagged = [
        ...ascii.encode('ID3'),
        4,
        0,
        0,
        0,
        0,
        0,
        frame.length,
        ...frame,
        ...audio.skip(89),
      ];
      final result = await library.importFiles([
        SelectedAudio('embedded.mp3', () => Stream.value(tagged)),
        _tone('untagged.wav'),
      ]);
      expect(result.added, 2);
      await library.load();
      final mp3 = library.tracks.singleWhere(
        (track) => track.fileName == 'embedded.mp3',
      );
      final wave = library.tracks.singleWhere(
        (track) => track.fileName == 'untagged.wav',
      );
      expect(await readEmbeddedLyrics(mp3.fileUri!), lyrics);
      expect(await readEmbeddedLyrics(wave.fileUri!), isNull);
    },
  );
}

SelectedAudio _tone(String name) {
  final fixture = File('test/fixtures/tone${p.extension(name)}');
  return SelectedAudio(name, fixture.openRead);
}
