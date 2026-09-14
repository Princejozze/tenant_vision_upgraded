import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/house.dart';
import '../models/room.dart';
import '../models/tenant.dart';
import 'supabase_auth_service.dart';
import 'supabase_config.dart';

class SupabaseHouseService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  List<House> _houses = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<House> get houses => _houses;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  int get totalPropertiesCount => _houses.length;
  int get totalRoomsCount => _houses.fold(0, (sum, h) => sum + h.totalRooms);
  int get totalOccupiedCount => _houses.fold(0, (sum, h) => sum + h.occupiedRooms);
  int get totalVacantCount => totalRoomsCount - totalOccupiedCount;

  House? getHouseById(String id) {
    try {
      return _houses.firstWhere((h) => h.id == id);
    } catch (_) {
      return null;
    }
  }

  Future<void> fetchHouses() async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();

    try {
      // 1. Fetch houses
      final housesResponse = await _client
          .from('houses')
          .select()
          .order('created_at', ascending: false);

      // 2. Fetch rooms
      final roomsResponse = await _client
          .from('rooms')
          .select()
          .order('room_number', ascending: true);

      // 3. Fetch tenants
      final tenantsResponse = await _client
          .from('tenants')
          .select()
          .order('created_at', ascending: false);

      final List<Tenant> allTenants = (tenantsResponse as List)
          .map((json) => Tenant.fromSupabase(json as Map<String, dynamic>))
          .toList();

      final List<Room> allRooms = (roomsResponse as List).map((json) {
        final roomId = json['id'] as String;
        final tenant = allTenants.cast<Tenant?>().firstWhere(
              (t) => t?.roomId == roomId,
              orElse: () => null,
            );
        return Room.fromSupabase(json as Map<String, dynamic>, tenant: tenant);
      }).toList();

      _houses = (housesResponse as List).map((json) {
        final houseId = json['id'] as String;
        final houseRooms = allRooms.where((r) => r.houseId == houseId).toList();
        final occupiedCount = houseRooms.where((r) => r.isOccupied).length;

        return House.fromSupabase(
          json as Map<String, dynamic>,
          rooms: houseRooms,
        ).copyWith(
          totalRooms: houseRooms.length,
          occupiedRooms: occupiedCount,
        );
      }).toList();
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<House?> addHouse({
    required String name,
    required String location,
    required String address,
    String? description,
    String? imageUrl,
    bool hasUtilities = false,
  }) async {
    try {
      final userId = _client.auth.currentUser?.id;
      if (userId == null) {
        throw StateError('You must be signed in to add a property.');
      }

      final insertData = {
        'landlord_id': userId,
        'name': name,
        'location': location,
        'address': address,
        if (description != null) 'description': description,
        if (imageUrl != null) 'image_url': imageUrl,
        'total_rooms': 0,
        'occupied_rooms': 0,
        'has_utilities': hasUtilities,
      };

      final response = await _client
          .from('houses')
          .insert(insertData)
          .select()
          .single();

      final created = House.fromSupabase(response);
      _houses.insert(0, created);
      notifyListeners();
      return created;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return null;
    }
  }

  Future<bool> updateHouse(House house) async {
    try {
      await _client
          .from('houses')
          .update(house.toSupabase())
          .eq('id', house.id);

      final index = _houses.indexWhere((h) => h.id == house.id);
      if (index != -1) {
        _houses[index] = house;
        notifyListeners();
      }
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteHouse(String houseId) async {
    try {
      await _client.from('houses').delete().eq('id', houseId);
      _houses.removeWhere((h) => h.id == houseId);
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<Room?> addRoom({
    required String houseId,
    required String roomNumber,
    String? floor,
    required double rentAmount,
    double depositAmount = 0.0,
    String? description,
  }) async {
    try {
      final insertData = {
        'house_id': houseId,
        'room_number': roomNumber,
        if (floor != null) 'floor': floor,
        'rent_amount': rentAmount,
        'deposit_amount': depositAmount,
        'status': 'vacant',
        if (description != null) 'description': description,
      };

      final response = await _client
          .from('rooms')
          .insert(insertData)
          .select()
          .single();

      final created = Room.fromSupabase(response);
      final houseIndex = _houses.indexWhere((h) => h.id == houseId);
      if (houseIndex != -1) {
        final currentRooms = List<Room>.from(_houses[houseIndex].rooms)..add(created);
        _houses[houseIndex] = _houses[houseIndex].copyWith(
          rooms: currentRooms,
          totalRooms: currentRooms.length,
        );
        // total_rooms / occupied_rooms are kept in step by the
        // rooms_sync_counts trigger (migration 0006), so no second write here.
        notifyListeners();
      }
      return created;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return null;
    }
  }

  Future<bool> updateRoom(Room room) async {
    try {
      await _client
          .from('rooms')
          .update(room.toSupabase())
          .eq('id', room.id);

      final houseIndex = _houses.indexWhere((h) => h.id == room.houseId);
      if (houseIndex != -1) {
        final roomIndex = _houses[houseIndex].rooms.indexWhere((r) => r.id == room.id);
        if (roomIndex != -1) {
          final updatedRooms = List<Room>.from(_houses[houseIndex].rooms);
          updatedRooms[roomIndex] = room;
          final occupied = updatedRooms.where((r) => r.isOccupied).length;
          _houses[houseIndex] = _houses[houseIndex].copyWith(
            rooms: updatedRooms,
            occupiedRooms: occupied,
          );
          // Counter maintained by the rooms_sync_counts trigger.
          notifyListeners();
        }
      }
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteRoom(String roomId, String houseId) async {
    try {
      await _client.from('rooms').delete().eq('id', roomId);
      final houseIndex = _houses.indexWhere((h) => h.id == houseId);
      if (houseIndex != -1) {
        final updatedRooms = _houses[houseIndex].rooms.where((r) => r.id != roomId).toList();
        final occupied = updatedRooms.where((r) => r.isOccupied).length;
        _houses[houseIndex] = _houses[houseIndex].copyWith(
          rooms: updatedRooms,
          totalRooms: updatedRooms.length,
          occupiedRooms: occupied,
        );
        // Counters maintained by the rooms_sync_counts trigger.
        notifyListeners();
      }
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }
}
