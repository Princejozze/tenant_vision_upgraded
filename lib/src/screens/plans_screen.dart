import 'package:flutter/material.dart';
import '../services/language_service.dart';

import '../theme/app_theme.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../services/app_config.dart';
import '../services/subscription_service.dart';
import '../services/supabase_config.dart';
import '../services/supabase_house_service.dart';
import '../utils/app_errors.dart';
import '../widgets/upgrade_prompt.dart';

/// Plans, and paying for one through AzamPay.
///
/// Mirrors the web plans page: the plan you are on takes the emphasis, live
/// usage is shown against its limits, and the current plan is a statement
/// rather than a button. Reached from Settings rather than the main navigation,
/// which already carries eight destinations.
class PlansScreen extends StatefulWidget {
  const PlansScreen({super.key});

  @override
  State<PlansScreen> createState() => _PlansScreenState();
}

class _PlansScreenState extends State<PlansScreen> {
  static const _brand = Color(0xFF0F766E);
  static const _ink = Color(0xFF062A2A);

  final _money = NumberFormat.decimalPattern('en_US');

  String _period = 'monthly';
  String _currentPlan = 'free';

  /// When the paid plan runs out, or null on Free.
  DateTime? _planEnds;
  bool _loadingProfile = true;

  // Kept on the State so a landlord who mistypes a digit and tries again is
  // not made to retype the whole number and re-pick their network.
  final _phoneCtrl = TextEditingController();
  MobileNetwork _network = MobileNetwork.azampesa;

  /// Whether the landlord picked a network by hand, which stops the number
  /// from overruling them.
  bool _networkTouched = false;

  /// Which network a Tanzanian prefix normally belongs to.
  ///
  /// Vodacom 074/075/076 · Airtel 068/069/078 · Yas (Tigo) 065/067/071 ·
  /// Halotel 061/062. TTCL (073) and Zantel (077) are absent because AzamPay
  /// does not take them.
  ///
  /// A HINT, never a rule. Tanzania has number portability, so a 069 number may
  /// genuinely sit on Vodacom today, and Azam Pesa is a wallet rather than a
  /// SIM so it is valid on any prefix. Blocking a mismatch would refuse real
  /// customers — and the gateway does not enforce it either.
  static const _prefixNetwork = <String, MobileNetwork>{
    '074': MobileNetwork.mpesa, '075': MobileNetwork.mpesa,
    '076': MobileNetwork.mpesa,
    '068': MobileNetwork.airtel, '069': MobileNetwork.airtel,
    '078': MobileNetwork.airtel,
    '065': MobileNetwork.tigo, '067': MobileNetwork.tigo,
    '071': MobileNetwork.tigo,
    '061': MobileNetwork.halopesa, '062': MobileNetwork.halopesa,
  };

  /// The network a typed number looks like it belongs to, or null if unclear.
  static MobileNetwork? _inferNetwork(String raw) {
    var d = raw.replaceAll(RegExp(r'[^0-9]'), '');
    if (d.startsWith('255')) {
      d = '0${d.substring(3)}';
    } else if (d.length == 9) {
      d = '0$d';
    }
    if (d.length < 3) return null;
    return _prefixNetwork[d.substring(0, 3)];
  }

  @override
  void dispose() {
    _phoneCtrl.dispose();
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final subs = context.read<SubscriptionService>();
    await subs.fetchPlans();
    try {
      final profile = await _billingProfile();
      if (mounted) {
        setState(() {
          _currentPlan = effectivePlanOf(profile);
          _planEnds = planEndsOn(profile);
        });
      }
    } catch (_) {
      // Leave it at Free; the plan cards still render.
    }
    if (mounted) setState(() => _loadingProfile = false);
  }

  String _tzs(num v) => 'TZS ${_money.format(v)}';

  /// Online payment is off at launch: a plan is switched on by the team once
  /// the money has arrived, so the way up is a message to them — WhatsApp,
  /// or email when WhatsApp will not open.
  Future<void> _contactUs(Plan wanted) {
    final subs = context.read<SubscriptionService>();
    return contactToUpgradeOrSay(
      ScaffoldMessenger.of(context),
      currentPlan: subs.planByKey(_currentPlan)?.name,
      wantedPlan: wanted.name,
    );
  }

