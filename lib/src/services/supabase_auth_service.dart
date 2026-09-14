import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'supabase_config.dart';

/// Authentication and the landlord's profile row.
///
/// Before this existed the app had no authentication at all: `main.dart` went
/// straight to the navigation shell and every query ran unauthenticated. With
/// row level security now switched on, a session is not optional — without one
/// every table returns nothing.
///
/// The profile row in `public.profiles` is created by a database trigger at
/// sign-up (`supabase/migrations/0002_profiles.sql`), so there is no second
/// client write that can half-fail and leave an account without a profile.
class SupabaseAuthService extends ChangeNotifier {
  SupabaseAuthService() {
    _session = _client.auth.currentSession;
    _authSub = _client.auth.onAuthStateChange.listen((data) {
      _session = data.session;
      if (_session == null) _profile = null;
      notifyListeners();
      if (_session != null && _profile == null) {
        // Fire and forget: the UI renders from `session` and fills in the
        // profile when it arrives.
        loadProfile();
      }
    });
  }

  final SupabaseClient _client = SupabaseConfig.client;
  StreamSubscription<AuthState>? _authSub;

  Session? _session;
  Map<String, dynamic>? _profile;
  bool _busy = false;

  Session? get session => _session;
  User? get user => _session?.user;
  bool get isAuthenticated => _session != null;
  bool get isBusy => _busy;
  Map<String, dynamic>? get profile => _profile;

  String get displayName {
    final name = _profile?['full_name'] as String?;
    if (name != null && name.trim().isNotEmpty) return name.trim();
    final email = user?.email ?? '';
    return email.isEmpty ? 'Landlord' : email.split('@').first;
  }

  String get initials {
    final parts = displayName.trim().split(RegExp(r'\s+'));
    final letters = parts.take(2).map((p) => p.isEmpty ? '' : p[0]).join();
    return letters.isEmpty ? 'TV' : letters.toUpperCase();
  }

  @override
  void dispose() {
    _authSub?.cancel();
    super.dispose();
  }

  // ---------------------------------------------------------------------------
  // Sign up / in / out
  // ---------------------------------------------------------------------------

  /// Creates the account. Returns true when a session came back, meaning the
  /// user is signed in and can go straight to the app; false means the project
  /// requires an emailed confirmation link first, and the caller should say so
  /// rather than pretending it worked.
  Future<bool> signUp({
    required String email,
    required String password,
    required String fullName,
    String? phone,
    String? region,
    String? role,
  }) async {
    return _guard(() async {
      final res = await _client.auth.signUp(
        email: email.trim(),
        password: password,
        emailRedirectTo: SupabaseConfig.redirectScheme,
        data: {
          'full_name': fullName.trim(),
          if (phone != null && phone.trim().isNotEmpty) 'phone': phone.trim(),
          if (region != null && region.isNotEmpty) 'region': region,
          'role': (role == null || role.isEmpty) ? 'Landlord' : role,
        },
      );
      _session = res.session;
      if (_session != null) await loadProfile();
      return _session != null;
    });
  }

  Future<void> signIn({required String email, required String password}) async {
    await _guard(() async {
      final res = await _client.auth.signInWithPassword(
        email: email.trim(),
        password: password,
      );
      _session = res.session;
      await loadProfile();
      return true;
    });
  }

  /// Which sign-in providers this project actually has switched on.
  ///
  /// Cached for the life of the service — it is a small public endpoint, but
  /// there is no reason to ask twice.
  Map<String, dynamic>? _authSettings;

  Future<bool> providerEnabled(String name) async {
    try {
      _authSettings ??= jsonDecode(
        (await http.get(
          Uri.parse('${SupabaseConfig.url}/auth/v1/settings'),
          headers: {'apikey': SupabaseConfig.publishableKey},
        ))
            .body,
      ) as Map<String, dynamic>;

      final external = _authSettings?['external'] as Map<String, dynamic>?;
      return external?[name] == true;
    } catch (_) {
      // If the check itself fails, do not block the attempt — let Supabase
      // decide and report whatever it says.
      return true;
    }
  }

  /// Sign in with Google.
  ///
  /// The check before the call is the point. `signInWithOAuth` does NOT throw
  /// when a provider is disabled — it hands the browser off to Supabase's
  /// /authorize endpoint, which answers
  ///
  ///     {"code":400,"error_code":"validation_failed",
  ///      "msg":"Unsupported provider: provider is not enabled"}
  ///
  /// as the page body. On the web that raw JSON replaces the app; on Android
  /// the user lands on it in a browser tab. Either way the `catch` here never
  /// runs. Asking /auth/v1/settings first means the failure surfaces in the
  /// app, as a sentence, where it belongs.
  ///
  /// To enable it, see SUPABASE_SETUP.md, Task C.
  Future<void> signInWithGoogle() async {
    await _guard(() async {
      if (!await providerEnabled('google')) {
        throw const AuthException(
          'Google sign-in is not switched on for this project yet. '
          'Use your email and password.',
        );
      }
      await _client.auth.signInWithOAuth(
        OAuthProvider.google,
        redirectTo: kIsWeb ? null : SupabaseConfig.redirectScheme,
      );
      return true;
    });
  }

  Future<void> signOut() async {
    await _client.auth.signOut();
    _session = null;
    _profile = null;
    notifyListeners();
  }

  // ---------------------------------------------------------------------------
  // Password / email
  // ---------------------------------------------------------------------------

  Future<void> sendPasswordReset(String email) async {
    await _guard(() async {
      await _client.auth.resetPasswordForEmail(
        email.trim(),
        redirectTo: SupabaseConfig.redirectScheme,
      );
      return true;
    });
  }

  Future<void> updatePassword(String newPassword) async {
    await _guard(() async {
      await _client.auth.updateUser(UserAttributes(password: newPassword));
      return true;
    });
  }

  Future<void> updateEmail(String newEmail) async {
    await _guard(() async {
      await _client.auth.updateUser(UserAttributes(email: newEmail.trim()));
      return true;
    });
  }

  // ---------------------------------------------------------------------------
  // Profile
  // ---------------------------------------------------------------------------

  Future<Map<String, dynamic>?> loadProfile() async {
    final id = user?.id;
    if (id == null) return null;
    try {
      _profile = await _client
          .from('profiles')
          .select()
          .eq('id', id)
          .maybeSingle();
      notifyListeners();
      return _profile;
    } catch (_) {
      // A missing profile must not block the app; the trigger normally creates
      // it, and Settings can still write one.
      return null;
    }
  }

  Future<void> updateProfile(Map<String, dynamic> patch) async {
    final id = user?.id;
    if (id == null) return;
    await _guard(() async {
      _profile = await _client
          .from('profiles')
          .update(patch)
          .eq('id', id)
          .select()
          .single();
      return true;
    });
  }

  // ---------------------------------------------------------------------------

  Future<T> _guard<T>(Future<T> Function() action) async {
    _busy = true;
    notifyListeners();
    try {
      return await action();
    } finally {
      _busy = false;
      notifyListeners();
    }
  }
}

/// Turns a Supabase/Postgrest error into a sentence a landlord can act on.
///
/// Deliberately the same wording as `friendly()` in
/// `landing/assets/tv-auth.js`, so the Android app and the web app never
/// describe the same failure two different ways.
String friendlyAuthMessage(Object error) {
  final raw = error is AuthException
      ? error.message
      : error is PostgrestException
          ? error.message
          : error.toString();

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
  return raw;
}
