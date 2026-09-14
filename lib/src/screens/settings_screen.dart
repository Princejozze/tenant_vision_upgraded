import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import '../services/supabase_auth_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';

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
    final profile = auth.profile ?? const <String, dynamic>{};

    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        _profileCard(context, auth),
        const SizedBox(height: 16),

        _section('Preferences', [
          _dropdownTile(
            context,
            icon: Icons.language,
            title: 'Language',
            value: (profile['language'] as String?) == 'sw' ? 'Kiswahili' : 'English',
            options: const ['English', 'Kiswahili'],
            onChanged: (v) => auth.updateProfile(
              {'language': v == 'Kiswahili' ? 'sw' : 'en'},
            ),
          ),
          SwitchListTile(
            secondary: const Icon(Icons.notifications_outlined),
            title: const Text('Rent reminders'),
            subtitle: const Text('A daily nudge about rent that is due'),
            value: profile['notifications_enabled'] != false,
            onChanged: (v) => auth.updateProfile({'notifications_enabled': v}),
          ),
          _dropdownTile(
            context,
            icon: Icons.schedule,
            title: 'Reminder schedule',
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
            title: 'Region',
            value: (profile['region'] as String?) ?? _regions.first,
            options: _regions,
            onChanged: (v) => auth.updateProfile(
              {'region': v == _regions.first ? null : v},
            ),
          ),
        ]),

        const SizedBox(height: 16),
        _section('Security', [
          ListTile(
            leading: const Icon(Icons.lock_outline),
            title: const Text('Change password'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _changePassword(context, auth),
          ),
          ListTile(
            leading: const Icon(Icons.mail_outline),
            title: const Text('Email address'),
            subtitle: Text(auth.user?.email ?? '—'),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('Sign out'),
            onTap: () => _confirmSignOut(context, auth),
          ),
        ]),

        const SizedBox(height: 16),
        _section('Your portfolio', [
          _statTile(Icons.home_work_outlined, 'Properties', '${houses.houses.length}'),
          _statTile(Icons.meeting_room_outlined, 'Rooms', '${houses.totalRoomsCount}'),
          _statTile(Icons.people_outline, 'Tenants', '${tenants.tenants.length}'),
          _statTile(Icons.receipt_long_outlined, 'Payments', '${payments.payments.length}'),
        ]),

        const SizedBox(height: 16),
        _section('Support', [
          ListTile(
            leading: const Icon(Icons.help_outline),
            title: const Text('Help & support'),
            subtitle: const Text('giftj964@gmail.com · +255 658 599 929'),
          ),
          const ListTile(
            leading: Icon(Icons.info_outline),
            title: Text('App version'),
            subtitle: Text('1.0.0'),
          ),
        ]),
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _profileCard(BuildContext context, SupabaseAuthService auth) {
    final controller = TextEditingController(text: auth.displayName);

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Row(
          children: [
            CircleAvatar(
              radius: 28,
              backgroundColor: Theme.of(context).colorScheme.primary,
              child: Text(
                auth.initials,
                style: GoogleFonts.inter(
                  color: Colors.white,
                  fontWeight: FontWeight.w600,
                  fontSize: 16,
                ),
              ),
            ),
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
              tooltip: 'Edit name',
              onPressed: () => _editName(context, auth, controller),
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
  ) async {
    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Your name'),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: const InputDecoration(labelText: 'Full name'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Save'),
          ),
        ],
      ),
    );

    if (saved == true && controller.text.trim().isNotEmpty) {
      await auth.updateProfile({'full_name': controller.text.trim()});
    }
  }

  Future<void> _changePassword(BuildContext context, SupabaseAuthService auth) async {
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
            title: const Text('Change password'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: password,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New password'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: confirm,
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: 'Confirm new password',
                    errorText: error,
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                onPressed: () {
                  if (password.text.length < 8) {
                    setState(() => error = 'Use at least 8 characters.');
                    return;
                  }
                  if (password.text != confirm.text) {
                    setState(() => error = 'The two passwords do not match.');
                    return;
                  }
                  Navigator.pop(dialogContext, true);
                },
                child: const Text('Save'),
              ),
            ],
          );
        },
      ),
    );

    if (result != true) return;

    try {
      await auth.updatePassword(password.text);
      messenger.showSnackBar(const SnackBar(content: Text('Password changed.')));
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(friendlyAuthMessage(e))));
    }
  }

  Future<void> _confirmSignOut(BuildContext context, SupabaseAuthService auth) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('You will need to sign in again to see your properties.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (yes == true) await auth.signOut();
  }
}
