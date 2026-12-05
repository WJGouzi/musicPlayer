import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:audio_service/audio_service.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart' show SystemUiOverlayStyle;
import 'package:material_ui/material_ui.dart' hide RepeatMode;
import 'package:url_launcher/url_launcher.dart';

import 'app_theme.dart';
import 'audius_catalog.dart';
import 'discover_carousel.dart';
import 'discovery_pager.dart';
import 'hifive_hot_catalog.dart';
import 'local_library.dart';
import 'music_handler.dart';
import 'playback_queue.dart';
import 'player_lyrics.dart';
import 'preferences.dart';
import 'search.dart';
import 'song_language.dart';
import 'song_pool.dart';
import 'track.dart';

class TingyuApp extends StatefulWidget {
  const TingyuApp({
    super.key,
    required this.library,
    required this.catalog,
    required this.player,
    this.preferences,
    this.discoverySnapshot,
  });

  final LocalLibrary library;
  final AudiusCatalog catalog;
  final MusicHandler player;
  final AppPreferences? preferences;
  final AudiusDiscoverySnapshot? discoverySnapshot;

  @override
  State<TingyuApp> createState() => _TingyuAppState();
}

class _TingyuAppState extends State<TingyuApp> {
  late final _internalPreferences = AppPreferences();

  @override
  void dispose() {
    _internalPreferences.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final preferences = widget.preferences ?? _internalPreferences;
    return ListenableBuilder(
      listenable: preferences,
      builder: (context, _) => MaterialApp(
        title: '听屿',
        debugShowCheckedModeBanner: false,
        theme: preferences.theme.data,
        builder: (context, child) {
          final theme = Theme.of(context);
          final dark = theme.brightness == Brightness.dark;
          final overlay = dark
              ? SystemUiOverlayStyle.light
              : SystemUiOverlayStyle.dark;
          return AnnotatedRegion<SystemUiOverlayStyle>(
            value: overlay.copyWith(
              systemNavigationBarColor: theme.scaffoldBackgroundColor,
              systemNavigationBarIconBrightness: dark
                  ? Brightness.light
                  : Brightness.dark,
              systemNavigationBarContrastEnforced: false,
            ),
            child: child!,
          );
        },
        home: _Home(
          library: widget.library,
          catalog: widget.catalog,
          player: widget.player,
          preferences: preferences,
          discoverySnapshot: widget.discoverySnapshot,
        ),
      ),
    );
  }
}

enum _Page {
  discover('发现'),
  library('音乐库'),
  search('搜索'),
  localSearch('搜索本地音乐'),
  local('本地音乐'),
  favorites('我喜欢的歌曲'),
  settings('设置'),
  appearance('外观主题'),
  playback('播放方式');

  const _Page(this.title);
  final String title;
}

enum _DiscoverSection {
  hot('热门'),
  personalized('为你推荐'),
  upcoming('接下来');

  const _DiscoverSection(this.label);
  final String label;
}

class _Home extends StatefulWidget {
  const _Home({
    required this.library,
    required this.catalog,
    required this.player,
    required this.preferences,
    required this.discoverySnapshot,
  });

  final LocalLibrary library;
  final AudiusCatalog catalog;
  final MusicHandler player;
  final AppPreferences preferences;
  final AudiusDiscoverySnapshot? discoverySnapshot;

  @override
  State<_Home> createState() => _HomeState();
}

class _HomeState extends State<_Home> {
  late final MusicSearch _search = MusicSearch(widget.catalog);
  final _searchField = TextEditingController();
  final _localSearchField = TextEditingController();
  final _searchFocus = FocusNode();
  int _tab = 0;
  final _pages = <_Page>[];
  _DiscoverSection _discoverSection = _DiscoverSection.hot;
  bool _libraryLoading = true;
  bool _importing = false;
  bool _discoverLoading = false;
  String? _libraryError;
  bool _partialPoolFailure = false;
  List<Track> _trending = const [];
  List<Track> _hotTracks = const [];
  final _languageTracks = <SongLanguage, List<Track>>{};
  final _genreCharts = <String, List<Track>>{};
  final _loadingGenres = <String>{};

  HifiveHotCatalog? get _hotSongs => _player.hotSongs;

  _Page get _page =>
      _pages.lastOrNull ?? (_tab == 0 ? _Page.discover : _Page.library);

  MusicHandler get _player => widget.player;
  LocalLibrary get _library => widget.library;

  @override
  void initState() {
    super.initState();
    unawaited(_loadLibrary());
    unawaited(_discover());
  }

  @override
  void dispose() {
    _search.dispose();
    _searchField.dispose();
    _localSearchField.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  Future<void> _loadLibrary() async {
    setState(() {
      _libraryLoading = true;
      _libraryError = null;
    });
    try {
      await _library.load();
    } on FileSystemException {
      if (mounted) setState(() => _libraryError = '无法打开本地曲库');
    } finally {
      if (mounted) setState(() => _libraryLoading = false);
    }
  }

  Future<void> _discover() async {
    if (_discoverLoading) return;
    setState(() {
      _discoverLoading = true;
      _partialPoolFailure = false;
    });
    final hotSongs = _hotSongs;
    try {
      await Future.wait([
        if (widget.catalog.enabled) ...[
          _loadTrending(),
          for (final language in [
            SongLanguage.chinese,
            SongLanguage.english,
            SongLanguage.other,
          ])
            _loadLanguageTracks(language),
        ],
        if (hotSongs != null && hotSongs.enabled) _loadHotEdition(hotSongs),
        _loadSimilar(refresh: true),
      ]);
    } finally {
      if (mounted) setState(() => _discoverLoading = false);
    }
  }

  List<String> get _preferredGenres =>
      preferredAudiusGenres(widget.preferences.likedTracks);

  Future<void> _loadSimilar({bool refresh = false}) async {
    if (!widget.catalog.enabled) return;
    if (refresh) _genreCharts.clear();
    await Future.wait([
      for (final genre in _preferredGenres)
        if (!_genreCharts.containsKey(genre) && _loadingGenres.add(genre))
          _loadGenreChart(genre),
    ]);
  }

  Future<void> _loadGenreChart(String genre) async {
    try {
      final tracks = await widget.catalog.trending(genre: genre);
      if (mounted) setState(() => _genreCharts[genre] = tracks);
    } on CatalogException {
      // A genre chart can fail independently of the main recommendations.
    } finally {
      _loadingGenres.remove(genre);
    }
  }

  Future<void> _loadTrending() async {
    try {
      final tracks = await widget.catalog.trending();
      if (mounted) setState(() => _trending = tracks);
    } on CatalogException {
      if (mounted) setState(() => _partialPoolFailure = true);
    }
  }

  Future<void> _loadLanguageTracks(SongLanguage language) async {
    try {
      final tracks = await widget.catalog.popularInLanguage(language);
      if (mounted) setState(() => _languageTracks[language] = tracks);
    } on CatalogException {
      // The weekly chart and the other languages remain available.
    }
  }

  Future<void> _loadHotEdition(HifiveHotCatalog catalog) async {
    try {
      final edition = await catalog.edition();
      if (mounted) setState(() => _hotTracks = edition.tracks);
    } on CatalogException {
      if (!mounted) return;
      setState(() {
        _hotTracks = const [];
        _partialPoolFailure = true;
      });
    }
  }

  Future<void> _import() async {
    if (_importing) return;
    setState(() => _importing = true);
    try {
      // Android providers can label M4A with a MIME type outside the extension mapping.
      final files = await FilePicker.pickFiles(
        type: Platform.isAndroid ? FileType.audio : FileType.custom,
        allowedExtensions: Platform.isAndroid ? null : audioExtensions,
      );
      if (files.isEmpty) return;
      final result = await _library.importFiles([
        for (final file in files)
          SelectedAudio(file.name, file.readAsByteStream),
      ]);
      if (!mounted) return;
      final summary = [
        if (result.added > 0) '导入 ${result.added} 首',
        if (result.duplicates > 0) '跳过 ${result.duplicates} 首重复文件',
        if (result.failures.isNotEmpty) '${result.failures.length} 首导入失败',
      ].join(' · ');
      _notice(summary);
      if (result.failures.isNotEmpty) {
        await showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('导入结果'),
            content: SingleChildScrollView(
              child: Text(
                result.failures
                    .map((entry) => '${entry.fileName}　${entry.reason}')
                    .join('\n'),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('关闭'),
              ),
            ],
          ),
        );
      }
    } on Exception {
      if (mounted) _notice('无法读取所选文件');
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  Future<void> _remove(Track track) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('移除导入副本'),
        content: Text('从听屿移除「${track.title}」。设备上的原文件会保留。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('移除'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      await _player.removeLocal(track, () => _library.remove(track));
      if (mounted) _notice('已移除');
    } on Exception {
      if (mounted) _notice('无法移除该音频');
    }
  }

