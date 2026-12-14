import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../widgets/photo_field.dart';
import '../services/image_service.dart';
import 'package:image_picker/image_picker.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import 'plans_screen.dart';
import 'sms_settings_screen.dart';
import '../services/app_config.dart';
import '../services/supabase_auth_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/language_service.dart';

/// Account settings — the Flutter counterpart of `landing/settings.html`.
///
/// Preferences live on `public.profiles` rather than in SharedPreferences, so a
/// landlord who changes their language or reminder schedule on one device sees
/// it on the other, and on the web.
class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  static const _regions = <String>[
    'Prefer not to say', 'Dar es Salaam', 'Arusha', 'Dodoma', 'Mwanza',
    'Tanga', 'Mbeya', 'Morogoro', 'Zanzibar', 'Other',
  ];

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<SupabaseAuthService>();
    final houses = context.watch<SupabaseHouseService>();
    final tenants = context.watch<SupabaseTenantService>();
    final payments = context.watch<SupabasePaymentService>();
    final lang = context.watch<LanguageService>();
    final profile = auth.profile ?? const <String, dynamic>{};

    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        _profileCard(context, auth, lang),
        const SizedBox(height: 16),

        _section(lang.t('Preferences'), [
          _dropdownTile(
            context,
            icon: Icons.language,
            title: lang.t('Language'),
            value: (profile['language'] as String?) == 'sw' ? 'Kiswahili' : 'English',
            options: const ['English', 'Kiswahili'],
            onChanged: (v) => lang.setLanguage(v == 'Kiswahili' ? AppLanguage.swahili : AppLanguage.english),
          ),
          SwitchListTile(
            secondary: const Icon(Icons.notifications_outlined),
            title: Text(lang.t('Rent reminders')),
            subtitle: Text(lang.t('A daily nudge about rent that is due', 'Kikumbusho cha kila siku kuhusu kodi inayodaiwa')),
            value: profile['notifications_enabled'] != false,
            onChanged: (v) => auth.updateProfile({'notifications_enabled': v}),
          ),
          _dropdownTile(
            context,
            icon: Icons.schedule,
            title: lang.t('Reminder schedule'),
            value: switch (profile['notification_frequency'] as String?) {
              'twice_daily' => 'Twice a day',
              'weekly_sunday' => 'Once a week (Sunday)',
              _ => 'Every morning',
            },
            options: const ['Every morning', 'Twice a day', 'Once a week (Sunday)'],
            onChanged: (v) => auth.updateProfile({
              'notification_frequency': switch (v) {
                'Twice a day' => 'twice_daily',
                'Once a week (Sunday)' => 'weekly_sunday',
                _ => 'every_morning',
              },
            }),
          ),
          _dropdownTile(
            context,
            icon: Icons.place_outlined,
            title: lang.t('Region'),
            value: (profile['region'] as String?) ?? _regions.first,
            options: _regions,
            onChanged: (v) => auth.updateProfile(
              {'region': v == _regions.first ? null : v},
            ),
          ),
        ]),

        const SizedBox(height: 16),
        _section(lang.t('Billing'), [
          ListTile(
            leading: const Icon(Icons.workspace_premium_outlined),
            title: Text(lang.t('Plans')),
            subtitle: Text(AppConfig.paymentsEnabled
                ? lang.t('Compare plans and pay by mobile money or card', 'Linganisha mipango na lipia kupitia simu au kadi')
                : lang.t('Compare plans, and contact us to upgrade', 'Linganisha mipango, na wasiliana nasi kupanda daraja')),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => Scaffold(
                  appBar: AppBar(title: Text(lang.t('Plans'))),
                  body: const PlansScreen(),
                ),
              ),
            ),
          ),
        ]),
        const SizedBox(height: 16),
        _section(lang.t('Security'), [
          ListTile(
            leading: const Icon(Icons.sms_outlined),
            title: Text(lang.t('SMS to tenants')),
            subtitle: Text(lang.t('Rent reminders, receipts and announcements', 'Vikumbusho vya kodi, risiti na matangazo')),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const SmsSettingsScreen()),
            ),
          ),
          ListTile(
            leading: const Icon(Icons.lock_outline),
            title: Text(lang.t('Change password')),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _changePassword(context, auth, lang),
          ),
          ListTile(
            leading: const Icon(Icons.mail_outline),
            title: Text(lang.t('Email address')),
            subtitle: Text(auth.user?.email ?? '—'),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: Text(lang.t('Sign out')),
            onTap: () => _confirmSignOut(context, auth, lang),
          ),
        ]),

        const SizedBox(height: 16),
        _section(lang.t('Your portfolio'), [
          _statTile(Icons.home_work_outlined, lang.t('Properties'), '${houses.houses.length}'),
          _statTile(Icons.meeting_room_outlined, lang.t('Rooms'), '${houses.totalRoomsCount}'),
          _statTile(Icons.people_outline, lang.t('Tenants'), '${tenants.tenants.length}'),
          _statTile(Icons.receipt_long_outlined, lang.t('Payments'), '${payments.payments.length}'),
        ]),

        const SizedBox(height: 16),
        _section(lang.t('Support'), [
          ListTile(
            leading: const Icon(Icons.help_outline),
            title: Text(lang.t('Help & support')),
            // An address and a phone number, the same in either language —
            // from AppConfig, the one place the app keeps them.
            subtitle: Text(
                '${AppConfig.supportEmail} · ${AppConfig.supportPhoneDisplay}'),
          ),
          ListTile(
            leading: const Icon(Icons.info_outline),
            title: Text(lang.t('App version')),
            subtitle: const Text('1.0.0'),
          ),
        ]),
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _profileCard(BuildContext context, SupabaseAuthService auth, LanguageService lang) {
    final controller = TextEditingController(text: auth.displayName);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Row(
          children: [
            // The photo, when there is one.
            //
            // This showed initials unconditionally and never read photo_url,
            // so a landlord who set their picture on the web saw it
            // everywhere except the app they actually use. Tapping it changes
            // the picture from here too, which is what people try first.
            _AvatarButton(auth: auth, lang: lang),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    auth.displayName,
                    style: GoogleFonts.outfit(fontSize: 18, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    auth.user?.email ?? '',
                    style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF64748B)),
                  ),
                ],
              ),
            ),
            IconButton(
              icon: const Icon(Icons.edit_outlined),
              tooltip: lang.t('Edit name', 'Badilisha jina'),
              onPressed: () => _editName(context, auth, controller, lang),
            ),
          ],
        ),
      ),
    );
  }

  Widget _section(String title, List<Widget> children) {
    return Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 6),
            child: Text(
              title,
              style: GoogleFonts.outfit(fontSize: 15, fontWeight: FontWeight.w600),
            ),
          ),
          ...children,
          const SizedBox(height: 8),
        ],
      ),
    );
  }

  Widget _statTile(IconData icon, String label, String value) {
    return ListTile(
      leading: Icon(icon),
      title: Text(label),
      trailing: Text(
        value,
        style: GoogleFonts.robotoMono(fontSize: 15, fontWeight: FontWeight.w600),
      ),
    );
  }

  Widget _dropdownTile(
    BuildContext context, {
    required IconData icon,
    required String title,
    required String value,
    required List<String> options,
    required ValueChanged<String> onChanged,
  }) {
    final safeValue = options.contains(value) ? value : options.first;
    return ListTile(
      leading: Icon(icon),
      title: Text(title),
      trailing: DropdownButton<String>(
        value: safeValue,
        underline: const SizedBox.shrink(),
        items: options
            .map((o) => DropdownMenuItem(value: o, child: Text(o)))
            .toList(),
        onChanged: (v) {
          if (v != null) onChanged(v);
        },
      ),
    );
  }

  Future<void> _editName(
    BuildContext context,
    SupabaseAuthService auth,
    TextEditingController controller,
    LanguageService lang,
  ) async {
    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(lang.t('Your name', 'Jina lako')),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: InputDecoration(labelText: lang.t('Full name', 'Jina kamili')),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(lang.t('Cancel', 'Ghairi')),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(lang.t('Save', 'Hifadhi')),
          ),
        ],
      ),
    );

    if (saved == true && controller.text.trim().isNotEmpty) {
      await auth.updateProfile({'full_name': controller.text.trim()});
    }
  }

  Future<void> _changePassword(BuildContext context, SupabaseAuthService auth, LanguageService lang) async {
    final password = TextEditingController();
    final confirm = TextEditingController();
    // Captured before the first await — the context may be gone afterwards.
    final messenger = ScaffoldMessenger.of(context);

    final result = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setState) {
          String? error;
          return AlertDialog(
            title: Text(lang.t('Change password')),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: password,
                  obscureText: true,
                  decoration: InputDecoration(labelText: lang.t('New password', 'Nenosiri jipya')),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: confirm,
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: lang.t('Confirm new password', 'Thibitisha nenosiri jipya'),
                    errorText: error,
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: Text(lang.t('Cancel', 'Ghairi')),
              ),
              ElevatedButton(
                onPressed: () {
                  if (password.text.length < 8) {
                    setState(() => error = lang.t('Use at least 8 characters.', 'Tumia angalau herufi 8.'));
                    return;
                  }
                  if (password.text != confirm.text) {
                    setState(() => error = lang.t('The two passwords do not match.', 'Manenosiri haya mawili hayafanani.'));
                    return;
                  }
                  Navigator.pop(dialogContext, true);
                },
                child: Text(lang.t('Save', 'Hifadhi')),
              ),
            ],
          );
        },
      ),
    );

    if (result != true) return;

    try {
      await auth.updatePassword(password.text);
      messenger.showSnackBar(SnackBar(content: Text(lang.t('Password changed.', 'Nenosiri limebadilishwa.'))));
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyAuthMessage(e))));
    }
  }

  Future<void> _confirmSignOut(BuildContext context, SupabaseAuthService auth, LanguageService lang) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(lang.t('Sign out?')),
        content: Text(lang.t('You will need to sign in again to see your properties.', 'Utahitaji kuingia tena ili kuona mali yako.')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(lang.t('Cancel', 'Ghairi')),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(lang.t('Sign out')),
          ),
        ],
      ),
    );
    if (yes == true) await auth.signOut();
  }
}

