/// Reads an amount a landlord typed.
///
/// Digits, spaces and commas as thousands separators ("250,000", "1 500 000"),
/// and at most two decimals. Anything else is refused rather than guessed at:
/// the previous parsers stripped everything that was not a digit, so
/// "25O,000" — a letter O for a zero — quietly became 25,000 and was saved as
/// if it were what the landlord meant. "15k", "TZS 500", "-5" and "15.000" (a
/// European 15,000, or a typo) are all refused. The same rules as
/// parseShillings() in landing/assets/pages/utilities.js.
///
/// [wholeShillings] also refuses a fractional amount ("1500.50"), which
/// utility shares require; "1500.00" is still 1500.
///
/// Returns null for nothing entered and for anything that is not an amount.
double? parseAmount(String text, {bool wholeShillings = false}) {
  final t = text.trim();
  if (t.isEmpty) return null;
  if (RegExp(r'[^\d\s,.]').hasMatch(t)) return null;
  final compact = t.replaceAll(RegExp(r'[\s,]'), '');
  final m = RegExp(r'^(\d*)(?:\.(\d{0,2}))?$').firstMatch(compact);
  if (m == null || ((m.group(1) ?? '').isEmpty && (m.group(2) ?? '').isEmpty)) {
    return null;
  }
  final v = double.tryParse(compact.endsWith('.')
      ? '${compact}0'
      : compact.startsWith('.')
          ? '0$compact'
          : compact);
  if (v == null) return null;
  if (wholeShillings && v != v.floorToDouble()) return null;
  return v;
}
