import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart' show Color;
import 'language_service.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

/// Notifications sent to the LANDLORD's own phone.
///
/// Not to be confused with [ReminderService], which chases tenants by SMS and
/// WhatsApp. This one taps the landlord on the shoulder about something only
/// they can fix — chiefly: a tenant is sitting in a room with no rent recorded
/// against them, and the app has no way to know whether that is because they
/// have not paid or because nobody typed it in.
///
/// Everything here degrades quietly. A landlord who refuses the notification
/// permission still gets a working app; they just do not get reminded.
class NotificationService {
  NotificationService._();

  static final _plugin = FlutterLocalNotificationsPlugin();
  static bool _ready = false;

  /// The channel Android groups these under, so a landlord can silence the
  /// reminders without silencing the app.
  static const _channel = AndroidNotificationChannel(
    'rent_reminders',
    'Rent reminders',
    description: 'Nudges to record rent you have already collected.',
    importance: Importance.defaultImportance,
  );

  static Future<void> init() async {
    if (_ready) return;
    try {
      tzdata.initializeTimeZones();
      // Dar es Salaam. Hard-coded rather than guessed from the device, because
      // a landlord travelling should still be reminded on their properties'
      // clock, not wherever their phone happens to be.
      tz.setLocalLocation(tz.getLocation('Africa/Dar_es_Salaam'));

      const settings = InitializationSettings(
        // A silhouette, not the launcher icon: Android paints the status-bar
        // icon white and the launcher icon is opaque nearly edge to edge, so
        // '@mipmap/ic_launcher' showed a white square. See
        // android/app/src/main/res/drawable/ic_notification.xml.
        android: AndroidInitializationSettings('@drawable/ic_notification'),
        iOS: DarwinInitializationSettings(
          requestAlertPermission: false,
          requestBadgePermission: false,
          requestSoundPermission: false,
        ),
      );
      await _plugin.initialize(settings: settings);

      await _plugin
          .resolvePlatformSpecificImplementation<
              AndroidFlutterLocalNotificationsPlugin>()
          ?.createNotificationChannel(_channel);

      _ready = true;
    } catch (e) {
      debugPrint('notifications unavailable: $e');
    }
  }

  /// Ask for permission, returning whether we have it.
  ///
  /// Android 13 made this a runtime prompt. Asking at the moment a reminder
  /// would first be useful — rather than on first launch, before the landlord
  /// has any idea what the app does — is why this is a method and not part of
  /// [init].
  static Future<bool> ensurePermission() async {
    await init();
    if (!_ready) return false;
    try {
      final android = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      if (android != null) {
        return await android.requestNotificationsPermission() ?? false;
      }
      final ios = _plugin.resolvePlatformSpecificImplementation<
          IOSFlutterLocalNotificationsPlugin>();
      if (ios != null) {
        return await ios.requestPermissions(alert: true, badge: true, sound: true) ??
            false;
      }
      return false;
    } catch (e) {
      debugPrint('permission request failed: $e');
      return false;
    }
  }

  /// Remind the landlord to record rent for a tenant who has none against them.
  ///
  /// [tenantId] becomes the notification id, so scheduling twice for the same
  /// tenant replaces rather than stacks — a landlord who edits a tenancy three
  /// times should not get three identical reminders.
  static Future<void> remindToRecordRent({
    required String tenantId,
    required String tenantName,
    required String roomLabel,
    Duration after = const Duration(hours: 4),
  }) async {
    await init();
    if (!_ready) return;

    try {
      final when = tz.TZDateTime.now(tz.local).add(after);
      await _plugin.zonedSchedule(
        id: _idFor(tenantId),
        title: trp("Record {0}'s rent?", [tenantName]),
        body: trp(
            '{0} has no payment recorded yet. If they have paid, add it so '
            'they are not shown as overdue.',
            [roomLabel]),
        scheduledDate: when,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _channel.id,
            _channel.name,
            channelDescription: _channel.description,
            importance: Importance.defaultImportance,
            priority: Priority.defaultPriority,
            // The brand green behind the white silhouette, which is the only
            // colour Android keeps from a notification's small icon.
            color: Color(0xFF0F766E),
            icon: '@drawable/ic_notification',
          ),
          iOS: const DarwinNotificationDetails(),
        ),
        // Inexact on purpose: this is a nudge, not an alarm. Exact scheduling
        // needs a separate permission on Android 12+ that a landlord would
        // rightly wonder about, and nothing here is worth asking for it.
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        payload: 'tenant:$tenantId',
      );
    } catch (e) {
      // An exact-alarm permission refusal, a device that will not schedule,
      // a landlord who said no — none of these should break assigning a tenant.
      debugPrint('could not schedule reminder: $e');
    }
  }

  /// Called once the rent IS recorded, so the reminder does not arrive anyway.
  static Future<void> cancelRentReminder(String tenantId) async {
    if (!_ready) return;
    try {
      await _plugin.cancel(id: _idFor(tenantId));
    } catch (e) {
      debugPrint('could not cancel reminder: $e');
    }
  }

  /// A stable 31-bit id from the tenant's uuid.
  ///
  /// Android notification ids are ints, tenant ids are uuids. Hashing keeps the
  /// mapping stable across app runs, which is what makes "schedule again"
  /// behave as "replace" rather than "add another".
  static int _idFor(String tenantId) => tenantId.hashCode & 0x7fffffff;
}
