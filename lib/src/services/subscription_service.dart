import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../utils/app_errors.dart';
import 'app_config.dart';
import 'supabase_config.dart';

/// What a plan costs and allows. Read from `public.plans`, which is also what
/// the checkout function charges against — so the figure on the card and the
/// figure taken can never disagree.
class Plan {
  final String key;
  final String name;
  final double priceMonthly;
  final double priceYearly;
  final int maxProperties; // -1 means unlimited
  final int maxRooms; // -1 means unlimited
  final bool isPurchasable;

  /// SMS a month on this plan (`plans.sms_monthly_quota`, migration 0024).
  /// Null until that column exists. Display only — the database counts.
  final int? smsMonthlyQuota;

  const Plan({
    required this.key,
    required this.name,
    required this.priceMonthly,
    required this.priceYearly,
    required this.maxProperties,
    required this.maxRooms,
    required this.isPurchasable,
    this.smsMonthlyQuota,
  });

  double priceFor(String period) => period == 'yearly' ? priceYearly : priceMonthly;

  static String limit(int n) => n < 0 ? 'Unlimited' : '$n';

  factory Plan.fromSupabase(Map<String, dynamic> json) => Plan(
        key: json['key'] as String,
        name: json['name'] as String? ?? '',
        priceMonthly: (json['price_monthly'] as num?)?.toDouble() ?? 0,
        priceYearly: (json['price_yearly'] as num?)?.toDouble() ?? 0,
        maxProperties: (json['max_properties'] as num?)?.toInt() ?? 0,
        maxRooms: (json['max_rooms'] as num?)?.toInt() ?? 0,
        isPurchasable: json['is_purchasable'] as bool? ?? false,
        smsMonthlyQuota: (json['sms_monthly_quota'] as num?)?.toInt(),
      );
}

const _paidPlans = {'basic', 'pro', 'enterprise'};

/// The plan a landlord is actually on: their profile's plan_type while it is
/// paid up, Free otherwise.
///
/// A Pro plan whose end date has passed is Free, whatever plan_type still says
/// until the nightly job tidies it. Same rule as `effective_plan()` in the
/// database (migration 0023) and `TVData.effectivePlan()` on the web, which
/// decide the limits; this only decides what the screen says.
String effectivePlanOf(Map<String, dynamic>? profile) {
  final plan = profile?['plan_type'] as String?;
  if (plan == null || !_paidPlans.contains(plan)) return 'free';
  final end = DateTime.tryParse('${profile?['subscription_end_date']}');
  if (end == null || !end.isAfter(DateTime.now())) return 'free';
  return plan;
}

/// When the paid plan in [profile] runs out, or null on Free.
DateTime? planEndsOn(Map<String, dynamic>? profile) {
  if (effectivePlanOf(profile) == 'free') return null;
  return DateTime.tryParse('${profile?['subscription_end_date']}')?.toLocal();
}

/// An order this device started, while it is being paid for.
/// The networks AzamPay can push a payment request to.
///
/// [api] is the spelling AzamPay's API demands; [label] is what a landlord
/// in Dar es Salaam actually calls it. Keeping both in one place stops the
/// wire format leaking into the UI, where "Halopesa" would look like a typo.
enum MobileNetwork {
  azampesa('Azampesa', 'Azam Pesa'),
  mpesa('Mpesa', 'M-Pesa'),
  tigo('Tigo', 'Mixx by Yas'),
  airtel('Airtel', 'Airtel Money'),
  halopesa('Halopesa', 'HaloPesa');

  const MobileNetwork(this.api, this.label);
  final String api;
  final String label;
}

class CheckoutOrder {
  final String merchantReference;
  final double amount;
  final String environment;

  /// AzamPay's own reference, kept for support conversations.
  final String? transactionId;

  /// The handset the request was pushed to, so the screen can say which
  /// phone to go and look at.
  final String? msisdn;

  const CheckoutOrder({
    required this.merchantReference,
    required this.amount,
    required this.environment,
    this.transactionId,
    this.msisdn,
  });

  bool get isSandbox => environment != 'live';
}