  void _notice(String text) {
    if (text.isEmpty) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  void _tabChanged(int index) {
    _searchFocus.unfocus();
    setState(() {
      _pages.clear();
      _tab = index;
    });
  }

  void _open(_Page page) {
    setState(() {
      _pages.add(page);
    });
    if (page == _Page.search || page == _Page.localSearch) {
      final localOnly = page == _Page.localSearch;
      _search.update(
        query: (localOnly ? _localSearchField : _searchField).text,
        source: localOnly ? SearchSource.local : SearchSource.all,
      );
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _page == page) _searchFocus.requestFocus();
      });
    }
  }

  void _back() {
    if (_page == _Page.search || _page == _Page.localSearch) {
      _searchFocus.unfocus();
    }
    setState(_pages.removeLast);
  }

  Future<void> _saveTheme(AppTheme theme) async {
    try {
      await widget.preferences.update(theme);
    } on FileSystemException {
      if (mounted) _notice('设置未能保存，请重试');
    }
  }

  Future<void> _add(Track track) async {
    await _player.enqueue(track);
    if (mounted) _notice('已加入队列');
  }

  Future<void> _rate(
    BuildContext context,
    Track track,
    TrackFeedback feedback,
  ) async {
    final preferences = widget.preferences;
    try {
      await preferences.toggleFeedback(track, feedback);
      if (!mounted) return;
      unawaited(_loadSimilar());
      await _player.filterAutomaticQueue(
        (entry) => switch (entry.origin) {
          QueueOrigin.recommendation =>
            preferences.feedbackFor(entry.track) != TrackFeedback.dislike,
          QueueOrigin.favorites =>
            preferences.feedbackFor(entry.track) == TrackFeedback.like,
          QueueOrigin.manual => true,
        },
        skipDisliked:
            feedback == TrackFeedback.dislike &&
                preferences.feedbackFor(track) == TrackFeedback.dislike
            ? track
            : null,
      );
    } on FileSystemException {
      if (!context.mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          content: const Text('歌曲偏好未能保存，请重试'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('关闭'),
            ),
          ],
        ),
      );
    }
  }

  List<Track> get _favoriteTracks {
    final local = {for (final track in _library.tracks) track.key: track};
    return [
      for (final track in widget.preferences.likedTracks)
        if (track.source == TrackSource.local)
          ?local[track.key]
        else if (track.source != TrackSource.openRecordings)
          _hotTracks.where((item) => item.key == track.key).firstOrNull ??
              track,
    ];
  }

  Widget _trackRow(
    Track track,
    List<Track> tracks, {
    bool manageLocal = false,
    QueueOrigin origin = QueueOrigin.manual,
    VoidCallback? onPlay,
  }) => _TrackRow(
    track: track,
    onPlay:
        onPlay ??
        (origin == QueueOrigin.favorites
            ? () => _player.playCollection(track, tracks, origin: origin)
            : () => _player.playTrack(
                track,
                initialTracks: tracks,
                origin: origin,
              )),
    menu: _SongMenu(
      onAdd: origin == QueueOrigin.favorites ? null : () => _add(track),
      feedback: widget.preferences.feedbackFor(track),
      onFeedback: (feedback) => _rate(context, track, feedback),
      onDetails: () => _details(context, track),
      onRemove: manageLocal ? () => _remove(track) : null,
    ),
  );

  ({
    List<Track> chart,
    List<Track> tracks,
    bool hasChart,
    bool personalized,
    DateTime? snapshotDate,
  })
  _recommendations() {
    final disliked = widget.preferences.dislikedKeys;
    final live =
        [
              ...mergeSongPool([_hotTracks, _trending]),
              for (final language in SongLanguage.values)
                ...?_languageTracks[language],
            ]
            .where(
              (track) => track.isDiscoverySong && !disliked.contains(track.key),
            )
            .toList();
    final snapshot = widget.discoverySnapshot;
    final starter =
        snapshot?.tracks
            .where((track) => !disliked.contains(track.key))
            .toList() ??
        const <Track>[];
    final hot = live.isEmpty ? starter : live;
    final chart = hot.isEmpty
        ? multilingualChart(_library.tracks, disliked: disliked)
        : multilingualChart(hot, fallback: starter, disliked: disliked);
    final liveKeys = live.map((track) => track.key).toSet();
    final includesSnapshot = chart.any(
      (track) =>
          track.source == TrackSource.audius && !liveKeys.contains(track.key),
    );
    final ranked = rankRecommendations(
      [
        ...chart,
        ...hot,
        ...mergeSongPool([
          for (final genre in _preferredGenres) _genreCharts[genre] ?? const [],
        ]),
        ..._library.tracks,
      ],
      liked: _favoriteTracks,
      disliked: disliked,
    );
    return (
      chart: chart,
      tracks: ranked.tracks,
      hasChart: hot.isNotEmpty,
      personalized: ranked.personalized,
      snapshotDate: includesSnapshot ? snapshot?.updatedAt.toLocal() : null,
    );
  }

  void _startDiscovery(
    Track track,
    List<Track> tracks, {
    required bool personalized,
  }) {
    final preferences = widget.preferences;
    final pager = widget.catalog.enabled
        ? DiscoveryPager(
            widget.catalog,
            preferences,
            personalized: personalized,
          )
        : null;
    setState(() => _discoverSection = _DiscoverSection.upcoming);
    unawaited(
      _player.playTrack(
        track,
        initialTracks: tracks,
        origin: QueueOrigin.recommendation,
        recommendations: pager?.next,
        allowsRecommendation: (candidate) =>
            preferences.feedbackFor(candidate) != TrackFeedback.dislike,
      ),
    );
    _openPlayer(context, _player, preferences, _rate);
  }

  Widget _discoverPage() => ListenableBuilder(
    listenable: _discoverSection == _DiscoverSection.upcoming
        ? Listenable.merge([_library, _player.changes])
        : _library,
    builder: (context, _) {
      final (:chart, :tracks, :hasChart, :personalized, :snapshotDate) =
          _recommendations();
      final section = _discoverSection;
      final isUpcoming = section == _DiscoverSection.upcoming;
      final isPersonal = section == _DiscoverSection.personalized;
      final songs = isPersonal && personalized ? tracks : chart;
      final upcoming = _player.upcomingEntries;
      final canRefresh =
          widget.catalog.enabled || (_hotSongs?.enabled ?? false);
      final heading = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          DiscoverCarousel(
            slides: [
              (
                title: '随心听',
                detail: '从热门和你喜欢的曲风找歌',
                icon: Icons.headphones_rounded,
                onOpen: () => setState(
                  () => _discoverSection = _DiscoverSection.personalized,
                ),
              ),
              (
                title: _Page.favorites.title,
                detail: '打开收藏，接着听喜欢的歌',
                icon: Icons.favorite_outline_rounded,
                onOpen: () => _open(_Page.favorites),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Wrap(
              spacing: 8,
              children: [
                for (final item in _DiscoverSection.values)
                  _ListeningTab(
                    label: item.label,
                    selected: section == item,
                    onPressed: () => setState(() => _discoverSection = item),
                  ),
              ],
            ),
          ),
          _SectionTitle(
            switch (section) {
              _DiscoverSection.hot =>
                hasChart || _discoverLoading ? '热门歌曲' : '歌曲推荐',
              _DiscoverSection.personalized => '为你推荐',
              _DiscoverSection.upcoming => '接下来',
            },
            trailing: isUpcoming
                ? IconButton(
                    tooltip: '打开播放队列',
                    onPressed: () => _openQueue(context, _player),
                    icon: const Icon(Icons.queue_music),
                  )
                : IconButton(
                    tooltip: '刷新歌曲',
                    onPressed: _discoverLoading || !canRefresh
                        ? null
                        : _discover,
                    icon: const Icon(Icons.refresh),
                  ),
          ),
          if (!isUpcoming) ...[
            if (snapshotDate != null)
              Text(
                '含 ${snapshotDate.month}月${snapshotDate.day}日 Audius 榜单快照',
                style: Theme.of(context).textTheme.bodySmall,
              ),
            if (_discoverLoading) const LinearProgressIndicator(),
            if (_partialPoolFailure)
              _Message(
                '部分在线歌曲暂不可用',
                onRetry: _discoverLoading ? null : _discover,
              ),
            if (!_discoverLoading && songs.isEmpty) const _Message('暂无可播放的歌曲'),
          ],
          if (isUpcoming && upcoming.isEmpty)
            if (_player.extendingQueue)
              const _Message('正在准备更多歌曲')
            else if (_player.canRetryRecommendations)
              _Message('暂时无法加载更多歌曲', onRetry: _player.skipToNext)
            else
              const _Message('暂无待播歌曲'),
        ],
      );
      if (isUpcoming) {
        return _TrackList<QueueEntry>(
          key: const PageStorageKey('discover-upcoming'),
          tracks: upcoming,
          heading: heading,
          footer: _player.extendingQueue && upcoming.isNotEmpty
              ? const _Message('正在准备更多歌曲')
              : null,
          row: (entry) => _trackRow(
            entry.track,
            const [],
            onPlay: () {
              unawaited(_player.selectEntry(entry.id));
              _openPlayer(context, _player, widget.preferences, _rate);
            },
          ),
        );
      }
      return _TrackList<Track>(
        key: PageStorageKey('discover-${section.name}'),
        tracks: songs,
        heading: heading,
        row: (track) => _trackRow(
          track,
          songs,
          onPlay: () => _startDiscovery(track, songs, personalized: isPersonal),
        ),
      );
    },
  );

  Widget _searchPage({bool localOnly = false}) => ListenableBuilder(
    listenable: Listenable.merge([_search, _library]),
    builder: (context, _) {
      final field = localOnly ? _localSearchField : _searchField;
      final query = _search.query;
      final local = _search.localResults(_library.tracks).toList();
      final tracks = localOnly || query.isEmpty
          ? local
          : mergeSongPool([
              local,
              _hotTracks.where((track) => track.matches(query)).toList(),
              [
                ..._search.online,
                ..._trending.where((track) => track.matches(query)),
                for (final tracks in _languageTracks.values)
                  ...tracks.where((track) => track.matches(query)),
                ...?widget.discoverySnapshot?.tracks.where(
                  (track) => track.matches(query),
                ),
              ],
            ]);
      return _TrackList(
        key: PageStorageKey(localOnly ? 'localSearch' : 'search'),
        tracks: tracks,
        row: (track) => _trackRow(track, tracks),
        heading: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: field,
              focusNode: _searchFocus,
              onChanged: (value) {
                _search.update(query: value);
                setState(() {});
              },
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: localOnly ? '搜索歌曲、艺人或文件名' : '搜索歌曲或艺人',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: field.text.isEmpty
                    ? null
                    : IconButton(
                        tooltip: '清空搜索',
                        onPressed: () {
                          field.clear();
                          _search.update(query: '');
                        },
                        icon: const Icon(Icons.close),
                      ),
              ),
            ),
            const SizedBox(height: 16),
            if (query.isNotEmpty)
              _SectionTitle('歌曲', trailing: Text('${tracks.length} 首')),
            if (_search.loading) const LinearProgressIndicator(),
            if (_search.error != null)
              _Message(
                '部分在线歌曲暂不可用',
                onRetry: () => _search.update(retry: true),
              ),
            if (query.isNotEmpty &&
                tracks.isEmpty &&
                !_search.loading &&
                _search.error == null)
              const _Message('没有找到匹配的歌曲'),
          ],
        ),
      );
    },
  );

  Widget _localPage() => ListenableBuilder(
    listenable: _library,
    builder: (context, _) {
      final tracks = _library.tracks;
      return _TrackList(
        key: const PageStorageKey('library'),
        tracks: tracks,
        row: (track) => _trackRow(track, tracks, manageLocal: true),
        heading: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              margin: EdgeInsets.zero,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Wrap(
                  spacing: 16,
                  runSpacing: 12,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '设备上的音频',
                          style: TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Text(
                          '已导入的副本可离线播放',
                          style: TextStyle(
                            color: Theme.of(context)
                                .colorScheme
                                .onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                    FilledButton.icon(
                      onPressed:
                          _libraryLoading || _importing || _libraryError != null
                          ? null
                          : _import,
                      icon: const Icon(Icons.create_new_folder_outlined),
                      label: Text(_importing ? '正在导入' : '导入音频'),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 22),
            _SectionTitle('所有歌曲', trailing: Text('${tracks.length} 首')),
            if (_libraryLoading || _importing) const LinearProgressIndicator(),
            if (_libraryError case final error?)
              _Message(error, onRetry: _loadLibrary),
            if (!_libraryLoading && _libraryError == null && tracks.isEmpty)
              const _Message('导入 MP3、FLAC、M4A 或 WAV 开始播放'),
          ],
        ),
      );
    },
  );

  Widget _favoritesPage() => ListenableBuilder(
    listenable: _library,
    builder: (context, _) {
      final tracks = _favoriteTracks;
      const origin = QueueOrigin.favorites;
      return _TrackList(
        key: const PageStorageKey('favorites'),
        tracks: tracks,
        row: (track) => _trackRow(track, tracks, origin: origin),
        heading: tracks.isEmpty
            ? const _Message('还没有喜欢的歌曲。可在歌曲菜单或播放页点「喜欢」。')
            : _SectionTitle(
                '${tracks.length} 首',
                trailing: FilledButton.icon(
                  onPressed: () => _player.playCollection(
                    tracks.first,
                    tracks,
                    origin: origin,
                  ),
                  icon: const Icon(Icons.play_arrow_rounded),
                  label: const Text('播放全部'),
                ),
              ),
      );
    },
  );

  Widget _libraryPage() => ListenableBuilder(
    listenable: Listenable.merge([_library, _player.changes]),
    builder: (context, _) {
      final colors = Theme.of(context).colorScheme;
      return ListView(
        key: const PageStorageKey('music-library'),
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        children: [
          Material(
            color: colors.secondaryContainer,
            borderRadius: BorderRadius.circular(8),
            child: InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () => _open(_Page.local),
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(Icons.folder_open, color: colors.primary, size: 34),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            '本地音乐',
                            style: Theme.of(context).textTheme.headlineSmall,
                          ),
                        ),
                        const Icon(Icons.arrow_forward_rounded),
                      ],
                    ),
                    Text('${_library.tracks.length} 首 · 导入与管理设备音频'),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.favorite_border),
            title: const Text('我喜欢的歌曲'),
            subtitle: Text('${_favoriteTracks.length} 首'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _open(_Page.favorites),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.queue_music),
            title: const Text('待播队列'),
            subtitle: Text(
              _player.entries.isEmpty ? '从歌曲列表添加待播曲目' : '查看或调整播放顺序',
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _openQueue(context, _player),
          ),
        ],
      );
    },
  );

  Widget _settingsPage() => ListenableBuilder(
    listenable: Listenable.merge([widget.preferences, _library]),
    builder: (context, _) => _SettingsList(
      children: [
        _SettingsLink(
          Icons.palette_outlined,
          '外观主题',
          widget.preferences.theme.label,
          () => _open(_Page.appearance),
        ),
        _SettingsLink(Icons.tune, '播放方式', '随机与循环', () => _open(_Page.playback)),
        _SettingsLink(
          Icons.folder_outlined,
          '本地存储',
          '${_library.tracks.length} 首已导入',
          () => _open(_Page.local),
        ),
        _SettingsLink(
          Icons.info_outline,
          '关于听屿',
          '隐私和许可',
          () => _about(context, hotSongsEnabled: _hotSongs?.enabled ?? false),
        ),
      ],
    ),
  );

  Widget _appearancePage() => _SettingsList(
    children: [
      for (final option in AppTheme.values)
        _ThemeOption(
          option: option,
          selected: widget.preferences.theme == option,
          onSelect: () => _saveTheme(option),
        ),
    ],
  );

  Widget _playbackPage() => ListenableBuilder(
    listenable: _player.changes,
    builder: (context, _) => _SettingsList(
      children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _player.shuffle,
          title: const Text('随机播放'),
          onChanged: (enabled) => _player.setShuffleMode(
            enabled
                ? AudioServiceShuffleMode.all
                : AudioServiceShuffleMode.none,
          ),
        ),
        const SizedBox(height: 12),
        const Text('循环模式'),
        RadioGroup<RepeatMode>(
          groupValue: _player.repeat,
          onChanged: (value) {
            if (value == null) return;
            _player.setRepeatMode(switch (value) {
              RepeatMode.off => AudioServiceRepeatMode.none,
              RepeatMode.all => AudioServiceRepeatMode.all,
              RepeatMode.one => AudioServiceRepeatMode.one,
            });
          },
          child: Column(
            children: [
              for (final (value, label) in [
                (RepeatMode.off, '关闭'),
                (RepeatMode.all, '列表循环'),
                (RepeatMode.one, '单曲循环'),
              ])
                RadioListTile<RepeatMode>(
                  value: value,
                  contentPadding: EdgeInsets.zero,
                  title: Text(label),
                ),
            ],
          ),
        ),
      ],
    ),
  );

  Widget _header(BuildContext context) {
    final page = _page;
    final theme = Theme.of(context);
    return Padding(
      padding: EdgeInsets.fromLTRB(_pages.isEmpty ? 20 : 10, 8, 12, 12),
      child: Row(
        children: [
          if (_pages.isNotEmpty)
            IconButton(
              tooltip: '返回',
              onPressed: _back,
              icon: const Icon(Icons.arrow_back_rounded),
            ),
          Expanded(
            child: _pages.isEmpty && page == _Page.discover
                ? Row(
                    children: [
                      Icon(
                        Icons.graphic_eq_rounded,
                        size: 25,
                        color: theme.colorScheme.primary,
                      ),
                      const SizedBox(width: 8),
                      Text(
                        '听屿',
                        style: theme.textTheme.headlineSmall?.copyWith(
                          letterSpacing: 2,
                        ),
                      ),
                    ],
                  )
                : Text(
                    page.title,
                    style: theme.textTheme.headlineSmall,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
          ),
          if (page == _Page.discover)
            IconButton(
              tooltip: '搜索',
              onPressed: () => _open(_Page.search),
              icon: const Icon(Icons.search),
            ),
          if (page == _Page.local)
            IconButton(
              tooltip: '搜索本地音乐',
              onPressed: () => _open(_Page.localSearch),
              icon: const Icon(Icons.search),
            ),
          if (page == _Page.library)
            IconButton(
              tooltip: '设置',
              onPressed: () => _open(_Page.settings),
              icon: const Icon(Icons.settings_outlined),
            ),
        ],
      ),
    );
  }

  Widget _content() => switch (_page) {
    _Page.discover => _discoverPage(),
    _Page.library => _libraryPage(),
    _Page.search => _searchPage(),
    _Page.localSearch => _searchPage(localOnly: true),
    _Page.local => _localPage(),
    _Page.favorites => _favoritesPage(),
    _Page.settings => _settingsPage(),
    _Page.appearance => _appearancePage(),
    _Page.playback => _playbackPage(),
  };

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final desktop = constraints.maxWidth >= 780;
      final body = SafeArea(
        bottom: desktop,
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1060),
            child: Column(
              children: [
                _header(context),
                Expanded(child: _content()),
                ListenableBuilder(
                  listenable: _player.changes,
                  builder: (context, _) => Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (_player.message case final message?)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  message,
                                  style: TextStyle(
                                    color: Theme.of(context)
                                        .colorScheme
                                        .primary,
                                  ),
                                  maxLines: 2,
                                ),
                              ),
                              IconButton(
                                tooltip: '关闭播放提示',
                                onPressed: _player.clearMessage,
                                icon: const Icon(Icons.close),
                              ),
                            ],
                          ),
                        ),
                      if (_player.entries.isNotEmpty)
                        _MiniPlayer(
                          player: _player,
                          preferences: widget.preferences,
                          onFeedback: _rate,
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      return PopScope(
        canPop: _pages.isEmpty,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && _pages.isNotEmpty) _back();
        },
        child: Scaffold(
          body: desktop
              ? Row(
                  children: [
                    SafeArea(
                      child: NavigationRail(
                        extended: constraints.maxWidth >= 1040,
                        selectedIndex: _tab,
                        onDestinationSelected: _tabChanged,
                        destinations: const [
                          NavigationRailDestination(
                            icon: Icon(Icons.explore_outlined),
                            selectedIcon: Icon(Icons.explore),
                            label: Text('发现'),
                          ),
                          NavigationRailDestination(
                            icon: Icon(Icons.library_music_outlined),
                            selectedIcon: Icon(Icons.library_music),
                            label: Text('音乐库'),
                          ),
                        ],
                      ),
                    ),
                    const VerticalDivider(width: 1),
                    Expanded(child: body),
                  ],
                )
              : body,
          bottomNavigationBar: desktop
              ? null
              : NavigationBar(
                  selectedIndex: _tab,
                  onDestinationSelected: _tabChanged,
                  destinations: const [
                    NavigationDestination(
                      icon: Icon(Icons.explore_outlined),
                      selectedIcon: Icon(Icons.explore),
                      label: '发现',
                    ),
                    NavigationDestination(
                      icon: Icon(Icons.library_music_outlined),
                      selectedIcon: Icon(Icons.library_music),
                      label: '音乐库',
                    ),
                  ],
                ),
        ),
      );
    },
  );
}

