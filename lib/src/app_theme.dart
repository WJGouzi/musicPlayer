import 'package:material_ui/material_ui.dart';

import 'preferences.dart';

extension AppThemeData on AppTheme {
  ThemeData get data {
    final (
      paper,
      panel,
      text,
      muted,
      accent,
      onAccent,
      border,
    ) = switch (this) {
      AppTheme.forest => (
        0xFFF9FAF6,
        0xFFEAF0EA,
        0xFF172821,
        0xFF465950,
        0xFF235846,
        0xFFF8FBF7,
        0xFFD2DED4,
      ),
      AppTheme.midnight => (
        0xFF101925,
        0xFF182433,
        0xFFF5F1E9,
        0xFFA7B6C5,
        0xFFF4C485,
        0xFF202329,
        0xFF304050,
      ),
      AppTheme.blue => (
        0xFFFAFAF8,
        0xFFE8EBF1,
        0xFF0A0A0A,
        0xFF4D5666,
        0xFF002FA7,
        0xFFFAFAF8,
        0xFFCCD2DA,
      ),
    };
    final brightness = this == AppTheme.midnight
        ? Brightness.dark
        : Brightness.light;
    final scheme =
        ColorScheme.fromSeed(
          seedColor: Color(accent),
          brightness: brightness,
        ).copyWith(
          primary: Color(accent),
          onPrimary: Color(onAccent),
          surface: Color(paper),
          onSurface: Color(text),
          onSurfaceVariant: Color(muted),
          surfaceContainerLowest: Color(paper),
          surfaceContainerLow: Color(paper),
          surfaceContainer: Color(panel),
          surfaceContainerHigh: Color(panel),
          surfaceContainerHighest: Color(panel),
          secondaryContainer: Color.alphaBlend(
            Color(accent).withValues(alpha: 0.13),
            Color(panel),
          ),
          onSecondaryContainer: Color(accent),
          outlineVariant: Color(border),
        );
    final base = ThemeData(
      colorScheme: scheme,
      fontFamily: 'Manrope',
      fontFamilyFallback: const [
        'PingFang SC',
        'Noto Sans CJK SC',
        'Noto Sans SC',
        'Roboto',
      ],
      scaffoldBackgroundColor: Color(paper),
      dividerColor: Color(border),
      snackBarTheme: const SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Color(panel),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide.none,
        ),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: Color(paper),
        indicatorColor: scheme.secondaryContainer,
        height: 62,
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: Color(panel),
        indicatorColor: scheme.secondaryContainer,
      ),
    );
    final editorial = base.textTheme.headlineLarge!.copyWith(
      color: scheme.onSurface,
      fontSize: 31,
      height: 1.16,
      fontWeight: FontWeight.w800,
    );
    return base.copyWith(
      textTheme: base.textTheme.copyWith(
        headlineLarge: editorial,
        headlineSmall: editorial.copyWith(
          fontSize: 22,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}