/// Subscriptions, paid through AzamPay.
///
/// The APK holds no AzamPay credentials. It cannot: an APK is a zip file, and
/// anybody can unzip it. Everything secret happens in the azampay-checkout
/// edge function, which this asks for a plan by name — the amount is decided
/// there, from the database, never here.
///
/// AzamPay's MNO flow is a PUSH, not a redirect. We send the landlord's phone
/// number, their handset rings with a USSD prompt, and they type their PIN
/// there. Nobody leaves the app, so there is no browser to open and no return
/// trip to handle — which removes the whole class of bugs where a person
/// closes the browser tab and the app has to guess what happened.
///
/// The plan is granted by the azampay-callback function when AzamPay confirms
/// the money, so nothing in this file grants anything. A successful checkout
/// response means the request was ACCEPTED, never that it was paid;
/// [watchOrder] watches the row the callback writes.
class SubscriptionService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<Plan> _plans = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<Plan> get plans => _plans;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  Plan? planByKey(String key) {
    for (final p in _plans) {
      if (p.key == key) return p;
    }
    return null;
  }

  Future<void> fetchPlans() async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      final rows = await _client.from('plans').select().order('sort_order');
      _plans = (rows as List)
          .map((r) => Plan.fromSupabase(r as Map<String, dynamic>))
          .toList();
    } catch (e) {
      _errorMessage = 'Could not load the plans. ${AppError.from(e).message}';
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Starts a payment and returns what is needed to send the landlord to it.
  ///
  /// Throws with the function's own message when it refuses, because those
  /// messages are written for a landlord ("The Free plan is not something you
  /// buy") rather than for a log.
  Future<CheckoutOrder> startCheckout({
    required String planKey,
    required String billingPeriod,
    required MobileNetwork network,
    required String phone,
  }) async {
    // Online payment is off at launch: plans are switched on by hand after an
    // offline payment, and the screens offer "Contact us to upgrade" instead.
    // The path below is kept, whole, for when AzamPay goes live.
    if (!AppConfig.paymentsEnabled) {
      throw const AppError(
        code: 'PAYMENTS_OFF',
        message: 'Online payment is not available yet. Contact us to upgrade.',
      );
    }

    final FunctionResponse res;
    try {
      res = await _client.functions.invoke(
        'azampay-checkout',
        body: {
          'plan_type': planKey,
          'billing_period': billingPeriod,
          'provider': network.api,
          // Sent as typed. The edge function normalises and validates it,
          // and one place owning that rule beats two half-implementations
          // that disagree about whether +255 is allowed.
          'phone': phone,
        },
      );
    } on FunctionException catch (e) {
      // invoke() throws on any non-2xx rather than handing back a status, and
      // the function's own JSON ends up in `details`. Digging the message out
      // is what turns "FunctionsHttpException status 400" into the sentence the
      // function actually wrote, which is the one worth showing a landlord.
      //
      // The gateway functions answer {error: 'CODE: …', code, message}:
      // `message` is shown and `code` kept apart, never the raw `error` with
      // its prefix. A body with only `error` has the code taken off it.
      throw AppError.from(e);
    }

    final data = res.data;
    final refused = appErrorFromBody(data);
    if (refused != null) throw refused;
    if (data is! Map || data['merchant_reference'] == null) {
      throw const AppError(
          message: 'Could not start the payment. Please try again.');
    }

    return CheckoutOrder(
      merchantReference: data['merchant_reference'] as String,
      amount: (data['amount'] as num?)?.toDouble() ?? 0,
      environment: data['environment'] as String? ?? 'sandbox',
      transactionId: data['transaction_id'] as String?,
      msisdn: data['msisdn'] as String?,
    );
  }

  // There is deliberately no openCheckout() any more. A push flow has nothing
  // to open: the prompt arrives on the handset from the mobile network, not
  // from us. Whatever called startCheckout should now watch the order.

  /// The order row, as the gateway callback has left it.
  Future<Map<String, dynamic>?> getOrder(String merchantReference) async {
    final row = await _client
        .from('subscription_orders')
        .select()
        .eq('merchant_reference', merchantReference)
        .maybeSingle();
    return row;
  }

  /// Waits for the IPN to settle an order.
  ///
  /// Polling rather than a realtime channel or a deep link back into the app:
  /// the landlord pays in a separate browser, and there is no guarantee they
  /// ever return to it. Whatever this returns, the plan is granted server-side
  /// regardless — this only decides what the screen says.
  Stream<Map<String, dynamic>> watchOrder(
    String merchantReference, {
    Duration timeout = const Duration(minutes: 5),
  }) async* {
    final deadline = DateTime.now().add(timeout);
    var interval = const Duration(seconds: 3);

    while (DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(interval);
      Map<String, dynamic>? row;
      try {
        row = await getOrder(merchantReference);
      } catch (_) {
        // A dropped connection is not an answer; keep waiting.
        continue;
      }
      if (row == null) continue;
      yield row;

      final status = row['status'] as String? ?? 'pending';
      if (status == 'completed' || status == 'failed' || status == 'invalid') return;

      // Back off: most payments settle in the first few seconds, and the ones
      // that do not are usually waiting on a person typing a PIN.
      if (DateTime.now().difference(deadline.subtract(timeout)).inSeconds > 20) {
        interval = const Duration(seconds: 6);
      }
    }
  }
}