class _SettingsList extends StatelessWidget {
  const _SettingsList({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.fromLTRB(20, 6, 20, 20),
    children: children,
  );
}

class _SettingsLink extends StatelessWidget {
  const _SettingsLink(this.icon, this.title, this.summary, this.onOpen);

  final IconData icon;
  final String title;
  final String summary;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) => ListTile(
    contentPadding: EdgeInsets.zero,
    leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
    title: Text(title),
    subtitle: Text(summary),
    trailing: const Icon(Icons.chevron_right),
    onTap: onOpen,
  );
}

class _ThemeOption extends StatelessWidget {
  const _ThemeOption({
    required this.option,
    required this.selected,
    required this.onSelect,
  });

  final AppTheme option;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final sample = option.data.colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Semantics(
        selected: selected,
        child: Material(
          color: colors.surfaceContainer,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(8),
            side: BorderSide(
              color: selected ? colors.primary : colors.outlineVariant,
            ),
          ),
          child: ListTile(
            onTap: onSelect,
            title: Text(option.label),
            subtitle: Text(switch (option) {
              AppTheme.forest => '柔白 · 松绿',
              AppTheme.midnight => '深海蓝 · 琥珀',
              AppTheme.blue => '浅灰色 · 克莱因蓝',
            }),
            leading: DecoratedBox(
              decoration: BoxDecoration(
                color: sample.surface,
                border: Border.all(color: sample.outlineVariant),
              ),
              child: SizedBox(
                width: 48,
                height: 40,
                child: Center(
                  child: Container(
                    width: 16,
                    height: 16,
                    color: sample.primary,
                  ),
                ),
              ),
            ),
            trailing: selected
                ? Icon(Icons.check_circle, color: colors.primary)
                : null,
          ),
        ),
      ),
    );
  }
}

