import 'package:supabase_flutter/supabase_flutter.dart';

/// Supabase connection settings.
///
/// ## Why these values are compiled in rather than read from `.env`
///
/// Only PUBLIC values appear here. The publishable key identifies the project;
/// it grants no access on its own, because every table is protected by row
/// level security (see `supabase/migrations/0004_rls.sql`). Signed out, it can
/// read and write exactly nothing — `node tools/verify_supabase_link.mjs`
/// asserts that on every run.
///
/// The obvious alternative — bundling `.env` as a Flutter asset and reading it
/// with flutter_dotenv — would be actively worse here. Assets are packed into
/// the APK in the clear, and that same `.env` also holds `SUPABASE_ACCESS_TOKEN`
/// and `SUPABASE_SECRET_KEY`, which DO grant full access. Shipping it would put
/// both in every user's hands. `.env` therefore stays on the developer machine,
/// used only by the scripts in `tools/`.
///
/// To point a build at a different project, override at build time — no secret
/// is involved either way:
///
/// ```
/// flutter build apk \
///   --dart-define=SUPABASE_URL=https://your-ref.supabase.co \
///   --dart-define=SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxx
/// ```
class SupabaseConfig {
  static const String url = String.fromEnvironment(
    'SUPABASE_URL',
    defaultValue: 'https://egilvyktiymceducwfzl.supabase.co',
  );

  /// PUBLIC key. Safe to ship. Protected by RLS.
  static const String publishableKey = String.fromEnvironment(
    'SUPABASE_PUBLISHABLE_KEY',
    defaultValue: 'sb_publishable_MPwIWmkX2JWX1dMd-hwP1g_SaA46zEs',
  );

  /// Where Supabase sends the user back after Google sign-in or a password
  /// reset. Must match the scheme declared in AndroidManifest.xml and the
  /// redirect allow-list set by `tools/configure_auth.mjs`.
  static const String redirectScheme = 'io.supabase.tenantvision://login-callback/';

  static Future<void> initialize() async {
    await Supabase.initialize(
      url: url,
      publishableKey: publishableKey,
    );
  }

  static SupabaseClient get client => Supabase.instance.client;
}
