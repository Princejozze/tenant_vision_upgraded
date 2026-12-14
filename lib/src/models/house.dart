import 'room.dart';

/// How a property was provisioned. Any rentable space inside it is a Room,
/// whatever it is physically. See architecture/sop_house_room_management.md,
/// section 3 (Property Types & Capacity Provisioning).
enum PropertyType {
  /// Multi-floor block: each floor holds its own count of rentable units.
  storey,

  /// One ground-level house containing several rentable rooms.
  single,

  /// The entire house is let to one tenant, so it is exactly one Room.
  wholeHouse,
}

extension PropertyTypeX on PropertyType {
  String get wire => this == PropertyType.wholeHouse ? 'whole_house' : name;

  String get label {
    switch (this) {
      case PropertyType.storey:
        return 'Storey building';
      case PropertyType.single:
        return 'Single house';
      case PropertyType.wholeHouse:
        return 'Whole house';
    }
  }

  static PropertyType fromWire(String? value) {
    switch (value) {
      case 'storey':
        return PropertyType.storey;
      case 'whole_house':
        return PropertyType.wholeHouse;
      default:
        return PropertyType.single;
    }
  }
}

class House {
  final String id;
  final String? landlordId;
  final String name;
  final String location;
  final String address;
  final String? description;
  final String? imageUrl;
  final PropertyType propertyType;
  final int floorCount;
  final int totalRooms;
  final int occupiedRooms;
  final bool hasUtilities;
  final List<Room> rooms;

  /// When the landlord archived it, or null while it is on their list.
  ///
  /// An archived property is kept for its history — its name on old receipts,
  /// the tenants who lived there — but it is out of every count, every form
  /// and every plan limit, and cannot take a new tenant.
  final DateTime? archivedAt;
  final DateTime createdAt;
  final DateTime updatedAt;

  House({
    required this.id,
    this.landlordId,
    required this.name,
    required this.location,
    required this.address,
    this.description,
    this.imageUrl,
    this.propertyType = PropertyType.single,
    this.floorCount = 1,
    this.totalRooms = 0,
    this.occupiedRooms = 0,
    this.hasUtilities = false,
    this.rooms = const [],
    this.archivedAt,
    DateTime? createdAt,
    DateTime? updatedAt,
  })  : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

  bool get isArchived => archivedAt != null;

  int get vacantRooms => (totalRooms - occupiedRooms).clamp(0, totalRooms);
  double get occupancyRate => totalRooms > 0 ? (occupiedRooms / totalRooms) * 100 : 0.0;

  House copyWith({
    String? id,
    String? landlordId,
    String? name,
    String? location,
    String? address,
    String? description,
    String? imageUrl,
    PropertyType? propertyType,
    int? floorCount,
    int? totalRooms,
    int? occupiedRooms,
    bool? hasUtilities,
    List<Room>? rooms,
    DateTime? archivedAt,
    DateTime? createdAt,
    DateTime? updatedAt,
  }) {
    return House(
      id: id ?? this.id,
      landlordId: landlordId ?? this.landlordId,
      name: name ?? this.name,
      location: location ?? this.location,
      address: address ?? this.address,
      description: description ?? this.description,
      imageUrl: imageUrl ?? this.imageUrl,
      propertyType: propertyType ?? this.propertyType,
      floorCount: floorCount ?? this.floorCount,
      totalRooms: totalRooms ?? this.totalRooms,
      occupiedRooms: occupiedRooms ?? this.occupiedRooms,
      hasUtilities: hasUtilities ?? this.hasUtilities,
      rooms: rooms ?? this.rooms,
      archivedAt: archivedAt ?? this.archivedAt,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  Map<String, dynamic> toSupabase() {
    return {
      'id': id,
      if (landlordId != null) 'landlord_id': landlordId,
      'name': name,
      'location': location,
      'address': address,
      if (description != null) 'description': description,
      if (imageUrl != null) 'image_url': imageUrl,
      'property_type': propertyType.wire,
      'floor_count': floorCount,
      // total_rooms and occupied_rooms are maintained by the rooms_sync_counts
      // trigger (migration 0006). Writing them here would only ever be wrong.
      'has_utilities': hasUtilities,
      // UTC with its Z: a local time sent without an offset is read as UTC and
      // lands three hours late. (houses_set_updated_at overwrites it anyway;
      // this keeps the value honest if that ever changes.)
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
  }

  factory House.fromSupabase(Map<String, dynamic> json, {List<Room> rooms = const []}) {
    return House(
      id: json['id'] as String,
      landlordId: json['landlord_id'] as String?,
      name: json['name'] as String? ?? 'Unnamed House',
      location: json['location'] as String? ?? '',
      address: json['address'] as String? ?? '',
      description: json['description'] as String?,
      imageUrl: json['image_url'] as String?,
      propertyType: PropertyTypeX.fromWire(json['property_type'] as String?),
      floorCount: json['floor_count'] as int? ?? 1,
      totalRooms: json['total_rooms'] as int? ?? 0,
      occupiedRooms: json['occupied_rooms'] as int? ?? 0,
      hasUtilities: json['has_utilities'] as bool? ?? false,
      rooms: rooms,
      archivedAt: json['archived_at'] == null
          ? null
          : DateTime.tryParse('${json['archived_at']}')?.toLocal(),
      createdAt: json['created_at'] != null
          ? DateTime.parse(json['created_at']).toLocal()
          : DateTime.now(),
      updatedAt: json['updated_at'] != null
          ? DateTime.parse(json['updated_at']).toLocal()
          : DateTime.now(),
    );
  }
}
