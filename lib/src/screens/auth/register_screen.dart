import 'package:flutter/material.dart';
import '../../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import '../../services/supabase_auth_service.dart';
import '../../utils/password_strength.dart';
import '../../widgets/auth_scaffold.dart';

/// Account creation.
///
/// The legacy Firebase app used a three-step wizard (Account -> Security ->
/// Details). The same fields are kept, but as one scrolling form: on a phone
/// the paging added taps without hiding any work, and a landlord signing up
/// wants to see how much is left.
class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();

  static const _regions = <String>[
    'Prefer not to say', 'Dar es Salaam', 'Arusha', 'Dodoma', 'Mwanza',
    'Tanga', 'Mbeya', 'Morogoro', 'Zanzibar', 'Other',
  ];
  static const _roles = <String>[
    'Landlord', 'Property Manager', 'Real Estate Agent', 'Other',
  ];

  String _region = _regions.first;
  String _role = _roles.first;
  bool _acceptTerms = false;

  String? _nameError;
  String? _emailError;
  String? _passwordError;
  String? _confirmError;
  String? _termsError;
  String? _formError;

  bool _obscure = true;
  bool _busy = false;
  bool _awaitingConfirmation = false;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _phone.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  bool _validate() {
    final email = _email.text.trim();
    final strength = PasswordStrengthChecker.check(_password.text);

    setState(() {
      _nameError = _name.text.trim().isEmpty ? 'Enter your full name.' : null;
      _emailError = email.isEmpty
          ? 'Enter your email address.'
          : !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)
              ? 'Enter a valid email address.'
              : null;
      _passwordError = _password.text.isEmpty
          ? 'Choose a password.'
          : _password.text.length < 8
              ? 'Use at least 8 characters.'
              : strength == PasswordStrength.weak
                  ? 'That password is too easy to guess.'
                  : null;
      _confirmError = _confirm.text.isEmpty
          ? 'Type your password again.'
          : _confirm.text != _password.text
              ? 'The two passwords do not match.'
              : null;
      _termsError = _acceptTerms ? null : 'Accept the terms to continue.';
    });

    return _nameError == null &&
        _emailError == null &&
        _passwordError == null &&
        _confirmError == null &&
        _termsError == null;
  }

  Future<void> _submit() async {
    setState(() => _formError = null);
    if (!_validate()) return;

    setState(() => _busy = true);
    try {
      final signedIn = await context.read<SupabaseAuthService>().signUp(
            email: _email.text,
            password: _password.text,
            fullName: _name.text,
            phone: _phone.text,
            region: _region == _regions.first ? null : _region,
            role: _role,
          );

      if (!signedIn && mounted) {
        // The project requires an emailed confirmation link. Say so plainly
        // rather than dropping the user back on a form that looks untouched.
        setState(() => _awaitingConfirmation = true);
      }
      // When signedIn is true, AuthGate swaps in the app on its own.
    } catch (e) {
      if (mounted) setState(() => _formError = friendlyAuthMessage(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_awaitingConfirmation) {
      return AuthScaffold(
        title: tr('Check your inbox'),
        subtitle:
            'We sent a confirmation link to ${_email.text.trim()}. '
            'Open it to activate your account, then sign in.',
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

    final strength = PasswordStrengthChecker.check(_password.text);

    return AuthScaffold(
      title: tr('Create your account'),
      subtitle: tr('Free for one property. Upgrade only when you grow.'),
      footer: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(tr('Already have an account? '),
              style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFF64748B))),
          GestureDetector(
            onTap: () => Navigator.of(context).pop(),
            child: Text(
              tr('Sign in'),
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
          InlineError(label: tr('Sign-up Error'), message: _formError!),

        AuthField(
          controller: _name,
          label: tr('Full name'),
          hint: 'Asha Mwinyi',
          icon: Icons.person_outline,
          autofillHints: const [AutofillHints.name],
          errorText: _nameError,
        ),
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
          controller: _phone,
          label: tr('Phone number (optional)'),
          hint: '+255 7xx xxx xxx',
          icon: Icons.phone_outlined,
          keyboardType: TextInputType.phone,
          autofillHints: const [AutofillHints.telephoneNumber],
        ),
        AuthField(
          controller: _password,
          label: tr('Password'),
          hint: tr('At least 8 characters'),
          icon: Icons.lock_outline,
          obscure: _obscure,
          errorText: _passwordError,
          onChanged: (_) => setState(() {}),
          suffix: IconButton(
            icon: Icon(
                _obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                size: 18),
            onPressed: () => setState(() => _obscure = !_obscure),
          ),
        ),
        PasswordStrengthIndicator(strength: strength, empty: _password.text.isEmpty),
        const SizedBox(height: 14),
        AuthField(
          controller: _confirm,
          label: tr('Confirm password'),
          hint: tr('Type it again'),
          icon: Icons.lock_outline,
          obscure: _obscure,
          errorText: _confirmError,
        ),

        _dropdown('Region (optional)', _region, _regions,
            (v) => setState(() => _region = v)),
        _dropdown('Your role', _role, _roles, (v) => setState(() => _role = v)),

        const SizedBox(height: 4),
        InkWell(
          onTap: () => setState(() => _acceptTerms = !_acceptTerms),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Checkbox(
                value: _acceptTerms,
                onChanged: (v) => setState(() => _acceptTerms = v ?? false),
                visualDensity: VisualDensity.compact,
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Text(
                    tr('I agree to the Terms of Service and Privacy Policy.'),
                    style: GoogleFonts.inter(
                        fontSize: 13, height: 1.45, color: const Color(0xFF475569)),
                  ),
                ),
              ),
            ],
          ),
        ),
        if (_termsError != null)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: InlineError(label: tr('Terms Error'), message: _termsError!),
          ),

        const SizedBox(height: 12),
        SizedBox(
          height: 48,
          child: ElevatedButton(
            onPressed: _busy ? null : _submit,
            child: _busy
                ? const SizedBox(
                    width: 18, height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : Text(tr('Create account')),
          ),
        ),
      ],
    );
  }

  Widget _dropdown(
    String label,
    String value,
    List<String> options,
    ValueChanged<String> onChanged,
  ) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label,
              style: GoogleFonts.inter(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFF475569))),
          const SizedBox(height: 6),
          DropdownButtonFormField<String>(
            initialValue: value,
            isDense: true,
            style: GoogleFonts.inter(fontSize: 14, color: const Color(0xFF0F172A)),
            decoration: InputDecoration(
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFFCBD5E1)),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFFCBD5E1)),
              ),
            ),
            items: options
                .map((o) => DropdownMenuItem(value: o, child: Text(o)))
                .toList(),
            onChanged: (v) => onChanged(v ?? value),
          ),
        ],
      ),
    );
  }
}
