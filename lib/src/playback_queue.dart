import 'dart:math';

import 'track.dart';

enum RepeatMode { off, all, one }

enum QueueOrigin { manual, recommendation, favorites }

class QueueEntry {
  const QueueEntry(this.id, this.track, {this.origin = QueueOrigin.manual});

  final int id;
  final Track track;
  final QueueOrigin origin;
}

class PlaybackQueue {
  PlaybackQueue({Random? random}) : _random = random ?? Random();

  final Random _random;
  final List<QueueEntry> _entries = [];
  final List<int> _pendingShuffle = [];
  final List<int> _history = [];
  int _serial = 0;
  int? _currentId;
  int? _excludedCurrentId;
  bool shuffle = false;
  RepeatMode repeat = RepeatMode.off;

  List<QueueEntry> get entries => List.unmodifiable(_entries);
  QueueEntry? get current => byId(_currentId);
  List<QueueEntry> get upcomingEntries {
    if (shuffle) {
      final byId = {for (final entry in _entries) entry.id: entry};
      return [for (final id in _pendingShuffle) ?byId[id]];
    }
    final index = _entries.indexWhere((entry) => entry.id == _currentId);
    return _entries.skip(index + 1).toList();
  }

  void reorderUpcoming(
    QueueEntry dragged,
    QueueEntry anchor, {
    required bool after,
  }) {
    if (shuffle) {
      if (!_pendingShuffle.contains(anchor.id) ||
          !_pendingShuffle.remove(dragged.id)) {
        return;
      }
      _pendingShuffle.insert(
        _pendingShuffle.indexOf(anchor.id) + (after ? 1 : 0),
        dragged.id,
      );
      return;
    }
    final from = _entries.indexOf(dragged);
    if (from < 0 || !_entries.contains(anchor)) return;
    _entries.removeAt(from);
    _entries.insert(_entries.indexOf(anchor) + (after ? 1 : 0), dragged);
  }

  bool get currentExcluded =>
      _excludedCurrentId != null && _excludedCurrentId == _currentId;

  QueueEntry? byId(int? id) =>
      _entries.where((entry) => entry.id == id).firstOrNull;

  QueueEntry add(
    Track track, {
    bool afterCurrent = false,
    QueueOrigin origin = QueueOrigin.manual,
  }) {
    final entry = QueueEntry(_serial++, track, origin: origin);
    final currentIndex = _entries.indexWhere((item) => item.id == _currentId);
    _entries.insert(
      afterCurrent && currentIndex >= 0 ? currentIndex + 1 : _entries.length,
      entry,
    );
    if (shuffle) {
      _pendingShuffle.insert(
        _random.nextInt(_pendingShuffle.length + 1),
        entry.id,
      );
    }
    return entry;
  }

  QueueEntry findOrInsert(
    Track track, {
    Iterable<Track> initialTracks = const [],
    QueueOrigin origin = QueueOrigin.manual,
  }) {
    if (_entries.isEmpty) {
      final seen = <String>{};
      for (final candidate in initialTracks) {
        if (seen.add(candidate.key)) add(candidate, origin: origin);
      }
    }
    final playing = current;
    if (playing?.track.key == track.key && playing?.id != _excludedCurrentId) {
      return playing!;
    }
    return _entries
            .where(
              (entry) =>
                  entry.id != _excludedCurrentId &&
                  entry.track.key == track.key,
            )
            .firstOrNull ??
        add(track, afterCurrent: true, origin: origin);
  }

  void select(QueueEntry entry) {
    if (_excludedCurrentId case final excluded? when excluded != entry.id) {
      removeWhere((item) => item.id == excluded);
    }
    if (shuffle && _currentId != entry.id) {
      if (_currentId case final previous?) {
        _history
          ..remove(previous)
          ..add(previous);
      }
      _pendingShuffle.remove(entry.id);
    }
    _currentId = entry.id;
  }

  void shuffleEnabled(bool enabled) {
    if (shuffle == enabled) return;
    shuffle = enabled;
    _history.clear();
    _pendingShuffle.clear();
    if (enabled) _prepareShuffle();
  }

  void _prepareShuffle() {
    _pendingShuffle
      ..addAll(
        _entries
            .where((entry) => entry.id != _currentId)
            .map((entry) => entry.id),
      )
      ..shuffle(_random);
  }

  QueueEntry? next({
    Set<int> excluding = const {},
    bool automatic = false,
    bool advanceRound = true,
  }) {
    bool eligible(int id) =>
        id != _excludedCurrentId && !excluding.contains(id);
    final playing = current;
    if (automatic &&
        repeat == RepeatMode.one &&
        playing != null &&
        eligible(playing.id)) {
      return playing;
    }

    if (shuffle) {
      final nextId = _pendingShuffle.where(eligible).firstOrNull;
      if (nextId != null) return byId(nextId);
      if (repeat == RepeatMode.all) {
        if (!advanceRound) return null;
        _pendingShuffle.clear();
        _prepareShuffle();
        return byId(_pendingShuffle.where(eligible).firstOrNull) ??
            (playing != null && eligible(playing.id) ? playing : null);
      }
      return null;
    }

    final index = _entries.indexWhere((entry) => entry.id == _currentId);
    return _entries
            .skip(index + 1)
            .where((entry) => eligible(entry.id))
            .firstOrNull ??
        (repeat == RepeatMode.all
            ? _entries
                  .take(index + 1)
                  .where((entry) => eligible(entry.id))
                  .firstOrNull
            : null);
  }

  QueueEntry? previous({Set<int> excluding = const {}, bool advance = true}) {
    if (shuffle) {
      final previous = byId(
        _history.reversed.where((id) => !excluding.contains(id)).firstOrNull,
      );
      if (previous == null || !advance) return previous;
      _history.remove(previous.id);
      if (_currentId case final last?) _pendingShuffle.insert(0, last);
      _currentId = previous.id;
      _pendingShuffle.remove(previous.id);
      return previous;
    }
    final index = _entries.indexWhere((entry) => entry.id == _currentId);
    if (index == -1) return null;
    final count = repeat == RepeatMode.all ? _entries.length - 1 : index;
    for (var offset = 1; offset <= count; offset++) {
      final entry = _entries[(index - offset) % _entries.length];
      if (entry.id != _excludedCurrentId && !excluding.contains(entry.id)) {
        return entry;
      }
    }
    return null;
  }

  void filterAutomaticEntries(bool Function(QueueEntry) keep) {
    final playing = current;
    _excludedCurrentId = playing != null && !keep(playing) ? playing.id : null;
    // The current song can finish, but it cannot repeat or enter shuffle history.
    removeWhere((entry) => entry.id != playing?.id && !keep(entry));
  }

  void removeWhere(bool Function(QueueEntry) predicate) {
    final ids = _entries.where(predicate).map((entry) => entry.id).toSet();
    _entries.removeWhere((entry) => ids.contains(entry.id));
    _pendingShuffle.removeWhere(ids.contains);
    _history.removeWhere(ids.contains);
    if (ids.contains(_currentId)) _currentId = null;
    if (ids.contains(_excludedCurrentId)) _excludedCurrentId = null;
  }

  void reorder(int oldIndex, int newIndex) {
    final entry = _entries.removeAt(oldIndex);
    _entries.insert(newIndex, entry);
  }
}
