import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'local_library.dart';
import 'lyrics.dart';
import 'music_handler.dart';
import 'preferences.dart';
import 'track.dart';

class PlayerLyrics extends StatefulWidget {
  const PlayerLyrics({
    super.key,
    required this.track,
    required this.preferences,
    required this.player,
  });

  final Track track;
  final AppPreferences preferences;
  final MusicHandler player;

  @override
  State<PlayerLyrics> createState() => _PlayerLyricsState();
}

class _PlayerLyricsState extends State<PlayerLyrics> {
  final _scroll = ScrollController();
  final _currentLine = GlobalKey();
  late Future<Lyrics?> _lyrics;
  bool _following = true;
  bool _importing = false;
  String? _error;
  int _highlighted = -1;
  Stream<Duration>? _positions;
  Lyrics? _positionLyrics;
  Stream<int>? _lines;

  @override
  void initState() {
    super.initState();
    _lyrics = _readLyrics();
  }

  Future<Lyrics?> _readLyrics() async {
    final track = widget.track;
    final file = track.fileUri;
    final text =
        widget.preferences.lyricsFor(track) ??
        track.lyrics ??
        (track.source == TrackSource.local && file?.scheme == 'file'
            ? await readEmbeddedLyrics(file!)
            : null);
    return text == null || text.trim().isEmpty ? null : Lyrics.parse(text);
  }

  Future<void> _import() async {
    if (_importing) return;
    setState(() {
      _importing = true;
      _error = null;
    });
    try {
      // Android documents providers can report LRC files as generic binary data.
      final files = await FilePicker.pickFiles();
      if (!mounted || files.isEmpty) return;
      final file = files.single;
      if (!RegExp(r'\.(lrc|txt)$', caseSensitive: false).hasMatch(file.name)) {
        throw const FormatException('请选择 LRC 或 TXT 文件');
      }
      final bytes = BytesBuilder(copy: false);
      await for (final chunk in file.readAsByteStream()) {
        if (bytes.length + chunk.length > 256 * 1024) {
          throw const FormatException('歌词文件过大');
        }
        bytes.add(chunk);
      }
      final String text;
      try {
        text = utf8.decode(bytes.takeBytes()).trim();
      } on FormatException {
        throw const FormatException('请使用 UTF-8 编码的歌词');
      }
      if (text.isEmpty) throw const FormatException('歌词文件为空');
      if (!mounted) return;
      final track = widget.track;
      await widget.preferences.saveLyrics(track, text);
      if (!mounted) return;
      setState(() {
        _lyrics = _readLyrics();
        _following = true;
        _highlighted = -1;
      });
    } on FormatException catch (error) {
      if (mounted) setState(() => _error = '无法导入歌词：${error.message}');
    } on Exception {
      if (mounted) setState(() => _error = '无法读取或保存歌词');
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  void _follow() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final line = _currentLine.currentContext;
      if (mounted && _following && line != null) {
        Scrollable.ensureVisible(
          line,
          alignment: 0.37,
          duration: MediaQuery.disableAnimationsOf(context)
              ? Duration.zero
              : const Duration(milliseconds: 220),
        );
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Lyrics?>(
    future: _lyrics,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const Center(child: CircularProgressIndicator());
      }
      final lyrics = snapshot.data;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (lyrics != null)
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                if (!_following && lyrics.lines.isNotEmpty)
                  TextButton(
                    onPressed: () {
                      setState(() => _following = true);
                      _follow();
                    },
                    child: const Text('跟随播放'),
                  ),
                IconButton(
                  onPressed: _importing ? null : _import,
                  tooltip: '导入歌词',
                  icon: const Icon(Icons.upload_file_outlined),
                ),
              ],
            ),
          if (_error case final message?)
            Text(message, maxLines: 2, overflow: TextOverflow.ellipsis),
          Expanded(
            child: lyrics == null
                ? Center(
                    child: Wrap(
                      spacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      alignment: WrapAlignment.center,
                      children: [
                        const Text('暂无歌词'),
                        TextButton(
                          onPressed: _importing ? null : _import,
                          child: const Text('导入歌词'),
                        ),
                      ],
                    ),
                  )
                : lyrics.lines.isEmpty
                ? SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 12,
                    ),
                    child: Text(
                      lyrics.text,
                      style: const TextStyle(fontSize: 17, height: 1.6),
                    ),
                  )
                : _timed(lyrics),
          ),
        ],
      );
    },
  );

  Widget _timed(Lyrics lyrics) {
    final positions = widget.player.positionStream;
    if (!identical(_positions, positions) ||
        !identical(_positionLyrics, lyrics)) {
      _positions = positions;
      _positionLyrics = lyrics;
      _lines = positions.map(lyrics.lineAt).distinct();
    }
    return StreamBuilder<int>(
      stream: _lines,
      builder: (context, _) {
        final active = lyrics.lineAt(widget.player.position);
        if (active != _highlighted) {
          _highlighted = active;
          if (_following) _follow();
        }
        final colors = Theme.of(context).colorScheme;
        return NotificationListener<ScrollStartNotification>(
          onNotification: (event) {
            if (_following && event.dragDetails != null) {
              setState(() => _following = false);
            }
            return false;
          },
          child: SingleChildScrollView(
            controller: _scroll,
            padding: const EdgeInsets.fromLTRB(6, 8, 6, 26),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final (index, line) in lyrics.lines.indexed)
                  InkWell(
                    key: index == active ? _currentLine : null,
                    onTap: widget.player.seekingAvailable
                        ? () {
                            widget.player.seek(line.at);
                            setState(() => _following = true);
                          }
                        : null,
                    child: Container(
                      decoration: BoxDecoration(
                        border: Border(
                          left: BorderSide(
                            color: index == active
                                ? colors.primary
                                : Colors.transparent,
                            width: 3,
                          ),
                        ),
                      ),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 9,
                      ),
                      child: Text(
                        line.text,
                        style: TextStyle(
                          fontSize: index == active ? 21 : 17,
                          fontWeight: index == active
                              ? FontWeight.w700
                              : FontWeight.w400,
                          color: index == active
                              ? colors.primary
                              : colors.onSurfaceVariant,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