/// The landlord's avatar: shows the picture when set, initials when not, and
/// opens the picker on tap.
class _AvatarButton extends StatefulWidget {
  const _AvatarButton({required this.auth, required this.lang});
  final SupabaseAuthService auth;
  final LanguageService lang;

  @override
  State<_AvatarButton> createState() => _AvatarButtonState();
}

class _AvatarButtonState extends State<_AvatarButton> {
  bool _busy = false;

  Future<void> _change() async {
    final uid = widget.auth.user?.id;
    if (uid == null) return;
    final messenger = ScaffoldMessenger.of(context);

    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (hasCamera)
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: Text(widget.lang.t('Take a photo', 'Piga picha')),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
          ListTile(
            leading: const Icon(Icons.photo_library_outlined),
            title: Text(widget.lang.t('Choose from gallery', 'Chagua kutoka kwa matunzio')),
            onTap: () => Navigator.pop(ctx, ImageSource.gallery),
          ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (source == null) return;

    setState(() => _busy = true);
    try {
      final path = await ImageService.pickAndUpload(
        kind: ImageKind.avatar,
        ownerId: uid,
        source: source,
      );
      if (path != null) {
        await widget.auth.updateProfile({'photo_url': path});
      }
    } catch (e) {
      messenger.showSnackBar(SnackBar(
        content: Text(e.toString().replaceFirst('Exception: ', '')),
        backgroundColor: AppColors.danger,
      ));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final path = widget.auth.profile?['photo_url'] as String?;

    return Stack(
      alignment: Alignment.bottomRight,
      children: [
        InkWell(
          onTap: _busy ? null : _change,
          customBorder: const CircleBorder(),
          child: _busy
              ? const SizedBox(
                  width: 56, height: 56,
                  child: Center(
                    child: SizedBox(
                        width: 20, height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2)),
                  ),
                )
              : PhotoAvatar(
                  kind: ImageKind.avatar,
                  path: path,
                  fallback: widget.auth.initials,
                  size: 56,
                ),
        ),
        IgnorePointer(
          child: Container(
            width: 20,
            height: 20,
            decoration: BoxDecoration(
              color: AppColors.green700,
              shape: BoxShape.circle,
              border: Border.all(color: AppColors.white, width: 2),
            ),
            child: const Icon(Icons.edit,
                size: 10, color: AppColors.white),
          ),
        ),
      ],
    );
  }
}