class _TrackList<T> extends StatelessWidget {
  const _TrackList({
    super.key,
    required this.tracks,
    required this.row,
    required this.heading,
    this.footer,
  });

  final List<T> tracks;
  final Widget Function(T) row;
  final Widget heading;
  final Widget? footer;

  @override
  Widget build(BuildContext context) => ListView.builder(
    padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
    itemCount: tracks.length + (footer == null ? 1 : 2),
    itemBuilder: (context, index) => index == 0
        ? heading
        : index > tracks.length
        ? footer!
        : row(tracks[index - 1]),
  );
}

class _ListeningTab extends StatelessWidget {
  const _ListeningTab({
    required this.label,
    required this.selected,
    required this.onPressed,
  });

  final String label;
  final bool selected;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Stack(
      alignment: Alignment.bottomCenter,
      children: [
        ChoiceChip(
          label: Text(label),
          selected: selected,
          showCheckmark: false,
          onSelected: (_) => onPressed(),
          shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(8)),
          ),
          side: BorderSide.none,
          backgroundColor: Colors.transparent,
          selectedColor: Colors.transparent,
          labelPadding: const EdgeInsets.symmetric(horizontal: 3),
          labelStyle: TextStyle(
            fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
            color: selected ? colors.onSurface : colors.onSurfaceVariant,
          ),
        ),
        if (selected)
          IgnorePointer(
            child: Container(
              width: 20,
              height: 3,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(2),
                color: colors.primary,
              ),
            ),
          ),
      ],
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text, {required this.trailing});

  final String text;
  final Widget trailing;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    children: [
      Expanded(
        child: Text(text, style: Theme.of(context).textTheme.headlineSmall),
      ),
      DefaultTextStyle.merge(
        style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
        child: trailing,
      ),
    ],
  );
}

