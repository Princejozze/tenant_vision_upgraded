import 'package:flutter/material.dart';
import '../../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import '../../services/supabase_auth_service.dart';
import '../../widgets/auth_scaffold.dart';
import 'forgot_password_screen.dart';
import 'register_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();

  String? _emailError;
  String? _passwordError;
  String? _formError;
  bool _obscure = true;
  bool _busy = false;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  bool _validate() {
    final email = _email.text.trim();
    setState(() {
      _emailError = email.isEmpty
          ? 'Enter your email address.'
          : !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)
              ? 'Enter a valid email address.'
              : null;
      _passwordError = _password.text.isEmpty ? 'Enter your password.' : null;
    });
    return _emailError == null && _passwordError == null;
  }

  Future<void> _signIn() async {
    setState(() => _formError = null);
    if (!_validate()) return;

    setState(() => _busy = true);
    try {
      await context
          .read<SupabaseAuthService>()
          .signIn(email: _email.text, password: _password.text);
      // AuthGate swaps the tree once the session arrives — nothing to push.
    } catch (e) {
      if (mounted) setState(() => _formError = friendlyAuthMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _google() async {
    setState(() => _formError = null);
    setState(() => _busy = true);
    try {
      await context.read<SupabaseAuthService>().signInWithGoogle();
    } catch (e) {
      if (mounted) setState(() => _formError = friendlyAuthMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AuthScaffold(
      title: tr('Sign in'),
      subtitle: tr('Welcome back. Sign in to your landlord account.'),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            tr("Don't have an account? "),
            style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFF64748B)),
          ),
          GestureDetector(
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const RegisterScreen()),
            ),
            child: Text(
              tr('Create one free'),
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: Theme.of(context).colorScheme.primary,
              ),
            ),
          ),
        ],
      ),
      children: [
        if (_formError != null)
          InlineError(label: tr('Sign-in Error'), message: _formError!),

        AuthField(
          controller: _email,
          label: tr('Email address'),
          hint: 'you@example.co.tz',
          icon: Icons.mail_outline,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          errorText: _emailError,
        ),

        AuthField(
          controller: _password,
          label: tr('Password'),
          hint: tr('Your password'),
          icon: Icons.lock_outline,
          obscure: _obscure,
          autofillHints: const [AutofillHints.password],
          errorText: _passwordError,
          suffix: IconButton(
            icon: Icon(_obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                size: 18),
            onPressed: () => setState(() => _obscure = !_obscure),
            tooltip: _obscure ? 'Show password' : 'Hide password',
          ),
        ),

        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const ForgotPasswordScreen()),
            ),
            child: Text(
              tr('Forgot password?'),
              style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w500),
            ),
          ),
        ),

        const SizedBox(height: 8),
        SizedBox(
          height: 48,
          child: ElevatedButton(
            onPressed: _busy ? null : _signIn,
            child: _busy
                ? const SizedBox(
                    width: 18, height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : Text(tr('Sign in')),
          ),
        ),

        const SizedBox(height: 20),
        Row(
          children: [
            const Expanded(child: Divider()),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Text(
                tr('or'),
                style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF94A3B8)),
              ),
            ),
            const Expanded(child: Divider()),
          ],
        ),
        const SizedBox(height: 16),

        SizedBox(
          height: 48,
          child: OutlinedButton.icon(
            onPressed: _busy ? null : _google,
            icon: const Icon(Icons.g_mobiledata, size: 24),
            label: Text(tr('Continue with Google')),
          ),
        ),
      ],
    );
  }
}
