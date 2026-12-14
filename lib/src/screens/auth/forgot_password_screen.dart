import 'package:flutter/material.dart';
import '../../services/language_service.dart';
import 'package:provider/provider.dart';

import '../../services/supabase_auth_service.dart';
import '../../widgets/auth_scaffold.dart';

/// Password recovery.
///
/// The legacy app had a "Forgot Password?" button wired to `onPressed: () {}` —
/// it looked like a feature but did nothing. This actually sends the email.
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _email = TextEditingController();

  String? _emailError;
  String? _formError;
  bool _busy = false;
  bool _sent = false;

  @override
  void dispose() {
    _email.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final email = _email.text.trim();
    setState(() {
      _formError = null;
      _emailError = email.isEmpty
          ? 'Enter your email address.'
          : !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)
              ? 'Enter a valid email address.'
              : null;
    });
    if (_emailError != null) return;

    setState(() => _busy = true);
    try {
      await context.read<SupabaseAuthService>().sendPasswordReset(email);
      if (mounted) setState(() => _sent = true);
    } catch (e) {
      if (mounted) setState(() => _formError = friendlyAuthMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_sent) {
      return AuthScaffold(
        title: tr('Check your inbox'),
        // Deliberately the same message whether or not an account exists —
        // confirming which addresses are registered would leak them.
        subtitle:
            'If an account exists for ${_email.text.trim()}, a reset link is on '
            'its way. The link expires in one hour.',
        children: [
          SizedBox(
            height: 48,
            child: ElevatedButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(tr('Back to sign in')),
            ),
          ),
        ],
      );
    }

    return AuthScaffold(
      title: tr('Reset your password'),
      subtitle: tr("Enter the email you signed up with and we'll send a reset link."),
      footer: TextButton(
        onPressed: () => Navigator.of(context).pop(),
        child: Text(tr('Back to sign in')),
      ),
      children: [
        if (_formError != null)
          InlineError(label: tr('Reset Error'), message: _formError!),
        AuthField(
          controller: _email,
          label: tr('Email address'),
          hint: 'you@example.co.tz',
          icon: Icons.mail_outline,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          errorText: _emailError,
        ),
        const SizedBox(height: 8),
        SizedBox(
          height: 48,
          child: ElevatedButton(
            onPressed: _busy ? null : _send,
            child: _busy
                ? const SizedBox(
                    width: 18, height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : Text(tr('Send reset link')),
          ),
        ),
      ],
    );
  }
}
