import 'song_language.dart';

enum TrackSource { local, audius, hifive, openRecordings }

class Track {
  const Track({
    required this.source,
    required this.id,
    required this.title,
    this.artist,
    this.genre,
    this.language,
    this.description,
    this.lyrics,
    this.recordingVersion,
    this.duration,
    this.artwork,
    this.fileName,
    this.fileUri,
    this.sourcePage,
    this.license,
  });

  final TrackSource source;
  final String id;
  final String title;
  final String? artist;
  final String? genre;
  final SongLanguage? language;
  final String? description;
  final String? lyrics;
  final String? recordingVersion;
  final Duration? duration;
  final Uri? artwork;
  final String? fileName;
  final Uri? fileUri;
  final Uri? sourcePage;
  final String? license;

  String get key => '${source.name}:$id';
  SongLanguage get discoveryLanguage =>
      language ?? SongLanguage.fromTitle(title, artist);

  bool get isDiscoverySong =>
      !const {
        'podcasts',
        'spoken word',
        'audiobooks',
        'comedy',
      }.contains(genre?.trim().toLowerCase()) &&
      (source != TrackSource.audius ||
          (duration ?? Duration.zero) <= const Duration(minutes: 15));

  bool matches(String query) {
    final words = query.trim().toLowerCase().split(RegExp(r'\s+'));
    final searchable = [
      title,
      artist,
      fileName,
    ].whereType<String>().join(' ').toLowerCase();
    return words.every(searchable.contains);
  }
}
