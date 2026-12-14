import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../utils/app_errors.dart';
import 'supabase_config.dart';

/// The events the app can text a tenant about.
///
/// Fixed, because the app has to know which to fire when. The WORDING is the
/// landlord's — see [SmsTemplate] — but "there is a message for rent falling
/// due" is a fact about the product, not a preference.
enum SmsKind {
  rentDue('rent_due', 'Rent due today',
      'Sent on the morning rent falls due.'),
  rentOverdue('rent_overdue', 'Rent overdue',
      'Repeated while a tenant is behind, on the cadence you choose.'),
  paymentReceived('payment_received', 'Payment received',
      'Sent the moment you record a payment — the receipt, as a text.'),
  welcome('welcome', 'Welcome',
      'Sent once, when you move a tenant into a room.'),
  announcement('announcement', 'Announcement',
      'What you write yourself, to one tenant. Never sent automatically.');

  const SmsKind(this.wire, this.label, this.blurb);
  final String wire;
  final String label;
  final String blurb;

  static SmsKind? fromWire(String w) {
    for (final k in SmsKind.values) {
      if (k.wire == w) return k;
    }
    return null;
  }

  /// The standard wording — word for word default_sms_body() in migration
  /// 0024, which is what goes out on the Free plan whatever a stored template
  /// says, and what Reset puts back.
  String get standardBody => switch (this) {
        SmsKind.rentDue =>
          'Hello {tenant}, rent of TZS {rent} for {room} at {house} is due '
              'today. Please pay when you can. Thank you.',
        SmsKind.rentOverdue =>
          'Hello {tenant}, rent of TZS {amount} for {room} at {house} is still '
              'outstanding ({days} days). Please pay when you can. Thank you.',
        SmsKind.paymentReceived =>
          'Hello {tenant}, we have received TZS {amount} for {room} at {house}. '
              'Thank you. Balance: TZS {balance}.',
        SmsKind.welcome =>
          'Hello {tenant}, welcome to {house}. Your room is {room} and rent is '
              'TZS {rent} per month, due on day {due_day} of each month.',
        SmsKind.announcement => 'Hello {tenant}, {message}',
      };
}

/// What became of a message sent now.
class SmsSendResult {
  const SmsSendResult.sent()
      : error = null,
        queued = false;

  /// Accepted but not yet handed to the gateway (sms-send answers 202): the
  /// five-minute run sends it, and the log shows when.
  const SmsSendResult.queued()
      : error = null,
        queued = true;

  const SmsSendResult.failed(AppError this.error) : queued = false;

  final AppError? error;
  final bool queued;
}

/// One editable message.
class SmsTemplate {
  const SmsTemplate({
    required this.kind,
    required this.body,
    required this.enabled,
  });

  final SmsKind kind;
  final String body;
  final bool enabled;

  SmsTemplate copyWith({String? body, bool? enabled}) => SmsTemplate(
        kind: kind,
        body: body ?? this.body,
        enabled: enabled ?? this.enabled,
      );

  /// Roughly how many SMS parts this will cost to send.
  ///
  /// Shown while editing because the landlord pays per part, and the jump from
  /// 160 to 161 characters doubles the price of every reminder they will ever
  /// send. That is worth knowing before saving, not after the bill.
  int get parts {
    final n = body.length;
    if (n == 0) return 0;
    if (n <= 160) return 1;
    // Concatenated messages carry a header, leaving 153 usable per part.
    return ((n - 1) ~/ 153) + 1;
  }
}

/// The landlord's switches.
class SmsSettings {
  const SmsSettings({
    required this.enabled,
    required this.sendHour,
    required this.overdueEveryDays,
  });

  final bool enabled;
  final int sendHour;
  final int overdueEveryDays;

  SmsSettings copyWith({bool? enabled, int? sendHour, int? overdueEveryDays}) =>
      SmsSettings(
        enabled: enabled ?? this.enabled,
        sendHour: sendHour ?? this.sendHour,
        overdueEveryDays: overdueEveryDays ?? this.overdueEveryDays,
      );

  static const fallback =
      SmsSettings(enabled: false, sendHour: 9, overdueEveryDays: 7);
}

/// One row of the send log.
class SmsMessage {
  const SmsMessage({
    required this.id,
    required this.kind,
    required this.phone,
    required this.body,
    required this.status,
    required this.queuedAt,
    this.tenantId,
    this.error,
    this.skipCode,
    this.deliveredAt,
  });

