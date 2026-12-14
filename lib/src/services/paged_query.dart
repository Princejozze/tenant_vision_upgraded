import 'package:supabase_flutter/supabase_flutter.dart';

/// Rows per request. PostgREST answers at most `max_rows` (1000 on this
/// project) and says nothing when it stops there.
const int kPageSize = 1000;

/// Every row a query matches, not just the first thousand.
///
/// A plain `select()` is silently capped: a landlord with 1,200 payments saw
/// the oldest 200 vanish from every balance, and nothing anywhere said so.
/// This asks again with `.range()` until a page comes back short.
///
/// [query] builds a fresh, ordered query each time. The order must be total —
/// end it on a unique column such as `id` — or rows that tie on the sort key
/// can repeat or go missing between pages.
Future<List<Map<String, dynamic>>> fetchAllRows(
  PostgrestTransformBuilder<PostgrestList> Function() query, {
  int pageSize = kPageSize,
}) async {
  final rows = <Map<String, dynamic>>[];
  var from = 0;
  while (true) {
    final page = await query().range(from, from + pageSize - 1);
    rows.addAll(page);
    if (page.length < pageSize) return rows;
    from += pageSize;
  }
}