class _Message extends StatelessWidget {
  const _Message(this.text, {this.onRetry});

  final String text;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 18),
    child: Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 12,
      children: [
        Text(
          text,
          style: TextStyle(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
        if (onRetry != null)
          TextButton(onPressed: onRetry, child: const Text('重试')),
      ],
    ),
  );
}

class _Artwork extends StatelessWidget {
  const _Artwork({required this.track, this.radius = 12});

  final Track? track;
  final double radius;

  @override
  Widget build(BuildContext context) {
    final uri = track?.artwork;
    final colors = Theme.of(context).colorScheme;
    final fallback = Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [colors.secondaryContainer, colors.surfaceContainer],
        ),
      ),
      alignment: Alignment.center,
      child: LayoutBuilder(
        builder: (context, constraints) => Icon(
          Icons.music_note_rounded,
          color: colors.primary,
          size: (constraints.biggest.shortestSide * 0.4)
              .clamp(12.0, 96.0)
              .toDouble(),
        ),
      ),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: switch (uri?.scheme) {
        'file' => Image.file(
          File.fromUri(uri!),
          fit: BoxFit.cover,
          errorBuilder: (_, _, _) => fallback,
        ),
        'https' => Image.network(
          uri.toString(),
          fit: BoxFit.cover,
          frameBuilder: (_, child, frame, synchronous) =>
              frame != null || synchronous ? child : fallback,
          errorBuilder: (_, _, _) => fallback,
        ),
        _ => fallback,
      },
    );
  }
}

class _PlayerCover extends StatelessWidget {
  const _PlayerCover({
    required this.track,
    required this.opensLyrics,
    required this.onPressed,
  });

  final Track? track;
  final bool opensLyrics;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final radius = opensLyrics ? 15.0 : 8.0;
    if (onPressed == null) return _Artwork(track: track, radius: radius);

    final colors = Theme.of(context).colorScheme;
    return Tooltip(
      message: opensLyrics ? '查看歌词' : '返回封面',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: Stack(
          fit: StackFit.expand,
          children: [
            _Artwork(track: track, radius: radius),
            if (opensLyrics)
              Positioned(
                right: 7,
                bottom: 7,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: colors.surface,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(4),
                    child: Icon(
                      Icons.lyrics_outlined,
                      color: colors.onSurface,
                      size: 16,
                    ),
                  ),
                ),
              ),
            Material(
              type: MaterialType.transparency,
              child: InkWell(onTap: onPressed),
            ),
          ],
        ),
      ),
    );
  }
}

class _TrackRow extends StatelessWidget {
  const _TrackRow({
    required this.track,
    required this.onPlay,
    this.onMore,
    this.moreLabel,
    this.moreIcon,
    this.menu,
    this.drag,
    this.active = false,
  });

  final Track track;
  final VoidCallback onPlay;
  final VoidCallback? onMore;
  final String? moreLabel;
  final IconData? moreIcon;
  final Widget? menu;
  final Widget? drag;
  final bool active;

  @override
  Widget build(BuildContext context) => Column(
    children: [
      ListTile(
        onTap: onPlay,
        selected: active,
        contentPadding: const EdgeInsets.only(left: 0, right: 0),
        horizontalTitleGap: 10,
        minVerticalPadding: 8,
        selectedTileColor: Theme.of(context).colorScheme.surfaceContainer,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        leading: SizedBox.square(
          dimension: 47,
          child: _Artwork(track: track, radius: 8),
        ),
        title: Text(
          track.title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        ),
        subtitle: Text(
          [
            ?track.artist,
            if (track.duration case final duration?) _time(duration),
          ].join('  ·  '),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
            fontSize: 12,
          ),
        ),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (onMore != null)
              _PlaybackButton(
                label: moreLabel ?? '更多操作',
                onPressed: onMore,
                icon: moreIcon ?? Icons.more_horiz,
              ),
            ?menu,
            ?drag,
          ],
        ),
      ),
      const Divider(height: 1),
    ],
  );
}

