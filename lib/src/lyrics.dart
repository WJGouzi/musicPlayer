class LyricLine {
  const LyricLine(this.at, this.text);

  final Duration at;
  final String text;
}

class Lyrics {
  const Lyrics._(this.text, this.lines);

  final String text;
  final List<LyricLine> lines;

  static final _stamp = RegExp(r'\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]');
  static final _offset = RegExp(
    r'\[offset:\s*([+-]?\d+)\]',
    caseSensitive: false,
  );

  factory Lyrics.parse(String source) {
    final text = source.trim().replaceFirst('\uFEFF', '');
    final offset = int.tryParse(_offset.firstMatch(text)?.group(1) ?? '') ?? 0;
    final timed = <int, List<String>>{};
    for (final line in text.split(RegExp(r'\r?\n'))) {
      final stamps = _stamp.allMatches(line).toList();
      if (stamps.isEmpty) continue;
      final words = line.substring(stamps.last.end).trim();
      if (words.isEmpty) continue;
      for (final stamp in stamps) {
        final minutes = int.tryParse(stamp.group(1)!);
        if (minutes == null || minutes > 24 * 60) continue;
        final seconds = int.parse(stamp.group(2)!);
        if (seconds >= 60) continue;
        final fraction = int.parse((stamp.group(3) ?? '').padRight(3, '0'));
        final time = ((minutes * 60 + seconds) * 1000 + fraction + offset)
            .clamp(0, 86400000);
        (timed[time] ??= []).add(words);
      }
    }
    final times = timed.keys.toList()..sort();
    return Lyrics._(text, [
      for (final time in times)
        LyricLine(Duration(milliseconds: time), timed[time]!.join('\n')),
    ]);
  }

  int lineAt(Duration position) {
    var start = 0;
    var end = lines.length;
    while (start < end) {
      final middle = (start + end) ~/ 2;
      if (lines[middle].at <= position) {
        start = middle + 1;
      } else {
        end = middle;
      }
    }
    return start - 1;
  }
}
