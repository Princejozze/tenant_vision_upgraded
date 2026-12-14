/// Compares the way a person reads room numbers: "Room 2" before "Room 10",
/// "A2" before "A10", "101" before "201". Letters ignore case.
///
/// Plain string order puts "Room 10" before "Room 2", which matters wherever
/// the order decides something — the leftover shillings of an equal utility
/// split go to the first tenants in room-number order, so both apps must sort
/// identically. A line-for-line port of naturalCompare() in
/// landing/assets/pages/utilities.js (window.TVUtilitySplit): digit runs
/// compare as numbers, and the same number written differently ("1", "01")
/// puts the shorter spelling first.
int compareNatural(String a, String b) {
  final chunk = RegExp(r'\d+|\D+');
  final x = chunk.allMatches(a.toLowerCase()).map((m) => m.group(0)!).toList();
  final y = chunk.allMatches(b.toLowerCase()).map((m) => m.group(0)!).toList();

  for (var i = 0; i < x.length && i < y.length; i++) {
    final p = x[i];
    final q = y[i];
    if (p == q) continue;
    if (_isDigits(p) && _isDigits(q)) {
      final byValue = _compareDigits(p, q);
      if (byValue != 0) return byValue;
      return p.length < q.length ? -1 : 1;
    }
    return p.compareTo(q) < 0 ? -1 : 1;
  }
  return x.length - y.length;
}

bool _isDigits(String s) => s.isNotEmpty && RegExp(r'^\d+$').hasMatch(s);

/// Two digit runs by value, without parsing (so no length limit): strip the
/// leading zeros, then the longer number is the bigger one, and equal lengths
/// compare digit by digit.
int _compareDigits(String p, String q) {
  final pv = p.replaceFirst(RegExp(r'^0+(?=\d)'), '');
  final qv = q.replaceFirst(RegExp(r'^0+(?=\d)'), '');
  if (pv.length != qv.length) return pv.length < qv.length ? -1 : 1;
  final c = pv.compareTo(qv);
  return c == 0 ? 0 : (c < 0 ? -1 : 1);
}
