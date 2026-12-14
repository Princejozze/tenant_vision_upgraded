import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/tenant.dart';
import '../models/payment.dart';
import '../utils/app_errors.dart';
import 'paged_query.dart';
import 'supabase_config.dart';

class SupabaseTenantService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<Tenant> _tenants = [];
  bool _isLoading = false;
  String? _errorMessage;
  String? _errorCode;

  List<Tenant> get tenants => _tenants;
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

  /// Tenancies that are running and behind. [Tenant.isOverdue] is false for
  /// anyone who has moved out, whatever they still owe.
  List<Tenant> get overdueTenants => _tenants.where((t) => t.isOverdue).toList();
  double get totalOverdueAmount => overdueTenants.fold(0.0, (sum, t) => sum + t.balanceDue);

  Tenant? byId(String id) {
    for (final t in _tenants) {
      if (t.id == id) return t;
    }
    return null;
  }

  Future<void> fetchTenants() async {
    _isLoading = true;
    _clearError();
    notifyListeners();

    try {
      // Both paged. A landlord past a thousand payments was having the oldest
      // ones silently dropped by PostgREST's row cap — and with them, months
      // of rent from every balance.
      final tenantRows = await fetchAllRows(() => _client
          .from('tenants')
          .select()
          .order('created_at', ascending: false)
          .order('id'));

      final paymentRows = await fetchAllRows(() => _client
          .from('payments')
          .select()
          .order('payment_date', ascending: false)
          .order('id'));

      final byTenant = <String, List<Payment>>{};
      for (final json in paymentRows) {
        final p = Payment.fromSupabase(json);
        (byTenant[p.tenantId] ??= <Payment>[]).add(p);
      }

      _tenants = tenantRows
          .map((json) => Tenant.fromSupabase(json,
              payments: byTenant[json['id']] ?? const <Payment>[]))
          .toList();
    } catch (e) {
      _fail(e);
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
  ///
  /// The first month's rent, when it was handed over at the door, is NOT
  /// recorded here: the caller records it as an ordinary rent payment through
  /// `record_payment`, so it carries a receipt number, appears in the payment
  /// history and counts the same everywhere. New tenancies no longer write
  /// tenants.rent_settled_through; rows that already carry it keep their
  /// credit (see [Tenant.settledMonths]).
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
    required DateTime startDate,
    String? photoPath,
  }) async {
    try {
      // No rent due day and no lease end date. The day the landlord hands over
      // the room is the day rent falls due every month, so the server derives it
      // from p_start_date; and a tenancy runs for as long as it is paid for, so
      // there is no end date until the tenant is actually vacated. Sending
      // either would be sending a value the server overrides.
      final response = await _client.rpc(
        'assign_tenant',
        params: {
          'p_house_id': houseId,
          'p_room_id': roomId,
          'p_first_name': firstName,
          'p_last_name': lastName,
          'p_monthly_rent': monthlyRent,
          'p_start_date': startDate.toIso8601String().split('T').first,
          'p_email': email,
          'p_phone': phone,
          'p_national_id': nationalId,
          'p_emergency_contact': emergencyContact,
        },
      );

      var created = Tenant.fromSupabase(
        Map<String, dynamic>.from(response as Map),
      );

      // assign_tenant has a fixed signature, so the photograph is stamped on
      // afterwards.
      if (photoPath != null && photoPath.isNotEmpty) {
        try {
          final row = await _client
              .from('tenants')
              .update({'photo_url': photoPath})
              .eq('id', created.id)
              .select()
              .maybeSingle();
          if (row != null) {
            created = Tenant.fromSupabase(row);
          }
        } catch (e) {
          // The tenancy exists; the photo is not worth losing it over.
          debugPrint('tenant photo not saved: $e');
        }
      }

      _tenants.insert(0, created);
      _clearError();
      notifyListeners();
      return created;
    } catch (e) {
      _fail(e);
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

      final index = _tenants.indexWhere((t) => t.id == tenantId);
      // The function returns the tenant row alone; their payments come along
      // from the copy already held, or the former tenant's balance and
      // history would read as nothing paid until the next reload.
      final updated = Tenant.fromSupabase(
        Map<String, dynamic>.from(response as Map),
        payments: index == -1 ? const <Payment>[] : _tenants[index].payments,
      );
      if (index != -1) {
        _tenants[index] = updated;
      }
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Saves an edit to a tenant's details.
  ///
  /// Only the fields an edit form owns are sent ([Tenant.toEditPatch]) — never
  /// the status, the room or the end date. Sending the whole cached row let a
  /// screen opened before the tenant moved out write 'active' and the old room
  /// back over the move-out. What is kept afterwards is the row the database
  /// answers with, so the status shown is always the real one.
  ///
  /// Once any rent is recorded the rent itself is locked
  /// ([Tenant.rentLocked]): it is never sent, and an edit that tries to change
  /// it is refused with the reason rather than quietly dropped.
  Future<bool> updateTenant(Tenant tenant) async {
    try {
      // Judged on the copy held here, which carries the payments.
      final held = byId(tenant.id);
      final locked = (held ?? tenant).rentLocked;
      if (locked && held != null && tenant.monthlyRent != held.monthlyRent) {
        throw const AppError(code: 'INVALID', message: Tenant.rentLockedReason);
      }
      final patch = tenant.toEditPatch();
      if (locked) patch.remove('monthly_rent');

      final row = await _client
          .from('tenants')
          .update(patch)
          .eq('id', tenant.id)
          .select()
          .maybeSingle();

      if (row == null) {
        throw const AppError(message: 'That tenant no longer exists.');
      }

      final index = _tenants.indexWhere((t) => t.id == tenant.id);
      final saved = Tenant.fromSupabase(
        row,
        payments: index == -1 ? tenant.payments : _tenants[index].payments,
      );
      if (index != -1) _tenants[index] = saved;
      _clearError();
      notifyListeners();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }
}
