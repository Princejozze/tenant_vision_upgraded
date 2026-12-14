enum PaymentType { rent, deposit, utility, penalty, other }

enum PaymentMethod { cash, mpesa, tigopesa, airtelmoney, bankTransfer, pesapal, stripe }

enum PaymentStatus { initiated, pending, completed, failed, cancelled }

/// How a PaymentMethod is spelled in the database.
///
/// Dart's `.name` gives `bankTransfer`, but the schema CHECK constraint (and
/// the web app, and the old Firestore data) all use `bank_transfer`. Sending
/// `.name` straight through meant every bank-transfer payment was rejected by
/// the database. Every other value matches its Dart name exactly.
extension PaymentMethodWire on PaymentMethod {
  String get wireName =>
      this == PaymentMethod.bankTransfer ? 'bank_transfer' : name;

  static PaymentMethod parse(String? value) {
    if (value == 'bank_transfer') return PaymentMethod.bankTransfer;
    return PaymentMethod.values.firstWhere(
      (e) => e.name == value,
      orElse: () => PaymentMethod.cash,
    );
  }
}

class Payment {
  final String id;
  final String tenantId;
  final String? houseId;
  final String? roomId;
  final double amount;
  final String currency;
  final PaymentType paymentType;
  final PaymentMethod paymentMethod;
  final PaymentStatus status;
  final String? reference;
  final String? orderTrackingId;
  final DateTime paymentDate;
  final String? receiptNumber;
  final String? receiptUrl;
  final String? notes;
  final DateTime createdAt;

  Payment({
    required this.id,
    required this.tenantId,
    this.houseId,
    this.roomId,
    required this.amount,
    this.currency = 'TZS',
    this.paymentType = PaymentType.rent,
    this.paymentMethod = PaymentMethod.cash,
    this.status = PaymentStatus.completed,
    this.reference,
    this.orderTrackingId,
    DateTime? paymentDate,
    this.receiptNumber,
    this.receiptUrl,
    this.notes,
    DateTime? createdAt,
  })  : paymentDate = paymentDate ?? DateTime.now(),
        createdAt = createdAt ?? DateTime.now();

  Map<String, dynamic> toSupabase() {
    return {
      'id': id,
      'tenant_id': tenantId,
      if (houseId != null) 'house_id': houseId,
      if (roomId != null) 'room_id': roomId,
      'amount': amount,
      'currency': currency,
      'payment_type': paymentType.name,
      'payment_method': paymentMethod.wireName,
      'status': status.name,
      if (reference != null) 'reference': reference,
      if (orderTrackingId != null) 'order_tracking_id': orderTrackingId,
      // UTC, with its Z. A local DateTime serialises with no offset at all,
      // and Postgres reads that as UTC — three hours late in Dar es Salaam.
      'payment_date': paymentDate.toUtc().toIso8601String(),
      if (receiptNumber != null) 'receipt_number': receiptNumber,
      if (receiptUrl != null) 'receipt_url': receiptUrl,
      if (notes != null) 'notes': notes,
    };
  }

  factory Payment.fromSupabase(Map<String, dynamic> json) {
    final typeStr = json['payment_type'] as String? ?? 'rent';
    final methodStr = json['payment_method'] as String? ?? 'cash';
    final statusStr = json['status'] as String? ?? 'completed';

    return Payment(
      id: json['id'] as String,
      tenantId: json['tenant_id'] as String,
      houseId: json['house_id'] as String?,
      roomId: json['room_id'] as String?,
      amount: (json['amount'] as num?)?.toDouble() ?? 0.0,
      currency: json['currency'] as String? ?? 'TZS',
      paymentType: PaymentType.values.firstWhere(
        (e) => e.name == typeStr,
        orElse: () => PaymentType.rent,
      ),
      paymentMethod: PaymentMethodWire.parse(methodStr),
      status: PaymentStatus.values.firstWhere(
        (e) => e.name == statusStr,
        orElse: () => PaymentStatus.completed,
      ),
      reference: json['reference'] as String?,
      orderTrackingId: json['order_tracking_id'] as String?,
      // Postgres sends timestamptz in UTC. Shown as parsed, a receipt for a
      // payment taken at 15:00 in Dar es Salaam read 12:00 — every date on
      // screen and on paper goes through local time instead.
      paymentDate: json['payment_date'] != null
          ? DateTime.parse(json['payment_date']).toLocal()
          : DateTime.now(),
      receiptNumber: json['receipt_number'] as String?,
      receiptUrl: json['receipt_url'] as String?,
      notes: json['notes'] as String?,
      createdAt: json['created_at'] != null
          ? DateTime.parse(json['created_at']).toLocal()
          : DateTime.now(),
    );
  }
}
