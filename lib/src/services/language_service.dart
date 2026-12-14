import 'dart:convert';
import '../l10n/sw.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'supabase_auth_service.dart';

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
    // So the context-free tr() has something to read. Set before anything
    // async runs, because widgets build before _init() finishes.
    _current = this;
    _auth.addListener(_syncFromProfile);
    _init();
  }

  final SupabaseAuthService _auth;
  AppLanguage _language = AppLanguage.english;
  // Starts full rather than empty: a widget that builds before _init()
  // finishes should still be translated.
  Map<String, String> _translations = Map<String, String>.from(swahili);
  
  // Remote CDN URL for translations
  // In a real app, this would be your AWS S3, Cloudflare R2, or custom CDN endpoint
  static const String _swahiliCdnUrl = 'https://raw.githubusercontent.com/glsdyness/tenant-vision-cdn/main/locales/sw.json'; 
  static const String _cacheKey = 'cached_swahili_translations_v1';

  AppLanguage get language => _language;
  String get code => _language.code;
  bool get isSwahili => _language == AppLanguage.swahili;

  Future<void> _init() async {
    _syncFromProfile();
  }

  void _syncFromProfile() {
    final code = _auth.profile?['language'] as String?;
    final next = AppLanguage.fromCode(code);
    if (next != _language) {
      _language = next;
      _loadTranslations();
      notifyListeners();
    }
  }

  Future<void> setLanguage(AppLanguage language) async {
    if (_language == language) return;
    _language = language;
    await _loadTranslations();
    notifyListeners();
    await _auth.updateProfile({'language': language.code});
  }

  Future<void> _loadTranslations() async {
    if (_language == AppLanguage.english) {
      _translations.clear();
      return;
    }

    // 1. Load from Local Cache first (fast startup)
    final prefs = await SharedPreferences.getInstance();
    final cachedData = prefs.getString(_cacheKey);
    if (cachedData != null) {
      try {
        final Map<String, dynamic> decoded = jsonDecode(cachedData);
        // Overlaid on the built-in dictionary, never replacing it: a remote
        // file holding twenty keys must not untranslate the other two hundred.
        _translations = {
          ...swahili,
          ...decoded.map((k, v) => MapEntry(k, v.toString())),
        };
        notifyListeners();
      } catch (e) {
        debugPrint('Failed to parse cached translations: $e');
      }
    } else {
      // Load bundled fallback if cache is empty
      _loadBundledFallback();
    }

    // 2. Fetch from Remote CDN (background update)
    try {
      final response = await http.get(Uri.parse(_swahiliCdnUrl)).timeout(const Duration(seconds: 10));
      if (response.statusCode == 200) {
        final String remoteData = response.body;
        final Map<String, dynamic> decoded = jsonDecode(remoteData);
        
        _translations = {
          ...swahili,
          ...decoded.map((k, v) => MapEntry(k, v.toString())),
        };
        
        // Update Local Cache
        await prefs.setString(_cacheKey, remoteData);
        
        // Notify listeners so UI updates with fresh translations
        notifyListeners();
      }
    } catch (e) {
      debugPrint('Failed to fetch remote translations: $e');
    }
  }

  /// Everything the app can say, in Kiswahili.
  ///
  /// Shipped in the binary rather than fetched, so the app is translated
  /// on first run, offline, and on a phone that never reaches the CDN.
  void _loadBundledFallback() {
    _translations = Map<String, String>.from(swahili);
    notifyListeners();
  }

  /// Translate a key.
  String t(String english, [String? fallbackSwahili]) {
    if (!isSwahili) return english;
    
    // Use remote/cached translation if available, otherwise use the inline fallback, otherwise return English
    return _translations[english] ?? fallbackSwahili ?? english;
  }

  @override
  void dispose() {
    _auth.removeListener(_syncFromProfile);
    super.dispose();
  }
}

/// The live service, so `tr()` can be called from anywhere.
///
LanguageService? _current;

/// Translate, without needing a BuildContext.
///
/// Threading a LanguageService through 23 screens and several hundred
/// widgets would mean touching every constructor in the app to change the
/// language of a button. This reads the live service instead.
///
/// It is safe against staleness because MaterialApp is rebuilt wholesale
/// when the language changes (see main.dart) — so every tr() in the tree
/// is re-evaluated, exactly as if each widget had listened itself.
///
/// Falls back to English whenever there is no service yet, no Swahili for
/// the phrase, or Swahili is not selected. An untranslated string shows
/// in English rather than as a blank or a key.
String tr(String english) => _current?.t(english) ?? english;

/// Translate a phrase that has values dropped into it.
///
/// Interpolated text cannot go through [tr] as it stands: `'Sent to $name.'`
/// would be a different dictionary key for every tenant, so nothing would ever
/// match. The English keeps numbered slots instead — `trp('Sent to {0}.',
/// [name])` — and the values are substituted after the lookup.
///
/// Numbered rather than positional-by-order because Kiswahili does not always
/// keep the English word order; a translation is free to write `{1}` before
/// `{0}`, or to use one slot twice.
String trp(String english, List<Object?> args) {
  var out = tr(english);
  for (var i = 0; i < args.length; i++) {
    out = out.replaceAll('{$i}', '${args[i]}');
  }
  return out;
}
