import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import '../models/tenant.dart';
import '../services/sms_service.dart';
import '../services/subscription_service.dart';
import '../services/supabase_auth_service.dart';
import '../theme/app_theme.dart';
import '../utils/app_errors.dart';
import 'upgrade_prompt.dart';

/// Texting one tenant, through the gateway.
///
/// Distinct from the WhatsApp/SMS/email sheet, which opens the landlord's own
/// apps. These go out from TENANCY whether or not the landlord's phone is on,
/// and every one is logged with a delivery report.
class TenantSms {
  TenantSms._();

  /// On the Free plan: the standard wording only, and no announcements — the
  /// rule the server applies (0024) whatever the app sends.
  static bool _onFree(BuildContext context) =>
      effectivePlanOf(context.read<SupabaseAuthService>().profile) == 'free';

  /// Chase this tenant now, using the landlord's own overdue wording.
  static Future<void> remind(BuildContext context, Tenant tenant) =>
      _send(context, tenant, SmsKind.rentOverdue, null,
          confirm: trp('Send the rent reminder to {0}?', [tenant.firstName]));

  /// Write something and send it to this tenant alone.
  ///
  /// The one message with no template behind it: a burst pipe, a gate code, a
  /// visit on Thursday. Templates cover what recurs; this covers what does not.
  static Future<void> announce(BuildContext context, Tenant tenant) async {
    // Not on the Free plan. Said before the landlord types a word, rather
    // than as the server's SMS_PLAN refusal after they have written it.
    if (_onFree(context)) {
      await showUpgradeDialog(
        context,
        AppError(
          code: 'SMS_PLAN',
          message: tr('Announcements are not included in the Free plan.'),
        ),
      );
      return;
    }

    final sms = context.read<SmsService>();
    final messenger = ScaffoldMessenger.of(context);
    final controller = TextEditingController();

    final text = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.only(
          left: AppSpace.s5,
          right: AppSpace.s5,
          bottom: MediaQuery.of(ctx).viewInsets.bottom + AppSpace.s5,
        ),
        child: StatefulBuilder(
          builder: (ctx, setSheet) {
            final n = controller.text.length;
            final parts = n == 0 ? 0 : (n <= 160 ? 1 : ((n - 1) ~/ 153) + 1);
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(trp('Message {0}', [tenant.firstName]),
                    style: GoogleFonts.inter(
                        fontSize: 17, fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text(
                  trp('Goes to {0} from TENANCY.',
                      [tenant.phone ?? tr('no number on file')]),
                  style: GoogleFonts.inter(
                      fontSize: 12.5, color: AppColors.text3),
                ),
                const SizedBox(height: AppSpace.s4),
                TextField(
                  controller: controller,
                  maxLines: 4,
                  autofocus: true,
                  maxLength: 320,
                  onChanged: (_) => setSheet(() {}),
                  decoration: InputDecoration(
                    border: OutlineInputBorder(),
                    hintText: tr('Water will be off on Thursday morning…'),
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 4),
                Row(
                  children: [
                    Text('$n / 320',
                        style: GoogleFonts.inter(
                            fontSize: 11.5, color: AppColors.text3)),
                    const Spacer(),
                    Text(
                      parts <= 1 ? trp('{0} SMS', [1]) : trp('{0} SMS — costs {0}×', [parts]),
                      style: GoogleFonts.inter(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: parts > 1 ? AppColors.warn : AppColors.text3,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpace.s4),
                Row(
                  children: [
                    const Spacer(),
                    TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: Text(tr('Cancel'))),
                    const SizedBox(width: 8),
                    ElevatedButton.icon(
                      onPressed: controller.text.trim().isEmpty
                          ? null
                          : () => Navigator.pop(ctx, controller.text.trim()),
                      icon: const Icon(Icons.send_rounded, size: 17),
                      label: Text(tr('Send')),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpace.s2),
              ],
            );
          },
        ),
      ),
    );

    if (text == null || text.isEmpty || !context.mounted) return;
    await _dispatch(context, messenger, sms, tenant, SmsKind.announcement, text);
  }

  static Future<void> _send(
    BuildContext context,
    Tenant tenant,
    SmsKind kind,
    String? body, {
    required String confirm,
  }) async {
    final sms = context.read<SmsService>();
    final messenger = ScaffoldMessenger.of(context);
    // What will actually go out: on the Free plan the standard wording,
    // whatever the stored template says.
    final preview = _onFree(context)
        ? kind.standardBody
        : (sms.templateFor(kind)?.body ?? kind.standardBody);

    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Send SMS?')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(confirm, style: const TextStyle(fontSize: 14, height: 1.45)),
            const SizedBox(height: AppSpace.s3),
            Container(
              padding: const EdgeInsets.all(AppSpace.s3),
              decoration: BoxDecoration(
                color: AppColors.surface2,
                borderRadius: BorderRadius.circular(AppRadius.sm),
              ),
              // Shown before sending, not after. A landlord should see the
              // wording that is about to go out in their name.
              child: Text(
                preview,
                style: const TextStyle(fontSize: 12.5, height: 1.4),
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Cancel'))),
          ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(tr('Send'))),
        ],
      ),
    );
    if (go != true || !context.mounted) return;

    await _dispatch(context, messenger, sms, tenant, kind, body);
  }

  static Future<void> _dispatch(
    BuildContext context,
    ScaffoldMessengerState messenger,
    SmsService sms,
    Tenant tenant,
    SmsKind kind,
    String? body,
  ) async {
    messenger.showSnackBar(SnackBar(
      content: Text(tr('Sending…')),
      duration: Duration(seconds: 2),
    ));

    final result = await sms.sendNow(
      tenantId: tenant.id,
      kind: kind,
      message: body,
    );
    final error = result.error;

    messenger.hideCurrentSnackBar();

    // A month's allowance used up, or wording the Free plan does not allow:
    // the plan is the obstacle, so the way up is offered with the reason.
    // The code itself (SMS_QUOTA: …) never reaches the screen.
    if (error != null && error.wantsUpgrade && context.mounted) {
      showUpgradeDialog(context, error);
      return;
    }

    messenger.showSnackBar(SnackBar(
      // "Queued" when the gateway has not taken it yet (sms-send 202) — not
      // "Sent", which the log might later contradict.
      content: Text(error?.message ??
          (result.queued
              ? trp('Queued for {0}. It will go out within a few minutes.',
                  [tenant.firstName])
              : trp('Sent to {0}.', [tenant.firstName]))),
      backgroundColor: error == null ? null : AppColors.danger,
      duration: const Duration(seconds: 4),
    ));
  }
}
