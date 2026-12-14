import 'tenant.dart';

enum RoomStatus { vacant, occupied, maintenance, reserved }

class Room {
  final String id;
  final String houseId;
  final String roomNumber;
  final String? floor;
  final double rentAmount;
  final double depositAmount;
  final RoomStatus status;
  final String? description;
  final Tenant? tenant;
  final DateTime createdAt;
  final DateTime updatedAt;

  Room({
    required this.id,
    required this.houseId,
    required this.roomNumber,
    this.floor,
    required this.rentAmount,
    this.depositAmount = 0.0,
    this.status = RoomStatus.vacant,
    this.description,
    this.tenant,
    DateTime? createdAt,
    DateTime? updatedAt,
  })  : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

  bool get isVacant => status == RoomStatus.vacant;
  bool get isOccupied => status == RoomStatus.occupied;
  bool get isMaintenance => status == RoomStatus.maintenance;

  Room copyWith({
    String? id,
    String? houseId,
    String? roomNumber,
    String? floor,
    double? rentAmount,
    double? depositAmount,
    RoomStatus? status,
    String? description,
    Tenant? tenant,
    DateTime? createdAt,
    DateTime? updatedAt,
  }) {
    return Room(
      id: id ?? this.id,
      houseId: houseId ?? this.houseId,
      roomNumber: roomNumber ?? this.roomNumber,
      floor: floor ?? this.floor,
      rentAmount: rentAmount ?? this.rentAmount,
      depositAmount: depositAmount ?? this.depositAmount,
      status: status ?? this.status,
      description: description ?? this.description,
      tenant: tenant ?? this.tenant,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  Map<String, dynamic> toSupabase() {
    return {
      'id': id,
      'house_id': houseId,
      'room_number': roomNumber,
      if (floor != null) 'floor': floor,
      'rent_amount': rentAmount,
      'deposit_amount': depositAmount,
      'status': status.name,
      if (description != null) 'description': description,
      // UTC with its Z, never a bare local time (read as UTC: 3 hours late).
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
  }

  /// What renaming or repricing a room may change — and not its status.
  ///
  /// Sending [toSupabase] from an edit screen wrote back whatever status the
  /// room had when the screen loaded. Rename a room after a tenant had been
  /// moved into it on the web, and it went back to 'vacant' with somebody
  /// living in it — free to be let a second time. Status belongs to
  /// assign_tenant and vacate_tenant.
  Map<String, dynamic> toEditPatch() {
    return {
      'room_number': roomNumber,
      'floor': floor,
      'rent_amount': rentAmount,
      'deposit_amount': depositAmount,
      'description': description,
    };
  }

  factory Room.fromSupabase(Map<String, dynamic> json, {Tenant? tenant}) {
    final statusStr = json['status'] as String? ?? 'vacant';
    final roomStatus = RoomStatus.values.firstWhere(
      (e) => e.name == statusStr,
      orElse: () => RoomStatus.vacant,
    );

    return Room(
      id: json['id'] as String,
      houseId: json['house_id'] as String,
      roomNumber: json['room_number'] as String? ?? '',
      floor: json['floor'] as String?,
      rentAmount: (json['rent_amount'] as num?)?.toDouble() ?? 0.0,
      depositAmount: (json['deposit_amount'] as num?)?.toDouble() ?? 0.0,
      status: roomStatus,
      description: json['description'] as String?,
      tenant: tenant,
      createdAt: json['created_at'] != null
          ? DateTime.parse(json['created_at']).toLocal()
          : DateTime.now(),
      updatedAt: json['updated_at'] != null
          ? DateTime.parse(json['updated_at']).toLocal()
          : DateTime.now(),
    );
  }
}
