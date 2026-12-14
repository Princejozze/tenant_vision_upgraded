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
  /// Derived from [startDate] by the database, never entered. 0 means "not yet
  /// read from the server" -- use [effectiveRentDueDay], which falls back to the
  /// start date, rather than this field directly.
  final int rentDueDay;

  /// Storage path of the tenant's photograph, in the private tenant-photos
  /// bucket. Not a URL — see ImageService.
  final String? photoUrl;

  /// Rent handed over at move-in, as older versions of this app recorded it
  /// (tenants.rent_settled_through, migration 0018): settled up to and
  /// including this date without a payment row.
  ///
  /// New move-ins no longer write it — "first month already paid" now records
  /// a real rent payment, with a receipt number — but tenancies that carry it
  /// keep their credit, counted exactly as the web counts it. See
  /// [settledMonths].
  final DateTime? rentSettledThrough;
  final DateTime startDate;

  /// Null while the tenancy is running. vacate_tenant stamps it with the
  /// move-out date, and rent stops accruing the day before — see
  /// [accruesUntil].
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
    this.rentDueDay = 0,
    this.photoUrl,
    this.rentSettledThrough,
    required this.startDate,
    this.leaseEndDate,
    this.status = TenantStatus.active,
    this.payments = const [],
    DateTime? createdAt,
    DateTime? updatedAt,
  })  : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

  String get fullName => '$firstName $lastName'.trim();

  /// Living there now. Only an active tenancy accrues rent to today, counts
  /// as overdue, or is chased — the same test (`status === 'active'`) the web
  /// app uses everywhere.
  bool get isActive => status == TenantStatus.active;

  /// Day 0 of the next month is the last day of this one.
  static int _daysInMonth(int year, int month) => DateTime(year, month + 1, 0).day;

  /// The day of the month rent falls due. It is not a setting the landlord
  /// fills in — it is the day they handed over the room. The database derives
  /// it from [startDate] (migration 0011); falling back to the start date here
  /// keeps an un-migrated row consistent instead of silently billing on the 1st.
  int get effectiveRentDueDay => rentDueDay > 0 ? rentDueDay : startDate.day;

  /// A tenancy that began on the 31st has no due day in February, so rent falls
  /// due on the last day of that month instead. Every comparison against the due
  /// day, and every due date built, goes through this rather than the raw value.
  int dueDayIn(int year, int month) =>
      effectiveRentDueDay.clamp(1, _daysInMonth(year, month));

  // ---------------------------------------------------------------------------
  // The derived figures. Each one is a port of the function of the same name
  // in landing/assets/tv-data.js (dueDatesBy, accrualEnd, expectedRent,
  // totalPaid, settledMonths, settledCredit, monthsPaidCount, balanceDue,
  // paymentStatusBadge, daysLate), so a tenant shows the same balance on the
  // phone and on the web. Change them together.
  // ---------------------------------------------------------------------------

  /// Money is held to the cent, so float noise never shows as a shilling.
  static double _cents(double n) => (n * 100).round() / 100;

  /// How many of this tenancy's due dates fall on or before [on]: one in the
  /// starting month, then one in every month after it, on the clamped due day.
  int dueDatesBy(DateTime on) {
    var months = (on.year - startDate.year) * 12 + (on.month - startDate.month);
    if (on.day >= dueDayIn(on.year, on.month)) months += 1;
    return months < 0 ? 0 : months;
  }

  /// Completed payments of the types [which] accepts, to the cent.
  double _received(bool Function(PaymentType type) which) => _cents(payments
      .where((p) => p.status == PaymentStatus.completed && which(p.paymentType))
      .fold(0.0, (sum, p) => sum + p.amount));

  /// Rent received: completed payments of type rent, and nothing else (a
  /// payment with no type is rent — Payment.fromSupabase reads it so).
  ///
  /// This used to add up every completed payment. A deposit is money held
  /// against damage and a utility payment settles a utility bill; neither buys
  /// a month in the room, but both were counted as if they did — a tenant who
  /// paid a deposit read as a month ahead.
  double get totalPaid => _received((t) => t == PaymentType.rent);

  /// Deposits received. Shown beside the rent, never mixed into it.
  double get depositPaid => _received((t) => t == PaymentType.deposit);

  /// Everything else received: utilities, penalties, other.
  double get otherPaid =>
      _received((t) => t != PaymentType.rent && t != PaymentType.deposit);

  /// Whole months of rent handed over at move-in, before the app knew about
  /// the tenancy ([rentSettledThrough]).
  ///
  /// "Settled through" is the day before a due date, so the months it covers
  /// are the due dates up to the day after it, less the one that day opens.
  /// Counted from the due dates rather than from calendar days — the old
  /// arithmetic here credited two months for one whenever the tenancy started
  /// after the 1st, and a start on the 29th–31st had its date pushed into the
  /// month after next (31 Jan gave 2 Mar).
  int get settledMonths {
    final through = rentSettledThrough;
    if (through == null) return 0;
    final dayAfter = DateTime(through.year, through.month, through.day + 1);
    if (dayAfter.isBefore(startDate)) return 0;
    final n = dueDatesBy(dayAfter) - 1;
    return n < 0 ? 0 : n;
  }

  /// Rent treated as already paid at move-in.
  double get settledCredit => _cents(monthlyRent * settledMonths);

  /// The only place money becomes time: what the tenant has paid in rent (plus
  /// anything settled at move-in), divided by the agreed monthly rent, is how
  /// many months of tenancy they have bought. A part-month remainder buys
  /// nothing — it stays in the balance until it reaches a full month's rent.
  /// (The epsilon stops 99,999.99 / 33,333.33 flooring to 2.)
  int get monthsPaidCount => monthlyRent > 0
      ? (_cents(totalPaid + settledCredit) / monthlyRent + 1e-9).floor()
      : 0;

  /// The last day rent accrues on.
  ///
  /// Today, for a tenancy that is running. One that has ended stops the day
  /// BEFORE its move-out date: the day the keys are handed back does not open
  /// another month, so someone who leaves on the date their paid time runs out
  /// leaves owing nothing more — and nobody goes on owing April, May and June
  /// for a room they gave back in March. An ended tenancy with no move-out
  /// date on record is treated as running. Never later than today.
  DateTime get accruesUntil {
    final now = DateTime.now();
    if (isActive) return now;
    final left = leaseEndDate;
    if (left == null) return now;
    final lastDay = DateTime(left.year, left.month, left.day - 1);
    return lastDay.isBefore(now) ? lastDay : now;
  }

  /// Rent billed from the start date to [accruesUntil].
  double get expectedRent {
    final on = accruesUntil;
    if (on.isBefore(startDate)) return 0.0;
    return monthlyRent * dueDatesBy(on);
  }

  /// What is owed: rent accrued, less rent received and rent settled at
  /// move-in. Never negative — paying ahead is not a debt.
  double get balanceDue {
    final due = _cents(expectedRent - totalPaid - settledCredit);
    return due > 0 ? due : 0.0;
  }

  /// Behind on a tenancy that is still running. A former tenant who left
  /// owing money has a [balanceDue], but is not "overdue" and is not chased.
  bool get isOverdue => isActive && balanceDue > 0;

  /// The date the rent is settled up to, which is also the date the next rent
  /// falls due — the same moment seen from either side. It moves forward one
  /// month for every month's rent recorded, and replaces the fixed lease-end
  /// date the form used to ask for. Never stored; always recomputed.
  DateTime get nextDueDate {
    // Normalise first: the month may overflow past December, and the due day
    // must be clamped against the month it lands in, not the month it left.
    final landing = DateTime(startDate.year, startDate.month + monthsPaidCount, 1);
    return DateTime(
      landing.year,
      landing.month,
      dueDayIn(landing.year, landing.month),
    );
  }

  /// [nextDueDate] under the name the UI reads it by.
  DateTime get paidThroughDate => nextDueDate;

  /// The room this tenancy is in — or, once it has ended, the room it was in.
  ///
  /// vacate_tenant clears room_id so the room can be let again, which left a
  /// former tenant with no room at all on their card and their receipts. The
  /// room on their most recent payment is where they were; the web app falls
  /// back the same way.
  String? get lastRoomId {
    if (roomId != null) return roomId;
    Payment? latest;
    for (final p in payments) {
      if (p.roomId == null) continue;
      if (latest == null || p.paymentDate.isAfter(latest.paymentDate)) latest = p;
    }
    return latest?.roomId;
  }

  /// How late the outstanding balance is, in days, counted to [accruesUntil].
  /// 0 when nothing is owed.
  int get daysLate {
    if (balanceDue <= 0) return 0;
    final days = (accruesUntil.difference(nextDueDate).inMilliseconds /
            Duration.millisecondsPerDay)
        .floor();
    return days < 0 ? 0 : days;
  }

  // Human-readable payment status badge
  String get paymentStatusBadge {
    // A tenancy that has ended says so, whatever it still owes. The balance
    // is shown beside it; "Overdue" would invite chasing someone who left.
    if (status == TenantStatus.vacated) return 'Vacated';
    if (status == TenantStatus.evicted) return 'Evicted';
    // The balance is checked before "Payment Pending".
    //
    // This used to return "Payment Pending" for anyone with no payment rows,
    // before it ever looked at the balance — so a tenant three months in
    // arrears was labelled "pending" rather than overdue, and the colour beside
    // it said danger while the words said nothing was wrong.
    final due = balanceDue;
    if (due > 0) {
      final months = monthlyRent > 0 ? (due / monthlyRent).ceil() : 1;
      return 'Overdue (${months > 1 ? '$months mos' : '1 mo'})';
    }
    // Rent settled at move-in is paid, even though no payment row exists.
    if (totalPaid == 0 && rentSettledThrough == null) return 'Payment Pending';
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
    String? photoUrl,
    DateTime? rentSettledThrough,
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
      photoUrl: photoUrl ?? this.photoUrl,
      rentSettledThrough: rentSettledThrough ?? this.rentSettledThrough,
      rentDueDay: rentDueDay ?? this.rentDueDay,
      startDate: startDate ?? this.startDate,
      leaseEndDate: leaseEndDate ?? this.leaseEndDate,
      status: status ?? this.status,
      payments: payments ?? this.payments,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  static String? _blankToNull(String? s) =>
      (s == null || s.trim().isEmpty) ? null : s.trim();

  /// Has any rent been recorded against this tenancy? Then its rent is fixed.
  ///
  /// Rent is not stored per month: every month of the tenancy is billed at
  /// today's monthly_rent, so changing it after payments exist would re-price
  /// months already paid for, and a tenant who is up to date would suddenly
  /// read as months behind. hasRentPayments() on the web.
  bool get rentLocked => payments.any((p) =>
      p.status == PaymentStatus.completed && p.paymentType == PaymentType.rent);

  /// Why [rentLocked] rent cannot be edited — the web's wording.
  static const rentLockedReason =
      'Rent can\'t be changed after payments are recorded, because it would '
      're-price past months. To change it, vacate and re-assign the tenant at '
      'the new rent.';

  /// The fields an edit form owns — and only those. The same set the web's
  /// Edit tenant form sends.
  ///
  /// This used to be the whole cached row, status and room included, so a save
  /// from a screen loaded before the tenant moved out wrote 'active' and the
  /// old room straight back and brought an ended tenancy back to life. Status,
  /// room and end date belong to assign_tenant and vacate_tenant; rent_due_day
  /// is derived from start_date by a trigger (0011); updated_at by another.
  ///
  /// Empty contact fields are sent as null, so an edit can clear one. A
  /// [rentLocked] rent is not sent at all, so nothing can re-price the
  /// tenancy by accident.
  Map<String, dynamic> toEditPatch() {
    return {
      'first_name': firstName.trim(),
      'last_name': lastName.trim(),
      'email': _blankToNull(email),
      'phone': _blankToNull(phone),
      'national_id': _blankToNull(nationalId),
      'emergency_contact': _blankToNull(emergencyContact),
      if (!rentLocked) 'monthly_rent': monthlyRent,
      'start_date': startDate.toIso8601String().split('T').first,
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
      rentDueDay: json['rent_due_day'] as int? ?? 0,
      photoUrl: json['photo_url'] as String?,
      // Plain dates ('2026-03-01') parse as local midnight, which is what they
      // mean. Timestamps arrive in UTC and are shown in local time.
      rentSettledThrough: json['rent_settled_through'] == null
          ? null
          : DateTime.tryParse('${json['rent_settled_through']}'),
      startDate: json['start_date'] != null ? DateTime.parse(json['start_date']) : DateTime.now(),
      leaseEndDate: json['lease_end_date'] != null ? DateTime.parse(json['lease_end_date']) : null,
      status: tenantStatus,
      payments: payments,
      createdAt: json['created_at'] != null
          ? DateTime.parse(json['created_at']).toLocal()
          : DateTime.now(),
      updatedAt: json['updated_at'] != null
          ? DateTime.parse(json['updated_at']).toLocal()
          : DateTime.now(),
    );
  }
}
