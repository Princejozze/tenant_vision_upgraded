import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/supabase_house_service.dart';
import '../models/room.dart';
import 'tenants_screen.dart';

class HouseRoomsScreen extends StatelessWidget {
  final String houseId;

  const HouseRoomsScreen({super.key, required this.houseId});

  void _showAddRoomDialog(BuildContext context) {
    final roomNumberController = TextEditingController();
    final floorController = TextEditingController();
    final rentController = TextEditingController();
    final depositController = TextEditingController();
    final descriptionController = TextEditingController();

    showDialog(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Row(
          children: [
            Icon(Icons.add_circle_outline_rounded, color: Colors.teal),
            SizedBox(width: 8),
            Text('Add Room to Property'),
          ],
        ),
        content: SingleChildScrollView(
          child: SizedBox(
            width: 440,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: roomNumberController,
                  decoration: const InputDecoration(
                    labelText: 'Room / Unit Number *',
                    hintText: 'e.g. A-101, Rm 4',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: floorController,
                  decoration: const InputDecoration(
                    labelText: 'Floor (Optional)',
                    hintText: 'e.g. Ground Floor, 1st Floor',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: rentController,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Monthly Rent (TZS) *',
                    hintText: 'e.g. 250000',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: depositController,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Security Deposit (TZS)',
                    hintText: 'e.g. 250000',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: descriptionController,
                  decoration: const InputDecoration(
                    labelText: 'Room Description / Features',
                    hintText: 'e.g. Self-contained, Balcony',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            onPressed: () async {
              final roomNum = roomNumberController.text.trim();
              final rent = double.tryParse(rentController.text.trim()) ?? 0.0;
              final deposit = double.tryParse(depositController.text.trim()) ?? 0.0;

              if (roomNum.isEmpty || rent <= 0) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Please enter valid room number and rent.')),
                );
                return;
              }

              Navigator.pop(dialogCtx);
              final houseService = context.read<SupabaseHouseService>();
              final created = await houseService.addRoom(
                houseId: houseId,
                roomNumber: roomNum,
                floor: floorController.text.trim().isEmpty ? null : floorController.text.trim(),
                rentAmount: rent,
                depositAmount: deposit,
                description: descriptionController.text.trim().isEmpty
                    ? null
                    : descriptionController.text.trim(),
              );

              if (context.mounted && created != null) {
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(content: Text('Room ${created.roomNumber} added!')),
                );
              }
            },
            child: const Text('Save Room'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final houseService = context.watch<SupabaseHouseService>();
    final house = houseService.getHouseById(houseId);

    if (house == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Property Details')),
        body: const Center(child: Text('Property not found.')),
      );
    }

    final currency = NumberFormat.currency(symbol: 'TZS ', decimalDigits: 0);

    return Scaffold(
      appBar: AppBar(
        title: Text(house.name),
        actions: [
          IconButton(
            icon: const Icon(Icons.add_rounded),
            tooltip: 'Add Room',
            onPressed: () => _showAddRoomDialog(context),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          // House Summary Card
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: Colors.indigo.shade50,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: Colors.indigo.shade100),
            ),
            child: Row(
              children: [
                const Icon(Icons.location_city_rounded, color: Colors.indigo, size: 36),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        house.name,
                        style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${house.location} • ${house.address}',
                        style: TextStyle(color: Colors.grey.shade700),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Capacity: ${house.occupiedRooms} Occupied / ${house.vacantRooms} Vacant (${house.totalRooms} Total)',
                        style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),

          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                'Rooms & Rentable Units',
                style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.bold),
              ),
              ElevatedButton.icon(
                onPressed: () => _showAddRoomDialog(context),
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Add Room'),
              ),
            ],
          ),
          const SizedBox(height: 16),

          if (house.rooms.isEmpty)
            Center(
              child: Padding(
                padding: const EdgeInsets.all(40.0),
                child: Column(
                  children: [
                    Icon(Icons.meeting_room_outlined, size: 54, color: Colors.grey.shade400),
                    const SizedBox(height: 12),
                    const Text(
                      'No rooms registered yet.',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 6),
                    const Text('Add units to begin allocating tenants.'),
                  ],
                ),
              ),
            )
          else
            LayoutBuilder(
              builder: (context, constraints) {
                final crossAxisCount = constraints.maxWidth > 800 ? 3 : (constraints.maxWidth > 500 ? 2 : 1);
                return GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: house.rooms.length,
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: crossAxisCount,
                    crossAxisSpacing: 16,
                    mainAxisSpacing: 16,
                    childAspectRatio: crossAxisCount == 1 ? 2.2 : 1.35,
                  ),
                  itemBuilder: (context, index) {
                    final room = house.rooms[index];
                    return _buildRoomCard(context, room, house.id, currency);
                  },
                );
              },
            ),
        ],
      ),
    );
  }

  Widget _buildRoomCard(BuildContext context, Room room, String houseId, NumberFormat currency) {
    Color statusBg;
    Color statusColor;
    String statusText;

    switch (room.status) {
      case RoomStatus.vacant:
        statusBg = Colors.green.shade50;
        statusColor = Colors.green.shade700;
        statusText = 'Vacant';
        break;
      case RoomStatus.occupied:
        statusBg = Colors.blue.shade50;
        statusColor = Colors.blue.shade700;
        statusText = 'Occupied';
        break;
      case RoomStatus.maintenance:
        statusBg = Colors.amber.shade50;
        statusColor = Colors.amber.shade800;
        statusText = 'Maintenance';
        break;
      case RoomStatus.reserved:
        statusBg = Colors.purple.shade50;
        statusColor = Colors.purple.shade700;
        statusText = 'Reserved';
        break;
    }

    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(
          color: room.isOccupied ? Colors.blue.shade200 : Colors.grey.withValues(alpha: 0.2),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: Colors.grey.shade100,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: const Icon(Icons.door_front_door_rounded, size: 20),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      'Unit ${room.roomNumber}',
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: statusBg,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: statusColor.withValues(alpha: 0.3)),
                  ),
                  child: Text(
                    statusText,
                    style: TextStyle(color: statusColor, fontWeight: FontWeight.bold, fontSize: 12),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (room.isOccupied && room.tenant != null) ...[
              Row(
                children: [
                  const Icon(Icons.person_outline_rounded, size: 16, color: Colors.blue),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      room.tenant!.fullName,
                      style: const TextStyle(fontWeight: FontWeight.w600, color: Colors.blue),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 4),
            ] else if (room.isVacant) ...[
              const Text(
                'Ready for new lease',
                style: TextStyle(color: Colors.green, fontSize: 13, fontWeight: FontWeight.w500),
              ),
            ],
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      currency.format(room.rentAmount),
                      style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
                    ),
                    const Text(
                      '/ month',
                      style: TextStyle(fontSize: 11, color: Colors.grey),
                    ),
                  ],
                ),
                if (room.isVacant)
                  OutlinedButton(
                    onPressed: () {
                      showAssignTenantDialog(context, houseId: houseId, initialRoomId: room.id);
                    },
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    ),
                    child: const Text('Assign Tenant', style: TextStyle(fontSize: 12)),
                  )
                else
                  PopupMenuButton<String>(
                    onSelected: (val) {
                      if (val == 'delete') {
                        context.read<SupabaseHouseService>().deleteRoom(room.id, houseId);
                      }
                    },
                    itemBuilder: (ctx) => [
                      const PopupMenuItem(
                        value: 'delete',
                        child: Text('Delete Room', style: TextStyle(color: Colors.red)),
                      ),
                    ],
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
