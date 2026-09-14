import 'package:flutter/foundation.dart';

import 'supabase_auth_service.dart';

/// English / Kiswahili switching.
///
/// Ported from the legacy `language_service.dart`, which kept the choice in
/// SharedPreferences on one device. It now lives on `profiles.language`, so the
/// setting follows the landlord between devices and matches what Settings shows
/// on the web.
///
/// The translation approach is the legacy one too: `t(english, swahili)` at each
/// call site rather than ARB files. It is not how you would start a new app, but
/// it is what the existing screens are written against, and converting several
/// hundred call sites to generated localisations is a change worth making on its
/// own rather than folded into this work.
enum AppLanguage {
  english('en', 'English'),
  swahili('sw', 'Kiswahili');

  const AppLanguage(this.code, this.label);
  final String code;
  final String label;

  static AppLanguage fromCode(String? code) => AppLanguage.values.firstWhere(
        (l) => l.code == code,
        orElse: () => AppLanguage.english,
      );
}

class LanguageService extends ChangeNotifier {
  LanguageService(this._auth) {
    _auth.addListener(_syncFromProfile);
    _syncFromProfile();
  }

  final SupabaseAuthService _auth;
  AppLanguage _language = AppLanguage.english;

  AppLanguage get language => _language;
  String get code => _language.code;
  bool get isSwahili => _language == AppLanguage.swahili;

  void _syncFromProfile() {
    final code = _auth.profile?['language'] as String?;
    final next = AppLanguage.fromCode(code);
    if (next != _language) {
      _language = next;
      notifyListeners();
    }
  }

  Future<void> setLanguage(AppLanguage language) async {
    if (_language == language) return;
    _language = language;
    notifyListeners();
    await _auth.updateProfile({'language': language.code});
  }

  /// Pick the right string. Shorthand so screens read
  /// `t('Properties', 'Mali')`.
  String t(String english, String swahili) => isSwahili ? swahili : english;

  @override
  void dispose() {
    _auth.removeListener(_syncFromProfile);
    super.dispose();
  }
}