  Future<void> _choose(Plan plan) async {
    // Never starts a checkout while payments are off — SubscriptionService
    // refuses as well; this keeps the landlord from filling in a form first.
    if (!AppConfig.paymentsEnabled) return _contactUs(plan);

    final subs = context.read<SubscriptionService>();
    final amount = plan.priceFor(_period);

    // A hand-picked network should not outlive the dialog that picked it.
    _networkTouched = false;

    // StatefulBuilder so the network dropdown can redraw inside the dialog
    // without rebuilding the whole screen behind it.
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: Text(trp('Move to {0}?', [plan.name])),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${_tzs(amount)} ${_period == 'yearly' ? 'per year' : 'per month'} · '
                  '${Plan.limit(plan.maxProperties)} properties, '
                  '${Plan.limit(plan.maxRooms)} rooms',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 12),
                Text(
                  tr('We will send a payment request to your phone. Approve it with '
                  'your mobile money PIN and your plan changes as soon as it is '
                  'confirmed.'),
                  style: TextStyle(fontSize: 13, height: 1.45),
                ),
                const SizedBox(height: 16),
                // The number is asked for first and the network follows from
                // it, because the prefix already says which network it is.
                // Leaving the dropdown on its default while typing a number
                // from another network is the easiest mistake to make here, and
                // the gateway will not catch it: AzamPay's sandbox accepts
                // every combination, and on live the push simply goes nowhere.
                TextField(
                  controller: _phoneCtrl,
                  keyboardType: TextInputType.phone,
                  autofillHints: const [AutofillHints.telephoneNumber],
                  decoration: InputDecoration(
                    labelText: tr('Phone number'),
                    hintText: '0748 100 100',
                    helperText: tr('The number that will receive the request.'),
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  onChanged: (v) {
                    final guess = _inferNetwork(v);
                    // Follow the number until they overrule it by hand.
                    if (guess != null && !_networkTouched && guess != _network) {
                      setDialogState(() => _network = guess);
                    } else {
                      setDialogState(() {});   // refresh the mismatch note
                    }
                  },
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<MobileNetwork>(
                  initialValue: _network,
                  decoration: InputDecoration(
                    labelText: tr('Mobile network'),
                    border: const OutlineInputBorder(),
                    isDense: true,
                    // Azam Pesa is a wallet, not a SIM, so it is never wrong
                    // for a prefix — warning about it would be noise.
                    helperText: () {
                      final guess = _inferNetwork(_phoneCtrl.text);
                      if (guess == null ||
                          guess == _network ||
                          _network == MobileNetwork.azampesa) {
                        return null;
                      }
                      return 'That number usually belongs to ${guess.label}. '
                          'If it has been moved to ${_network.label}, carry on.';
                    }(),
                    helperMaxLines: 3,
                  ),
                  items: MobileNetwork.values
                      .map((n) => DropdownMenuItem(value: n, child: Text(n.label)))
                      .toList(),
                  onChanged: (n) {
                    if (n != null) {
                      setDialogState(() {
                        _network = n;
                        _networkTouched = true;
                      });
                    }
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(tr('Not now')),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(tr('Send request')),
            ),
          ],
        ),
      ),
    );
    if (go != true || !mounted) return;

    // Checked here only to save a round trip and keep the keyboard up. The
    // edge function validates it again, and its answer is the one that
    // decides — a rule that lives only in the client is decoration.
    final phone = _phoneCtrl.text.trim();
    final digits = phone.replaceAll(RegExp(r'[^0-9]'), '');
    final local = digits.startsWith('255') ? '0${digits.substring(3)}' : digits;
    if (!RegExp(r'^0[67][0-9]{8}$').hasMatch(local)) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(
          tr('Enter a valid Tanzanian mobile number, for example 0748 100 100.'),
        ),
        backgroundColor: AppColors.danger,
      ));
      return;
    }

    final messenger = ScaffoldMessenger.of(context);
    CheckoutOrder order;
    try {
      order = await subs.startCheckout(
        planKey: plan.key,
        billingPeriod: _period,
        network: _network,
        phone: phone,
      );
    } catch (e) {
      // The sentence alone: a coded refusal (PAYMENTS_OFF: …) loses its code.
      messenger.showSnackBar(SnackBar(
        content: Text(AppError.from(e).message),
        backgroundColor: AppColors.danger,
      ));
      return;
    }

    // No browser to open: the USSD prompt is already on its way to the handset.
    // Go straight to watching the order.
    if (!mounted) return;
    _waitForPayment(order, plan);
  }

  /// Watches the order while the landlord approves the prompt on their phone.
  ///
  /// The sheet is not what grants the plan — azampay-callback does, whether or
  /// not the landlord keeps this open. This only reports what it sees.
  void _waitForPayment(CheckoutOrder order, Plan plan) {
    final subs = context.read<SubscriptionService>();

    showModalBottomSheet<void>(
      context: context,
      isDismissible: true,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (sheetCtx) => StreamBuilder<Map<String, dynamic>>(
        stream: subs.watchOrder(order.merchantReference),
        builder: (ctx, snap) {
          final status = (snap.data?['status'] as String?) ?? 'pending';
          final done = status == 'completed';
          final failed = status == 'failed' || status == 'invalid';

          return Padding(
            padding: EdgeInsets.only(
              left: 24, right: 24, top: 28,
              bottom: 28 + MediaQuery.of(ctx).viewInsets.bottom,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (done)
                  const Icon(Icons.check_circle_rounded, color: Color(0xFF067647), size: 44)
                else if (failed)
                  Icon(Icons.error_outline_rounded, color: AppColors.danger, size: 44)
                else
                  const SizedBox(
                    width: 36, height: 36,
                    child: CircularProgressIndicator(strokeWidth: 3),
                  ),
                const SizedBox(height: 16),
                Text(
                  done
                      ? 'Payment received'
                      : failed
                          ? 'Payment not completed'
                          : 'Check your phone…',
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                Text(
                  done
                      ? 'You are now on the ${plan.name} plan.'
                      : failed
                          ? 'Nothing was charged. You are still on your current plan.'
                          : 'Enter your mobile money PIN to approve it. Your plan '
                            'updates by itself once the payment clears — you can '
                            'close this.',
                  style: TextStyle(fontSize: 13.5, height: 1.5, color: AppColors.text2),
                ),
                if (order.isSandbox) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.warnBg,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: AppColors.warnBr),
                    ),
                    child: Text(
                      tr('Test mode — this is the AzamPay sandbox. No real money moves.'),
                      style: TextStyle(fontSize: 12),
                    ),
                  ),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  width: double.infinity,
                  child: done
                      ? ElevatedButton(
                          onPressed: () {
                            Navigator.pop(sheetCtx);
                            _load();
                          },
                          child: Text(tr('Done')),
                        )
                      : OutlinedButton(
                          onPressed: () => Navigator.pop(sheetCtx),
                          child: Text(failed ? 'Close' : 'Close and keep waiting'),
                        ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final subs = context.watch<SubscriptionService>();
    final houses = context.watch<SupabaseHouseService>();

    if (subs.isLoading || _loadingProfile) {
      return const Center(child: CircularProgressIndicator());
    }
    if (subs.plans.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(subs.errorMessage ?? 'No plans available.'),
        ),
      );
    }

    final current = subs.planByKey(_currentPlan) ?? subs.plans.first;
    final usedProps = houses.totalPropertiesCount;
    final usedRooms = houses.totalRoomsCount;

    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        _usageCard(current, usedProps, usedRooms),
        const SizedBox(height: 20),
        _periodToggle(),
        const SizedBox(height: 16),
        ...subs.plans.map((p) => _planCard(p, p.key == current.key)),
        const SizedBox(height: 8),
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: const Color(0xFFD1E9FF).withValues(alpha: 0.35),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Text(
            AppConfig.paymentsEnabled
                ? tr('You pay by mobile money: a payment prompt arrives on your phone. '
                    'Your plan changes the moment the payment is confirmed — we never '
                    'see your PIN.')
                : tr('Paid plans are switched on by our team once you have paid by '
                    'M-Pesa or bank transfer. Message us on WhatsApp or by email '
                    'and we will take it from there.'),
            style: TextStyle(fontSize: 12.5, height: 1.5),
          ),
        ),
        if (!AppConfig.paymentsEnabled) ...[
          const SizedBox(height: 10),
          Text(
            trp('WhatsApp {0} · {1}',
                [AppConfig.supportPhoneDisplay, AppConfig.supportEmail]),
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: AppColors.text3),
          ),
        ],
      ],
    );
  }

  Widget _usageCard(Plan plan, int props, int rooms) {
    Widget bar(String label, int used, int limit) {
      final unlimited = limit < 0;
      final pct = unlimited ? 0.04 : (limit > 0 ? (used / limit).clamp(0.0, 1.0) : 0.0);
      final over = !unlimited && used >= limit;
      return Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(label, style: const TextStyle(fontSize: 13)),
                Text('$used / ${Plan.limit(limit)}',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: over ? AppColors.danger : null,
                    )),
              ],
            ),
            const SizedBox(height: 6),
            ClipRRect(
              borderRadius: BorderRadius.circular(999),
              child: LinearProgressIndicator(
                value: pct.toDouble(),
                minHeight: 6,
                backgroundColor: AppColors.border,
                valueColor: AlwaysStoppedAnimation(over ? AppColors.danger : _brand),
              ),
            ),
          ],
        ),
      );
    }

    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.withValues(alpha: 0.2)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(tr('Your usage'),
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
            const SizedBox(height: 4),
            Text(
              'You are on the ${plan.name} plan'
              '${plan.priceMonthly > 0 ? ' · ${_tzs(plan.priceMonthly)} per month' : ' · free forever'}'
              // A paid plan lasts until a date; after it, the account is on
              // Free whatever the profile still says (effective_plan()).
              '${_planEnds == null ? '' : ' · until ${DateFormat('d MMM yyyy').format(_planEnds!)}'}',
              style: TextStyle(fontSize: 12.5, color: AppColors.text3),
            ),
            const SizedBox(height: 16),
            bar('Properties', props, plan.maxProperties),
            bar('Rooms', rooms, plan.maxRooms),
          ],
        ),
      ),
    );
  }

  Widget _periodToggle() {
    Widget btn(String value, String label, {String? badge}) {
      final active = _period == value;
      return Expanded(
        child: GestureDetector(
          onTap: () => setState(() => _period = value),
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 9),
            decoration: BoxDecoration(
              color: active ? Colors.white : Colors.transparent,
              borderRadius: BorderRadius.circular(999),
              boxShadow: active
                  ? [BoxShadow(color: Colors.black.withValues(alpha: 0.06), blurRadius: 4)]
                  : null,
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(label,
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                      color: active ? _ink : AppColors.text3,
                    )),
                if (badge != null) ...[
                  const SizedBox(width: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                    decoration: BoxDecoration(
                      color: const Color(0xFFD6EEE9),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(badge,
                        style: const TextStyle(
                            fontSize: 9.5, fontWeight: FontWeight.bold, color: Color(0xFF0B3B38))),
                  ),
                ],
              ],
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: const Color(0xFFF3F6F4),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Colors.grey.withValues(alpha: 0.2)),
      ),
      child: Row(children: [
        btn('monthly', 'Monthly'),
        btn('yearly', 'Yearly', badge: '2 MONTHS FREE'),
      ]),
    );
  }

  Widget _planCard(Plan plan, bool isCurrent) {
    final price = plan.priceFor(_period);

    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: isCurrent ? const Color(0xFF12897F) : Colors.grey.withValues(alpha: 0.2),
          width: isCurrent ? 1.6 : 1,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(plan.name,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
              const SizedBox(width: 8),
              if (isCurrent)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: _brand,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(tr('CURRENT'),
                      style: TextStyle(
                          fontSize: 9, fontWeight: FontWeight.bold, color: Colors.white)),
                ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            price > 0 ? _tzs(price) : 'Free',
            style: const TextStyle(
                fontSize: 24, fontWeight: FontWeight.bold, color: _ink, height: 1.1),
          ),
          Text(
            price > 0
                ? (_period == 'yearly' ? 'per year · two months free' : 'per month')
                : 'forever',
            style: TextStyle(fontSize: 11.5, color: AppColors.text3),
          ),
          const SizedBox(height: 12),
          Text(
            '${Plan.limit(plan.maxProperties)} '
            '${plan.maxProperties == 1 ? 'property' : 'properties'} · '
            '${Plan.limit(plan.maxRooms)} rooms'
            '${plan.smsMonthlyQuota == null ? '' : ' · ${plan.smsMonthlyQuota} SMS a month'}',
            style: const TextStyle(fontSize: 13),
          ),
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            child: isCurrent
                // A statement, not a button: nothing happens if it is pressed,
                // and a disabled button only invites the press.
                ? Container(
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: const Color(0xFFEAF6F3),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: const Color(0xFFB8E3DB)),
                    ),
                    child: Text(tr('Your plan'),
                        style: TextStyle(
                            fontWeight: FontWeight.w600, color: Color(0xFF0B3B38))),
                  )
                : !AppConfig.paymentsEnabled
                    // Payments off: every paid plan is reached by asking. Not
                    // gated on is_purchasable, which the launch migration sets
                    // false on every paid plan — that would leave no way up.
                    ? (plan.key == 'free'
                        ? const SizedBox.shrink()
                        : ElevatedButton.icon(
                            onPressed: () => _contactUs(plan),
                            icon: const Icon(Icons.chat_outlined, size: 18),
                            label: Text(tr('Contact us to upgrade')),
                          ))
                    : plan.isPurchasable
                        ? ElevatedButton(
                            onPressed: () => _choose(plan),
                            child: Text(trp('Move to {0}', [plan.name])),
                          )
                        : const SizedBox.shrink(),
          ),
        ],
      ),
    );
  }
}

/// The landlord's plan and when it runs out, read off their profile row.
///
/// Both columns, because plan_type alone is not the plan: a paid plan whose
/// end date has passed is Free — see [effectivePlanOf].
///
/// Kept beside the screen rather than in SubscriptionService because it is the
/// only place that needs it, and the service is about buying plans rather than
/// about who is signed in.
Future<Map<String, dynamic>?> _billingProfile() async {
  final client = SupabaseConfig.client;
  final user = client.auth.currentUser;
  if (user == null) return null;
  return client
      .from('profiles')
      .select('plan_type, subscription_end_date')
      .eq('id', user.id)
      .maybeSingle();
}
