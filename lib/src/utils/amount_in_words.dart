/// The amount written out in words, the way a rent receipt is expected to
/// carry it.
///
/// It is not decoration: a figure can be altered with a pen on a printed copy,
/// the words are much harder to change, which is why receipts have carried both
/// for a century.
///
/// This mirrors `amountInWords()` in `landing/assets/tv-actions.js` exactly — a
/// landlord printing from their phone and one printing from the browser must
/// hand a tenant the same document.
library;

const List<String> _ones = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];

const List<String> _tens = [
  '', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty',
  'ninety',
];

String _under1000(int x) {
  var out = '';
  if (x >= 100) {
    out += '${_ones[x ~/ 100]} hundred';
    x %= 100;
    if (x > 0) out += ' and ';
  }
  if (x >= 20) {
    out += _tens[x ~/ 10];
    x %= 10;
    if (x > 0) out += '-${_ones[x]}';
  } else if (x > 0) {
    out += _ones[x];
  }
  return out;
}

/// e.g. 280000 -> "Two hundred and eighty thousand shillings only".
String amountInWords(num value) {
  final total = value.abs();
  var whole = total.floor();
  // Round the cents rather than truncate, so 0.999 does not read as 99/100.
  var cents = ((total - whole) * 100).round();
  if (cents == 100) {
    whole += 1;
    cents = 0;
  }

  final parts = <String>[];
  const scales = [
    [1000000000, 'billion'],
    [1000000, 'million'],
    [1000, 'thousand'],
  ];
  var rest = whole;
  for (final scale in scales) {
    final size = scale[0] as int;
    final count = rest ~/ size;
    if (count > 0) {
      parts.add('${_under1000(count)} ${scale[1]}');
      rest %= size;
    }
  }
  if (rest > 0) parts.add(_under1000(rest));

  var words = parts.isEmpty ? 'zero' : parts.join(' ');
  // "One shillings only" on a document someone keeps is the kind of detail
  // that makes the whole thing look automated and careless.
  words += (whole == 1 && cents == 0) ? ' shilling' : ' shillings';
  if (cents > 0) words += ' and $cents/100';
  return '${words[0].toUpperCase()}${words.substring(1)} only';
}
