import 'dart:async';

import 'package:audio_service/audio_service.dart';
import 'package:audio_session/audio_session.dart';
import 'package:flutter/foundation.dart';
import 'package:just_audio/just_audio.dart';

import 'audius_catalog.dart';
import 'hifive_hot_catalog.dart';
import 'playback_queue.dart';
import 'track.dart';

typedef RecommendationLoader = Future<List<Track>> Function(Set<String> seen);

class MusicHandler extends BaseAudioHandler with QueueHandler, SeekHandler {
  MusicHandler(
    this._catalog,
    this._session, {
    AudioPlayer? player,
    AudioPlayer Function()? standbyPlayer,
    this.hotSongs,
  }) : _player = player ?? _createPlayer(),
       _standbyPlayer =
           standbyPlayer ?? (player == null ? _createPlayer : null) {
    _observePlayer(_player);
    _session.becomingNoisyEventStream.listen((_) => unawaited(pause()));
    _session.interruptionEventStream.listen(_interruption);
  }

  static AudioPlayer _createPlayer() => AudioPlayer(
    useProxyForRequestHeaders: false,
    handleInterruptions: false,
    handleAudioSessionActivation: false,
  );

  void _observePlayer(AudioPlayer engine) {
    engine.playerStateStream.listen((state) {
      if (!identical(_player, engine)) return;
      _publish();
      if (state.processingState == ProcessingState.completed &&
          !_loading &&
          !_ended) {
        final active = _active;
        if (active != null && _wantsPlayback) _continueAfter(active);
      }
    });
    engine.durationStream.listen((duration) {
      if (!identical(_player, engine)) return;
      final active = _queue.byId(_active);
      if (active != null && duration != null) {
        mediaItem.add(_media(active).copyWith(duration: duration));
      }
      _publish();
    });
    engine.playbackEventStream.listen((_) {
      if (identical(_player, engine)) _publish();
    });
    engine.positionStream.listen((position) {
      if (identical(_player, engine) && _preparedStream?.expired == true) {
        _prepareNextStream();
      }
    });
    engine.errorStream.listen((error) {
      if (!identical(_player, engine)) return;
      final active = _active;
      if (active != null && !_loading) {
        _continueAfter(active, error: '音频播放失败');
      }
    });
  }

  static const _audioFocusMessage = '系统暂时无法开始播放，请稍后重试';
  final AudiusCatalog _catalog;
  final HifiveHotCatalog? hotSongs;
  final AudioSession _session;
  AudioPlayer _player;
  final AudioPlayer Function()? _standbyPlayer;
  final _queue = PlaybackQueue();
  final _failedEntries = <int>{};
  final changes = ValueNotifier(0);

  Future<void> _operations = Future.value();
  int _selection = 0;
  Completer<void>? _loadCancellation;
  _PreparedStream? _preparedStream;
  _RecommendationSession? _recommendations;
  Completer<void>? _waitingForRecommendations;
  int? _loadedSelection;
  int _transportAction = 0;
  int? _active;
  bool _loading = false;
  bool _ended = false;
  bool _wantsPlayback = false;
  bool _pauseInterruption = false;
  bool _resumeAfterInterruption = false;
  String? message;

  List<QueueEntry> get entries => _queue.entries;
  List<QueueEntry> get upcomingEntries => _queue.upcomingEntries;
  QueueEntry? get selected => _queue.current;
  QueueEntry? get upcoming => _queue.next(automatic: true, advanceRound: false);
  bool get hasPrevious => _queue.previous(advance: false) != null;
  bool get hasNext {
    final next = _queue.next(advanceRound: false);
    return (next != null && next.id != selected?.id) ||
        (selected != null && _canExtend) ||
        (_queue.shuffle && repeat == RepeatMode.all && entries.length > 1);
  }

  bool get _canExtend =>
      repeat == RepeatMode.off && _recommendations?.exhausted == false;
  bool get extendingQueue => _recommendations?.request != null;
  bool get canRetryRecommendations =>
      _canExtend && _recommendations?.failed == true;