  final String id;
  final String kind;
  final String phone;
  final String body;
  final String status;
  final DateTime queuedAt;
  final String? tenantId;
  final String? error;

  /// Why a 'skipped' message was not sent (migration 0024): SMS_OFF,
  /// SMS_PLAN, SMS_NUMBER, SMS_QUOTA, TOO_MANY or EXPIRED. The sentence is in
  /// [error].
  final String? skipCode;
  final DateTime? deliveredAt;

  bool get isDelivered => status == 'delivered';
  bool get isFailed => status == 'failed' || status == 'undelivered';
  bool get isSkipped => status == 'skipped';

  /// The row's error as a sentence: no code in front, no "Not sent:" (the
  /// status already says so), capitalised — as sms-send words it.
  static String _sentence(String raw) {
    final s = stripErrorCode(raw)
        .replaceFirst(RegExp(r'^Not sent:\s*', caseSensitive: false), '');
    return s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
  }

  /// Why it did not go, in a sentence: the row's own, or one for its code.
  String? get reason {
    final e = error;
    if (e != null && e.isNotEmpty) return e;
    return switch (skipCode) {
      'SMS_OFF' => 'SMS is switched off.',
      'SMS_PLAN' => 'Not included in your plan.',
      'SMS_NUMBER' => 'No valid Tanzanian mobile number on file.',
      'SMS_QUOTA' => 'This month’s SMS allowance is used up.',
      'TOO_MANY' => 'Too many messages at once. Try again later.',
      'EXPIRED' => 'Waited too long to send, so it was dropped.',
      _ => null,
    };
  }

  factory SmsMessage.fromJson(Map<String, dynamic> j) => SmsMessage(
        id: j['id'] as String,
        kind: j['kind'] as String? ?? '',
        phone: j['phone'] as String? ?? '',
        body: j['body'] as String? ?? '',
        status: j['status'] as String? ?? 'queued',
        queuedAt: DateTime.parse(j['queued_at'] as String).toLocal(),
        tenantId: j['tenant_id'] as String?,
        // Shown without a code in front ("SMS_NUMBER: …") or the "Not sent:"
        // a skipped row's sentence starts with — the status already says so.
        error: j['error'] == null ? null : _sentence('${j['error']}'),
        skipCode: j['skip_code'] as String?,
        deliveredAt: j['delivered_at'] == null
            ? null
            : DateTime.parse(j['delivered_at'] as String).toLocal(),
      );
}

