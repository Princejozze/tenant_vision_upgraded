import 'package:flutter/foundation.dart';
import 'package:intl/intl.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/tenant.dart';
import 'paged_query.dart';
import 'supabase_auth_service.dart';
import 'supabase_config.dart';

/// Rent reminders over WhatsApp, SMS or email.
///
/// Same approach as the legacy `sms_service.dart`: hand off to the device's own
/// messaging app through a URL scheme, so there is no SMS gateway to pay for and
/// nothing is ever sent without the landlord pressing send.
///
/// What is new is the audit trail. The old app kept no record, so "last
/// reminder" and "reminders sent this month" had nothing real behind them. Each
/// send is now written to `public.reminders`, and the web app reads the same
/// rows.
class ReminderService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<Map<String, dynamic>> _reminders = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<Map<String, dynamic>> get reminders => _reminders;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  /// When this tenant was last chased, or null if never.
  DateTime? lastSentTo(String tenantId) {
    for (final r in _reminders) {
      if (r['tenant_id'] == tenantId) {
        final sent = r['sent_at'];
        return sent == null ? null : DateTime.tryParse(sent as String);
      }
    }
    return null;
  }

  int get sentThisMonth {
    final now = DateTime.now();
    final monthStart = DateTime(now.year, now.month);
    return _reminders.where((r) {
      final sent = DateTime.tryParse((r['sent_at'] ?? '') as String);
      return sent != null && !sent.isBefore(monthStart);
    }).length;
  }

  Future<void> fetchReminders() async {
    _isLoading = true;
    notifyListeners();
    try {
      // Paged: a plain select stops at 1000 rows without saying so.
      _reminders = await fetchAllRows(() => _client
          .from('reminders')
          .select()
          .order('sent_at', ascending: false)
          .order('id'));
      _errorMessage = null;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// The message body. Deliberately identical to `reminderText()` in
  /// `landing/assets/tv-actions.js`, so a tenant chased from the phone and one
  /// chased from the web receive the same wording.
  static String messageFor(Tenant tenant, {String roomNumber = ''}) {
    final money = NumberFormat.decimalPattern('en_US').format(tenant.balanceDue);
    final room = roomNumber.isEmpty ? 'your room' : 'room $roomNumber';
    final late = _daysLate(tenant);

    return 'Hello ${tenant.firstName}, this is a reminder that rent of '
        'TZS $money for $room is outstanding'
        '${late > 0 ? ' ($late days overdue)' : ''}'
        '. Please pay when you can. Thank you.';
  }

  /// Same figure as daysLate() on the web — [Tenant.daysLate].
  static int _daysLate(Tenant tenant) => tenant.daysLate;

  /// Opens the chosen app with the message ready to send, then records it.
  ///
  /// Returns false when the tenant has no phone (or no email, for the email
  /// channel) — the caller should say so rather than appearing to succeed.
  Future<bool> send(
    Tenant tenant,
    ReminderChannel channel, {
    String roomNumber = '',
  }) async {
    final text = messageFor(tenant, roomNumber: roomNumber);
    final phone = tenant.phone ?? '';
    final email = tenant.email ?? '';

    Uri? target;
    switch (channel) {
      case ReminderChannel.whatsapp:
        if (phone.isEmpty) return false;
        target = Uri.parse(
          'https://wa.me/${_intlPhone(phone)}?text=${Uri.encodeComponent(text)}',
        );
      case ReminderChannel.sms:
        if (phone.isEmpty) return false;
        target = Uri(
          scheme: 'sms',
          path: phone,
          queryParameters: {'body': text},
        );
      case ReminderChannel.email:
        if (email.isEmpty) return false;
        target = Uri(
          scheme: 'mailto',
          path: email,
          queryParameters: {
            'subject': 'Rent reminder'
                '${roomNumber.isEmpty ? '' : ' — room $roomNumber'}',
            'body': text,
          },
        );
    }

    final opened = await launchUrl(
      target,
      mode: channel == ReminderChannel.whatsapp
          ? LaunchMode.externalApplication
          : LaunchMode.platformDefault,
    );
    if (!opened) return false;

    await _log(tenant, channel, text);
    return true;
  }

  Future<void> _log(Tenant tenant, ReminderChannel channel, String text) async {
    try {
      await _client.from('reminders').insert({
        'tenant_id': tenant.id,
        'house_id': tenant.houseId,
        'channel': channel.name,
        'message': text,
        'amount_due': tenant.balanceDue,
      });
      await fetchReminders();
    } catch (_) {
      // The reminder did go out; only the audit record failed. Don't claim
      // otherwise, and don't block the landlord over it.
    }
  }

  /// Tanzanian numbers are entered as 07xx… locally but wa.me needs 2557xx….
  static String _intlPhone(String raw) {
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.startsWith('0')) return '255${digits.substring(1)}';
    if (digits.startsWith('255')) return digits;
    return digits;
  }
}

enum ReminderChannel { whatsapp, sms, email }

extension ReminderChannelLabel on ReminderChannel {
  String get label => switch (this) {
        ReminderChannel.whatsapp => 'WhatsApp',
        ReminderChannel.sms => 'SMS',
        ReminderChannel.email => 'Email',
      };
}
