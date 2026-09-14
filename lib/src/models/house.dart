    import 'room.dart';

class House {
  final String id;
  final String? landlordId;
  final String name;
  final String location;
    final String address;
  final String? description;
  final String? imageUrl;
  final int totalRooms;
  final int occupiedRooms;
  final bool hasUtilities;
  final List<Room> rooms;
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
    this.totalRooms = 0,
    this.occupiedRooms = 0,
    this.hasUtilities = false,
    this.rooms = const [],
    DateTime? createdAt,
    DateTime? updatedAt,
  })  : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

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
    int? totalRooms,
    int? occupiedRooms,
    bool? hasUtilities,
    List<Room>? rooms,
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
      totalRooms: totalRooms ?? this.totalRooms,
      occupiedRooms: occupiedRooms ?? this.occupiedRooms,
      hasUtilities: hasUtilities ?? this.hasUtilities,
      rooms: rooms ?? this.rooms,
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
      'total_rooms': totalRooms,
      'occupied_rooms': occupiedRooms,
      'has_utilities': hasUtilities,
      'updated_at': DateTime.now().toIso8601String(),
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
      totalRooms: json['total_rooms'] as int? ?? 0,
      occupiedRooms: json['occupied_rooms'] as int? ?? 0,
      hasUtilities: json['has_utilities'] as bool? ?? false,
      rooms: rooms,
      createdAt: json['created_at'] != null ? DateTime.parse(json['created_at']) : DateTime.now(),
      updatedAt: json['updated_at'] != null ? DateTime.parse(json['updated_at']) : DateTime.now(),
    );
  }
}
