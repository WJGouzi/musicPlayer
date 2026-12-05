import 'dart:async';
import 'dart:io';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:just_audio/just_audio.dart';
import 'package:tingyu/src/audius_catalog.dart';
import 'package:tingyu/src/music_handler.dart';
import 'package:tingyu/src/playback_queue.dart';
import 'package:tingyu/src/track.dart';

import 'support/test_audio.dart';

void main() {
  late TestAudioPlayer engine;
  late TestAudioSession session;
  late AudiusCatalog catalog;
  late MusicHandler player;
  late List<Uri> onlineRequests;
  List<String> requestedTracks() => [
    for (final request in onlineRequests) request.pathSegments[2],
  ];
  late int streamStatus;
  Completer<void>? pendingResponse;
  var requestAborted = false;

  setUp(() {
    engine = TestAudioPlayer();
    session = TestAudioSession();
    onlineRequests = [];
    streamStatus = 200;
    pendingResponse = null;
    requestAborted = false;
    final client = MockClient.streaming((request, _) async {
      onlineRequests.add(request.url);
      if (pendingResponse case final wait?) {
        unawaited(
          (request as http.AbortableRequest).abortTrigger?.then((_) {
            requestAborted = true;
          }),
        );
        await wait.future;
      }
      return http.StreamedResponse(
        Stream.value('{"data":"https://music.example/online.mp3"}'.codeUnits),
        streamStatus,
      );
    });
    addTearDown(client.close);
    addTearDown(engine.close);
    addTearDown(session.close);
    catalog = AudiusCatalog(client: client, apiKey: '', allowAnonymous: true);
    player = MusicHandler(catalog, session, player: engine);
  });

  test(
    'R06 plays through local, online and local, then stops at the end',
    () async {
      await player.enqueue(_local('a'));
      await player.enqueue(_online);
      await player.enqueue(_local('c'));
      expect(player.selected, isNull);
      expect(onlineRequests, isEmpty);
      expect(engine.loaded, isEmpty);

      await player.play();
      expect(player.selected!.track.id, 'a');
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'b');
      expect(onlineRequests.single.path, '/v1/tracks/b/stream');
      expect(engine.loaded.last.host, 'music.example');
      await player.seek(const Duration(seconds: 20));
      expect(player.position.inSeconds, 20);
      expect(player.playbackState.value.updatePosition.inSeconds, 20);
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'c');
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'c');
      expect(player.playing, isFalse);
      expect(engine.playing, isFalse);
    },
  );

  test('R06 reorders by the visible entries even if an earlier removal shifts indices', () async {
    for (final id in ['a', 'b', 'c', 'd']) {
      await player.enqueue(_local(id));
    }
    await player.selectEntry(player.entries[1].id);
    await player.seek(const Duration(seconds: 15));
    final remove = player.removeEntry(player.entries.first.id);
    final reorder = player.reorder(1, 2);
    await Future.wait([remove, reorder]);
    expect(player.entries.map((e) => e.track.id), ['c', 'b', 'd']);
    expect(player.selected!.track.id, 'b');
    expect(player.position.inSeconds, 15);
    expect(player.playbackState.value.queueIndex, 1);
  });

  test(
    'R06 repeat one only affects completion and repeat all wraps at the tail',
    () async {
      await player.playTrack(_local('a'));
      await player.enqueue(_local('c'));
      await player.setRepeatMode(AudioServiceRepeatMode.one);
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'a');
      expect(engine.loaded.map((uri) => uri.pathSegments.last), [
        'a.mp3',
        'a.mp3',
      ]);
      await player.skipToNext();
      expect(player.selected!.track.id, 'c');
      await player.setRepeatMode(AudioServiceRepeatMode.all);
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'a');
    },
  );

  test('T06 boundary commands do not restart the current song', () async {
    final first = _local('a');
    final last = _local('c');
    await player.playTrack(first);
    await player.seek(const Duration(seconds: 12));
    await player.setRepeatMode(AudioServiceRepeatMode.all);
    expect(player.hasPrevious, isFalse);
    expect(player.hasNext, isFalse);
    await player.skipToPrevious();
    await player.skipToNext();
    expect(player.position.inSeconds, 12);
    expect(engine.loaded, hasLength(1));
    await player.enqueue(last);
    expect(player.hasPrevious, isTrue);
    await player.skipToPrevious();
    expect(player.selected?.track.id, 'c');
    await player.skipToNext();
    expect(player.selected?.track.id, 'a');
  });

  test(
    'T06 previous skips unavailable entries in the requested direction',
    () async {
      final first = _local('a');
      final last = _local('c');
      await player.playTrack(last, initialTracks: [first, _online, last]);
      streamStatus = 410;
      await player.skipToPrevious();
      expect(player.selected?.track.id, 'a');
      expect(player.playing, isTrue);
      expect(player.message, 'b · Audius 曲目已下架或无法播放');
      expect(engine.loaded.map((uri) => uri.pathSegments.last), [
        'c.mp3',
        'a.mp3',
      ]);
    },
  );

  test('R06 addresses duplicate occurrences by queue ID and restarts the current song', () async {
    final song = _local('a');
    await player.playTrack(song);
    await player.enqueue(song);
    final first = player.entries.first.id;
    final duplicate = player.entries.last.id;
    await player.selectEntry(duplicate);
    await player.seek(const Duration(seconds: 10));
    await player.playTrack(song);
    expect(player.selected!.id, duplicate);
    expect(player.position, Duration.zero);
    await player.removeEntry(first);
    expect(player.entries.single.id, duplicate);
  });

  test(
    'R03 removes all queued copies and continues with the eligible successor',
    () async {
      final before = _local('a');
      await player.playTrack(before);
      await player.enqueue(before);
      await player.enqueue(_local('c'));
      await player.enqueue(before);
      var deleted = false;
      await player.removeLocal(before, () async {
        expect(engine.playing, isFalse);
        deleted = true;
      });
      expect(deleted, isTrue);
      expect(player.entries.single.track.id, 'c');
      expect(player.selected!.track.id, 'c');
      expect(player.playing, isTrue);
      expect(player.mediaItem.value!.title, 'c');
    },
  );

  test('R03 restores playback and position when the current copy cannot be removed', () async {
    final before = _local('a');
    await player.playTrack(before);
    final current = player.selected!.id;
    await player.seek(const Duration(seconds: 12));
    await expectLater(
      player.removeLocal(before, () async {
        throw const FileSystemException('copy not removed');
      }),
      throwsA(isA<FileSystemException>()),
    );
    expect(player.selected!.id, current);
    expect(player.position.inSeconds, 12);
    expect(player.playing, isTrue);
  });

  test(
    'R07 skips an unavailable online item and preserves its message',
    () async {
      streamStatus = 410;
      await player.playTrack(_local('a'));
      await player.enqueue(_online);
      await player.enqueue(_local('c'));
      engine.complete();
      await _eventTurn();
      expect(player.selected!.track.id, 'c');
      expect(engine.playing, isTrue);
      expect(player.message, 'b · Audius 曲目已下架或无法播放');
      expect(onlineRequests, hasLength(1));
    },
  );

  test(
    'R07 stops once all entries fail even with shuffle and repeat enabled',
    () async {
      streamStatus = 429;
      engine.failLoad = true;
      await player.enqueue(_local('a'));
      await player.enqueue(_online);
      await player.enqueue(_local('c'));
      await player.setShuffleMode(AudioServiceShuffleMode.all);
      await player.setRepeatMode(AudioServiceRepeatMode.all);
      await player.play();
      expect(
        engine.loaded.map((uri) => uri.pathSegments.last),
        unorderedEquals(['a.mp3', 'c.mp3']),
      );
      expect(onlineRequests, hasLength(1));
      expect(player.message, isNotNull);
      expect(player.playing, isFalse);
      expect(player.seekingAvailable, isFalse);
    },
  );

  test(
    'R07 advances after a runtime decode failure and ignores duplicate errors',
    () async {
      await player.playTrack(_local('a'));
      await player.enqueue(_local('c'));
      engine.errors.add(PlayerException(1, 'decode', null));
      engine.errors.add(PlayerException(1, 'decode', null));
      await _eventTurn();
      expect(player.selected!.track.id, 'c');
      expect(engine.loaded, hasLength(2));
      expect(player.message, 'a · 音频播放失败');
    },
  );

  test('R07 applies only the latest song request and drops a seek from the outgoing song', () async {
    await player.playTrack(_local('a'));
    final releaseLoad = Completer<void>();
    engine.loading = releaseLoad;
    final older = player.playTrack(_local('d'));
    final newer = player.playTrack(_local('c'));
    final seek = player.seek(const Duration(seconds: 17));
    await _eventTurn();
    expect(player.selected!.track.id, 'c');
    expect(player.buffering, isTrue);
    expect(player.seekingAvailable, isFalse);
    releaseLoad.complete();
    await Future.wait([older, newer, seek]);
    expect(player.selected!.track.id, 'c');
    expect(engine.loaded.map((uri) => uri.pathSegments.last), [
      'a.mp3',
      'c.mp3',
    ]);
    expect(engine.seeks, isEmpty);
    expect(player.position, Duration.zero);
  });

  test(
    'R07 preempts an online address lookup when the user chooses a local song',
    () async {
      final response = pendingResponse = Completer<void>();
      final old = player.playTrack(_online);
      await _eventTurn();
      expect(onlineRequests.single.path, '/v1/tracks/b/stream');
      final local = player.playTrack(_local('c'));

      try {
        await _eventTurn();
        expect(player.selected?.track.id, 'c');
        expect(engine.playing, isTrue);
        expect(requestAborted, isTrue);
      } finally {
        response.complete();
        await Future.wait([old, local]);
      }
      expect(engine.loaded.single.pathSegments.last, 'c.mp3');
      expect(player.message, isNull);
    },
  );

  test(
    'R07 preempts an active decoder load before loading the next song',
    () async {
      final stalled = engine.loading = Completer<void>();
      final old = player.playTrack(_online);
      await _eventTurn();
      expect(engine.loaded.single.scheme, 'https');
      final local = player.playTrack(_local('c'));

      try {
        await _eventTurn();
        expect(player.selected?.track.id, 'c');
        expect(engine.playing, isTrue);
        expect(engine.interruptedLoads, 1);
      } finally {
        if (!stalled.isCompleted) stalled.complete();
        await Future.wait([old, local]);
      }
      expect(player.message, isNull);
    },
  );

  test(
    'disliking the current song cancels buffering and bypasses repeat one',
    () async {
      final next = _local('c');
      await player.setRepeatMode(AudioServiceRepeatMode.one);
      await player.enqueue(_online);
      await player.enqueue(_online);
      await player.enqueue(next);
      final response = pendingResponse = Completer<void>();
      final loading = player.play();
      await _eventTurn();
      expect(player.selected?.track, _online);
      final skipping = player.filterAutomaticQueue(
        (_) => true,
        skipDisliked: _online,
      );

      try {
        await _eventTurn();
        expect(requestAborted, isTrue);
        expect(player.entries.single.track, next);
        expect(player.selected?.track, next);
        expect(engine.playing, isTrue);
      } finally {
        response.complete();
        await Future.wait([loading, skipping]);
      }
      await player.filterAutomaticQueue((_) => true, skipDisliked: next);
      expect(player.entries, isEmpty);
      expect(player.playing, isFalse);
      expect(player.message, '已跳过，没有下一首');
    },
  );

  test('R07 preempts a pending stream lookup on system stop', () async {
    final response = pendingResponse = Completer<void>();
    final old = player.playTrack(_online);
    await _eventTurn();
    final stopped = player.stop();

    try {
      await _eventTurn();
      expect(player.buffering, isFalse);
      expect(player.playing, isFalse);
      expect(requestAborted, isTrue);
    } finally {
      response.complete();
      await Future.wait([old, stopped]);
    }
    expect(engine.loaded, isEmpty);
    expect(player.message, isNull);
  });

  test('T07 prepares only the next address and reuses the player', () async {
    await player.playTrack(
      _onlineFirst,
      initialTracks: [_onlineFirst, _online, _onlineLast],
    );
    await _eventTurn();
    expect(requestedTracks(), ['first', 'b']);
    expect(engine.loaded, hasLength(1));
    expect(engine.playing, isTrue);

    await player.skipToNext();
    await _eventTurn();
    expect(player.selected?.track.id, 'b');
    expect(requestedTracks(), ['first', 'b', 'last']);
    expect(engine.loaded, hasLength(2));
    expect(engine.stopCalls, 0);
    await player.stop();
  });

  test('T07 plays the prepared native source without reloading it', () async {
    final warmed = TestAudioPlayer();
    addTearDown(warmed.close);
    player = MusicHandler(
      catalog,
      session,
      player: engine,
      standbyPlayer: () => warmed,
    );
    final first = _local('a');
    await player.playTrack(first, initialTracks: [first, _online]);
    await _eventTurn();
    expect(requestedTracks(), ['b']);
    expect(warmed.loaded.single.host, 'music.example');
    expect(warmed.playing, isFalse);

    await player.skipToNext();
    expect(player.selected?.track.id, 'b');
    expect(warmed.playing, isTrue);
    expect(warmed.loaded, hasLength(1));
    expect(engine.loaded.single.scheme, 'file');
    expect(engine.disposed, isTrue);
    expect(requestedTracks(), ['b']);
    await player.stop();
  });

  test('T12 manual and automatic continuation share a pending page and can load later pages', () async {
    final first = _local('a');
    final last = _local('b');
    final pending = Completer<List<Track>>();
    var requests = 0;
    await player.playTrack(
      first,
      initialTracks: [first, last],
      origin: QueueOrigin.recommendation,
      recommendations: (seen) async {
        requests++;
        return switch (requests) {
          1 => pending.future,
          2 => [_local('d'), _local('e')],
          _ => [],
        };
      },
    );
    expect(requests, 1);
    await player.skipToNext();
    expect(player.selected?.track.id, 'b');
    final next = player.skipToNext();
    await _eventTurn();
    expect(requests, 1);
    pending.complete([first, _local('c')]);
    await next;
    expect(player.selected?.track.id, 'c');
    expect(
      player.entries.where((entry) => entry.track.id == 'a'),
      hasLength(1),
    );

    await _eventTurn();
    engine.complete();
    await _eventTurn();
    expect(player.selected?.track.id, 'd');
    await player.skipToNext();
    expect(player.selected?.track.id, 'e');
    await _eventTurn();
    expect(player.hasNext, isFalse);
    expect(requests, 3);
  });

  test('T07 selecting the predicted track joins its pending lookup', () async {
    await player.playTrack(_onlineFirst);
    final response = pendingResponse = Completer<void>();
    await player.enqueue(_online);
    final next = player.skipToNext();
    try {
      await _eventTurn();
      expect(requestedTracks(), ['first', 'b']);
      expect(engine.loaded, hasLength(1));
    } finally {
      response.complete();
      await next;
    }
    expect(requestedTracks(), ['first', 'b']);
    expect(player.selected?.track.id, 'b');
    expect(engine.playing, isTrue);
  });

  test('T07 a lookup failing after selection is handled once', () async {
    await player.playTrack(_onlineFirst);
    final response = pendingResponse = Completer<void>();
    await player.enqueue(_online);
    await player.enqueue(_local('offline'));
    final next = player.skipToNext();
    await _eventTurn();
    streamStatus = 410;
    response.complete();
    await next;
    expect(requestedTracks(), ['first', 'b']);
    expect(player.selected?.track.id, 'offline');
    expect(player.message, 'b · Audius 曲目已下架或无法播放');
  });

  test('T07 a different selection cancels the shared pending lookup', () async {
    await player.playTrack(_onlineFirst);
    final response = pendingResponse = Completer<void>();
    await player.enqueue(_online);
    final next = player.skipToNext();
    await _eventTurn();
    final local = player.playTrack(_local('offline'));
    try {
      await _eventTurn();
      expect(player.selected?.track.id, 'offline');
      expect(engine.playing, isTrue);
      expect(requestAborted, isTrue);
      expect(player.message, isNull);
    } finally {
      response.complete();
      await Future.wait([next, local]);
    }
  });

  test(
    'T07 reorder replaces the pending address and pause cancels the new one',
    () async {
      await player.playTrack(_onlineFirst);
      final response = pendingResponse = Completer<void>();
      try {
        await player.enqueue(_online);
        await player.enqueue(_onlineLast);
        await player.reorder(1, 2);
        await _eventTurn();
        expect(requestedTracks(), ['first', 'b', 'last']);
        expect(requestAborted, isTrue);
        requestAborted = false;
        await player.pause();
        await _eventTurn();
        expect(requestAborted, isTrue);
        expect(engine.loaded, hasLength(1));
        expect(player.message, isNull);
      } finally {
        response.complete();
      }
    },
  );

  test(
    'T07 rejects an expired native address and retries the same song',
    () async {
      await player.playTrack(
        _onlineFirst,
        initialTracks: [_onlineFirst, _online],
      );
      await _eventTurn();
      final load = engine.loading = Completer<void>();
      final next = player.skipToNext();
      await _eventTurn();
      expect(engine.loaded, hasLength(2));
      load.completeError(PlayerException(1, 'source rejected', null));
      await next;
      expect(requestedTracks(), ['first', 'b', 'b']);
      expect(player.selected?.track.id, 'b');
      expect(engine.playing, isTrue);
      expect(player.message, isNull);
    },
  );

  testWidgets('T07 forgets the preloaded address after 30 seconds', (
    tester,
  ) async {
    final player = MusicHandler(catalog, session, player: engine);
    final first = player.playTrack(
      _onlineFirst,
      initialTracks: [_onlineFirst, _online],
    );
    await tester.pump();
    await first;
    expect(requestedTracks(), ['first', 'b']);
    await tester.pump(const Duration(seconds: 30));
    final next = player.skipToNext();
    await tester.pump();
    await next;
    expect(requestedTracks(), ['first', 'b', 'b']);
  });

  test(
    'R07 keeps loading the latest valid song if a queued choice is removed',
    () async {
      await player.enqueue(_local('removed'));
      final id = player.entries.single.id;
      final response = pendingResponse = Completer<void>();
      final online = player.playTrack(_online);
      await _eventTurn();
      final remove = player.removeEntry(id);
      pendingResponse = null;
      final chooseRemoved = player.selectEntry(id);

      try {
        await _eventTurn();
        expect(player.selected?.track.id, 'b');
        expect(player.entries.single.track.id, 'b');
        expect(engine.playing, isTrue);
        expect(onlineRequests, hasLength(2));
      } finally {
        response.complete();
        await Future.wait([online, remove, chooseRemoved]);
      }
    },
  );

  test(
    'R08 keeps the selected song paused when the system denies audio focus',
    () async {
      session.canActivate = false;
      engine.engineRejectsPlay = true;
      await player.playTrack(_local('a'));
      await player.enqueue(_local('c'));

      expect(engine.playing, isFalse);
      expect(player.playing, isFalse);
      expect(player.playbackState.value.playing, isFalse);
      expect(player.selected?.track.id, 'a');
      expect(player.position, Duration.zero);
      expect(player.message, contains('稍后重试'));
      expect(session.failedRequestReleased, isTrue);

      session.canActivate = true;
      engine.engineRejectsPlay = false;
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.pause),
      );
      await _eventTurn();
      expect(engine.playing, isFalse);
      await player.play();
      expect(engine.playing, isTrue);
      expect(player.playing, isTrue);
      expect(player.selected?.track.id, 'a');
      expect(player.message, isNull);
    },
  );

  test(
    'R08 keeps playback suspended until a transient interruption ends',
    () async {
      await player.playTrack(_local('a'));
      await player.seek(const Duration(seconds: 8));
      session.interruptions.add(
        AudioInterruptionEvent(true, AudioInterruptionType.pause),
      );
      await _eventTurn();
      await player.play();
      expect(player.playing, isFalse);
      expect(engine.playing, isFalse);
      expect(player.position.inSeconds, 8);
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.pause),
      );
      await _eventTurn();
      expect(engine.playing, isTrue);
      expect(player.position.inSeconds, 8);
    },
  );

  test(
    'R08 does not resume a song that had not started before interruption',
    () async {
      final loading = engine.loading = Completer<void>();
      final request = player.playTrack(_local('a'));
      await _eventTurn();
      expect(engine.playing, isFalse);
      session.interruptions.add(
        AudioInterruptionEvent(true, AudioInterruptionType.pause),
      );
      loading.complete();
      await request;
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.pause),
      );
      await _eventTurn();
      expect(player.selected?.track.id, 'a');
      expect(engine.playing, isFalse);
      expect(player.playing, isFalse);
    },
  );

  test(
    'R08 system controls share the queue, position and play state',
    () async {
      final AudioHandler media = player;
      await player.playTrack(_local('a'));
      await player.enqueue(_local('c'));
      await media.pause();
      expect(player.playing, isFalse);
      expect(media.playbackState.value.playing, isFalse);
      await media.seek(const Duration(seconds: 9));
      await media.play();
      expect(player.position.inSeconds, 9);
      expect(player.playing, isTrue);
      await media.skipToNext();
      expect(player.selected!.track.id, 'c');
      expect(media.mediaItem.value!.title, 'c');
      expect(media.playbackState.value.queueIndex, 1);
      await media.skipToPrevious();
      expect(media.mediaItem.value!.title, 'a');
    },
  );

  test(
    'R08 resumes only eligible interruptions and pauses on noisy output',
    () async {
      await player.playTrack(_local('a'));
      await player.seek(const Duration(seconds: 8));
      final begin = AudioInterruptionEvent(true, AudioInterruptionType.pause);
      final end = AudioInterruptionEvent(false, AudioInterruptionType.pause);
      session.interruptions.add(begin);
      await _eventTurn();
      expect(engine.playing, isFalse);
      session.interruptions.add(end);
      await _eventTurn();
      expect(engine.playing, isTrue);
      expect(player.position.inSeconds, 8);

      session.interruptions.add(begin);
      await player.pause();
      session.interruptions.add(end);
      await _eventTurn();
      expect(engine.playing, isFalse);
      await player.play();
      session.noisy.add(null);
      await _eventTurn();
      expect(engine.playing, isFalse);
      session.interruptions.add(begin);
      session.interruptions.add(end);
      await _eventTurn();
      expect(engine.playing, isFalse);
    },
  );

  test(
    'R08 does not resume a successor when the interrupted song was removed',
    () async {
      final removed = _local('a');
      await player.playTrack(removed);
      await player.enqueue(_local('c'));
      session.interruptions.add(
        AudioInterruptionEvent(true, AudioInterruptionType.pause),
      );
      await player.removeLocal(removed, () async {});
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.pause),
      );
      await _eventTurn();
      expect(player.selected!.track.id, 'c');
      expect(engine.playing, isFalse);
      expect(player.playing, isFalse);
    },
  );

  test(
    'R08 restores volume after ducking and leaves unknown interruptions paused',
    () async {
      await player.playTrack(_local('a'));
      session.interruptions.add(
        AudioInterruptionEvent(true, AudioInterruptionType.duck),
      );
      expect(engine.volume, 0.25);
      expect(player.playing, isTrue);
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.duck),
      );
      expect(engine.volume, 1);
      session.interruptions.add(
        AudioInterruptionEvent(true, AudioInterruptionType.unknown),
      );
      session.interruptions.add(
        AudioInterruptionEvent(false, AudioInterruptionType.unknown),
      );
      await _eventTurn();
      expect(engine.playing, isFalse);
    },
  );
}

Future<void> _eventTurn() => Future<void>.delayed(Duration.zero);

Track _local(String id) => Track(
  source: TrackSource.local,
  id: id,
  title: id,
  fileUri: Uri.file('/library/$id.mp3'),
);

const _online = Track(source: TrackSource.audius, id: 'b', title: 'b');
const _onlineFirst = Track(
  source: TrackSource.audius,
  id: 'first',
  title: 'first',
);
const _onlineLast = Track(
  source: TrackSource.audius,
  id: 'last',
  title: 'last',
);
