import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../services/sms_service.dart';
import '../services/subscription_service.dart';
import '../services/supabase_auth_service.dart';
import '../theme/app_theme.dart';
import '../utils/app_errors.dart';
import '../widgets/upgrade_prompt.dart';

/// The placeholders a template may use, and what each one means.
///
/// Listed in the editor rather than documented elsewhere, because a landlord
/// typing a message needs to know what is available at the moment they are
/// typing it.
const _placeholders = <String, String>{
  '{tenant}': 'First name',
  '{full_name}': 'Full name',
  '{house}': 'Property name',
  '{room}': 'Room, e.g. "room A1"',
  '{rent}': 'Monthly rent',
  '{amount}': 'Amount owed or paid',
  '{balance}': 'Balance after a payment',
  '{days}': 'Days overdue',
  '{due_day}': 'Day of the month rent falls due',
};

/// SMS to tenants: whether, when, and in whose words.
///
/// The master switch defaults OFF and stays the first thing on the screen. The
/// app texting a landlord's tenants, at the landlord's cost, is not something
/// to start doing because an update shipped.
class SmsSettingsScreen extends StatefulWidget {
  const SmsSettingsScreen({super.key});

  @override
  State<SmsSettingsScreen> createState() => _SmsSettingsScreenState();
}

class _SmsSettingsScreenState extends State<SmsSettingsScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final sms = context.read<SmsService>();
      sms.load();
      sms.loadRecent();
      // The plan decides what can be edited here; a plan switched on by hand
      // since sign-in should show without signing out and in again.
      context.read<SupabaseAuthService>().loadProfile();
    });
  }

  /// The Free plan sends the standard wording whatever a template says, and
  /// no announcements (0024). Editing is offered the way up instead.
  Future<void> _notOnFree(SmsKind kind) => showUpgradeDialog(
        context,
        AppError(
          code: 'SMS_PLAN',
          message: kind == SmsKind.announcement
              ? tr('Announcements are not included in the Free plan.')
              : tr('Your own wording is not included in the Free plan. '
                  'Messages go out in the standard wording.'),
        ),
      );

  /// Saves the switches, and says so when the save is refused — SMS_OFF,
  /// SMS_PLAN and the like come back as a sentence (with the way up, where a
  /// plan is the reason), never as a switch that silently springs back.
  Future<void> _saveSettings(SmsService sms, SmsSettings next) async {
    final ok = await sms.saveSettings(next);
    if (!ok && mounted) {
      showAppError(
          context, sms.lastError ?? AppError(message: tr('Could not save.')));
    }
  }

  Future<void> _saveTemplate(SmsService sms, SmsTemplate t) async {
    final ok = await sms.saveTemplate(t);
    if (!ok && mounted) {
      showAppError(
          context, sms.lastError ?? AppError(message: tr('Could not save.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final sms = context.watch<SmsService>();
    final s = sms.settings;
    final onFree =
        effectivePlanOf(context.watch<SupabaseAuthService>().profile) == 'free';

    return Scaffold(
      appBar: AppBar(title: Text(tr('SMS to tenants'))),
      body: sms.isLoading && sms.templates.isEmpty
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(AppSpace.s4),
              children: [
                _Card(
                  child: Column(
                    children: [
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        value: s.enabled,
                        onChanged: (v) =>
                            _saveSettings(sms, s.copyWith(enabled: v)),
                        title: Text(tr('Send SMS to tenants'),
                            style: TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Text(
                          s.enabled
                              ? 'Messages below are sent from TENANCY.'
                              : 'Nothing is sent while this is off.',
                          style: const TextStyle(fontSize: 12.5),
                        ),
                      ),
                      if (s.enabled) ...[
                        const Divider(height: 1),
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.schedule_rounded),
                          title: Text(tr('Send at')),
                          subtitle: Text(
                              tr('Rent reminders go out at this hour.'),
                              style: TextStyle(fontSize: 12)),
                          trailing: DropdownButton<int>(
                            value: s.sendHour,
                            underline: const SizedBox.shrink(),
                            items: [
                              for (var h = 6; h <= 20; h++)
                                DropdownMenuItem(
                                  value: h,
                                  child: Text('${h.toString().padLeft(2, '0')}:00'),
                                ),
                            ],
                            onChanged: (h) => h == null
                                ? null
                                : _saveSettings(sms, s.copyWith(sendHour: h)),
                          ),
                        ),
                        const Divider(height: 1),
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.repeat_rounded),
                          title: Text(tr('Chase overdue')),
                          subtitle: Text(
                              tr('How often to repeat while a tenant is behind.'),
                              style: TextStyle(fontSize: 12)),
                          trailing: DropdownButton<int>(
                            value: s.overdueEveryDays,
                            underline: const SizedBox.shrink(),
                            items: [
                              DropdownMenuItem(value: 0, child: Text(tr('Never'))),
                              DropdownMenuItem(value: 3, child: Text(tr('3 days'))),
                              DropdownMenuItem(value: 7, child: Text(tr('Weekly'))),
                              DropdownMenuItem(value: 14, child: Text(tr('2 weeks'))),
                              DropdownMenuItem(value: 30, child: Text(tr('Monthly'))),
                            ],
                            onChanged: (d) => d == null
                                ? null
                                : _saveSettings(
                                    sms, s.copyWith(overdueEveryDays: d)),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: AppSpace.s5),
                Text(tr('Messages'),
                    style: GoogleFonts.inter(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w700,
                        color: AppColors.text)),
                const SizedBox(height: 4),
                Text(
                  onFree
                      ? tr('On the Free plan, messages go out in the standard '
                          'wording shown here. Upgrade to write your own.')
                      : tr('Tap any message to change the wording. Placeholders are '
                          'filled in for each tenant.'),
                  style: GoogleFonts.inter(
                      fontSize: 12.5, height: 1.45, color: AppColors.text3),
                ),
                if (onFree)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () =>
                          contactToUpgradeOrSay(ScaffoldMessenger.of(context)),
                      icon: const Icon(Icons.chat_outlined, size: 17),
                      label: Text(tr('Contact us to upgrade')),
                    ),
                  ),
                const SizedBox(height: AppSpace.s3),
                for (final kind in SmsKind.values) ...[
                  _TemplateTile(
                    kind: kind,
                    template: sms.templateFor(kind),
                    // What actually goes out: on Free, the standard wording.
                    shownBody: onFree ? kind.standardBody : null,
                    masterOn: s.enabled,
                    onEdit: () =>
                        onFree ? _notOnFree(kind) : _edit(context, sms, kind),
                    onToggle: (v) {
                      final t = sms.templateFor(kind);
                      if (t != null) _saveTemplate(sms, t.copyWith(enabled: v));
                    },
                  ),
                  const SizedBox(height: AppSpace.s2),
                ],

                // ---- what actually went out ------------------------------
                //
                // Submitting a message and delivering one are different
                // events, sometimes days apart. Without this the landlord
                // has no way to tell a reminder that reached a handset from
                // one the carrier quietly rejected — and they paid for both.
                const SizedBox(height: AppSpace.s6),
                Row(
                  children: [
                    Text(tr('Recently sent'),
                        style: GoogleFonts.inter(
                            fontSize: 15.5,
                            fontWeight: FontWeight.w700,
                            color: AppColors.text)),
                    const Spacer(),
                    IconButton(
                      onPressed: () => sms.loadRecent(),
                      icon: const Icon(Icons.refresh_rounded, size: 19),
                      color: AppColors.text3,
                      tooltip: tr('Refresh'),
                    ),
                  ],
                ),
                if (sms.recent.isEmpty)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(AppSpace.s5),
                    decoration: BoxDecoration(
                      border: Border.all(color: AppColors.border),
                      borderRadius: BorderRadius.circular(AppRadius.md),
                    ),
                    child: Text(
                      tr('Nothing sent yet. Messages appear here once they go '
                      'out, with whether they arrived.'),
                      style: GoogleFonts.inter(
                          fontSize: 13, height: 1.45, color: AppColors.text3),
                    ),
                  )
                else
                  for (final m in sms.recent.take(20)) ...[
                    _SentTile(message: m),
                    const SizedBox(height: AppSpace.s2),
                  ],
                const SizedBox(height: AppSpace.s6),
              ],
            ),
    );
  }

  Future<void> _edit(
      BuildContext context, SmsService sms, SmsKind kind) async {
    final existing = sms.templateFor(kind);
    if (existing == null) return;
    final controller = TextEditingController(text: existing.body);

    // Taken before the sheet opens. The `context` passed in here belongs to
    // the caller, so the State's own `mounted` says nothing about whether it
    // is still valid once the sheet closes.
    final messenger = ScaffoldMessenger.of(context);

    final saved = await showModalBottomSheet<bool>(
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
            final draft = existing.copyWith(body: controller.text);
            return Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(kind.label,
                    style: GoogleFonts.inter(
                        fontSize: 17, fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text(kind.blurb,
                    style: GoogleFonts.inter(
                        fontSize: 12.5, color: AppColors.text3)),
                const SizedBox(height: AppSpace.s4),
                TextField(
                  controller: controller,
                  maxLines: 5,
                  autofocus: true,
                  onChanged: (_) => setSheet(() {}),
                  decoration: InputDecoration(
                    border: OutlineInputBorder(),
                    hintText: tr('What the tenant receives…'),
                  ),
                ),
                const SizedBox(height: 6),
                // The cost, stated while they type. 161 characters costs twice
                // what 160 does, on every message they will ever send.
                Row(
                  children: [
                    Text(trp('{0} characters', [controller.text.length]),
                        style: GoogleFonts.inter(
                            fontSize: 11.5, color: AppColors.text3)),
                    const Spacer(),
                    Text(
                      draft.parts <= 1
                          ? '1 SMS'
                          : '${draft.parts} SMS — costs ${draft.parts}×',
                      style: GoogleFonts.inter(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: draft.parts > 1
                            ? AppColors.warn
                            : AppColors.text3,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpace.s4),
                Text(tr('Tap to insert'),
                    style: GoogleFonts.inter(
                        fontSize: 12, fontWeight: FontWeight.w600)),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final e in _placeholders.entries)
                      ActionChip(
                        label: Text(e.key,
                            style: const TextStyle(fontSize: 11.5)),
                        tooltip: e.value,
                        onPressed: () {
                          final sel = controller.selection;
                          final at = sel.isValid
                              ? sel.start
                              : controller.text.length;
                          final t = controller.text;
                          controller.text =
                              t.substring(0, at) + e.key + t.substring(at);
                          controller.selection = TextSelection.collapsed(
                              offset: at + e.key.length);
                          setSheet(() {});
                        },
                      ),
                  ],
                ),
                const SizedBox(height: AppSpace.s5),
                Row(
                  children: [
                    TextButton(
                      onPressed: () {
                        controller.text = kind.standardBody;
                        setSheet(() {});
                      },
                      child: Text(tr('Reset')),
                    ),
                    const Spacer(),
                    TextButton(
                        onPressed: () => Navigator.pop(ctx, false),
                        child: Text(tr('Cancel'))),
                    const SizedBox(width: 8),
                    ElevatedButton(
                      onPressed: controller.text.trim().isEmpty
                          ? null
                          : () => Navigator.pop(ctx, true),
                      child: Text(tr('Save')),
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

    if (saved != true) return;

    final ok =
        await sms.saveTemplate(existing.copyWith(body: controller.text.trim()));
    if (ok) {
      messenger.showSnackBar(
          const SnackBar(content: Text('Message saved.')));
      return;
    }
    // On the Free plan the wording is the standard one (SMS_PLAN): that comes
    // with the way up rather than a bare "could not".
    if (!mounted) return;
    showAppError(this.context,
        sms.lastError ?? const AppError(message: 'Could not save that.'));
  }
}

// The shipped wording, for the Reset button and the Free plan, is
// SmsKind.standardBody — word for word default_sms_body() in migration 0024.

class _Card extends StatelessWidget {
  const _Card({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(
            horizontal: AppSpace.s4, vertical: AppSpace.s2),
        decoration: BoxDecoration(
          color: AppColors.white,
          border: Border.all(color: AppColors.border),
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        child: child,
      );
}

class _TemplateTile extends StatelessWidget {
  const _TemplateTile({
    required this.kind,
    required this.template,
    required this.masterOn,
    required this.onEdit,
    required this.onToggle,
    this.shownBody,
  });

  final SmsKind kind;
  final SmsTemplate? template;
  final bool masterOn;
  final VoidCallback onEdit;
  final ValueChanged<bool> onToggle;

  /// The wording to show instead of the stored one — the standard wording on
  /// the Free plan, which is what actually goes out there.
  final String? shownBody;

  @override
  Widget build(BuildContext context) {
    final t = template;
    // An announcement has no automatic trigger, so a switch for it would be
    // meaningless — it is sent only when the landlord writes one.
    final switchable = kind != SmsKind.announcement;
    final on = t?.enabled ?? true;

    return Opacity(
      opacity: masterOn ? 1 : 0.55,
      child: Material(
        color: AppColors.white,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(
          onTap: onEdit,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Container(
            padding: const EdgeInsets.all(AppSpace.s3 + 2),
            decoration: BoxDecoration(
              border: Border.all(color: AppColors.border),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(kind.label,
                          style: GoogleFonts.inter(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w700,
                              color: AppColors.text)),
                    ),
                    if (t != null && t.parts > 1)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: Text('${t.parts} SMS',
                            style: GoogleFonts.inter(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: AppColors.warn)),
                      ),
                    if (switchable)
                      Switch(
                        value: on,
                        onChanged: masterOn ? onToggle : null,
                      )
                    else
                      const Icon(Icons.edit_outlined,
                          size: 17, color: AppColors.text3),
                  ],
                ),
                Text(kind.blurb,
                    style: GoogleFonts.inter(
                        fontSize: 11.5, color: AppColors.text3)),
                const SizedBox(height: AppSpace.s2),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(AppSpace.s3),
                  decoration: BoxDecoration(
                    color: AppColors.surface2,
                    borderRadius: BorderRadius.circular(AppRadius.sm),
                  ),
                  child: Text(
                    shownBody ?? t?.body ?? '—',
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.inter(
                        fontSize: 12.5, height: 1.4, color: AppColors.text2),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// One line of the send log.
///
/// Status is stated in words as well as colour, because "did this arrive"
/// is the question the row exists to answer and a coloured dot alone does
/// not answer it for someone who cannot tell the colours apart.
class _SentTile extends StatelessWidget {
  const _SentTile({required this.message});
  final SmsMessage message;

  @override
  Widget build(BuildContext context) {
    final (label, tone) = switch (message.status) {
      'delivered' => ('Delivered', StatusTone.ok),
      'sent' => ('Sent', StatusTone.info),
      'queued' => ('Queued', StatusTone.neutral),
      'sending' => ('Sending', StatusTone.neutral),
      'failed' => ('Failed', StatusTone.danger),
      'undelivered' => ('Not delivered', StatusTone.danger),
      // Never sent, and why (migration 0024): switched off, not on the
      // plan, no valid number, allowance used up, or waited too long.
      'skipped' => ('Not sent', StatusTone.warn),
      _ => (message.status, StatusTone.neutral),
    };
    final why = message.isSkipped || message.isFailed ? message.reason : null;

    return Container(
      padding: const EdgeInsets.all(AppSpace.s3 + 2),
      decoration: BoxDecoration(
        color: AppColors.white,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  _pretty(message.phone),
                  style: GoogleFonts.inter(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.text,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              StatusPill(label: label, tone: tone),
            ],
          ),
          const SizedBox(height: 2),
          Text(DateFormat('d MMM, HH:mm').format(message.queuedAt.toLocal()),
              style: GoogleFonts.inter(
                  fontSize: 11.5, color: AppColors.text3)),
          const SizedBox(height: AppSpace.s2),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(AppSpace.s3),
            decoration: BoxDecoration(
              color: AppColors.surface2,
              borderRadius: BorderRadius.circular(AppRadius.sm),
            ),
            child: Text(message.body,
                style: GoogleFonts.inter(
                    fontSize: 12.5, height: 1.4, color: AppColors.text2)),
          ),
          if (why != null) ...[
            const SizedBox(height: 6),
            Text(why,
                style: GoogleFonts.inter(
                    fontSize: 11.5,
                    color: message.isSkipped ? AppColors.warn : AppColors.danger)),
          ],
        ],
      ),
    );
  }

  /// 255754118220 -> 0754 118 220. The stored form is what the gateway
  /// wants; this is what a landlord recognises as a phone number.
  static String _pretty(String msisdn) {
    var d = msisdn;
    if (d.startsWith('255') && d.length == 12) d = '0${d.substring(3)}';
    if (d.length == 10) {
      return '${d.substring(0, 4)} ${d.substring(4, 7)} ${d.substring(7)}';
    }
    return msisdn;
  }
}
