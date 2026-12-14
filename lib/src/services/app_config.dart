/// Public settings the app is built with. Nothing in here is a secret.
///
/// Mirrors `landing/assets/tv-config.js`, so the web app and the Android app
/// send a landlord to the same people and agree on whether a plan can be
/// bought online. Change the two together.
class AppConfig {
  AppConfig._();

  /// Online subscription checkout (AzamPay, and Pesapal behind it).
  ///
  /// OFF at launch, as `TV_CONFIG.PAYMENTS_ENABLED` is on the web. A paid plan
  /// is switched on by hand once the owner has received the money offline, so
  /// every upgrade button says "Contact us to upgrade" instead of starting a
  /// checkout. The checkout code is kept exactly as it was: turn this on, or
  /// build with `--dart-define=PAYMENTS_ENABLED=true`, once AzamPay live access
  /// is in place.
  static const bool paymentsEnabled =
      bool.fromEnvironment('PAYMENTS_ENABLED', defaultValue: false);

  /// `TV_CONFIG.SUPPORT_EMAIL`.
  static const String supportEmail = 'giftj964@gmail.com';

  /// `TV_CONFIG.SUPPORT_WHATSAPP`: international form, digits only, which is
  /// what wa.me wants.
  static const String supportWhatsapp = '255658599929';

  /// The same number, for dialling.
  static const String supportPhone = '+$supportWhatsapp';

  /// "+255 658 599 929", the way a person writes it down.
  static String get supportPhoneDisplay {
    const d = supportWhatsapp;
    if (d.length != 12) return supportPhone;
    return '+${d.substring(0, 3)} ${d.substring(3, 6)} '
        '${d.substring(6, 9)} ${d.substring(9)}';
  }
}
