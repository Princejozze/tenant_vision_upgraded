import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/tenant.dart';
import '../models/payment.dart';
import 'supabase_auth_service.dart';
import 'supabase_config.dart';

class SupabaseTenantService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<Tenant> _tenants = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<Tenant> get tenants => _tenants;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  List<Tenant> get overdueTenants => _tenants.where((t) => t.isOverdue).toList();
  double get totalOverdueAmount => overdueTenants.fold(0.0, (sum, t) => sum + t.balanceDue);

  Future<void> fetchTenants() async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      final tenantsResponse = await _client
          .from('tenants')
          .select()
          .order('created_at', ascending: false);

      final paymentsResponse = await _client
          .from('payments')
          .select()
          .order('payment_date', ascending: false);

      final allPayments = (paymentsResponse as List)
          .map((json) => Payment.fromSupabase(json as Map<String, dynamic>))
          .toList();

      _tenants = (tenantsResponse as List).map((json) {
        final tenantId = json['id'] as String;
        final tenantPayments = allPayments.where((p) => p.tenantId == tenantId).toList();
        return Tenant.fromSupabase(json as Map<String, dynamic>, payments: tenantPayments);
      }).toList();
    } catch (e) {
      _errorMessage = e.toString();
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Assigns a tenant to a vacant room.
  ///
  /// Goes through the `assign_tenant` database function rather than doing the
  /// insert and the room update as two separate calls. Those two writes have to
  /// agree: a failure between them leaves a tenant holding a room that still
  /// reads "vacant", which then shows up as available and can be let twice.
  /// The function also refuses a room that is already occupied.
  Future<Tenant?> assignTenant({
    required String houseId,
    required String roomId,
    required String firstName,
    required String lastName,
    String? email,
    String? phone,
    String? nationalId,
    String? emergencyContact,
    required double monthlyRent,
    int rentDueDay = 1,
    required DateTime startDate,
    DateTime? leaseEndDate,
  }) async {
    try {
      final response = await _client.rpc(
        'assign_tenant',
        params: {
          'p_house_id': houseId,
          'p_room_id': roomId,
          'p_first_name': firstName,
          'p_last_name': lastName,
          'p_monthly_rent': monthlyRent,
          'p_start_date': startDate.toIso8601String().split('T').first,
          'p_rent_due_day': rentDueDay,
          'p_email': email,
          'p_phone': phone,
          'p_national_id': nationalId,
          'p_emergency_contact': emergencyContact,
          'p_lease_end_date':
              leaseEndDate?.toIso8601String().split('T').first,
        },
      );

      final created = Tenant.fromSupabase(
        Map<String, dynamic>.from(response as Map),
      );
      _tenants.insert(0, created);
      _errorMessage = null;
      notifyListeners();
      return created;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return null;
    }
  }

  /// Ends a tenancy and frees the room, in one atomic call.
  ///
  /// [roomId] and [houseId] are no longer needed — the database reads them from
  /// the tenant row — but they are kept so existing callers still compile.
  Future<bool> vacateTenant({
    required String tenantId,
    String? roomId,
    String? houseId,
  }) async {
    try {
      final response = await _client.rpc(
        'vacate_tenant',
        params: {'p_tenant_id': tenantId},
      );

      final updated = Tenant.fromSupabase(
        Map<String, dynamic>.from(response as Map),
      );
      final index = _tenants.indexWhere((t) => t.id == tenantId);
      if (index != -1) {
        _tenants[index] = updated;
      }
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> updateTenant(Tenant tenant) async {
    try {
      await _client
          .from('tenants')
          .update(tenant.toSupabase())
          .eq('id', tenant.id);

      final index = _tenants.indexWhere((t) => t.id == tenant.id);
      if (index != -1) {
        _tenants[index] = tenant;
        notifyListeners();
      }
      return true;
    } catch (e) {
      _errorMessage = e.toString();
      notifyListeners();
      return false;
    }
  }
}