  Stream<Duration> get positionStream => _player.positionStream;
  Duration get position =>
      selected?.id == _active ? _player.position : Duration.zero;
  Duration? get duration => selected?.id == _active
      ? _player.duration ?? selected?.track.duration
      : selected?.track.duration;
  bool get playing => _wantsPlayback && !_ended;
  bool get seekingAvailable =>
      _active != null &&
      !_loading &&
      (duration ?? Duration.zero) > Duration.zero;
  bool get buffering =>
      _loading || _player.processingState == ProcessingState.buffering;
  bool get shuffle => _queue.shuffle;
  RepeatMode get repeat => _queue.repeat;

  Future<void> playTrack(
    Track track, {
    Iterable<Track> initialTracks = const [],
    QueueOrigin origin = QueueOrigin.manual,
    RecommendationLoader? recommendations,
    bool Function(Track)? allowsRecommendation,
  }) => _choose((_) {
    _recommendations = recommendations == null
        ? null
        : _RecommendationSession(recommendations, allowsRecommendation);
    if (origin == QueueOrigin.recommendation &&
        initialTracks.isNotEmpty &&
        entries.every((entry) => entry.origin != QueueOrigin.manual)) {
      _queue.removeWhere((_) => true);
    }
    return _queue.findOrInsert(
      track,
      initialTracks: initialTracks,
      origin: origin,
    );
  });

  Future<void> playCollection(
    Track track,
    List<Track> tracks, {
    required QueueOrigin origin,
  }) => _choose((_) {
    _recommendations = null;
    _queue.removeWhere((_) => true);
    return _queue.findOrInsert(track, initialTracks: tracks, origin: origin);
  });

  Future<void> filterAutomaticQueue(
    bool Function(QueueEntry) keep, {
    Track? skipDisliked,
  }) {
    final current = selected;
    final skip = skipDisliked != null && current?.track.key == skipDisliked.key;
    final selection = skip ? ++_selection : _selection;
    final transport = _transportAction;
    if (skip) {
      _cancelLoading();
      _resumeAfterInterruption = false;
    }
    return _serialize(() async {
      _queue.filterAutomaticEntries(keep);
      if (!skip || selection != _selection || selected?.id != current?.id) {
        _publish();
        return;
      }

      final rejected = entries
          .where((entry) => entry.track.key == skipDisliked.key)
          .map((entry) => entry.id)
          .toSet();
      var next = _queue.next(excluding: rejected);
      if (next == null && _canExtend) {
        await _player.pause();
        next = await _nextRecommendation(
          selection,
          excluding: rejected,
          retry: true,
        );
        if (selection != _selection) return;
      }
      _queue.removeWhere((entry) => rejected.contains(entry.id));
      _failedEntries.clear();
      message = null;
      if (next != null) {
        if (transport == _transportAction) _wantsPlayback = true;
        await _switchTo(next, selection);
        return;
      }

      _active = null;
      _wantsPlayback = false;
      _ended = true;
      _cancelPreparedStream();
      mediaItem.add(null);
      message = '已跳过，没有下一首';
      await _player.stop();
      _publish();
    });
  }

  Future<void> selectEntry(int id) => _queue.byId(id) == null
      ? Future.value()
      : _choose((_) => _queue.byId(id));

  Future<void> enqueue(Track track) => _serialize(() async {
    _queue.add(track);
    _publish();
  });

  Future<void> removeEntry(int id) => _serialize(() async {
    if (selected?.id == id) return;
    _queue.removeWhere((entry) => entry.id == id);
    _publish();
  });

  Future<void> reorder(int from, int to) {
    final items = entries;
    if (from == to ||
        from < 0 ||
        to < 0 ||
        from >= items.length ||
        to >= items.length) {
      return Future.value();
    }
    final dragged = items[from].id;
    final anchor = items[to].id;
    return _serialize(() async {
      final currentItems = entries;
      final oldIndex = currentItems.indexWhere((entry) => entry.id == dragged);
      final anchorIndex = currentItems.indexWhere(
        (entry) => entry.id == anchor,
      );
      if (oldIndex == -1 || anchorIndex == -1) return;
      final insertion = anchorIndex + (from < to ? 1 : 0);
      _queue.reorder(oldIndex, insertion - (oldIndex < insertion ? 1 : 0));
      _publish();
    });
  }