enum _SongAction { like, dislike, add, details, remove }

String _feedbackLabel(TrackFeedback feedback, bool selected) =>
    switch (feedback) {
      TrackFeedback.like => selected ? '取消喜欢' : '喜欢',
      TrackFeedback.dislike => selected ? '取消不喜欢' : '不喜欢',
    };

IconData _feedbackIcon(TrackFeedback feedback, bool selected) =>
    switch (feedback) {
      TrackFeedback.like => selected ? Icons.favorite : Icons.favorite_border,
      TrackFeedback.dislike =>
        selected ? Icons.thumb_down : Icons.thumb_down_outlined,
    };

class _SongMenu extends StatelessWidget {
  const _SongMenu({
    required this.feedback,
    required this.onFeedback,
    required this.onDetails,
    this.onRemove,
    this.onAdd,
  });

  final TrackFeedback? feedback;
  final ValueChanged<TrackFeedback> onFeedback;
  final VoidCallback onDetails;
  final VoidCallback? onRemove;
  final VoidCallback? onAdd;

  @override
  Widget build(BuildContext context) => PopupMenuButton<_SongAction>(
    tooltip: '歌曲操作',
    icon: Icon(
      feedback == null ? Icons.more_horiz : _feedbackIcon(feedback!, true),
    ),
    onSelected: (action) => switch (action) {
      _SongAction.like => onFeedback(TrackFeedback.like),
      _SongAction.dislike => onFeedback(TrackFeedback.dislike),
      _SongAction.add => onAdd?.call(),
      _SongAction.details => onDetails(),
      _SongAction.remove => onRemove?.call(),
    },
    itemBuilder: (context) => [
      _feedbackItem(_SongAction.like, TrackFeedback.like),
      _feedbackItem(_SongAction.dislike, TrackFeedback.dislike),
      if (onAdd != null) _item(_SongAction.add, '加入队列', Icons.playlist_add),
      _item(_SongAction.details, '歌曲详情', Icons.info_outline),
      if (onRemove != null)
        _item(_SongAction.remove, '移除导入副本', Icons.remove_circle_outline),
    ],
  );

  PopupMenuItem<_SongAction> _feedbackItem(
    _SongAction action,
    TrackFeedback value,
  ) => _item(
    action,
    _feedbackLabel(value, feedback == value),
    _feedbackIcon(value, feedback == value),
  );

  PopupMenuItem<_SongAction> _item(
    _SongAction action,
    String label,
    IconData icon,
  ) => PopupMenuItem(
    value: action,
    child: Row(
      children: [Icon(icon, size: 20), const SizedBox(width: 10), Text(label)],
    ),
  );
}

typedef _FeedbackAction = Future<void> Function(
  BuildContext context,
  Track track,
  TrackFeedback feedback,
);

class _MiniPlayer extends StatelessWidget {
  const _MiniPlayer({
    required this.player,
    required this.preferences,
    required this.onFeedback,
  });

  final MusicHandler player;
  final AppPreferences preferences;
  final _FeedbackAction onFeedback;

