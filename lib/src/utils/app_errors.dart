import 'package:supabase_flutter/supabase_flutter.dart';

/// Errors written for a landlord by the launch migrations and edge functions
/// carry a code in front of the sentence:
///
///     PLAN_LIMIT: Your Free plan allows 1 property. Contact us to upgrade.
///
/// The code is for the app to branch on and the sentence is for the person,
/// so the code must never reach the screen. Everything the app shows about a
/// failure goes through [AppError] — the same rule as `errorInfo()` on the
/// web, with the same pattern.
final RegExp _coded = RegExp(r'^([A-Z_]{3,}):\s*');

/// Refusals a bigger plan would lift. These come with "Contact us to upgrade"
/// rather than a bare message: the landlord has done nothing wrong, they have
/// simply outgrown the plan they are on.
const Set<String> upgradeCodes = {'PLAN_LIMIT', 'SMS_PLAN', 'SMS_QUOTA'};

class AppError implements Exception {
  const AppError({this.code, required this.message});

  /// PLAN_LIMIT, HAS_HISTORY, INVALID, SMS_QUOTA… or null for an error that
  /// came without one (a dropped connection, an older function).
  final String? code;

  /// One sentence, fit to show as it is.
  final String message;

  bool get wantsUpgrade => code != null && upgradeCodes.contains(code);

  factory AppError.from(Object error) {
    if (error is AppError) return error;
    if (error is FunctionException) {
      final said = appErrorFromBody(error.details);
      if (said != null) return said;
    }
    return AppError.fromText(rawErrorText(error));
  }

  factory AppError.fromText(String text) {
    final t = text.trim();
    final m = _coded.firstMatch(t);
    if (m != null) {
      final rest = t.substring(m.end).trim();
      if (rest.isNotEmpty) return AppError(code: m.group(1), message: rest);
    }
    return AppError(message: _friendly(t));
  }

  @override
  String toString() => message;
}

/// The sentence inside an error, without the wrapper Dart puts round it.
String rawErrorText(Object error) {
  if (error is AppError) {
    return error.code == null ? error.message : '${error.code}: ${error.message}';
  }
  if (error is AuthException) return error.message;
  if (error is PostgrestException) return error.message;
  if (error is FunctionException) {
    // A non-2xx from an edge function arrives as an exception with the
    // function's own JSON in `details`. The sentence it wrote is the one worth
    // showing — not "FunctionsHttpException(status: 400 …)". (AppError.from
    // reads a {code, message} body first; this is the text fallback.)
    final d = error.details;
    if (d is Map && d['message'] != null) return '${d['message']}';
    if (d is Map && d['error'] != null) return '${d['error']}';
    if (d is String && d.trim().isNotEmpty) return d;
    if (d != null) return '$d';
    return error.reasonPhrase ?? 'The request failed. Please try again.';
  }
  final s = error.toString();
  return s.startsWith('Exception: ') ? s.substring('Exception: '.length) : s;
}

/// The sentence alone, whether or not it came with a code.
String stripErrorCode(String text) => AppError.fromText(text).message;

final RegExp _codeShape = RegExp(r'^[A-Z_]{3,}$');

/// An edge function's error body, read the way it was written.
///
/// The launch functions answer `{error: 'CODE: sentence', code, message}`:
/// [message] is the sentence and [code] the code, so those are used. Older
/// functions answer `{error: 'sentence'}` — possibly with a code in front —
/// and the code is taken off that instead. Returns null when [body] carries
/// no error at all.
AppError? appErrorFromBody(Object? body) {
  if (body is! Map) return null;
  final rawCode = body['code'];
  final code =
      rawCode is String && _codeShape.hasMatch(rawCode.trim()) ? rawCode.trim() : null;

  final message = body['message'];
  if (message is String && message.trim().isNotEmpty) {
    final said = AppError.fromText(message);
    return AppError(code: code ?? said.code, message: said.message);
  }

  final error = body['error'];
  if (error != null && '$error'.trim().isNotEmpty) {
    final said = AppError.fromText('$error');
    return AppError(code: said.code ?? code, message: said.message);
  }
  return null;
}

/// Uncoded errors, translated into something a landlord can act on.
///
/// Deliberately the same wording as `friendly()` in
/// `landing/assets/tv-auth.js`, so the Android app and the web app never
/// describe the same failure two different ways.
String _friendly(String raw) {
  final checks = <RegExp, String>{
    RegExp('invalid login credentials', caseSensitive: false):
        'That email and password do not match. Check both and try again.',
    RegExp('email not confirmed', caseSensitive: false):
        'Your email address has not been confirmed yet. Check your inbox for the confirmation link.',
    RegExp('already registered', caseSensitive: false):
        'An account already exists for that email address. Try signing in instead.',
    RegExp('password should be at least', caseSensitive: false):
        'Your password is too short — use at least 8 characters.',
    RegExp('weak password', caseSensitive: false):
        'That password is too easy to guess. Mix in numbers and symbols.',
    RegExp('invalid email|unable to validate email', caseSensitive: false):
        'That email address is not valid.',
    RegExp('user not found', caseSensitive: false):
        'No account found for that email address.',
    RegExp('provider is not enabled', caseSensitive: false):
        'Google sign-in is not switched on for this project yet. Use your email and password.',
    RegExp('rate limit|for security purposes', caseSensitive: false):
        'Too many attempts. Wait a moment and try again.',
    RegExp('row-level security|permission denied', caseSensitive: false):
        'You do not have access to that. Try signing in again.',
    RegExp('socket|network|failed host lookup', caseSensitive: false):
        'Could not reach the server. Check your internet connection and try again.',
  };

  for (final entry in checks.entries) {
    if (entry.key.hasMatch(raw)) return entry.value;
  }
  return raw.isEmpty ? 'Something went wrong. Please try again.' : raw;
}
