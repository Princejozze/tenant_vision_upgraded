import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../models/utility.dart';
import 'supabase_auth_service.dart';
import 'supabase_config.dart';

/// Utility types and split bills.
///
/// Ported from the legacy `utility_service.dart`, which stored bills as nested
/// Firestore documents. Here they are real tables, so the web app reads exactly
/// the same rows.
class SupabaseUtilityService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<UtilityType> _types = [];
  List<UtilityBill> _bills = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<UtilityType> get types => _types;
  List<UtilityBill> get bills => _bills;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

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
      final typeRows = await _client.from('utility_types').select().order('name');
      final billRows = await _client
          .from('utility_bills')
          .select()
          .order('month', ascending: false);

      _types = (typeRows as List)
          .map((j) => UtilityType.fromSupabase(j as Map<String, dynamic>))
          .toList();
      _bills = (billRows as List)
          .map((j) => UtilityBill.fromSupabase(j as Map<String, dynamic>))
          .toList();
      _errorMessage = null;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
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
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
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
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteType(String id) async {
    try {
      await _client.from('utility_types').delete().eq('id', id);
      _types.removeWhere((t) => t.id == id);
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  // --- bills -----------------------------------------------------------------

  Future<bool> addBill(UtilityBill bill) async {
    try {
      final row = await _client
          .from('utility_bills')
          .insert(bill.toSupabase())
          .select()
          .single();
      _bills.insert(0, UtilityBill.fromSupabase(row));
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> setTenantPaid(
    String billId,
    String tenantId,
    bool paid,
  ) async {
    final i = _bills.indexWhere((b) => b.id == billId);
    if (i == -1) return false;

    final updated = Map<String, bool>.from(_bills[i].tenantPaidStatus)
      ..[tenantId] = paid;

    try {
      final row = await _client
          .from('utility_bills')
          .update({'tenant_paid_status': updated})
          .eq('id', billId)
          .select()
          .single();
      _bills[i] = UtilityBill.fromSupabase(row);
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteBill(String id) async {
    try {
      await _client.from('utility_bills').delete().eq('id', id);
      _bills.removeWhere((b) => b.id == id);
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  /// Splits a total evenly, putting any rounding remainder on the first tenant
  /// so the shares add up to the bill exactly. Without that the split silently
  /// loses or invents shillings. Mirrors `splitEqually()` in `tv-data.js`.
  static Map<String, double> splitEqually(double total, List<String> tenantIds) {
    if (tenantIds.isEmpty) return {};
    final each = (total / tenantIds.length * 100).round() / 100;
    final out = {for (final id in tenantIds) id: each};

    final sum = each * tenantIds.length;
    if (sum != total) {
      out[tenantIds.first] =
          ((out[tenantIds.first]! + (total - sum)) * 100).round() / 100;
    }
    return out;
  }
}
