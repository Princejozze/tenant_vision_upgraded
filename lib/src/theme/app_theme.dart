import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

/// The design tokens from `landing/assets/tv.css`, verbatim.
///
/// The Android app and the web app are the same product, so they may not be the
/// same product in two different colours. Every value here has a counterpart in
/// the stylesheet the web app already ships; when one moves, the other moves.
///
/// The palette is 60-30-10: a neutral foundation carries most of the surface,
/// brand green carries structure and action, and the semantic colours are
/// reserved for status — paid, overdue, warning. Colour is information here,
/// so it is spent sparingly.
abstract final class AppColors {
  // 60 — neutral foundation
  static const white = Color(0xFFFFFFFF);
  static const appBg = Color(0xFFF6F8F7);
  static const surface = Color(0xFFFFFFFF);
  static const surface2 = Color(0xFFF3F6F4);
  static const border = Color(0xFFE3E9E6);
  static const borderStrong = Color(0xFFCFD9D5);

  // 30 — brand green
  static const green900 = Color(0xFF062A2A);
  static const green800 = Color(0xFF0B3B38);
  static const green700 = Color(0xFF0F766E); // primary
  static const green600 = Color(0xFF12897F);
  static const green500 = Color(0xFF14B8A6);
  static const green200 = Color(0xFFB8E3DB);
  static const green100 = Color(0xFFD6EEE9);
  static const green50 = Color(0xFFEAF6F3);
  static const sidebarBg = Color(0xFFF1F7F4);

  // Text
  static const text = Color(0xFF0E1F1D);
  static const text2 = Color(0xFF47605C);

  /// The stylesheet says `#7C918D`, which measures 3.34:1 on white and fails
  /// WCAG AA. Darkened here to the value that passes; the web app still owes
  /// itself the same fix.
  static const text3 = Color(0xFF647572);

  // 10 — semantic status
  static const ok = Color(0xFF067647);
  static const okBg = Color(0xFFDCFAE6);
  static const okBr = Color(0xFFA9EFC5);

  static const warn = Color(0xFFB54708);
  static const warnBg = Color(0xFFFEF0C7);
  static const warnBr = Color(0xFFFEDF89);

  static const danger = Color(0xFFB42318);
  static const dangerBg = Color(0xFFFEE4E2);
  static const dangerBr = Color(0xFFFECDCA);

  static const info = Color(0xFF175CD3);
  static const infoBg = Color(0xFFD1E9FF);
  static const infoBr = Color(0xFFB2DDFF);

  static const neutral = Color(0xFF475467);
  static const neutralBg = Color(0xFFF2F4F7);
  static const neutralBr = Color(0xFFE4E7EC);
}

/// Spacing on a 4px base, matching `--s1` … `--s12`.
abstract final class AppSpace {
  static const s1 = 4.0;
  static const s2 = 8.0;
  static const s3 = 12.0;
  static const s4 = 16.0;
  static const s5 = 20.0;
  static const s6 = 24.0;
  static const s8 = 32.0;
  static const s10 = 40.0;
  static const s12 = 48.0;
}

/// Corner radii, matching `--r-sm` … `--r-pill`.
abstract final class AppRadius {
  static const sm = 8.0;
  static const base = 10.0;
  static const md = 12.0;
  static const lg = 16.0;
  static const xl = 24.0;
  static const pill = 9999.0;
}

abstract final class AppTheme {
  /// The web app separates with borders and near-flat surfaces rather than
  /// shadows — `--shadow-sm` is a 6% black at 3px blur, which is almost
  /// nothing. Material's default elevation would make the Android app look
  /// like a different product, so cards here are bordered and flat.
  static const _cardBorder = BorderSide(color: AppColors.border);

