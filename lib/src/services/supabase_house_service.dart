import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import '../models/house.dart';
import '../models/room.dart';
import '../models/tenant.dart';
import '../utils/app_errors.dart';
import 'paged_query.dart';
import 'supabase_config.dart';

class SupabaseHouseService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  /// Properties on the landlord's list.
  ///
  /// Archived ones are held apart in [archivedHouses]. They used to come back
  /// in this list with everything else, so a property the landlord had removed
  /// still counted towards occupancy, still showed its rooms, and could still
  /// be picked for a new tenant. The plan limits in the database do not count
  /// them either.
  List<House> _houses = [];
  List<House> _archived = [];
  bool _isLoading = false;
  String? _errorMessage;
  String? _errorCode;

  List<House> get houses => _houses;

  /// Removed from the list but kept: their names still belong on old receipts
  /// and on the records of tenants who lived there. Read through [findHouse].
  List<House> get archivedHouses => _archived;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  /// PLAN_LIMIT, INVALID… when the last failure came with a code.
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

  int get totalPropertiesCount => _houses.length;
  int get totalRoomsCount => _houses.fold(0, (sum, h) => sum + h.totalRooms);
  int get totalOccupiedCount => _houses.fold(0, (sum, h) => sum + h.occupiedRooms);
  int get totalVacantCount => totalRoomsCount - totalOccupiedCount;

  /// A property on the landlord's list — never an archived one, so nothing
  /// reached through this can be let, edited or counted.
  House? getHouseById(String id) {
    for (final h in _houses) {
      if (h.id == id) return h;
    }
    return null;
  }

  /// Any property, archived or not. For DISPLAY only — the name on a receipt,
  /// a former tenant's record — never for anything that changes it.
  House? findHouse(String? id) {
    if (id == null) return null;
    for (final h in _houses) {
      if (h.id == id) return h;
    }
    for (final h in _archived) {
      if (h.id == id) return h;
    }
    return null;
  }

  /// Any room in any property, archived or not. For display.
  Room? findRoom(String? id) {
    if (id == null) return null;
    for (final list in [_houses, _archived]) {
      for (final h in list) {
        for (final r in h.rooms) {
          if (r.id == id) return r;
        }
      }
    }
    return null;
  }

  Future<void> fetchHouses() async {
    _isLoading = true;
    _clearError();
    notifyListeners();

    try {
      // Every row, a thousand at a time: PostgREST stops at 1000 silently.
      final houseRows = await fetchAllRows(() => _client
          .from('houses')
          .select()
          .order('created_at', ascending: false)
          .order('id'));
      final roomRows = await fetchAllRows(() => _client
          .from('rooms')
          .select()
          .order('room_number', ascending: true)
          .order('id'));
      final tenantRows = await fetchAllRows(() => _client
          .from('tenants')
          .select()
          .order('created_at', ascending: false)
          .order('id'));

      // The tenant shown in a room is the ACTIVE one, as on the web. Any
      // tenant carrying the room id used to qualify — and a former tenant
      // whose row still held it could be named on a room let to someone else.
      final activeByRoom = <String, Tenant>{};
      for (final json in tenantRows) {
        final t = Tenant.fromSupabase(json);
        final roomId = t.roomId;
        if (roomId != null && t.isActive) activeByRoom.putIfAbsent(roomId, () => t);
      }

      final roomsByHouse = <String, List<Room>>{};
      for (final json in roomRows) {
        final room = Room.fromSupabase(json, tenant: activeByRoom[json['id']]);
        (roomsByHouse[room.houseId] ??= <Room>[]).add(room);
      }

      final live = <House>[];
      final archived = <House>[];
      for (final json in houseRows) {
        final rooms = roomsByHouse[json['id']] ?? <Room>[];
        final house = House.fromSupabase(json, rooms: rooms).copyWith(
          totalRooms: rooms.length,
          occupiedRooms: rooms.where((r) => r.isOccupied).length,
        );
        (house.isArchived ? archived : live).add(house);
      }

      _houses = live;
      _archived = archived;
    } catch (e) {
      _fail(e);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  /// Creates a property together with the rentable spaces it holds.
  ///
  /// A landlord does not think of a building as an empty shell to be filled in
  /// one room at a time — they think "three floors, six units each". So the
  /// capacity is declared up front and the database provisions exactly that
  /// many vacant rooms in the same call, which also means a property can never
  /// exist with a declared capacity it has no rooms to back.
  ///
  /// [unitsPerFloor] holds one positive count per floor:
  ///   * [PropertyType.storey] — one element per floor, e.g. `[4, 6, 6]`
  ///   * [PropertyType.single] — exactly one element, the rentable-room count
  ///   * [PropertyType.wholeHouse] — ignored; the house is one space
  ///
  /// Rooms are provisioned UNPRICED. Rent is a property of the tenancy, not of
  /// the building: rooms in the same house are not worth the same, and the
  /// figure that matters is the one agreed with the tenant who takes the room.
  /// [assignTenant] writes that rent onto the room. The RPC still accepts
  /// p_default_rent / p_default_deposit, both defaulting to 0 — nothing sends them.
  ///
  /// The database enforces the plan's property and room limits; a refusal
  /// comes back as [errorCode] 'PLAN_LIMIT' with a sentence to show.
  ///
  /// See architecture/sop_house_room_management.md, section 3.
  Future<House?> addHouse({
    required String name,
    required String location,
    required String address,
    required PropertyType propertyType,
    required List<int> unitsPerFloor,
    String? description,
    bool hasUtilities = false,
    String? imagePath,
  }) async {
    try {
      final userId = _client.auth.currentUser?.id;
      if (userId == null) {
        throw const AppError(message: 'You must be signed in to add a property.');
      }

      final units = propertyType == PropertyType.wholeHouse
          ? const [1]
          : unitsPerFloor;
      if (units.isEmpty || units.any((n) => n < 1)) {
        throw const AppError(
            message: 'Every floor needs at least one rentable space.');
      }

      final response = await _client.rpc(
        'create_property_with_rooms',
        params: {
          'p_name': name,
          'p_location': location,
          'p_address': address,
          'p_property_type': propertyType.wire,
          'p_units_per_floor': units,
          'p_description': description,
          'p_has_utilities': hasUtilities,
        },
      );

      var created = House.fromSupabase(
        Map<String, dynamic>.from(response as Map),
      );

      // create_property_with_rooms has a fixed signature and knows nothing
      // about pictures, so the photo is attached in a second write rather than
      // widening an RPC that every other caller would then have to satisfy. If
      // this write fails the property still exists, which is the right way
      // round: a house without its photo is a nuisance, a photo without its
      // house is nothing.
      if (imagePath != null && imagePath.isNotEmpty) {
        try {
          await _client
              .from('houses')
              .update({'image_url': imagePath}).eq('id', created.id);
          created = created.copyWith(imageUrl: imagePath);
        } catch (e) {
          debugPrint('property photo not attached: $e');
        }
      }

      _houses.insert(0, created);
      _clearError();
      notifyListeners();
      // The rooms were created server-side, so re-read to pick them up rather
      // than leaving the new property looking empty until the next refresh.
      await fetchHouses();
      return created;
    } catch (e) {
      _fail(e);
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

  /// Take a property off the active list, keeping everything that happened in it.
  ///
  /// This used to be `delete from houses`. A property is the parent of its
  /// rooms, its tenancies and — through those — every payment and receipt ever
  /// issued there. Destroying the row either cascades all of that away or
  /// fails on a foreign key, and both are wrong answers: a receipt is a
  /// financial record a landlord may need years later, and a tenant who lived
  /// somewhere did live there whether or not the landlord still owns it.
  ///
  /// The RPC refuses while anyone is still living there, so the failure a
  /// landlord sees is the useful one — "move them out first" — rather than a
  /// constraint violation.
  Future<bool> archiveHouse(String houseId, {String? reason}) async {
    try {
      final row = await _client.rpc('archive_property',
          params: {'p_house_id': houseId, 'p_reason': reason});
      final index = _houses.indexWhere((h) => h.id == houseId);
      if (index != -1) {
        final was = _houses.removeAt(index);
        // Kept, so its name still resolves on old receipts and records.
        _archived.insert(
          0,
          row is Map
              ? House.fromSupabase(Map<String, dynamic>.from(row),
                      rooms: was.rooms)
                  .copyWith(
                      totalRooms: was.totalRooms,
                      occupiedRooms: was.occupiedRooms)
              : was.copyWith(archivedAt: DateTime.now()),
        );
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

  /// Everything archived, newest first — the history behind the delete button.
  Future<List<House>> fetchArchived() async {
    final rows = await fetchAllRows(() => _client
        .from('houses')
        .select()
        .not('archived_at', 'is', null)
        .order('archived_at', ascending: false)
        .order('id'));
    return rows.map((r) => House.fromSupabase(r)).toList();
  }

  /// Puts an archived property back on the list. It counts towards the plan
  /// again, so this can come back refused with [errorCode] 'PLAN_LIMIT'.
  Future<bool> restoreHouse(String houseId) async {
    try {
      await _client.rpc('restore_property', params: {'p_house_id': houseId});
      await fetchHouses();
      return true;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return false;
    }
  }

  /// Adds one room. Refused with [errorCode] 'PLAN_LIMIT' once the plan's
  /// room allowance is used.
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
      }
      _clearError();
      notifyListeners();
      return created;
    } catch (e) {
      _fail(e);
      notifyListeners();
      return null;
    }
  }

  /// Renames or reprices a room.
  ///
  /// Sends [Room.toEditPatch] — never the room's status, which belongs to the
  /// tenancy RPCs — and keeps the status the database answers with, so an edit
  /// made from a stale screen cannot mark an occupied room vacant.
  Future<bool> updateRoom(Room room) async {
    try {
      final row = await _client
          .from('rooms')
          .update(room.toEditPatch())
          .eq('id', room.id)
          .select()
          .maybeSingle();

      final houseIndex = _houses.indexWhere((h) => h.id == room.houseId);
      if (houseIndex != -1) {
        final roomIndex = _houses[houseIndex].rooms.indexWhere((r) => r.id == room.id);
        if (roomIndex != -1) {
          final cached = _houses[houseIndex].rooms[roomIndex];
          final updatedRooms = List<Room>.from(_houses[houseIndex].rooms);
          updatedRooms[roomIndex] = row == null
              ? room.copyWith(status: cached.status)
              : Room.fromSupabase(row, tenant: cached.tenant);
          final occupied = updatedRooms.where((r) => r.isOccupied).length;
          _houses[houseIndex] = _houses[houseIndex].copyWith(
            rooms: updatedRooms,
            occupiedRooms: occupied,
          );
          // Counter maintained by the rooms_sync_counts trigger.
        }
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
}
