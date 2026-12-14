// Every phrase the app asks for must exist in the dictionary.
//
// The dictionary is keyed by the English rather than by a symbolic id, which
// keeps call sites readable but means a typo or a reworded label silently
// falls back to English instead of failing. Nothing at compile time catches
// that, so it is checked here: the test reads the source for every tr() and
// trp() key and looks each one up.
//
// When this fails it is usually because a screen's wording was edited without
// the matching entry in sw.dart. Add the entry, or, if the phrase genuinely
// should not be translated, take it out of tr() and say why in a comment.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:upgraded_tenant_vision_app/src/l10n/sw.dart';
import 'package:upgraded_tenant_vision_app/src/services/language_service.dart';

/// Names that read the same in either language, so they have no entry.
///
/// The mobile-money networks are brands; a landlord looking for "M-Pesa" in a
/// Kiswahili menu is looking for the word on the shopfront.
const _untranslated = {
  '📱 M-Pesa (Vodacom)',
  '📱 TigoPesa',
  '📱 Airtel Money',
};

/// The keys inside one `tr(`/`trp(` call, given the offset just past its `(`.
///
/// Reads only the first argument, and only the literals at its own bracket
/// depth. Both restrictions matter:
///
///   * the second argument holds the values, and a format string in there —
///     `DateFormat('d MMM yyyy')` — is not a phrase anyone reads;
///   * a key is often chosen by a condition, as in
///     `trp(n == 1 ? '{0} room' : '{0} rooms', [n])`, and BOTH branches are
///     keys. Reading only the literal that follows the paren would miss every
///     one of those, which is how this test first passed while five plural
///     forms had no Kiswahili at all.
List<String> _keysIn(String src, int start) {
  final keys = <String>[];
  final run = StringBuffer();
  var depth = 0;

  void flush() {
    if (run.isNotEmpty) {
      keys.add(run.toString());
      run.clear();
    }
  }

  for (var i = start; i < src.length; i++) {
    final c = src[i];

    if (c == '(' || c == '[' || c == '{') {
      depth++;
      continue;
    }
    if (c == ')' || c == ']' || c == '}') {
      if (depth == 0) break; // end of this call
      depth--;
      continue;
    }
    if (c == ',' && depth == 0) break; // end of the first argument

    if (c == "'" || c == '"') {
      final quote = c;
      final literal = StringBuffer();
      var j = i + 1;
      while (j < src.length && src[j] != quote) {
        if (src[j] == r'\') {
          literal.write(src.substring(j, j + 2));
          j += 2;
          continue;
        }
        if (src[j] == '\n') break; // unterminated: not a literal we can read
        literal.write(src[j]);
        j++;
      }
      if (depth == 0) {
        run.write(literal);
        // Adjacent literals glue; anything else ends the run.
        final rest = src.substring(j + 1);
        if (!RegExp('^\\s*[\'"]').hasMatch(rest)) flush();
      }
      i = j;
      continue;
    }
  }
  flush();
  return keys;
}

/// Turns `\n` written in source back into a newline, so a key spanning a line
/// break matches the dictionary entry that holds a real newline.
String _unescape(String s) => s
    .replaceAll(r'\n', '\n')
    .replaceAll(r"\'", "'")
    .replaceAll(r'\$', r'$');

List<File> _dartFiles(String dir) => Directory(dir)
    .listSync(recursive: true)
    .whereType<File>()
    .where((f) => f.path.endsWith('.dart'))
    .toList();

void main() {
  test('every tr()/trp() key has a Kiswahili entry', () {
    final asked = <String, String>{}; // key -> where it is used
    final callSite = RegExp(r'(^|[^A-Za-z0-9_$.])trp?\s*\(');

    for (final file in _dartFiles('lib')) {
      if (file.path.endsWith('sw.dart')) continue;
      final src = file.readAsStringSync();
      for (final m in callSite.allMatches(src)) {
        for (final key in _keysIn(src, m.end)) {
          if (key.isEmpty) continue;
          asked.putIfAbsent(_unescape(key), () => file.path);
        }
      }
    }

    // A sanity floor: if the scan silently stops matching, the test must fail
    // rather than pass over an empty set.
    expect(asked.length, greaterThan(250),
        reason: 'found only ${asked.length} keys — the source scan is broken');

    final missing = {
      for (final e in asked.entries)
        if (!swahili.containsKey(e.key) && !_untranslated.contains(e.key))
          e.key: e.value,
    };

    expect(missing, isEmpty,
        reason: 'no Kiswahili for:\n'
            '${missing.entries.map((e) => '  ${e.key}  (${e.value})').join('\n')}');
  });

  test('trp fills every numbered slot', () {
    // No LanguageService is installed, so tr() passes the English through and
    // only the substitution is under test.
    expect(trp('Floor {0}', [3]), 'Floor 3');
    expect(trp('{0} of {1} rooms taken', [2, 9]), '2 of 9 rooms taken');

    // A slot used twice is filled twice — the SMS cost line depends on it.
    expect(trp('{0} SMS — costs {0}×', [2]), '2 SMS — costs 2×');
  });

  test('no dictionary entry leaves a slot the English does not have', () {
    final slot = RegExp(r'\{(\d+)\}');
    final wrong = <String>[];

    swahili.forEach((english, swahiliText) {
      final inKey = slot.allMatches(english).map((m) => m.group(1)!).toSet();
      final inValue =
          slot.allMatches(swahiliText).map((m) => m.group(1)!).toSet();
      // The Kiswahili may drop a slot or repeat one, but it must not invent a
      // number that trp() will never fill — that would print a literal "{2}".
      final invented = inValue.difference(inKey);
      if (invented.isNotEmpty) wrong.add('$english -> $swahiliText');
    });

    expect(wrong, isEmpty, reason: wrong.join('\n'));
  });
}
