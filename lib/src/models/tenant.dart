import 'payment.dart';

enum TenantStatus { active, overdue, gracePeriod, vacated, evicted }

class Tenant {
  final String id;
  final String? userId;
  final String houseId;
  final String? roomId;
  final String firstName;
  final String lastName;
  final String? email;
  final String? phone;
  final String? nationalId;
  final String? emergencyContact;
  final double monthlyRent;
  final int rentDueDay;
  final DateTime startDate;
  final DateTime? leaseEndDate;
  final TenantStatus status;
  final List<Payment> payments;
  final DateTime createdAt;
  final DateTime updatedAt;

  Tenant({
    required this.id,
    this.userId,
    required this.houseId,
    this.roomId,
    required this.firstName,
    required this.lastName,
    this.email,
    this.phone,
    this.nationalId,
    this.emergencyContact,
    required this.monthlyRent,
    this.rentDueDay = 1,
    required this.startDate,
    this.leaseEndDate,
    this.status = TenantStatus.active,
    this.payments = const [],
    DateTime? createdAt,
    DateTime? updatedAt,
  })  : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

  String get fullName => '$firstName $lastName'.trim();

  // Total paid across all payments
  double get totalPaid => payments
      .where((p) => p.status == PaymentStatus.completed)
      .fold(0.0, (sum, p) => sum + p.amount);

  // Months covered by payments
  int get monthsPaidCount => monthlyRent > 0 ? (totalPaid / monthlyRent).floor() : 0;

  // Expected rent based on billing SOP (Deterministic calculation)
  double get expectedRent {
    final now = DateTime.now();
    if (now.isBefore(startDate)) return 0.0;

    int monthsElapsed = (now.year - startDate.year) * 12 + (now.month - startDate.month);
    if (now.day >= rentDueDay) {
      monthsElapsed += 1;
    }
    return monthlyRent * (monthsElapsed < 0 ? 0 : monthsElapsed);
  }

  // Balance due (expected - total paid)
  double get balanceDue => (expectedRent - totalPaid).clamp(0.0, double.infinity);

  // Overdue status check
  bool get isOverdue => balanceDue > 0;

  // Next rent due date
  DateTime get nextDueDate {
    final coverageUntil = DateTime(
      startDate.year,
      startDate.month + monthsPaidCount,
      rentDueDay,
    );
    return coverageUntil;
  }

  // Human-readable payment status badge
  String get paymentStatusBadge {
    if (totalPaid == 0) return 'Payment Pending';
    if (isOverdue) {
      final months = monthlyRent > 0 ? (balanceDue / monthlyRent).ceil() : 1;
      return 'Overdue (${months > 1 ? '$months mos' : '1 mo'})';
    }
    return 'Up to date';
  }

  Tenant copyWith({
    String? id,
    String? userId,
    String? houseId,
    String? roomId,
    String? firstName,
    String? lastName,
    String? email,
    String? phone,
    String? nationalId,
    String? emergencyContact,
    double? monthlyRent,
    int? rentDueDay,
    DateTime? startDate,
    DateTime? leaseEndDate,
    TenantStatus? status,
    List<Payment>? payments,
    DateTime? createdAt,
    DateTime? updatedAt,
  }) {
    return Tenant(
      id: id ?? this.id,
      userId: userId ?? this.userId,
      houseId: houseId ?? this.houseId,
      roomId: roomId ?? this.roomId,
      firstName: firstName ?? this.firstName,
      lastName: lastName ?? this.lastName,
      email: email ?? this.email,
      phone: phone ?? this.phone,
      nationalId: nationalId ?? this.nationalId,
      emergencyContact: emergencyContact ?? this.emergencyContact,
      monthlyRent: monthlyRent ?? this.monthlyRent,
      rentDueDay: rentDueDay ?? this.rentDueDay,
      startDate: startDate ?? this.startDate,
      leaseEndDate: leaseEndDate ?? this.leaseEndDate,
      status: status ?? this.status,
      payments: payments ?? this.payments,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  Map<String, dynamic> toSupabase() {
    return {
      'id': id,
      if (userId != null) 'user_id': userId,
      'house_id': houseId,
      if (roomId != null) 'room_id': roomId,
      'first_name': firstName,
      'last_name': lastName,
      if (email != null) 'email': email,
      if (phone != null) 'phone': phone,
      if (nationalId != null) 'national_id': nationalId,
      if (emergencyContact != null) 'emergency_contact': emergencyContact,
      'monthly_rent': monthlyRent,
      'rent_due_day': rentDueDay,
      'start_date': startDate.toIso8601String().split('T').first,
      if (leaseEndDate != null) 'lease_end_date': leaseEndDate!.toIso8601String().split('T').first,
      'status': status == TenantStatus.gracePeriod ? 'grace_period' : status.name,
      'updated_at': DateTime.now().toIso8601String(),
    };
  }

  factory Tenant.fromSupabase(Map<String, dynamic> json, {List<Payment> payments = const []}) {
    final statusStr = json['status'] as String? ?? 'active';
    final tenantStatus = statusStr == 'grace_period'
        ? TenantStatus.gracePeriod
        : TenantStatus.values.firstWhere(
            (e) => e.name == statusStr,
            orElse: () => TenantStatus.active,
          );

    return Tenant(
      id: json['id'] as String,
      userId: json['user_id'] as String?,
      houseId: json['house_id'] as String,
      roomId: json['room_id'] as String?,
      firstName: json['first_name'] as String? ?? '',
      lastName: json['last_name'] as String? ?? '',
      email: json['email'] as String?,
      phone: json['phone'] as String?,
      nationalId: json['national_id'] as String?,
      emergencyContact: json['emergency_contact'] as String?,
      monthlyRent: (json['monthly_rent'] as num?)?.toDouble() ?? 0.0,
      rentDueDay: json['rent_due_day'] as int? ?? 1,
      startDate: json['start_date'] != null ? DateTime.parse(json['start_date']) : DateTime.now(),
      leaseEndDate: json['lease_end_date'] != null ? DateTime.parse(json['lease_end_date']) : null,
      status: tenantStatus,
      payments: payments,
      createdAt: json['created_at'] != null ? DateTime.parse(json['created_at']) : DateTime.now(),
      updatedAt: json['updated_at'] != null ? DateTime.parse(json['updated_at']) : DateTime.now(),
    );
  }
}