  Future<void> reorderUpcoming(
    QueueEntry dragged,
    QueueEntry anchor, {
    required bool after,
  }) => _serialize(() async {
    if (dragged.id == selected?.id || anchor.id == selected?.id) return;
    _queue.reorderUpcoming(dragged, anchor, after: after);
    _publish();
  });

  Future<void> removeLocal(Track track, Future<void> Function() delete) =>
      _serialize(() async {
        final active = selected;
        final isCurrent = active?.track.key == track.key;
        final resume = _wantsPlayback;
        final transport = _transportAction;
        final selection = _selection;
        final previousPosition = position;
        if (isCurrent) {
          _active = null;
          await _player.stop();
        }
        try {
          await delete();
        } on Exception {
          if (isCurrent && active != null) {
            _failedEntries.remove(active.id);
            await _switchTo(
              active,
              selection,
              initialPosition: previousPosition,
            );
          }
          rethrow;
        }
        final excluded = entries
            .where((entry) => entry.track.key == track.key)
            .map((entry) => entry.id)
            .toSet();
        final successor = isCurrent ? _queue.next(excluding: excluded) : null;
        _queue.removeWhere((entry) => excluded.contains(entry.id));
        _failedEntries.removeAll(excluded);
        if (isCurrent) {
          _resumeAfterInterruption = false;
          if (transport == _transportAction) {
            _wantsPlayback = resume && successor != null;
          }
          mediaItem.add(null);
        }
        _publish();
        if (successor != null) await _switchTo(successor, selection);
      });

  @override
  Future<void> play() {
    _transportAction++;
    _wantsPlayback = true;
    return _serialize(() async {
      if (!_wantsPlayback) return;
      final entry = selected ?? entries.firstOrNull;
      if (entry == null) {
        _wantsPlayback = false;
        _publish();
        return;
      }
      if (_active != entry.id) {
        _failedEntries.clear();
        await _switchTo(entry, _selection);
      } else {
        if (_ended) {
          _ended = false;
          await _player.seek(Duration.zero);
        }
        _publish();
        await _startNativePlayback(entry.id);
      }
    });
  }

  @override
  Future<void> pause() {
    _transportAction++;
    _resumeAfterInterruption = false;
    _wantsPlayback = false;
    _publish();
    return _serialize(_player.pause);
  }

  @override
  Future<void> stop() {
    _selection++;
    _cancelLoading();
    _cancelPreparedStream();
    _transportAction++;
    _resumeAfterInterruption = false;
    _wantsPlayback = false;
    return _serialize(() async {
      _active = null;
      _loading = false;
      _ended = false;
      await _player.stop();
      await _session.setActive(false).onError<Exception>((_, _) => false);
      _publish();
    });
  }

  @override
  Future<void> seek(Duration position) {
    final selection = _selection;
    final active = _active;
    if (!seekingAvailable || _loadedSelection != selection) {
      return Future.value();
    }
    return _serialize(() async {
      if (!seekingAvailable || selection != _selection || _active != active) {
        return;
      }
      final end = duration!;
      if (_ended) _ended = false;
      await _player.seek(
        position < Duration.zero
            ? Duration.zero
            : (position > end ? end : position),
      );
      _publish();
    });
  }

  @override
  Future<void> skipToNext() => hasNext
      ? _choose((current) async {
          final next =
              _queue.next() ??
              await _nextRecommendation(_selection, retry: true);
          return next?.id == current?.id ? null : next;
        })
      : Future.value();

  @override
  Future<void> skipToPrevious() => hasPrevious
      ? _choose((_) => _queue.previous(), backwards: true)
      : Future.value();

  @override
  Future<void> skipToQueueItem(int index) {
    final items = entries;
    return index >= 0 && index < items.length
        ? selectEntry(items[index].id)
        : Future.value();
  }

  @override
  Future<void> setRepeatMode(AudioServiceRepeatMode repeatMode) =>
      _serialize(() async {
        _queue.repeat = switch (repeatMode) {
          AudioServiceRepeatMode.one => RepeatMode.one,
          AudioServiceRepeatMode.all ||
          AudioServiceRepeatMode.group => RepeatMode.all,
          _ => RepeatMode.off,
        };
        _publish();
      });

