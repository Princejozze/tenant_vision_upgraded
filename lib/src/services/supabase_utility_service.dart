import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../models/utility.dart';
import '../utils/app_errors.dart';
import 'paged_query.dart';
import 'supabase_config.dart';

/// Utility types and split bills.
///
/// Ported from the legacy `utility_service.dart`, which stored bills as nested
/// Firestore documents. Here they are real tables, so the web app reads exactly
/// the same rows.
///
/// How a bill is split is the same rule on both clients, and the database
/// refuses anything else (migration 0023, `INVALID:`):
///
///   * whole shillings only;
///   * a bill for month M is for everyone who lived in the property in M —
///     moved-out tenants whose tenancy overlapped it included;
///   * equalSplit / optInOnly — floor(total ÷ n) each, and the shillings left
///     over go one apiece to the first tenants in room-number order (natural
///     sort, no room last, then name, then id);
///   * fixedPerTenant — each owes the type's default_amount, total = n × that;
///   * customPerTenant — the shares as typed, total = their sum;
///   * every share above zero, and the shares add up to the total exactly;
///   * the month is stored as its 1st, one bill per utility per month.
class SupabaseUtilityService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<UtilityType> _types = [];
  List<UtilityBill> _bills = [];
  bool _isLoading = false;
  String? _errorMessage;
  String? _errorCode;

  List<UtilityType> get types => _types;
  List<UtilityBill> get bills => _bills;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  String? get errorCode => _errorCode;

  /// The last failure with its code, for [showAppError].
  AppError? get lastError => _errorMessage == null
      ? null
      : AppError(code: _errorCode, message: _errorMessage!);

  void _fail(Object e) {
    final err = AppError.from(e);
    _errorMessage = err.message;
    _errorCode = err.code;
  }

  void _clearError() {
    _errorMessage = null;
    _errorCode = null;
  }

  List<UtilityType> typesFor(String houseId) =>
      _types.where((t) => t.houseId == houseId).toList();

  List<UtilityType> get activeTypes => _types.where((t) => t.isActive).toList();

  List<UtilityBill> billsFor(String houseId) =>
      _bills.where((b) => b.houseId == houseId).toList();

  double get totalOutstanding =>
      _bills.fold(0.0, (sum, b) => sum + b.totalOutstanding);

  double get totalBilled => _bills.fold(0.0, (sum, b) => sum + b.totalAmount);

  Future<void> fetchAll() async {
    _isLoading = true;
    notifyListeners();
    try {
      // Paged: a plain select stops at 1000 rows without saying so.
      final typeRows = await fetchAllRows(() => _client
          .from('utility_types')
          .select()
          .order('name', ascending: true)
          .order('id'));
      final billRows = await fetchAllRows(() => _client
          .from('utility_bills')
          .select()
          .order('month', ascending: false)
          .order('id'));

      _types = typeRows.map(UtilityType.fromSupabase).toList();
      _bills = billRows.map(UtilityBill.fromSupabase).toList();
      _clearError();
    } catch (e) {
      _fail(e);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  // --- utility types ---------------------------------------------------------

  Future<bool> addType(UtilityType type) async {
    try {
      final row = await _client
          .from('utility_types')
          .insert(type.toSupabase())
          .select()
          .single();
      _types.add(UtilityType.fromSupabase(row));
      _types.sort((a, b) => a.name.compareTo(b.name));
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> updateType(UtilityType type) async {
    try {
      final row = await _client
          .from('utility_types')
          .update(type.toSupabase())
          .eq('id', type.id)
          .select()
          .single();
      final i = _types.indexWhere((t) => t.id == type.id);
      if (i != -1) _types[i] = UtilityType.fromSupabase(row);
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteType(String id) async {
    try {
      await _client.from('utility_types').delete().eq('id', id);
      _types.removeWhere((t) => t.id == id);
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  // --- bills -----------------------------------------------------------------

  /// The largest amount utility_bills.total_amount (numeric(14,2)) holds.
  static const double maxAmount = 999999999999;

  /// Checks a bill against the rules the database enforces, before it is
  /// sent. Returns the problem as a sentence (there are entries for each in
  /// the Kiswahili dictionary), or null when the bill is sound.
  static String? checkShares(double total, Map<String, double> shares) {
    if (shares.isEmpty) return 'Choose at least one tenant for this bill.';
    if (total <= 0 || total != total.roundToDouble()) {
      return 'The bill total must be a whole number of shillings above zero.';
    }
    // total_amount is numeric(14,2): twelve whole digits (MAX_AMOUNT on the web).
    if (total > maxAmount) return 'That total is too large.';
    var sum = 0.0;
    for (final v in shares.values) {
      if (v <= 0 || v != v.roundToDouble()) {
        return 'Every share must be a whole number of shillings above zero.';
      }
      sum += v;
    }
    if (sum != total) return 'The shares must add up to the bill total exactly.';
    return null;
  }

  Future<bool> addBill(UtilityBill bill) async {
    final problem = checkShares(bill.totalAmount, bill.tenantAmounts);
    if (problem != null) {
      _errorMessage = problem;
      _errorCode = 'INVALID';
      notifyListeners();
      return false;
    }

    try {
      final row = await _client
          .from('utility_bills')
          .insert(bill.toSupabase())
          .select()
          .single();
      _bills.insert(0, UtilityBill.fromSupabase(row));
      _bills.sort((a, b) => b.month.compareTo(a.month));
      _clearError();
      notifyListeners();
      return true;
    } on PostgrestException catch (e) {
      // One bill per utility per month (0023). The trigger says so in words
      // ("INVALID: Water for October 2026 has already been raised…"); only
      // the bare index — two saves racing — answers with a message naming
      // an index, which tells a landlord nothing.
      if (e.code == '23505' && AppError.fromText(e.message).code == null) {
        _errorMessage = 'There is already a bill for this utility in that month.';
        _errorCode = null;
      } else {
        _fail(e);
      }
      notifyListeners();
      return false;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Marks one tenant's share of a bill paid or unpaid.
  ///
  /// Through `set_utility_share_paid`, which flips that one flag in the
  /// database, one call per tenant toggled. This used to write back the whole
  /// paid map from this device's copy, so marking one tenant paid could
  /// quietly undo a share another device had marked a moment before.
  ///
  /// Only while the function does not exist yet (before migration 0023) does
  /// it fall back to writing the map — re-read from the database first, as
  /// the web does, so the copy it changes is at most a moment old.
  Future<bool> setTenantPaid(
    String billId,
    String tenantId,
    bool paid,
  ) async {
    if (_bills.indexWhere((b) => b.id == billId) == -1) return false;

    try {
      Map<String, dynamic> row;
      try {
        final res = await _client.rpc('set_utility_share_paid', params: {
          'p_bill_id': billId,
          'p_tenant_id': tenantId,
          'p_paid': paid,
        });
        final one = res is List ? (res.isEmpty ? null : res.first) : res;
        if (one is! Map) throw const AppError(message: 'That bill no longer exists.');
        row = Map<String, dynamic>.from(one);
      } on PostgrestException catch (e) {
        if (!_isMissingFunction(e)) rethrow;
        final fresh = await _client
            .from('utility_bills')
            .select('tenant_paid_status')
            .eq('id', billId)
            .single();
        final updated = <String, bool>{};
        (fresh['tenant_paid_status'] as Map?)?.forEach((k, v) {
          updated['$k'] = v == true;
        });
        updated[tenantId] = paid;
        row = await _client
            .from('utility_bills')
            .update({'tenant_paid_status': updated})
            .eq('id', billId)
            .select()
            .single();
      }

      // Looked up again: the list may have been reloaded during the await.
      final j = _bills.indexWhere((b) => b.id == billId);
      if (j != -1) _bills[j] = UtilityBill.fromSupabase(row);
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// PostgREST's "no such function" (schema cache) and Postgres's own.
  static bool _isMissingFunction(PostgrestException e) =>
      e.code == 'PGRST202' ||
      e.code == '42883' ||
      e.message.contains('Could not find the function');

  Future<bool> deleteBill(String id) async {
    try {
      await _client.from('utility_bills').delete().eq('id', id);
      _bills.removeWhere((b) => b.id == id);
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Splits a whole-shilling total equally, in the order given.
  ///
  /// Each tenant owes floor(total ÷ n); the shillings left over go one apiece
  /// to the first tenants in [tenantIds] — callers pass them in room-number
  /// order — so the shares add up to the bill exactly and never differ by more
  /// than one shilling. The same rule as the web app.
  ///
  /// The old version split to the cent and the screen then showed and saved
  /// each share rounded to whole shillings, so a 100,000 bill between three
  /// tenants was saved as 33,333 × 3 = 99,999 — which the database now refuses.
  static Map<String, double> splitEqually(double total, List<String> tenantIds) {
    if (tenantIds.isEmpty) return {};
    final whole = total.round();
    final n = tenantIds.length;
    final each = whole ~/ n;
    final leftOver = whole - each * n;
    return {
      for (var i = 0; i < n; i++)
        tenantIds[i]: (each + (i < leftOver ? 1 : 0)).toDouble(),
    };
  }
}
