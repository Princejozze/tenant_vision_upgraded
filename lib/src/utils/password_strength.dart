import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Password strength scoring, ported from the legacy app's
/// `lib/src/utils/password_strength.dart` and kept identical to the `strength()`
/// function in `landing/signup.html`, so the same password is judged the same
/// way on Android and on the web.
enum PasswordStrength { weak, fair, good, strong }

class PasswordStrengthChecker {
  static PasswordStrength check(String password) {
    if (password.length < 8) return PasswordStrength.weak;

    var score = 0;
    if (password.length >= 8) score++;
    if (password.length >= 12) score++;
    if (RegExp(r'[a-z]').hasMatch(password) &&
        RegExp(r'[A-Z]').hasMatch(password)) {
      score++;
    }
    if (RegExp(r'\d').hasMatch(password)) score++;
    if (RegExp(r'[^\w\s]').hasMatch(password)) score++;

    final index = (score - 1).clamp(0, 3);
    return PasswordStrength.values[index];
  }

  static String label(PasswordStrength s) => switch (s) {
        PasswordStrength.weak => 'Too easy to guess — add length, a number and a capital letter.',
        PasswordStrength.fair => 'Getting there. Add a number or a symbol.',
        PasswordStrength.good => 'Good password.',
        PasswordStrength.strong => 'Strong password.',
      };

  static Color colour(PasswordStrength s) => switch (s) {
        PasswordStrength.weak => const Color(0xFFB42318),
        PasswordStrength.fair => const Color(0xFFB54708),
        PasswordStrength.good => const Color(0xFF175CD3),
        PasswordStrength.strong => const Color(0xFF067647),
      };
}

/// Four bars plus a one-line note — the Flutter twin of the `.pw-meter`
/// component in `tv.css`.
class PasswordStrengthIndicator extends StatelessWidget {
  const PasswordStrengthIndicator({
    super.key,
    required this.strength,
    this.empty = false,
  });

  final PasswordStrength strength;
  final bool empty;

  @override
  Widget build(BuildContext context) {
    final filled = empty ? -1 : strength.index;
    final colour = PasswordStrengthChecker.colour(strength);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: List.generate(4, (i) {
            return Expanded(
              child: Container(
                height: 3,
                margin: EdgeInsets.only(right: i == 3 ? 0 : 4),
                decoration: BoxDecoration(
                  color: i <= filled ? colour : const Color(0xFFE2E8F0),
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            );
          }),
        ),
        const SizedBox(height: 6),
        Text(
          empty
              ? 'Use 8 or more characters, with a number and a capital letter.'
              : PasswordStrengthChecker.label(strength),
          style: GoogleFonts.inter(fontSize: 11.5, color: const Color(0xFF94A3B8)),
        ),
      ],
    );
  }
}