  @override
  Future<void> setShuffleMode(AudioServiceShuffleMode shuffleMode) =>
      _serialize(() async {
        _queue.shuffleEnabled(shuffleMode != AudioServiceShuffleMode.none);
        _publish();
      });

  void clearMessage() {
    message = null;
    _publish();
  }

  Future<void> _choose(
    FutureOr<QueueEntry?> Function(QueueEntry? current) choose, {
    bool backwards = false,
  }) {
    final selection = ++_selection;
    _cancelLoading();
    final transport = _transportAction;
    _resumeAfterInterruption = false;
    return _serialize(() async {
      if (selection != _selection) return;
      final current = selected;
      final entry = await choose(current);
      if (selection != _selection) return;
      if (entry == null) {
        if (_active != null) {
          _loadedSelection = selection;
        } else if (selected case final pending? when _wantsPlayback) {
          _failedEntries.clear();
          await _switchTo(pending, selection);
        }
        return;
      }
      if (transport == _transportAction) _wantsPlayback = true;
      _failedEntries.clear();
      message = null;
      await _switchTo(
        entry,
        selection,
        backwardsFrom: backwards ? current?.id : null,
      );
    });
  }

  Future<void> _serialize(Future<void> Function() task) {
    final result = _operations.then((_) => task());
    _operations = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  void _cancelLoading() {
    _loadCancellation?.complete();
    _loadCancellation = null;
    _waitingForRecommendations?.complete();
    _waitingForRecommendations = null;
  }

  Future<List<Track>?> _requestRecommendations(_RecommendationSession session) {
    if (session.request case final existing?) return existing;
    session.seen.addAll(entries.map((entry) => entry.track.key));
    final request = session.request =
        Future.sync(() => session.load(Set.unmodifiable(session.seen)))
            .then<List<Track>?>(
              (tracks) => tracks,
              onError: (Object _, StackTrace _) => null,
            );
    unawaited(
      request.then(
        (tracks) => _serialize(() async {
          if (_takeRecommendations(session, request, tracks)) _publish();
        }),
      ),
    );
    return request;
  }

  bool _takeRecommendations(
    _RecommendationSession session,
    Future<List<Track>?> request,
    List<Track>? tracks,
  ) {
    if (!identical(_recommendations, session) ||
        !identical(session.request, request)) {
      return false;
    }
    session.request = null;
    session.failed = tracks == null;
    session.exhausted = tracks?.isEmpty == true;
    session.seen.addAll(entries.map((entry) => entry.track.key));
    for (final track in tracks ?? const <Track>[]) {
      if ((session.allows?.call(track) ?? true) &&
          session.seen.add(track.key)) {
        _queue.add(track, origin: QueueOrigin.recommendation);
      }
    }
    return true;
  }

  Future<QueueEntry?> _nextRecommendation(
    int selection, {
    Set<int> excluding = const {},
    bool retry = false,
  }) async {
    final session = _recommendations;
    if (session == null || !_canExtend || (session.failed && !retry)) {
      return null;
    }
    final waiting = _waitingForRecommendations = Completer<void>();
    final request = _requestRecommendations(session);
    _publish();
    final tracks = await Future.any<List<Track>?>([
      request,
      waiting.future.then((_) => null),
    ]);
    if (identical(_waitingForRecommendations, waiting)) {
      _waitingForRecommendations = null;
    }
    if (selection != _selection) return null;
    _takeRecommendations(session, request, tracks);
    final next = _queue.next(excluding: excluding);
    if (next == null) {
      message = session.failed ? '暂时无法加载更多歌曲，点下一首重试' : '暂无更多可播放歌曲';
      _publish();
    }
    return next;
  }

  void _prepareRecommendations() {
    final session = _recommendations;
    if (session != null &&
        _canExtend &&
        !session.failed &&
        session.request == null &&
        _wantsPlayback &&
        selected != null &&
        upcomingEntries.length <= 2) {
      _requestRecommendations(session);
    }
  }

  void _cancelPreparedStream() {
    _preparedStream?.cancel();
    _preparedStream = null;
  }

  void _prepareNextStream() {
    final current = selected;
    if (current == null || !_wantsPlayback || current.id != _active) {
      _cancelPreparedStream();
      return;
    }
    final next = _queue.next(advanceRound: false);
    var refresh = false;
    if (_preparedStream case final prepared?
        when prepared.entryId == next?.id) {
      final elapsed = position;
      final total = duration;
      refresh =
          prepared.expired &&
          !prepared.refreshed &&
          total != null &&
          elapsed > Duration.zero &&
          total - elapsed <= const Duration(seconds: 18);
      if (!refresh) return;
    }
    _cancelPreparedStream();
    if (next != null &&
        next.track.source == TrackSource.audius &&
        next.track.key != current.track.key &&
        _catalog.enabled &&
        _player.playing &&
        _player.processingState == ProcessingState.ready) {
      _preparedStream = _PreparedStream(
        next,
        _catalog,
        _standbyPlayer,
        refreshed: refresh,
      );
    }
  }

  Future<void> _loadAudio(
    Uri uri,
    Duration? position,
    Future<void> cancelled,
  ) => Future.any<void>([
    _player
        .setAudioSource(AudioSource.uri(uri), initialPosition: position)
        .timeout(const Duration(seconds: 15)),
    cancelled,
  ]);

  Future<void> _switchTo(
    QueueEntry first,
    int selection, {
    Duration initialPosition = Duration.zero,
    int? backwardsFrom,
  }) async {
    QueueEntry? candidate = first;
    while (candidate != null &&
        selection == _selection &&
        !_failedEntries.contains(candidate.id)) {
      final entry = candidate;
      final cancellation = _loadCancellation = Completer<void>();
      final prepared = _preparedStream;
      _preparedStream = null;
      if (prepared?.entryId != entry.id) prepared?.cancel();
      _queue.select(entry);
      _loading = true;
      _ended = false;
      _active = null;
      mediaItem.add(_media(entry));
      _publish();
      try {
        await _player.pause();
        if (selection != _selection) break;
        final track = entry.track;
        final position = entry.id == first.id ? initialPosition : null;
        final ready = prepared?.takeReadyPlayer(entry.id);
        if (ready != null) {
          final previous = _player;
          final volume = previous.volume;
          _player = ready;
          _observePlayer(ready);
          unawaited(previous.dispose());
          if (volume != ready.volume) await ready.setVolume(volume);
          if (position != null && position > Duration.zero) {
            await ready.seek(position);
          }
        } else {
          final cached = await prepared?.takeAddress(cancellation.future);
          if (selection != _selection) break;
          final uri =
              track.fileUri ??
              cached ??
              await _resolveStream(track, cancellation.future);
          if (selection != _selection) break;
          try {
            await _loadAudio(uri, position, cancellation.future);
          } on PlayerException {
            if (selection != _selection) break;
            if (cached == null) rethrow;
            final fresh = await _catalog.streamUri(
              track,
              cancelled: cancellation.future,
            );
            if (selection != _selection) break;
            await _loadAudio(fresh, position, cancellation.future);
          }
        }
        if (selection != _selection) break;
        _active = entry.id;
        _loadedSelection = selection;
        _loading = false;
        mediaItem.add(
          _media(entry).copyWith(duration: _player.duration ?? track.duration),
        );
        _publish();
        if (_wantsPlayback && selection == _selection) {
          await _startNativePlayback(entry.id);
        }
        return;
      } on Exception catch (error) {
        if (selection != _selection) break;
        if (error is TimeoutException) await _player.stop();
        if (selection != _selection) break;
        final reason = switch (error) {
          CatalogException() => error.message,
          TimeoutException() => '加载超时',
          _ => '音频无法打开或解码',
        };
        message = '${entry.track.title} · $reason';
        _failedEntries.add(entry.id);
        candidate = backwardsFrom == null
            ? _queue.next(excluding: _failedEntries, automatic: true)
            : _queue.previous(excluding: {..._failedEntries, backwardsFrom});
      } finally {
        prepared?.cancel();
        _loadCancellation = null;
        if (cancellation.isCompleted) await _player.stop();
      }
    }
    _loading = false;
    if (selection == _selection) {
      _wantsPlayback = false;
      await _player.stop();
    }
    _publish();
  }

  Future<Uri> _resolveStream(Track track, Future<void> cancelled) async {
    switch (track.source) {
      case TrackSource.openRecordings:
        throw const CatalogException('曲目暂不可播放');
      case TrackSource.hifive:
        final catalog = hotSongs;
        if (catalog == null) throw const CatalogException('曲目暂不可播放');
        return catalog.streamUri(track, cancelled: cancelled);
      case TrackSource.audius:
        return _catalog.streamUri(track, cancelled: cancelled);
      case TrackSource.local:
        throw const CatalogException('本地音频文件不可用');
    }
  }

  Future<void> _startNativePlayback(int entryId) async {
    final selection = _selection;
    final transport = _transportAction;
    var granted = false;
    if (!_pauseInterruption) {
      granted = await _session
          .setActive(true)
          .onError<Exception>((_, _) => false);
      if (!granted) {
        // audio_session can retain a rejected Android focus request until abandoned.
        await _session.setActive(false).onError<Exception>((_, _) => false);
      }
    }
    if (selection != _selection ||
        transport != _transportAction ||
        _active != entryId ||
        !_wantsPlayback) {
      return;
    }
    if (!granted) {
      _wantsPlayback = false;
      message = _audioFocusMessage;
      _publish();
      return;
    }
    if (message == _audioFocusMessage) {
      message = null;
      _publish();
    }
    unawaited(
      _player.play().catchError((Object _, StackTrace _) {
        if (selection == _selection && _active == entryId) {
          _continueAfter(entryId, error: '无法开始播放');
        }
      }),
    );
    _prepareNextStream();
  }

  void _continueAfter(int entryId, {String? error}) {
    final selection = _selection;
    unawaited(
      _serialize(() async {
        if (selection != _selection || _active != entryId || _ended) return;
        if (error != null) {
          message = '${selected!.track.title} · $error';
          _failedEntries.add(entryId);
        } else if (_player.processingState != ProcessingState.completed) {
          return;
        } else {
          _failedEntries.clear();
        }
        final next = _wantsPlayback
            ? _queue.next(excluding: _failedEntries, automatic: true) ??
                  await _nextRecommendation(
                    selection,
                    excluding: _failedEntries,
                  )
            : null;
        if (selection != _selection) return;
        if (next != null && _wantsPlayback) {
          await _switchTo(next, selection);
        } else {
          _ended = true;
          _wantsPlayback = false;
          final excluded = _queue.currentExcluded;
          if (excluded) {
            _queue.removeWhere((entry) => entry.id == entryId);
            _failedEntries.remove(entryId);
            mediaItem.add(null);
          }
          if (error == null && !excluded) {
            await _player.pause();
          } else {
            _active = null;
            await _player.stop();
          }
          _publish();
        }
      }),
    );
  }

  void _interruption(AudioInterruptionEvent event) {
    if (event.type != AudioInterruptionType.duck) {
      _pauseInterruption =
          event.begin && event.type == AudioInterruptionType.pause;
    }
    if (event.begin) {
      if (event.type == AudioInterruptionType.duck) {
        unawaited(_player.setVolume(0.25));
        return;
      }
      final resume =
          event.type == AudioInterruptionType.pause &&
          _wantsPlayback &&
          _player.playing;
      if (!resume &&
          event.type == AudioInterruptionType.pause &&
          _resumeAfterInterruption) {
        return;
      }
      _transportAction++;
      _wantsPlayback = false;
      _resumeAfterInterruption = resume;
      _publish();
      unawaited(_serialize(_player.pause));
    } else if (event.type == AudioInterruptionType.duck) {
      unawaited(_player.setVolume(1));
    } else if (event.type == AudioInterruptionType.pause &&
        _resumeAfterInterruption) {
      _resumeAfterInterruption = false;
      unawaited(play());
    }
  }

  MediaItem _media(QueueEntry entry) => MediaItem(
    id: entry.id.toString(),
    title: entry.track.title,
    artist: entry.track.artist,
    duration: entry.track.duration,
    artUri: entry.track.artwork?.scheme == 'file' ? entry.track.artwork : null,
  );

  void _publish() {
    _prepareRecommendations();
    _prepareNextStream();
    final items = entries;
    final publishedQueue = queue.value;
    if (!listEquals(
      publishedQueue.map((item) => item.id).toList(),
      items.map((entry) => entry.id.toString()).toList(),
    )) {
      queue.add(items.map(_media).toList(growable: false));
    }
    final previous = hasPrevious;
    final next = hasNext;
    final canPlay = items.isNotEmpty;
    playbackState.add(
      PlaybackState(
        controls: [
          if (previous) MediaControl.skipToPrevious,
          if (canPlay) playing ? MediaControl.pause : MediaControl.play,
          if (next) MediaControl.skipToNext,
        ],
        systemActions: {if (seekingAvailable) MediaAction.seek},
        processingState: _loading
            ? AudioProcessingState.loading
            : _active == null
            ? AudioProcessingState.idle
            : switch (_player.processingState) {
                ProcessingState.idle => AudioProcessingState.idle,
                ProcessingState.loading => AudioProcessingState.loading,
                ProcessingState.buffering => AudioProcessingState.buffering,
                ProcessingState.ready => AudioProcessingState.ready,
                ProcessingState.completed => AudioProcessingState.completed,
              },
        playing: playing,
        updatePosition: position,
        bufferedPosition: _active != null
            ? _player.bufferedPosition
            : Duration.zero,
        speed: 1,
        queueIndex: selected == null
            ? null
            : items.indexWhere((entry) => entry.id == selected!.id),
        repeatMode: switch (repeat) {
          RepeatMode.off => AudioServiceRepeatMode.none,
          RepeatMode.one => AudioServiceRepeatMode.one,
          RepeatMode.all => AudioServiceRepeatMode.all,
        },
        shuffleMode: shuffle
            ? AudioServiceShuffleMode.all
            : AudioServiceShuffleMode.none,
      ),
    );
    changes.value++;
  }
}

class _RecommendationSession {
  _RecommendationSession(this.load, this.allows);

