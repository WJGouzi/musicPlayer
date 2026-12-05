import 'dart:async';

import 'package:audio_session/audio_session.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:just_audio/just_audio.dart';

class TestAudioPlayer extends Fake implements AudioPlayer {
  bool disposed = false;
  final states = StreamController<PlayerState>.broadcast(sync: true);
  final errors = StreamController<PlayerException>.broadcast(sync: true);
  final loaded = <Uri>[];
  final seeks = <Duration>[];
  Completer<void>? loading;
  Completer<void>? _pendingLoad;
  int interruptedLoads = 0;
  int stopCalls = 0;
  bool failLoad = false;
  bool engineRejectsPlay = false;

  @override
  double volume = 1;

  @override
  bool playing = false;
  @override
  Duration position = Duration.zero;
  @override
  ProcessingState processingState = ProcessingState.idle;

  @override
  Duration? get duration => const Duration(seconds: 30);
  @override
  Duration get bufferedPosition => position;
  @override
  Stream<Duration?> get durationStream => const Stream.empty();
  @override
  Stream<Duration> get positionStream => const Stream.empty();
  @override
  Stream<PlayerState> get playerStateStream => states.stream;
  @override
  Stream<PlaybackEvent> get playbackEventStream => const Stream.empty();
  @override
  Stream<PlayerException> get errorStream => errors.stream;

  @override
  Future<Duration?> setAudioSource(
    AudioSource audioSource, {
    bool preload = true,
    int? initialIndex,
    Duration? initialPosition,
  }) async {
    loaded.add((audioSource as UriAudioSource).uri);
    final wait = _pendingLoad = loading;
    loading = null;
    try {
      await wait?.future;
    } finally {
      _pendingLoad = null;
    }
    if (failLoad) throw PlayerException(1, 'decode', null);
    processingState = ProcessingState.ready;
    position = initialPosition ?? Duration.zero;
    return duration;
  }

  @override
  Future<void> play() async {
    if (engineRejectsPlay) return;
    playing = true;
  }

  @override
  Future<void> pause() async {
    playing = false;
  }

  @override
  Future<void> stop() async {
    stopCalls++;
    if (_pendingLoad case final wait? when !wait.isCompleted) {
      interruptedLoads++;
      wait.completeError(PlayerInterruptedException('stopped while loading'));
    }
    playing = false;
    processingState = ProcessingState.idle;
  }

  @override
  Future<void> setVolume(double volume) async {
    this.volume = volume;
  }

  @override
  Future<void> seek(Duration? position, {int? index}) async {
    this.position = position ?? Duration.zero;
    seeks.add(this.position);
    processingState = ProcessingState.ready;
  }

  void complete() {
    position = duration!;
    processingState = ProcessingState.completed;
    states.add(PlayerState(playing, processingState));
  }

  Future<void> close() async {
    await states.close();
    await errors.close();
  }

  @override
  Future<void> dispose() async => disposed = true;
}

class TestAudioSession extends Fake implements AudioSession {
  final interruptions = StreamController<AudioInterruptionEvent>.broadcast(
    sync: true,
  );
  final noisy = StreamController<void>.broadcast(sync: true);
  bool canActivate = true;
  bool failedRequestReleased = false;

  @override
  Future<bool> setActive(
    bool active, {
    AVAudioSessionSetActiveOptions? avAudioSessionSetActiveOptions,
    AndroidAudioFocusGainType? androidAudioFocusGainType,
    AndroidAudioAttributes? androidAudioAttributes,
    bool? androidWillPauseWhenDucked,
    AudioSessionConfiguration fallbackConfiguration =
        const AudioSessionConfiguration.music(),
  }) async {
    if (!active) failedRequestReleased = true;
    return !active || canActivate;
  }

  @override
  Stream<AudioInterruptionEvent> get interruptionEventStream =>
      interruptions.stream;
  @override
  Stream<void> get becomingNoisyEventStream => noisy.stream;

  Future<void> close() async {
    await interruptions.close();
    await noisy.close();
  }
}
