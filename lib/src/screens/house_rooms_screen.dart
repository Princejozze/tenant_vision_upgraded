import 'package:flutter/material.dart';
import '../services/language_service.dart';
import '../widgets/room_widgets.dart';

import '../theme/app_theme.dart';
import 'package:provider/provider.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../models/room.dart';
import '../models/tenant.dart';
import 'tenants_screen.dart';

class HouseRoomsScreen extends StatelessWidget {
  final String houseId;

  const HouseRoomsScreen({super.key, required this.houseId});



  @override
  Widget build(BuildContext context) {
    final houseService = context.watch<SupabaseHouseService>();
    final tenantService = context.watch<SupabaseTenantService>();
    // Active properties only: an archived one cannot take a new tenant, so it
    // is "not found" here rather than offering its rooms.
    final house = houseService.getHouseById(houseId);

    // The tenant a room carries comes from the house list, which loads no
    // payments — so its balance read as every month since move-in owing,
    // whatever had been paid. The copy the tenant service holds has them.
    Tenant withPayments(Tenant t) => tenantService.byId(t.id) ?? t;

    if (house == null) {
      return Scaffold(
        appBar: AppBar(title: Text(tr('Property Details'))),
        body: Center(child: Text(tr('Property not found.'))),
      );
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(house.name),
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          // House Summary Card
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: AppColors.green50,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppColors.green100),
            ),
            child: Row(
              children: [
                const Icon(Icons.location_city_rounded, color: AppColors.green700, size: 36),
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
                        style: TextStyle(color: AppColors.text2),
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

          Text(
            tr('Rooms & Rentable Units'),
            style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 16),

          if (house.rooms.isEmpty)
            Center(
              child: Padding(
                padding: const EdgeInsets.all(40.0),
                child: Column(
                  children: [
                    Icon(Icons.meeting_room_outlined, size: 54, color: AppColors.borderStrong),
                    const SizedBox(height: 12),
                    Text(
                      tr('No rooms registered yet.'),
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 6),
                    Text(tr('Add units to begin allocating tenants.')),
                  ],
                ),
              ),
            )
          else
            LayoutBuilder(
              builder: (context, constraints) {
                final crossAxisCount = constraints.maxWidth > 900 ? 3 : (constraints.maxWidth > 560 ? 2 : 1);
                return GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: house.rooms.length,
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: crossAxisCount,
                    crossAxisSpacing: 16,
                    mainAxisSpacing: 16,
                    // A fixed height: the card holds three lines, and letting the grid
                    // stretch it was what produced the empty boxes.
                    mainAxisExtent: 132,
                  ),
                  itemBuilder: (context, index) {
                    final room = house.rooms[index];
                    return RoomCard(
                      room: room,
                      onTap: room.isOccupied && room.tenant != null
                          ? () => showTenantIdCard(
                                context, withPayments(room.tenant!), room.roomNumber,
                                houseName: house.name,
                                house: house,
                                onOptions: () => showTenantActions(
                                    context, withPayments(room.tenant!)),
                              )
                          : null,
                      onAssign: () => showAssignTenantDialog(context,
                          houseId: house.id, initialRoomId: room.id),
                      onVacate: () => _confirmVacate(context, room),
                    );
                  },
                );
              },
            ),
        ],
      ),
    );
  }


  void _confirmVacate(BuildContext context, Room room) {
    final tenant = room.tenant!;
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Row(
          children: [
            Icon(Icons.logout_rounded, color: Colors.orange.shade800),
            const SizedBox(width: 8),
            Expanded(child: Text(tr('Confirm Move Out'))),
          ],
        ),
        content: Text(
          'Move out ${tenant.fullName} from Unit ${room.roomNumber}?\n\n'
          'The room will become vacant and available for a new tenant.',
          style: const TextStyle(fontSize: 13.5, height: 1.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(tr('Cancel')),
          ),
          ElevatedButton(
            onPressed: () async {
              Navigator.pop(ctx);
              final tenantService = context.read<SupabaseTenantService>();
              final houseService = context.read<SupabaseHouseService>();
              final messenger = ScaffoldMessenger.of(context);

              final ok = await tenantService.vacateTenant(
                tenantId: tenant.id,
                roomId: room.id,
                houseId: houseId,
              );

              if (ok) {
                // Refresh houses so the room status updates on this screen.
                await houseService.fetchHouses();
                messenger.showSnackBar(
                  SnackBar(
                    content: Text(trp('{0} moved out of Unit {1}.', [tenant.fullName, room.roomNumber])),
                  ),
                );
              } else {
                messenger.showSnackBar(
                  SnackBar(
                    // errorMessage is the sentence alone; any code is off it.
                    content: Text(tenantService.errorMessage ?? 'Could not move out tenant.'),
                    backgroundColor: Colors.red,
                  ),
                );
              }
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.orange.shade800,
              foregroundColor: Colors.white,
            ),
            child: Text(tr('Move Out')),
          ),
        ],
      ),
    );
  }




}