  static ThemeData get light {
    final base = ThemeData(useMaterial3: true, brightness: Brightness.light);

    // Seeding from the brand green then overriding the roles that matter keeps
    // Material's generated tones for the parts nothing else names, without
    // letting it invent a primary that is not #0F766E.
    final scheme = ColorScheme.fromSeed(
      seedColor: AppColors.green700,
      brightness: Brightness.light,
    ).copyWith(
      primary: AppColors.green700,
      onPrimary: AppColors.white,
      primaryContainer: AppColors.green100,
      onPrimaryContainer: AppColors.green900,
      secondary: AppColors.green600,
      onSecondary: AppColors.white,
      secondaryContainer: AppColors.green50,
      onSecondaryContainer: AppColors.green800,
      surface: AppColors.surface,
      onSurface: AppColors.text,
      surfaceContainerLowest: AppColors.white,
      surfaceContainerLow: AppColors.appBg,
      surfaceContainer: AppColors.surface2,
      surfaceContainerHigh: AppColors.surface2,
      onSurfaceVariant: AppColors.text2,
      outline: AppColors.borderStrong,
      outlineVariant: AppColors.border,
      error: AppColors.danger,
      onError: AppColors.white,
      errorContainer: AppColors.dangerBg,
      onErrorContainer: AppColors.danger,
    );

    final text = GoogleFonts.interTextTheme(base.textTheme).apply(
      bodyColor: AppColors.text,
      displayColor: AppColors.text,
    );

    return base.copyWith(
      colorScheme: scheme,
      scaffoldBackgroundColor: AppColors.appBg,
      textTheme: text.copyWith(
        titleLarge: GoogleFonts.inter(
          fontSize: 19, fontWeight: FontWeight.w600,
          letterSpacing: -0.2, color: AppColors.text,
        ),
        titleMedium: GoogleFonts.inter(
          fontSize: 15.5, fontWeight: FontWeight.w600, color: AppColors.text,
        ),
        bodyMedium: GoogleFonts.inter(
          fontSize: 14, height: 1.5, color: AppColors.text2,
        ),
        bodySmall: GoogleFonts.inter(
          fontSize: 12.5, height: 1.45, color: AppColors.text3,
        ),
        labelLarge: GoogleFonts.inter(
          fontSize: 14, fontWeight: FontWeight.w600,
        ),
      ),

      appBarTheme: AppBarTheme(
        elevation: 0,
        scrolledUnderElevation: 0,
        backgroundColor: AppColors.white,
        foregroundColor: AppColors.text,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        titleTextStyle: GoogleFonts.inter(
          fontSize: 19,
          fontWeight: FontWeight.w600,
          letterSpacing: -0.2,
          color: AppColors.text,
        ),
        // A hairline instead of a shadow, the way the web topbar does it.
        shape: const Border(bottom: _cardBorder),
        systemOverlayStyle: SystemUiOverlayStyle.dark,
      ),

      cardTheme: CardThemeData(
        elevation: 0,
        margin: EdgeInsets.zero,
        color: AppColors.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          side: _cardBorder,
        ),
      ),

      dividerTheme: const DividerThemeData(
        color: AppColors.border, thickness: 1, space: 1,
      ),

      navigationBarTheme: NavigationBarThemeData(
        height: 64,
        elevation: 0,
        backgroundColor: AppColors.white,
        surfaceTintColor: Colors.transparent,
        indicatorColor: AppColors.green100,
        indicatorShape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.pill),
        ),
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return GoogleFonts.inter(
            fontSize: 11.5,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
            color: selected ? AppColors.green700 : AppColors.text3,
          );
        }),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            size: 23,
            color: selected ? AppColors.green700 : AppColors.text3,
          );
        }),
      ),

      navigationRailTheme: const NavigationRailThemeData(
        backgroundColor: AppColors.sidebarBg,
        indicatorColor: AppColors.green100,
        selectedIconTheme: IconThemeData(color: AppColors.green700),
        unselectedIconTheme: IconThemeData(color: AppColors.text3),
      ),

      tabBarTheme: TabBarThemeData(
        labelColor: AppColors.green700,
        unselectedLabelColor: AppColors.text3,
        indicatorColor: AppColors.green700,
        indicatorSize: TabBarIndicatorSize.label,
        dividerColor: AppColors.border,
        labelStyle: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w600),
        unselectedLabelStyle:
            GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w500),
      ),

      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          elevation: 0,
          backgroundColor: AppColors.green700,
          foregroundColor: AppColors.white,
          disabledBackgroundColor: AppColors.border,
          disabledForegroundColor: AppColors.text3,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.base),
          ),
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpace.s5, vertical: AppSpace.s3 + 2,
          ),
          textStyle: GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 14),
        ),
      ),

      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: AppColors.text,
          backgroundColor: AppColors.white,
          side: const BorderSide(color: AppColors.borderStrong),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.base),
          ),
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpace.s4, vertical: AppSpace.s3,
          ),
          textStyle: GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 13.5),
        ),
      ),

      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: AppColors.green700,
          textStyle: GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 13.5),
        ),
      ),

      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: AppColors.green700,
          foregroundColor: AppColors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.base),
          ),
        ),
      ),

      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: AppColors.green700,
        foregroundColor: AppColors.white,
        elevation: 2,
        highlightElevation: 3,
        extendedTextStyle:
            GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 14),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
      ),

      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.white,
        isDense: true,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: AppSpace.s3 + 2, vertical: AppSpace.s3 + 2,
        ),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.base),
          borderSide: const BorderSide(color: AppColors.borderStrong),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.base),
          borderSide: const BorderSide(color: AppColors.borderStrong),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.base),
          borderSide: const BorderSide(color: AppColors.green700, width: 2),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.base),
          borderSide: const BorderSide(color: AppColors.danger),
        ),
        labelStyle: GoogleFonts.inter(fontSize: 14, color: AppColors.text2),
        hintStyle: GoogleFonts.inter(fontSize: 14, color: AppColors.text3),
        helperStyle: GoogleFonts.inter(fontSize: 12, color: AppColors.text3),
      ),

      chipTheme: ChipThemeData(
        backgroundColor: AppColors.surface2,
        side: const BorderSide(color: AppColors.border),
        labelStyle: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.pill),
        ),
      ),

      listTileTheme: const ListTileThemeData(
        iconColor: AppColors.text2,
        textColor: AppColors.text,
      ),

      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: AppColors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.xl)),
        ),
      ),

      dialogTheme: DialogThemeData(
        backgroundColor: AppColors.white,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
        titleTextStyle: GoogleFonts.inter(
          fontSize: 17, fontWeight: FontWeight.w600, color: AppColors.text,
        ),
      ),

      snackBarTheme: SnackBarThemeData(
        backgroundColor: AppColors.green900,
        contentTextStyle: GoogleFonts.inter(fontSize: 13.5, color: AppColors.white),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.base),
        ),
        behavior: SnackBarBehavior.floating,
      ),

      progressIndicatorTheme: const ProgressIndicatorThemeData(
        color: AppColors.green700,
        linearTrackColor: AppColors.border,
      ),
    );
  }
}

