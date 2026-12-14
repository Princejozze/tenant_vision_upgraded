/// Utility billing, ported from the legacy `lib/src/models/utility.dart`.
///
/// The Supabase project had an orphaned `utilities` table with no model and no
/// code touching it. The real feature lives in `utility_types` and
/// `utility_bills` (migration 0003), whose shapes these mirror.
enum UtilityBillingType { equalSplit, fixedPerTenant, customPerTenant, optInOnly }

extension UtilityBillingTypeLabel on UtilityBillingType {
  String get label => switch (this) {
        UtilityBillingType.equalSplit => 'Split equally between tenants',
        UtilityBillingType.fixedPerTenant => 'Fixed amount per tenant',
        UtilityBillingType.customPerTenant => 'I set each tenant’s share',
        UtilityBillingType.optInOnly => 'Only tenants who opt in',
      };

  static UtilityBillingType parse(String? value) =>
      UtilityBillingType.values.firstWhere(
        (e) => e.name == value,
        orElse: () => UtilityBillingType.equalSplit,
      );
}

class UtilityType {
  final String id;
  final String houseId;
  final String name;
  final String? icon;
  final UtilityBillingType billingType;
  final double? defaultAmount;
  final bool isActive;

  UtilityType({
    required this.id,
    required this.houseId,
    required this.name,
    this.icon,
    this.billingType = UtilityBillingType.equalSplit,
    this.defaultAmount,
    this.isActive = true,
  });

  Map<String, dynamic> toSupabase() => {
        'house_id': houseId,
        'name': name,
        if (icon != null) 'icon': icon,
        'billing_type': billingType.name,
        'default_amount': defaultAmount,
        'is_active': isActive,
      };

  factory UtilityType.fromSupabase(Map<String, dynamic> json) => UtilityType(
        id: json['id'] as String,
        houseId: json['house_id'] as String,
        name: json['name'] as String? ?? '',
        icon: json['icon'] as String?,
        billingType: UtilityBillingTypeLabel.parse(json['billing_type'] as String?),
        defaultAmount: (json['default_amount'] as num?)?.toDouble(),
        isActive: json['is_active'] as bool? ?? true,
      );

  UtilityType copyWith({
    String? name,
    String? icon,
    UtilityBillingType? billingType,
    double? defaultAmount,
    bool? isActive,
  }) =>
      UtilityType(
        id: id,
        houseId: houseId,
        name: name ?? this.name,
        icon: icon ?? this.icon,
        billingType: billingType ?? this.billingType,
        defaultAmount: defaultAmount ?? this.defaultAmount,
        isActive: isActive ?? this.isActive,
      );
}

class UtilityBill {
  final String id;
  final String houseId;
  final String? utilityTypeId;
  final String utilityTypeName;
  final DateTime month;
  final double totalAmount;

  /// Keyed by tenant id. jsonb columns in Postgres.
  final Map<String, double> tenantAmounts;
  final Map<String, bool> tenantPaidStatus;

  final String? notes;
  final DateTime createdAt;

  UtilityBill({
    required this.id,
    required this.houseId,
    this.utilityTypeId,
    required this.utilityTypeName,
    required this.month,
    required this.totalAmount,
    this.tenantAmounts = const {},
    this.tenantPaidStatus = const {},
    this.notes,
    DateTime? createdAt,
  }) : createdAt = createdAt ?? DateTime.now();

  double get totalPaid => tenantAmounts.entries
      .where((e) => tenantPaidStatus[e.key] == true)
      .fold(0.0, (sum, e) => sum + e.value);

  double get totalOutstanding => tenantAmounts.entries
      .where((e) => tenantPaidStatus[e.key] != true)
      .fold(0.0, (sum, e) => sum + e.value);

  int get paidCount =>
      tenantAmounts.keys.where((id) => tenantPaidStatus[id] == true).length;

  int get tenantCount => tenantAmounts.length;

  /// 'settled' | 'partial' | 'pending' — the same three states the web app shows.
  String get status {
    if (tenantAmounts.isEmpty) return 'pending';
    if (paidCount == tenantAmounts.length) return 'settled';
    return paidCount > 0 ? 'partial' : 'pending';
  }

  /// A bill belongs to a month, not a day: always the 1st, which is what the
  /// database stores and what one-bill-per-utility-per-month is checked on.
  static String monthKey(DateTime d) {
    final m = d.month.toString().padLeft(2, '0');
    return '${d.year}-$m-01';
  }

  /// Whole shillings go over the wire as whole numbers.
  static num _wire(double v) => v == v.roundToDouble() ? v.round() : v;

  Map<String, dynamic> toSupabase() => {
        'house_id': houseId,
        if (utilityTypeId != null) 'utility_type_id': utilityTypeId,
        'utility_type_name': utilityTypeName,
        'month': monthKey(month),
        'total_amount': _wire(totalAmount),
        'tenant_amounts': tenantAmounts.map((k, v) => MapEntry(k, _wire(v))),
        'tenant_paid_status': tenantPaidStatus,
        if (notes != null) 'notes': notes,
      };

  factory UtilityBill.fromSupabase(Map<String, dynamic> json) {
    final amounts = <String, double>{};
    (json['tenant_amounts'] as Map?)?.forEach((k, v) {
      amounts['$k'] = (v as num?)?.toDouble() ?? 0.0;
    });
    final paid = <String, bool>{};
    (json['tenant_paid_status'] as Map?)?.forEach((k, v) {
      paid['$k'] = v == true;
    });

    return UtilityBill(
      id: json['id'] as String,
      houseId: json['house_id'] as String,
      utilityTypeId: json['utility_type_id'] as String?,
      utilityTypeName: json['utility_type_name'] as String? ?? '',
      month: DateTime.tryParse('${json['month']}') ?? DateTime.now(),
      totalAmount: (json['total_amount'] as num?)?.toDouble() ?? 0.0,
      tenantAmounts: amounts,
      tenantPaidStatus: paid,
      notes: json['notes'] as String?,
      createdAt: DateTime.tryParse('${json['created_at']}')?.toLocal(),
    );
  }
}