  @override
  Widget build(BuildContext context) {
    final track = player.selected?.track;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 3, 18, 7),
      child: Material(
        color: Theme.of(context).colorScheme.surfaceContainer,
        borderRadius: BorderRadius.circular(15),
        child: ListTile(
          onTap: track == null
              ? () => _openQueue(context, player)
              : () => _openPlayer(context, player, preferences, onFeedback),
          leading: SizedBox.square(
            dimension: 44,
            child: _Artwork(track: track, radius: 8),
          ),
          title: Text(
            track?.title ?? '播放队列',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
          subtitle: Text(
            track == null ? '查看待播歌曲' : track.artist ?? '',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          trailing: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _PlaybackButton(
                label: player.playing ? '暂停' : '播放',
                primary: true,
                onPressed: player.playing ? player.pause : player.play,
                icon: player.playing
                    ? Icons.pause_rounded
                    : Icons.play_arrow_rounded,
              ),
              const SizedBox(width: 6),
              _PlaybackButton(
                label: '播放队列',
                onPressed: () => _openQueue(context, player),
                icon: Icons.queue_music,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Future<void> _openPlayer(
  BuildContext context,
  MusicHandler player,
  AppPreferences preferences,
  _FeedbackAction onFeedback,
) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  enableDrag: false,
  useSafeArea: true,
  constraints: const BoxConstraints(maxWidth: 620),
  backgroundColor: Theme.of(context).colorScheme.surface,
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
  ),
  builder: (context) => FractionallySizedBox(
    heightFactor: 0.94,
    child: _NowPlaying(
      player: player,
      preferences: preferences,
      onFeedback: onFeedback,
    ),
  ),
);

class _NowPlaying extends StatefulWidget {
  const _NowPlaying({
    required this.player,
    required this.preferences,
    required this.onFeedback,
  });

  final MusicHandler player;
  final AppPreferences preferences;
  final _FeedbackAction onFeedback;

  @override
  State<_NowPlaying> createState() => _NowPlayingState();
}

class _NowPlayingState extends State<_NowPlaying> {
  bool _showLyrics = false;

  @override
  Widget build(BuildContext context) {
    final player = widget.player;
    return SafeArea(
      top: false,
      child: ListenableBuilder(
        listenable: Listenable.merge([player.changes, widget.preferences]),
        builder: (context, _) => LayoutBuilder(
          builder: (context, constraints) {
            final track = player.selected?.track;
            final selection = track == null
                ? null
                : widget.preferences.feedbackFor(track);
            final next = player.upcoming?.track;
            final compact = constraints.maxHeight < 530;
            final colors = Theme.of(context).colorScheme;
            void close() => Navigator.pop(context);
            final content = Padding(
              padding: EdgeInsets.fromLTRB(16, compact ? 4 : 10, 16, 10),
              child: Column(
                children: [
                  Row(
                    children: [
                      _PlaybackButton(
                        label: '收起播放页',
                        icon: Icons.keyboard_arrow_down_rounded,
                        onPressed: close,
                      ),
                      Expanded(
                        child: Text(
                          '正在播放',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(color: colors.onSurfaceVariant),
                        ),
                      ),
                      _PlaybackButton(
                        label: '播放队列',
                        icon: Icons.queue_music,
                        onPressed: () => _openQueue(context, player),
                      ),
                    ],
                  ),
                  Expanded(
                    child: _PlayerSwipe(
                      key: const ValueKey('player-swipe'),
                      onClose: _showLyrics ? null : close,
                      onPrevious: player.skipToPrevious,
                      onNext: player.skipToNext,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (!_showLyrics)
                            Flexible(
                              flex: 2,
                              child: Padding(
                                padding: EdgeInsets.only(
                                  top: compact ? 3 : 12,
                                  bottom: 9,
                                ),
                                child: LayoutBuilder(
                                  builder: (context, size) => Center(
                                    heightFactor: 1,
                                    child: SizedBox.square(
                                      dimension: math.min(
                                        size.maxHeight,
                                        math.min(
                                          compact ? 136.0 : 204.0,
                                          size.maxWidth * .57,
                                        ),
                                      ),
                                      child: _PlayerCover(
                                        track: track,
                                        opensLyrics: true,
                                        onPressed: track == null
                                            ? null
                                            : () => setState(
                                                () => _showLyrics = true,
                                              ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        track?.title ?? '尚未播放',
                                        maxLines: compact || _showLyrics
                                            ? 2
                                            : 3,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize:
                                              compact ||
                                                  _showLyrics ||
                                                  (track?.title.length ?? 0) >
                                                      32
                                              ? 17
                                              : 19,
                                          fontWeight: FontWeight.w700,
                                          height: 1.25,
                                        ),
                                      ),
                                      if (track?.artist case final artist?)
                                        Text(
                                          artist,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            color: colors.onSurfaceVariant,
                                            fontSize: 13,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                if (_showLyrics) ...[
                                  const SizedBox(width: 12),
                                  SizedBox.square(
                                    dimension: 48,
                                    child: _PlayerCover(
                                      track: track,
                                      opensLyrics: false,
                                      onPressed: () =>
                                          setState(() => _showLyrics = false),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          if (_showLyrics)
                            Expanded(
                              child: track == null
                                  ? const Center(child: Text('暂无歌词'))
                                  : PlayerLyrics(
                                      key: ValueKey(track.key),
                                      track: track,
                                      player: player,
                                      preferences: widget.preferences,
                                    ),
                            )
                          else if (track != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 5),
                              child: Row(
                                children: [
                                  for (final feedback
                                      in TrackFeedback.values) ...[
                                    _PlaybackButton(
                                      label: _feedbackLabel(
                                        feedback,
                                        selection == feedback,
                                      ),
                                      icon: _feedbackIcon(
                                        feedback,
                                        selection == feedback,
                                      ),
                                      selected: selection == feedback,
                                      onPressed: () => widget.onFeedback(
                                        context,
                                        track,
                                        feedback,
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                  ],
                                  const Spacer(),
                                  _PlaybackButton(
                                    label: '歌曲详情',
                                    icon: Icons.info_outline,
                                    onPressed: () => _details(context, track),
                                  ),
                                ],
                              ),
                            ),
                          if (!_showLyrics) const Spacer(),
                        ],
                      ),
                    ),
                  ),
                  StreamBuilder<Duration>(
                    stream: player.positionStream,
                    builder: (context, _) => _Progress(player: player),
                  ),
                  SizedBox(
                    height: 2,
                    child: player.buffering
                        ? const LinearProgressIndicator()
                        : null,
                  ),
                  if (player.message case final message?)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Text(
                        message,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(color: colors.primary, fontSize: 12),
                      ),
                    ),
                  const SizedBox(height: 6),
                  _TransportControls(player: player),
                  if (!compact && (next != null || player.extendingQueue)) ...[
                    const SizedBox(height: 8),
                    Material(
                      color: colors.surfaceContainer,
                      borderRadius: BorderRadius.circular(12),
                      child: ListTile(
                        dense: true,
                        minTileHeight: 48,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                        onTap: () => _openQueue(context, player),
                        leading: next == null
                            ? const Icon(Icons.queue_music)
                            : SizedBox.square(
                                dimension: 30,
                                child: _Artwork(track: next, radius: 5),
                              ),
                        title: Text(
                          next == null ? '正在准备更多歌曲' : '接下来 · ${next.title}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        trailing: const Icon(Icons.chevron_right_rounded),
                      ),
                    ),
                  ],
                ],
              ),
            );
            final minimum = MediaQuery.textScalerOf(context).scale(16) > 22
                ? 540.0
                : 404.0;
            return constraints.maxHeight < minimum
                ? SingleChildScrollView(
                    child: SizedBox(height: minimum, child: content),
                  )
                : content;
          },
        ),
      ),
    );
  }
}

class _PlayerSwipe extends StatefulWidget {
  const _PlayerSwipe({
    super.key,
    this.onClose,
    required this.onPrevious,
    required this.onNext,
    required this.child,
  });

  final VoidCallback? onClose;
  final VoidCallback onPrevious;
  final VoidCallback onNext;
  final Widget child;

  @override
  State<_PlayerSwipe> createState() => _PlayerSwipeState();
}

class _PlayerSwipeState extends State<_PlayerSwipe> {
  int? _pointer;
  Offset? _start;

  @override
  Widget build(BuildContext context) => Listener(
    behavior: HitTestBehavior.opaque,
    onPointerDown: (event) {
      if (_pointer != null) return;
      _pointer = event.pointer;
      _start = event.position;
    },
    onPointerCancel: (event) {
      if (event.pointer == _pointer) {
        _pointer = null;
        _start = null;
      }
    },
    onPointerUp: (event) {
      final start = _start;
      if (event.pointer != _pointer || start == null) return;
      _pointer = null;
      _start = null;
      final distance = event.position - start;
      final horizontal = distance.dx.abs();
      final vertical = distance.dy.abs();
      if (horizontal > 46 && horizontal > vertical * 1.2) {
        if (distance.dx < 0) {
          widget.onNext();
        } else {
          widget.onPrevious();
        }
      } else if (distance.dy > 48 && vertical > horizontal * 1.2) {
        widget.onClose?.call();
      }
    },
    child: widget.child,
  );
}

class _TransportControls extends StatelessWidget {
  const _TransportControls({required this.player});

  final MusicHandler player;

  @override
  Widget build(BuildContext context) => Wrap(
    alignment: WrapAlignment.center,
    runSpacing: 6,
    spacing: 6,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      _PlaybackButton(
        label: player.shuffle ? '关闭随机播放' : '开启随机播放',
        icon: Icons.shuffle,
        selected: player.shuffle,
        onPressed: () => player.setShuffleMode(
          player.shuffle
              ? AudioServiceShuffleMode.none
              : AudioServiceShuffleMode.all,
        ),
      ),
      _PlaybackButton(
        label: '上一首',
        icon: Icons.skip_previous_rounded,
        onPressed: player.hasPrevious ? player.skipToPrevious : null,
      ),
      _PlaybackButton(
        label: player.playing ? '暂停' : '播放',
        icon: player.playing ? Icons.pause_rounded : Icons.play_arrow_rounded,
        primary: true,
        size: 60,
        onPressed: player.entries.isEmpty
            ? null
            : (player.playing ? player.pause : player.play),
      ),
      _PlaybackButton(
        label: '下一首',
        icon: Icons.skip_next_rounded,
        onPressed: player.hasNext ? player.skipToNext : null,
      ),
      _PlaybackButton(
        label: switch (player.repeat) {
          RepeatMode.off => '循环已关闭',
          RepeatMode.all => '列表循环',
          RepeatMode.one => '单曲循环',
        },
        icon: player.repeat == RepeatMode.one ? Icons.repeat_one : Icons.repeat,
        selected: player.repeat != RepeatMode.off,
        onPressed: () => player.setRepeatMode(switch (player.repeat) {
          RepeatMode.off => AudioServiceRepeatMode.all,
          RepeatMode.all => AudioServiceRepeatMode.one,
          RepeatMode.one => AudioServiceRepeatMode.none,
        }),
      ),
    ],
  );
}

class _PlaybackButton extends StatelessWidget {
  const _PlaybackButton({
    required this.label,
    required this.icon,
    required this.onPressed,
    this.selected = false,
    this.primary = false,
    this.size = 48,
  });

  final String label;
  final IconData icon;
  final VoidCallback? onPressed;
  final bool selected;
  final bool primary;
  final double size;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return IconButton(
      tooltip: label,
      onPressed: onPressed,
      icon: Icon(icon),
      iconSize: primary ? (size > 48 ? 31 : 23) : 22,
      style: IconButton.styleFrom(
        minimumSize: Size.square(size),
        fixedSize: Size.square(size),
        backgroundColor: primary ? colors.primary : Colors.transparent,
        foregroundColor: primary
            ? colors.onPrimary
            : (selected ? colors.primary : colors.onSurface),
        disabledBackgroundColor: primary
            ? colors.surfaceContainer
            : Colors.transparent,
        disabledForegroundColor: colors.onSurfaceVariant.withValues(
          alpha: 0.55,
        ),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(primary ? size / 2 : 14),
        ),
      ),
    );
  }
}

class _Progress extends StatefulWidget {
  const _Progress({required this.player});

  final MusicHandler player;

  @override
  State<_Progress> createState() => _ProgressState();
}

class _ProgressState extends State<_Progress> {
  double? _drag;
  int? _entry;

  @override
  Widget build(BuildContext context) {
    final player = widget.player;
    final end = player.duration ?? Duration.zero;
    final current = player.selected?.id;
    final value =
        (_entry == current ? _drag : null) ??
        player.position.inMilliseconds.toDouble();
    final maximum = end.inMilliseconds > 0
        ? end.inMilliseconds.toDouble()
        : 1.0;
    return Column(
      children: [
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            trackHeight: 4,
            activeTrackColor: Theme.of(context).colorScheme.primary,
            inactiveTrackColor: Theme.of(context).colorScheme.outlineVariant,
          ),
          child: Slider(
            value: value.clamp(0, maximum).toDouble(),
            max: maximum,
            onChanged: player.seekingAvailable
                ? (value) => setState(() {
                    _drag = value;
                    _entry = current;
                  })
                : null,
            onChangeEnd: (value) {
              if (_entry == player.selected?.id) {
                unawaited(player.seek(Duration(milliseconds: value.round())));
              }
              setState(() => _drag = null);
            },
            semanticFormatterCallback: (value) =>
                _time(Duration(milliseconds: value.round())),
          ),
        ),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(_time(Duration(milliseconds: value.round()))),
            Text(end == Duration.zero ? '–:–' : _time(end)),
          ],
        ),
      ],
    );
  }
}

Future<void> _openQueue(BuildContext context, MusicHandler player) =>
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      constraints: const BoxConstraints(maxWidth: 650),
      builder: (context) => FractionallySizedBox(
        heightFactor: 0.78,
        child: SafeArea(
          child: ListenableBuilder(
            listenable: player.changes,
            builder: (context, _) {
              final current = player.selected;
              final upcoming = player.upcomingEntries;
              return Padding(
                padding: const EdgeInsets.fromLTRB(18, 10, 18, 8),
                child: Column(
                  children: [
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text(
                        '播放队列',
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 21,
                        ),
                      ),
                      trailing: _PlaybackButton(
                        label: '关闭队列',
                        onPressed: () => Navigator.pop(context),
                        icon: Icons.close,
                      ),
                    ),
                    if (player.message case final message?) _Message(message),
                    Expanded(
                      child: current == null && upcoming.isEmpty
                          ? const Center(child: Text('队列为空'))
                          : ReorderableListView.builder(
                              buildDefaultDragHandles: false,
                              header: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  if (current != null) ...[
                                    const Padding(
                                      padding: EdgeInsets.only(bottom: 4),
                                      child: Text('正在播放'),
                                    ),
                                    _TrackRow(
                                      track: current.track,
                                      active: true,
                                      onPlay: () =>
                                          player.selectEntry(current.id),
                                    ),
                                  ],
                                  const Padding(
                                    padding: EdgeInsets.symmetric(vertical: 8),
                                    child: Text('接下来'),
                                  ),
                                ],
                              ),
                              footer: player.extendingQueue
                                  ? const _Message('正在准备更多歌曲')
                                  : player.canRetryRecommendations &&
                                        upcoming.isEmpty
                                  ? _Message(
                                      '暂时无法加载更多歌曲',
                                      onRetry: player.skipToNext,
                                    )
                                  : upcoming.isEmpty
                                  ? const _Message('暂无待播歌曲')
                                  : null,
                              itemCount: upcoming.length,
                              onReorderItem: (from, to) {
                                final currentItems = upcoming;
                                if (from != to &&
                                    to >= 0 &&
                                    to < currentItems.length) {
                                  player.reorderUpcoming(
                                    currentItems[from],
                                    currentItems[to],
                                    after: from < to,
                                  );
                                }
                              },
                              itemBuilder: (_, index) {
                                final entry = upcoming[index];
                                return KeyedSubtree(
                                  key: ValueKey(entry.id),
                                  child: _TrackRow(
                                    track: entry.track,
                                    onPlay: () => player.selectEntry(entry.id),
                                    onMore: () => player.removeEntry(entry.id),
                                    moreLabel: '从队列移除',
                                    moreIcon: Icons.close,
                                    drag: ReorderableDragStartListener(
                                      index: index,
                                      child: const Padding(
                                        padding: EdgeInsets.all(10),
                                        child: Icon(
                                          Icons.drag_handle,
                                          semanticLabel: '拖动调整顺序',
                                        ),
                                      ),
                                    ),
                                  ),
                                );
                              },
                            ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      ),
    );

void _details(BuildContext context, Track track) {
  showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      scrollable: true,
      title: Text(track.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (track.artist case final artist?) Text(artist),
          if (track.fileName case final name?) Text(name),
          if (track.recordingVersion case final version?) Text('录音版本　$version'),
          if (track.description case final description?)
            _TrackText('简介', description),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    ),
  );
}

class _TrackText extends StatelessWidget {
  const _TrackText(this.label, this.content);

  final String label;
  final String content;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: Theme.of(context).textTheme.titleSmall),
        const SizedBox(height: 4),
        Text(content),
      ],
    ),
  );
}

void _about(BuildContext context, {required bool hotSongsEnabled}) {
  showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('关于听屿'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              '导入会创建应用内副本。移除或卸载会清除相应副本，原文件保留。'
              '\n\n统一搜索会将搜索词发送给支持在线查询的服务。从本地音乐页发起的搜索只在设备处理。'
              '在线播放按需请求音频。'
              '\n\n歌曲偏好保存在本机。喜欢 Audius 曲目后，听屿可向 Audius 请求对应曲风的热门榜单。',
            ),
            if (hotSongsEnabled) ...[
              const SizedBox(height: 12),
              const Text('更新歌曲池时会访问目录服务，点播时按曲目查询可用性和播放地址。'),
              TextButton(
                onPressed: () => _openLink(
                  context,
                  Uri.https('open.haifanwu.com', '/musicHall'),
                ),
                child: const Text('曲库服务说明'),
              ),
            ],
            TextButton(
              onPressed: () => _openLink(
                context,
                Uri.https('audius.co', '/documents/ApiTerms.pdf'),
              ),
              child: const Text('在线接口条款'),
            ),
            TextButton(
              onPressed: () => _openLink(
                context,
                Uri.https('audius.co', '/legal/privacy-policy'),
              ),
              child: const Text('在线服务隐私政策'),
            ),
            TextButton(
              onPressed: () => _openLink(
                context,
                Uri.https('openaudiofoundation.org', '/open-music-license.pdf'),
              ),
              child: const Text('开放音乐许可'),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('关闭'),
        ),
      ],
    ),
  );
}

Future<void> _openLink(BuildContext context, Uri uri) async {
  var opened = false;
  try {
    opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
  } on Exception {
    // The same message covers devices without an external browser.
  }
  if (!opened && context.mounted) {
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('无法打开网页')));
  }
}

String _time(Duration duration) {
  final seconds = (duration.inSeconds % 60).toString().padLeft(2, '0');
  return '${duration.inMinutes}:$seconds';
}