/// A status pill — the `.pill` in the web app, same colours, same shape.
///
/// Status is stated in words as well as colour: "Paid" in green is legible to
/// someone who cannot tell green from red, where a bare green dot is not.
class StatusPill extends StatelessWidget {
  const StatusPill({super.key, required this.label, required this.tone});

  final String label;
  final StatusTone tone;

  @override
  Widget build(BuildContext context) {
    final (fg, bg, br) = switch (tone) {
      StatusTone.ok => (AppColors.ok, AppColors.okBg, AppColors.okBr),
      StatusTone.warn => (AppColors.warn, AppColors.warnBg, AppColors.warnBr),
      StatusTone.danger => (AppColors.danger, AppColors.dangerBg, AppColors.dangerBr),
      StatusTone.info => (AppColors.info, AppColors.infoBg, AppColors.infoBr),
      StatusTone.neutral => (AppColors.neutral, AppColors.neutralBg, AppColors.neutralBr),
    };

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: bg,
        border: Border.all(color: br),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 7, height: 7,
            decoration: BoxDecoration(color: fg, shape: BoxShape.circle),
          ),
          const SizedBox(width: 6),
          Text(
            label,
            style: GoogleFonts.inter(
              fontSize: 12, fontWeight: FontWeight.w600, color: fg,
            ),
          ),
        ],
      ),
    );
  }
}

enum StatusTone { ok, warn, danger, info, neutral }
