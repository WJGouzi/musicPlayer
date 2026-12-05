import 'dart:async';

import 'package:flutter/foundation.dart';

import 'audius_catalog.dart';
import 'track.dart';

enum SearchSource { all, local }

class MusicSearch extends ChangeNotifier {
  MusicSearch(this._catalog);

  final AudiusCatalog _catalog;
  Timer? _debounce;
  int _generation = 0;
  String query = '';
  SearchSource source = SearchSource.all;
  List<Track> online = const [];
  bool loading = false;
  String? error;

  Iterable<Track> localResults(Iterable<Track> tracks) sync* {
    if (query.isEmpty) return;
    yield* tracks.where((track) => track.matches(query));
  }

  void update({String? query, SearchSource? source, bool retry = false}) {
    final next = query?.trim() ?? this.query;
    final nextSource = source ?? this.source;
    if (!retry && next == this.query && nextSource == this.source) return;
    this.query = next;
    this.source = nextSource;
    _debounce?.cancel();
    final current = ++_generation;
    online = const [];
    error = null;
    loading =
        nextSource != SearchSource.local && next.isNotEmpty && _catalog.enabled;
    if (loading) {
      _debounce = Timer(
        Duration(milliseconds: retry ? 0 : 400),
        () => unawaited(_query(next, current)),
      );
    }
    notifyListeners();
  }

  Future<void> _query(String text, int generation) async {
    try {
      final result = await _catalog.search(text);
      if (generation != _generation) return;
      online = result;
    } on CatalogException catch (failure) {
      if (generation != _generation) return;
      error = failure.message;
    } finally {
      if (generation == _generation) {
        loading = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _generation++;
    super.dispose();
  }
}