/// Real SMS to tenants, through the Mmoja Africa gateway.
///
/// Distinct from [ReminderService], which opens the landlord's own messaging
/// app with the text pre-filled. That costs nothing and needs nobody's
/// credentials, but it only works while the landlord is holding their phone —
/// which is precisely wrong for "tell everyone whose rent falls due today".
///
/// Nothing here holds the gateway password. The app queues, the edge function
/// sends; an APK is a zip file and anybody can unzip it.
class SmsService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  SmsSettings _settings = SmsSettings.fallback;
  final Map<SmsKind, SmsTemplate> _templates = {};
  List<SmsMessage> _recent = [];
  bool _loading = false;
  String? _error;
  String? _errorCode;

  SmsSettings get settings => _settings;
  Map<SmsKind, SmsTemplate> get templates => _templates;
  List<SmsMessage> get recent => _recent;
  bool get isLoading => _loading;
  String? get errorMessage => _error;

  /// SMS_QUOTA, SMS_PLAN, SMS_NUMBER, SMS_OFF, TOO_MANY… when the last
  /// failure came with a code. The sentence is in [errorMessage], without it.
  String? get errorCode => _errorCode;

  /// The last failure with its code, for [showAppError].
  AppError? get lastError =>
      _error == null ? null : AppError(code: _errorCode, message: _error!);

  void _fail(Object e) {
    final err = AppError.from(e);
    _error = err.message;
    _errorCode = err.code;
  }

  SmsTemplate? templateFor(SmsKind kind) => _templates[kind];

  Future<void> load() async {
    _loading = true;
    _error = null;
    _errorCode = null;
    notifyListeners();
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) return;

      final s = await _client
          .from('sms_settings')
          .select()
          .eq('landlord_id', uid)
          .maybeSingle();

      if (s != null) {
        _settings = SmsSettings(
          enabled: s['enabled'] as bool? ?? false,
          sendHour: (s['send_hour'] as num?)?.toInt() ?? 9,
          overdueEveryDays: (s['overdue_every_days'] as num?)?.toInt() ?? 7,
        );
      }

      final rows = await _client
          .from('sms_templates')
          .select()
          .eq('landlord_id', uid);

      _templates.clear();
      for (final r in rows as List) {
        final m = Map<String, dynamic>.from(r as Map);
        final kind = SmsKind.fromWire(m['kind'] as String? ?? '');
        if (kind == null) continue;
        _templates[kind] = SmsTemplate(
          kind: kind,
          body: m['body'] as String? ?? '',
          enabled: m['enabled'] as bool? ?? true,
        );
      }
    } catch (e) {
      _fail(e);
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<bool> saveSettings(SmsSettings next) async {
    final uid = _client.auth.currentUser?.id;
    if (uid == null) return false;
    try {
      await _client.from('sms_settings').upsert({
        'landlord_id': uid,
        'enabled': next.enabled,
        'send_hour': next.sendHour,
        'overdue_every_days': next.overdueEveryDays,
        // UTC with its Z. No trigger rewrites this column, and a bare local
        // time is read as UTC — three hours late.
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      });
      _settings = next;
      _error = null;
      _errorCode = null;
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Saves one message. On the Free plan the wording is the standard one, and
  /// a changed body may come back refused with [errorCode] 'SMS_PLAN'.
  Future<bool> saveTemplate(SmsTemplate t) async {
    final uid = _client.auth.currentUser?.id;
    if (uid == null) return false;
    try {
      await _client.from('sms_templates').upsert({
        'landlord_id': uid,
        'kind': t.kind.wire,
        'body': t.body,
        'enabled': t.enabled,
        // UTC with its Z — see saveSettings.
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      }, onConflict: 'landlord_id,kind');
      _templates[t.kind] = t;
      _error = null;
      _errorCode = null;
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Send one now. Says whether it went, was queued, or what went wrong.
  ///
  /// A refusal keeps its code (SMS_QUOTA, SMS_PLAN, SMS_NUMBER…) so the
  /// caller can offer an upgrade where one would help; its message never
  /// includes the code.
  ///
  /// [message] is required for [SmsKind.announcement] and ignored otherwise —
  /// the other kinds render the landlord's template server-side, where the
  /// tenant's details already are.
  Future<SmsSendResult> sendNow({
    required String tenantId,
    required SmsKind kind,
    String? message,
  }) async {
    AppError? failure;
    try {
      final res = await _client.functions.invoke('sms-send', body: {
        'tenant_id': tenantId,
        'kind': kind.wire,
        if (message != null) 'message': message,
      });
      final data = res.data;
      if (data is Map && data['ok'] == true) {
        await loadRecent();
        // 202 {ok, queued}: accepted, not yet handed to the gateway. Saying
        // "Sent" then would be a claim the log may later contradict.
        return data['queued'] == true
            ? const SmsSendResult.queued()
            : const SmsSendResult.sent();
      }
      // {error: 'CODE: …', code, message} or just {error: '…'}: the sentence
      // is shown and the code kept apart — see appErrorFromBody.
      failure = appErrorFromBody(data) ??
          const AppError(message: 'The message could not be sent.');
    } on FunctionException catch (e) {
      failure = appErrorFromBody(e.details) ??
          const AppError(message: 'The message could not be sent.');
    } catch (e) {
      debugPrint('sms send failed: $e');
      failure = const AppError(
          message: 'The message could not be sent. Check your connection.');
    }
    _error = failure.message;
    _errorCode = failure.code;
    return SmsSendResult.failed(failure);
  }

  /// The log — what was said, to whom, and whether it arrived.
  Future<void> loadRecent({int limit = 50}) async {
    try {
      final rows = await _client
          .from('sms_messages')
          .select()
          .order('queued_at', ascending: false)
          .limit(limit);
      _recent = (rows as List)
          .map((r) => SmsMessage.fromJson(Map<String, dynamic>.from(r as Map)))
          .toList();
      notifyListeners();
    } catch (e) {
      debugPrint('sms log failed: $e');
    }
  }

  /// What the landlord last said to this tenant, if anything.
  SmsMessage? lastTo(String tenantId) {
    for (final m in _recent) {
      if (m.tenantId == tenantId) return m;
    }
    return null;
  }
}
