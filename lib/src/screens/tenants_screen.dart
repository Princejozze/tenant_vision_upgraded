import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/reminder_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/supabase_house_service.dart';
import '../models/tenant.dart';
import 'payments_screen.dart';

void showAssignTenantDialog(BuildContext context, {String? houseId, String? initialRoomId}) {
  final firstNameController = TextEditingController();
  final lastNameController = TextEditingController();
  final phoneController = TextEditingController();
  final emailController = TextEditingController();
  final rentController = TextEditingController();
  DateTime startDate = DateTime.now();

  String? selectedHouseId = houseId;
  String? selectedRoomId = initialRoomId;

  showDialog(
    context: context,
    builder: (dialogCtx) => StatefulBuilder(
      builder: (context, setState) {
        final houseService = context.watch<SupabaseHouseService>();
        final houses = houseService.houses;

        final currentHouse = houses.cast<dynamic>().firstWhere(
              (h) => h.id == selectedHouseId,
              orElse: () => houses.isNotEmpty ? houses.first : null,
            );

        if (selectedHouseId == null && currentHouse != null) {
          selectedHouseId = currentHouse.id;
        }

        final vacantRooms = currentHouse != null
            ? currentHouse.rooms.where((r) => r.isVacant).toList()
            : [];

        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: const Row(
            children: [
              Icon(Icons.person_add_alt_1_rounded, color: Colors.indigo),
              SizedBox(width: 8),
              Text('Assign Tenant to Room'),
            ],
          ),
          content: SingleChildScrollView(
            child: SizedBox(
              width: 460,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: selectedHouseId,
                    decoration: const InputDecoration(labelText: 'Select Property *', border: OutlineInputBorder()),
                    items: houses.map((h) => DropdownMenuItem(value: h.id, child: Text(h.name))).toList(),
                    onChanged: (val) {
                      setState(() {
                        selectedHouseId = val;
                        selectedRoomId = null;
                      });
                    },
                  ),
                  const SizedBox(height: 16),
                  DropdownButtonFormField<String>(
                    initialValue: selectedRoomId,
                    decoration: const InputDecoration(labelText: 'Select Vacant Room *', border: OutlineInputBorder()),
                    items: vacantRooms
                        .map((r) => DropdownMenuItem(
                              value: r.id as String,
                              child: Text('Unit ${r.roomNumber} (TZS ${r.rentAmount.toInt()})'),
                            ))
                        .toList(),
                    onChanged: (val) {
                      setState(() {
                        selectedRoomId = val;
                        final room = vacantRooms.firstWhere((r) => r.id == val);
                        rentController.text = room.rentAmount.toInt().toString();
                      });
                    },
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: firstNameController,
                          decoration: const InputDecoration(labelText: 'First Name *', border: OutlineInputBorder()),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: TextField(
                          controller: lastNameController,
                          decoration: const InputDecoration(labelText: 'Last Name *', border: OutlineInputBorder()),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: phoneController,
                    decoration: const InputDecoration(
                      labelText: 'Phone Number',
                      hintText: '+255...',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: emailController,
                    decoration: const InputDecoration(labelText: 'Email Address (Optional)', border: OutlineInputBorder()),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: rentController,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Agreed Monthly Rent (TZS) *',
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
                final first = firstNameController.text.trim();
                final last = lastNameController.text.trim();
                final rent = double.tryParse(rentController.text.trim()) ?? 0.0;

                if (selectedHouseId == null || selectedRoomId == null || first.isEmpty || last.isEmpty || rent <= 0) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Please select property, room, and enter name and rent.')),
                  );
                  return;
                }

                Navigator.pop(dialogCtx);
                final tenantService = context.read<SupabaseTenantService>();
                final houseService = context.read<SupabaseHouseService>();

                final created = await tenantService.assignTenant(
                  houseId: selectedHouseId!,
                  roomId: selectedRoomId!,
                  firstName: first,
                  lastName: last,
                  phone: phoneController.text.trim().isEmpty ? null : phoneController.text.trim(),
                  email: emailController.text.trim().isEmpty ? null : emailController.text.trim(),
                  monthlyRent: rent,
                  startDate: startDate,
                );

                // Refresh houses to reflect occupancy
                await houseService.fetchHouses();

                if (context.mounted && created != null) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text('Tenant ${created.fullName} allocated successfully!')),
                  );
                }
              },
              child: const Text('Assign Tenant'),
            ),
          ],
        );
      },
    ),
  );
}

