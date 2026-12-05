enum SongLanguage {
  chinese,
  english,
  other,
  unknown;

  static SongLanguage? fromLabel(String? value) {
    final label = value?.trim().toLowerCase().replaceAll('_', '-');
    return switch (label) {
      'zh' ||
      'cmn' ||
      'yue' ||
      'chinese' ||
      'mandarin' ||
      'cantonese' ||
      'mandopop' ||
      'cantopop' ||
      'mandarinhiphop' ||
      '中文' ||
      '华语' ||
      '華語' ||
      '国语' ||
      '國語' ||
      '粤语' ||
      '粵語' => chinese,
      'en' || 'english' || 'english vocals' || '英语' || '英語' => english,
      'ja' ||
      'ko' ||
      'es' ||
      'pt' ||
      'fr' ||
      'de' ||
      'it' ||
      'ru' ||
      'ar' ||
      'vi' ||
      'th' ||
      'id' ||
      'hi' ||
      'tl' ||
      'ms' ||
      'tr' ||
      'sw' ||
      'japanese' ||
      'j-pop' ||
      'jpop' ||
      '日本語' ||
      '日语' ||
      'korean' ||
      'k-pop' ||
      'kpop' ||
      '한국어' ||
      '韩语' ||
      'spanish' ||
      'español' ||
      'espanol' ||
      'portuguese' ||
      'french' ||
      'german' ||
      'italian' ||
      'russian' ||
      'arabic' ||
      'vietnamese' ||
      'thai' ||
      'indonesian' ||
      'hindi' => other,
      final locale? when _locale.hasMatch(locale) => fromLabel(
        locale.split('-').first,
      ),
      _ => null,
    };
  }

  /// Use writing systems as a fallback when the provider has no language tag.
  /// Latin letters alone cannot identify a song as English.
  static SongLanguage fromTitle(String title, String? artist) {
    if (_otherScript.hasMatch(title)) return other;
    if (_han.hasMatch(title)) {
      return artist != null && _otherScript.hasMatch(artist) ? other : chinese;
    }
    return unknown;
  }

  static final _locale = RegExp(r'^[a-z]{2,3}-[a-z0-9]+(?:-[a-z0-9]+)*$');
  static final _han = RegExp(r'\p{Script=Han}', unicode: true);
  static final _otherScript = RegExp(
    r'[\u3040-\u30ff\uac00-\ud7af\u1100-\u11ff\u0400-\u052f\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f]',
  );
}