  final RecommendationLoader load;
  final bool Function(Track)? allows;
  final seen = <String>{};
  Future<List<Track>?>? request;
  bool failed = false;
  bool exhausted = false;
}

class _PreparedStream {
  _PreparedStream(
    QueueEntry entry,
    AudiusCatalog catalog,
    AudioPlayer Function()? createPlayer, {
    required this.refreshed,
  }) : entryId = entry.id {
    _expiry = Timer(const Duration(seconds: 30), () {
      expired = true;
      cancel();
    });
    final address = _address = catalog.streamUri(
      entry.track,
      cancelled: _cancellation.future,
    );
    unawaited(
      address.then<void>(
        (uri) {
          if (createPlayer != null && !_cancellation.isCompleted) {
            unawaited(_warmAudio(uri, createPlayer));
          }
        },
        onError: (Object _, StackTrace _) {
          _address = null;
        },
      ),
    );
  }

  final int entryId;
  final bool refreshed;
  bool expired = false;
  final _cancellation = Completer<void>();
  late final Timer _expiry;
  Future<Uri>? _address;
  AudioPlayer? _audio;
  bool _ready = false;

  Future<void> _warmAudio(Uri uri, AudioPlayer Function() createPlayer) async {
    final engine = _audio = createPlayer();
    try {
      await engine
          .setAudioSource(AudioSource.uri(uri))
          .timeout(const Duration(seconds: 15));
      _ready = identical(_audio, engine);
    } catch (_) {
      if (identical(_audio, engine)) {
        _audio = null;
        await engine.dispose();
      }
    }
  }

  AudioPlayer? takeReadyPlayer(int id) {
    final audio = _audio;
    if (id != entryId ||
        !_ready ||
        audio?.processingState != ProcessingState.ready) {
      return null;
    }
    _audio = null;
    return audio;
  }

  Future<Uri?> takeAddress(Future<void> cancelled) async {
    final address = _address;
    if (address == null) return null;
    try {
      return await Future.any<Uri?>([
        address,
        cancelled.then<Uri?>((_) => null),
      ]);
    } finally {
      cancel();
    }
  }

  void cancel() {
    _expiry.cancel();
    _address = null;
    final audio = _audio;
    _audio = null;
    if (audio != null) unawaited(audio.dispose());
    if (!_cancellation.isCompleted) _cancellation.complete();
  }
}
