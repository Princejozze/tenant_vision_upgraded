import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../screens/plans_screen.dart';
import '../services/app_config.dart';
import '../services/language_service.dart';
import '../services/supabase_config.dart';
import '../theme/app_theme.dart';
import '../utils/app_errors.dart';

/// "Contact us to upgrade": WhatsApp first, email if WhatsApp will not open.
///
/// Online payment is off at launch ([AppConfig.paymentsEnabled]) and a paid
/// plan is switched on by hand once the money has arrived. The message names
/// the account and the plans already — the same lines as `contactLinks()` in
/// `landing/assets/tv-actions.js` — so the owner can act on it without having
/// to ask who is writing.
///
/// Returns false only when neither app could be opened.
Future<bool> contactToUpgrade({String? currentPlan, String? wantedPlan}) async {
  final email = SupabaseConfig.client.auth.currentUser?.email;
  final text = [
    'Hello Tenant Vision, I would like to upgrade my plan.',
    if (email != null && email.isNotEmpty) 'Account: $email',
    if (currentPlan != null) 'Current plan: $currentPlan',
    if (wantedPlan != null) 'Plan I want: $wantedPlan',
  ].join('\n');

  final whatsapp = Uri.parse(
    'https://wa.me/${AppConfig.supportWhatsapp}?text=${Uri.encodeComponent(text)}',
  );
  try {
    if (await launchUrl(whatsapp, mode: LaunchMode.externalApplication)) {
      return true;
    }
  } catch (_) {
    // Fall through to email.
  }

  // Encoded by hand: Uri(queryParameters:) writes spaces as '+', which mail
  // apps show literally.
  final mail = Uri.parse(
    'mailto:${AppConfig.supportEmail}'
    '?subject=${Uri.encodeComponent('Upgrade my Tenant Vision plan')}'
    '&body=${Uri.encodeComponent(text)}',
  );
  try {
    return await launchUrl(mail);
  } catch (_) {
    return false;
  }
}

/// [contactToUpgrade], telling the landlord where to write if nothing opened.
Future<void> contactToUpgradeOrSay(
  ScaffoldMessengerState messenger, {
  String? currentPlan,
  String? wantedPlan,
}) async {
  final opened =
      await contactToUpgrade(currentPlan: currentPlan, wantedPlan: wantedPlan);
  if (!opened) {
    messenger.showSnackBar(SnackBar(
      content: Text(trp('Could not open WhatsApp or email. Write to {0}.',
          [AppConfig.supportEmail])),
    ));
  }
}

/// A refusal the plan is responsible for — a PLAN_LIMIT from the database, or
/// an SMS allowance used up — with the way up offered beside it.
Future<void> showUpgradeDialog(BuildContext context, AppError error) {
  final messenger = ScaffoldMessenger.of(context);
  final navigator = Navigator.of(context);
  final title = error.code == 'SMS_PLAN'
      ? tr('Not included in your plan')
      : tr('Plan limit reached');

  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      title: Text(title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(error.message,
              style: const TextStyle(fontSize: 14, height: 1.45)),
          const SizedBox(height: AppSpace.s3),
          Text(
            AppConfig.paymentsEnabled
                ? tr('To add more, move up a plan from the Plans page.')
                : tr('To add more, move up a plan. Plans are switched on by our '
                    'team once you have paid by M-Pesa or bank transfer — '
                    'message us and we will take it from there.'),
            style: const TextStyle(
                fontSize: 13, height: 1.45, color: AppColors.text2),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: Text(tr('Not now')),
        ),
        if (AppConfig.paymentsEnabled)
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              navigator.push(MaterialPageRoute(
                builder: (_) => Scaffold(
                  appBar: AppBar(title: Text(tr('Plans'))),
                  body: const PlansScreen(),
                ),
              ));
            },
            child: Text(tr('See plans')),
          )
        else
          ElevatedButton.icon(
            onPressed: () {
              Navigator.pop(ctx);
              contactToUpgradeOrSay(messenger);
            },
            icon: const Icon(Icons.chat_outlined, size: 18),
            label: Text(tr('Contact us to upgrade')),
          ),
      ],
    ),
  );
}

/// The one way a failed write is reported.
///
/// A refusal a bigger plan would lift gets [showUpgradeDialog]; anything else
/// a snackbar carrying the sentence — never the code in front of it.
/// The caller makes sure [context] is still mounted.
void showAppError(BuildContext context, AppError error) {
  if (error.wantsUpgrade) {
    showUpgradeDialog(context, error);
    return;
  }
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(
    content: Text(error.message),
    backgroundColor: AppColors.danger,
  ));
}