class TenantsScreen extends StatelessWidget {
  const TenantsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final tenantService = context.watch<SupabaseTenantService>();
    final houseService = context.watch<SupabaseHouseService>();
    final tenants = tenantService.tenants;
    final currency = NumberFormat.currency(symbol: 'TZS ', decimalDigits: 0);

    return Scaffold(
      body: tenantService.isLoading
          ? const Center(child: CircularProgressIndicator())
          : tenants.isEmpty
              ? Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.people_outline_rounded, size: 64, color: Colors.grey.shade400),
                      const SizedBox(height: 16),
                      Text(
                        'No Tenants Registered',
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                              color: Colors.grey.shade700,
                            ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Assign tenants to vacant rooms to track rent and payments.',
                        style: TextStyle(color: Colors.grey.shade500),
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton.icon(
                        onPressed: () => showAssignTenantDialog(context),
                        icon: const Icon(Icons.person_add_rounded),
                        label: const Text('Assign Tenant'),
                      ),
                    ],
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.all(20),
                  itemCount: tenants.length,
                  itemBuilder: (context, index) {
                    final tenant = tenants[index];
                    final house = houseService.getHouseById(tenant.houseId);
                    final room = house?.rooms.cast<dynamic>().firstWhere(
                          (r) => r.id == tenant.roomId,
                          orElse: () => null,
                        );

                    return _buildTenantCard(context, tenant, house?.name, room?.roomNumber, currency);
                  },
                ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => showAssignTenantDialog(context),
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: const Text('Assign Tenant'),
      ),
    );
  }

  Widget _buildTenantCard(
    BuildContext context,
    Tenant tenant,
    String? houseName,
    String? roomNumber,
    NumberFormat currency,
  ) {
    final isOverdue = tenant.isOverdue;

    return Card(
      margin: const EdgeInsets.only(bottom: 16),
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(
          color: isOverdue ? Colors.red.shade300 : Colors.grey.withValues(alpha: 0.2),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    CircleAvatar(
                      backgroundColor: Colors.indigo.shade100,
                      foregroundColor: Colors.indigo.shade800,
                      child: Text(tenant.firstName.isNotEmpty ? tenant.firstName[0] : 'T'),
                    ),
                    const SizedBox(width: 14),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          tenant.fullName,
                          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold),
                        ),
                        Text(
                          '${houseName ?? 'Property'} • Unit ${roomNumber ?? 'N/A'}',
                          style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
                        ),
                      ],
                    ),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: isOverdue ? Colors.red.shade50 : Colors.green.shade50,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: isOverdue ? Colors.red.shade300 : Colors.green.shade300,
                    ),
                  ),
                  child: Text(
                    tenant.paymentStatusBadge,
                    style: TextStyle(
                      color: isOverdue ? Colors.red.shade700 : Colors.green.shade700,
                      fontWeight: FontWeight.bold,
                      fontSize: 12,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            const Divider(height: 1),
            const SizedBox(height: 14),

            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Monthly Rent', style: TextStyle(fontSize: 11, color: Colors.grey)),
                    Text(currency.format(tenant.monthlyRent), style: const TextStyle(fontWeight: FontWeight.bold)),
                  ],
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Total Paid', style: TextStyle(fontSize: 11, color: Colors.grey)),
                    Text(currency.format(tenant.totalPaid), style: const TextStyle(fontWeight: FontWeight.bold, color: Colors.green)),
                  ],
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Balance Due', style: TextStyle(fontSize: 11, color: Colors.grey)),
                    Text(
                      currency.format(tenant.balanceDue),
                      style: TextStyle(
                        fontWeight: FontWeight.bold,
                        color: isOverdue ? Colors.red : Colors.grey.shade800,
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 16),

            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                if (tenant.status == TenantStatus.active && tenant.roomId != null)
                  OutlinedButton.icon(
                    onPressed: () async {
                      final confirmed = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: const Text('Vacate Room?'),
                          content: Text('Are you sure you want to check out ${tenant.fullName} and free the room?'),
                          actions: [
                            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                            ElevatedButton(
                              style: ElevatedButton.styleFrom(backgroundColor: Colors.red, foregroundColor: Colors.white),
                              onPressed: () => Navigator.pop(ctx, true),
                              child: const Text('Vacate Tenant'),
                            ),
                          ],
                        ),
                      );

                      if (confirmed == true && context.mounted) {
                        await context.read<SupabaseTenantService>().vacateTenant(
                              tenantId: tenant.id,
                              roomId: tenant.roomId!,
                              houseId: tenant.houseId,
                            );
                        if (context.mounted) {
                          await context.read<SupabaseHouseService>().fetchHouses();
                        }
                      }
                    },
                    icon: const Icon(Icons.logout_rounded, size: 16, color: Colors.orange),
                    label: const Text('Vacate', style: TextStyle(color: Colors.orange)),
                  ),
                if (tenant.isOverdue) ...[
                  const SizedBox(width: 8),
                  OutlinedButton.icon(
                    onPressed: () => _remindTenant(context, tenant),
                    icon: const Icon(Icons.notifications_outlined, size: 16),
                    label: const Text('Remind'),
                  ),
                ],
                const SizedBox(width: 8),
                ElevatedButton.icon(
                  onPressed: () {
                    showRecordPaymentDialog(
                      context,
                      initialTenantId: tenant.id,
                      initialHouseId: tenant.houseId,
                      initialRoomId: tenant.roomId,
                      defaultAmount: tenant.balanceDue > 0 ? tenant.balanceDue : tenant.monthlyRent,
                    );
                  },
                  icon: const Icon(Icons.payment_rounded, size: 16),
                  label: const Text('Pay Rent'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}


/// Pick a channel, then hand the message to WhatsApp, SMS or mail with the
/// tenant own balance already filled in. Each send is logged to
/// public.reminders, which is what makes "last reminder" a real date.
Future<void> _remindTenant(BuildContext context, Tenant tenant) async {
  final reminders = context.read<ReminderService>();
  final houses = context.read<SupabaseHouseService>();
  final messenger = ScaffoldMessenger.of(context);

  final house = houses.getHouseById(tenant.houseId);
  final room = house?.rooms.where((r) => r.id == tenant.roomId).firstOrNull;
  final roomNumber = room?.roomNumber ?? '';

  final hasPhone = (tenant.phone ?? '').isNotEmpty;
  final hasEmail = (tenant.email ?? '').isNotEmpty;

  if (!hasPhone && !hasEmail) {
    messenger.showSnackBar(SnackBar(
      content: Text(
        '${tenant.fullName} has no phone or email saved. Add one first.',
      ),
    ));
    return;
  }

  final channel = await showModalBottomSheet<ReminderChannel>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: Text(
              ReminderService.messageFor(tenant, roomNumber: roomNumber),
              style: const TextStyle(fontSize: 13, height: 1.5),
            ),
          ),
          ListTile(
            leading: const Icon(Icons.chat_outlined),
            title: const Text('Send on WhatsApp'),
            enabled: hasPhone,
            onTap: () => Navigator.pop(sheetContext, ReminderChannel.whatsapp),
          ),
          ListTile(
            leading: const Icon(Icons.sms_outlined),
            title: const Text('Send by SMS'),
            enabled: hasPhone,
            onTap: () => Navigator.pop(sheetContext, ReminderChannel.sms),
          ),
          ListTile(
            leading: const Icon(Icons.mail_outline),
            title: const Text('Send by email'),
            enabled: hasEmail,
            onTap: () => Navigator.pop(sheetContext, ReminderChannel.email),
          ),
          const SizedBox(height: 8),
        ],
      ),
    ),
  );

  if (channel == null) return;

  final sent = await reminders.send(tenant, channel, roomNumber: roomNumber);
  if (!sent) {
    messenger.showSnackBar(SnackBar(
      content: Text('Could not open ${channel.label}.'),
    ));
  }
}
