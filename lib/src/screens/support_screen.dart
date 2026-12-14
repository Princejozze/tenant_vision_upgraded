import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../services/app_config.dart';
import '../services/supabase_auth_service.dart';
import '../services/supabase_config.dart';

/// Help & Support — the Flutter counterpart of `landing/support.html`.
///
/// Ported from the legacy `support_screen.dart`. The inquiry form now records
/// the message in `public.support_inquiries` rather than only opening the user's
/// mail client and losing it if they never pressed send.
class SupportScreen extends StatefulWidget {
  const SupportScreen({super.key});

  @override
  State<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends State<SupportScreen> {
  // One source for these, shared with the web's TV_CONFIG: AppConfig.
  static const _email = AppConfig.supportEmail;
  static const _whatsapp = AppConfig.supportWhatsapp;
  static const _phone = AppConfig.supportPhone;

  static const _faq = <(String, String)>[
    (
      'How does Tenant Vision work out what a tenant owes?',
      'Rent is charged from the tenancy start date, one month at a time, on the '
          'day of the month they moved in. Every rent payment you record is '
          'subtracted; deposits and other payments are kept separately and '
          'never count as rent. The balance is the difference, and it never '
          'goes below zero — paying ahead is not a debt. When a tenant moves '
          'out, rent stops the day before they leave.'
    ),
    (
      'Why does a tenant show as overdue on the day rent is due?',
      'A month becomes payable on its due day, not the day after. If rent falls '
          'due on the 1st, the 1st is the day it is owed. Record the payment and '
          'the balance clears immediately.'
    ),
    (
      'What happens to a tenant when I vacate them?',
      'They keep their full payment history and stay searchable, but they '
          'release the room so you can let it again. Any balance they still owe '
          'stays on record.'
    ),
    (
      'How do rent reminders get sent?',
      'Two ways. From your phone: Tenant Vision opens WhatsApp, your SMS app '
          'or your mail app with the message and the tenant’s own balance '
          'already filled in, and nothing goes until you press send. Or switch '
          'on SMS to tenants, and reminders and receipts go out from TENANCY by '
          'themselves, within your plan’s monthly SMS allowance.'
    ),
    (
      'Where do receipt numbers come from?',
      'Each payment gets the next number for that day, as REC-YYYYMMDD-0001. '
          'They are issued by the database, so two devices recording at the same '
          'time can never produce the same number.'
    ),
    (
      'Can other people see my data?',
      'No. Every table is protected by row-level security keyed to your '
          'account, so a request that is not signed in as you returns nothing.'
    ),
    (
      'Does the web app show the same figures?',
      'Yes. Both apps read the same database and use the same calculation, so a '
          'payment recorded on your phone appears on the web immediately, and '
          'the balances match.'
    ),
  ];

  final _subject = TextEditingController();
  final _description = TextEditingController();
  bool _sending = false;
  String? _error;
  int? _openFaq;

  @override
  void dispose() {
    _subject.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _open(Uri uri) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!ok) {
      messenger.showSnackBar(
          SnackBar(content: Text(trp('Could not open {0}.', [uri.scheme]))));
    }
  }

  Future<void> _send() async {
    setState(() => _error = null);

    if (_subject.text.trim().isEmpty || _description.text.trim().isEmpty) {
      setState(() => _error = 'Fill in both the subject and the message.');
      return;
    }

    setState(() => _sending = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await SupabaseConfig.client.from('support_inquiries').insert({
        'subject': _subject.text.trim(),
        'description': _description.text.trim(),
      });
      _subject.clear();
      _description.clear();
      messenger.showSnackBar(SnackBar(
          content: Text(tr('Message sent. We will reply within two working days.'))));
    } on PostgrestException catch (e) {
      setState(() => _error = friendlyAuthMessage(e));
    } catch (e) {
      setState(() => _error = friendlyAuthMessage(e));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<SupabaseAuthService>();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(tr('Common questions'),
            style: GoogleFonts.outfit(fontSize: 16, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Card(
          child: Column(
            children: List.generate(_faq.length, (i) {
              final open = _openFaq == i;
              return Column(
                children: [
                  ListTile(
                    leading: const Icon(Icons.help_outline),
                    title: Text(_faq[i].$1,
                        style: GoogleFonts.inter(
                            fontSize: 13.5, fontWeight: FontWeight.w500)),
                    trailing: Icon(open ? Icons.expand_less : Icons.expand_more),
                    onTap: () => setState(() => _openFaq = open ? null : i),
                  ),
                  if (open)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(56, 0, 20, 16),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(_faq[i].$2,
                            style: GoogleFonts.inter(
                                fontSize: 13,
                                height: 1.55,
                                color: const Color(0xFF475569))),
                      ),
                    ),
                  if (i < _faq.length - 1) const Divider(height: 1),
                ],
              );
            }),
          ),
        ),

        const SizedBox(height: 24),
        Text(tr('Talk to us'),
            style: GoogleFonts.outfit(fontSize: 16, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.mail_outline),
                title: Text(tr('Email')),
                subtitle: const Text(_email),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _open(Uri(
                  scheme: 'mailto',
                  path: _email,
                  queryParameters: {'subject': 'Tenant Vision support'},
                )),
              ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.chat_outlined),
                title: Text(tr('WhatsApp')),
                subtitle: const Text(_phone),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _open(Uri.parse('https://wa.me/$_whatsapp')),
              ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.phone_outlined),
                title: Text(tr('Phone')),
                subtitle: const Text(_phone),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _open(Uri(scheme: 'tel', path: _phone)),
              ),
            ],
          ),
        ),

        const SizedBox(height: 24),
        Text(tr('Send us a message'),
            style: GoogleFonts.outfit(fontSize: 16, fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (_error != null) ...[
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Padding(
                        padding: EdgeInsets.only(top: 2, right: 8),
                        child: Icon(Icons.error_outline,
                            size: 16, color: Color(0xFFB42318)),
                      ),
                      Expanded(
                        child: Text(_error!,
                            style: GoogleFonts.inter(
                                fontSize: 13, color: const Color(0xFFB42318))),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                ],
                TextField(
                  controller: _subject,
                  decoration: InputDecoration(
                      labelText: tr('Subject'), hintText: tr('What is this about?')),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _description,
                  maxLines: 4,
                  decoration: InputDecoration(
                    labelText: tr('Message'),
                    hintText: tr('Tell us what happened, and what you expected.'),
                    alignLabelWithHint: true,
                  ),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: _sending ? null : _send,
                    child: _sending
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: Colors.white))
                        : Text(tr('Send message')),
                  ),
                ),
              ],
            ),
          ),
        ),

        const SizedBox(height: 24),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.info_outline),
                title: Text(tr('App version')),
                subtitle: const Text('1.0.0'),
              ),
              const Divider(height: 1),
              ListTile(
                leading: const Icon(Icons.person_outline),
                title: Text(tr('Signed in as')),
                subtitle: Text(auth.user?.email ?? '—'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 40),
      ],
    );
  }
}
