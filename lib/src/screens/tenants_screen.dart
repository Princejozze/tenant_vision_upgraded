import 'package:flutter/material.dart';
import '../services/language_service.dart';
import '../widgets/tenant_sms_actions.dart';
import '../widgets/entity_cards.dart';
import '../widgets/search_field.dart';
import '../services/notification_service.dart';
import '../widgets/photo_field.dart';
import '../services/image_service.dart';
import 'package:uuid/uuid.dart';

import '../theme/app_theme.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/reminder_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/supabase_house_service.dart';
import '../models/house.dart';
import '../models/payment.dart';
import '../models/room.dart';
import '../models/tenant.dart';
import '../utils/app_errors.dart';
import '../utils/money.dart';
import '../widgets/upgrade_prompt.dart';
import 'payments_screen.dart';

String _ordinal(int n) {
  // 11th, 12th and 13th break the pattern the last digit would otherwise give.
  if (n % 100 >= 11 && n % 100 <= 13) return '${n}th';
  switch (n % 10) {
    case 1:
      return '${n}st';
    case 2:
      return '${n}nd';
    case 3:
      return '${n}rd';
    default:
      return '${n}th';
  }
}

/// How the derived rent due day reads back to the landlord. A tenancy starting
/// after the 28th has no matching day in every month and falls back to the last
/// one — saying so here is cheaper than a support call in February.
String _dueDayPhrase(int day) {
  final base = 'on the ${_ordinal(day)} of every month';
  return day > 28 ? '$base — the last day, in shorter months' : base;
}

void showAssignTenantDialog(BuildContext context, {String? houseId, String? initialRoomId}) {
  // The screen that opened this. Inside the dialog `context` is the dialog's
  // own, which is gone by the time the save comes back — anything shown
  // afterwards (the result, an error) has to be shown from here.
  final screenContext = context;

  final firstNameController = TextEditingController();
  final lastNameController = TextEditingController();
  final phoneController = TextEditingController();
  final emailController = TextEditingController();
  final rentController = TextEditingController();
  DateTime startDate = DateTime.now();

  String? selectedHouseId = houseId;
  String? selectedRoomId = initialRoomId;

  // The photograph is uploaded as soon as it is chosen, which is before the
  // tenant exists and therefore before there is a tenant id to file it under.
  // A generated id keeps the storage path unique and inside the landlord's own
  // folder, which is all the bucket policy checks.
  String? photoPath;
  String? photoId;

  // Ticking this records a real rent payment for the first month, with a
  // receipt number — and, when SMS is on, texts the tenant that it arrived.
  // So it starts unticked: money is recorded as received only when the
  // landlord says it was. (It used to default to ticked, when all it did was
  // stamp tenants.rent_settled_through, which is no longer written.)
  bool firstRentSettled = false;
  PaymentMethod firstRentMethod = PaymentMethod.cash;

  showDialog(
    context: context,
    builder: (dialogCtx) => StatefulBuilder(
      builder: (context, setState) {
        final houseService = context.watch<SupabaseHouseService>();
        final houses = houseService.houses;

        // Looked up by hand rather than with firstWhere + cast<dynamic>().
        //
        // firstWhere cannot return null on a List<House>, and casting to
        // dynamic to allow `orElse: () => null` erased the element type all
        // the way down: `currentHouse.rooms.where((r) => r.isVacant)` then
        // compiled to (dynamic) => dynamic, and List<Room>.where wants
        // (Room) => bool — so opening this dialog threw
        // "type '(dynamic) => dynamic' is not a subtype of type
        // '(Room) => bool'" every time. Keeping the static type is both the
        // fix and the thing that would have caught it at compile time.
        photoId ??= const Uuid().v4();

        House? currentHouse;
        for (final h in houses) {
          if (h.id == selectedHouseId) {
            currentHouse = h;
            break;
          }
        }
        currentHouse ??= houses.isNotEmpty ? houses.first : null;

        if (selectedHouseId == null && currentHouse != null) {
          selectedHouseId = currentHouse.id;
        }

        final List<Room> vacantRooms = currentHouse == null
            ? const <Room>[]
            : currentHouse.rooms.where((r) => r.isVacant).toList();

        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: Row(
            children: [
              Icon(Icons.person_add_alt_1_rounded, color: AppColors.green700),
              SizedBox(width: 8),
              Text(tr('Assign Tenant to Room')),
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
                    decoration: InputDecoration(labelText: tr('Select Property *'), border: OutlineInputBorder()),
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
                    decoration: InputDecoration(labelText: tr('Select Vacant Room *'), border: OutlineInputBorder()),
                    items: vacantRooms
                        .map((r) => DropdownMenuItem(
                              value: r.id,
                              child: Text(trp('Unit {0} (TZS {1})', [r.roomNumber, r.rentAmount.toInt()])),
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
                  PhotoField(
                    kind: ImageKind.tenant,
                    ownerId: photoId!,
                    path: photoPath,
                    circular: true,
                    label: tr('Tenant photo'),
                    hint: tr('Optional. Used on the tenant record and the contract.'),
                    onChanged: (path) => setState(() => photoPath = path),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: firstNameController,
                          decoration: InputDecoration(labelText: tr('First Name *'), border: OutlineInputBorder()),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: TextField(
                          controller: lastNameController,
                          decoration: InputDecoration(labelText: tr('Last Name *'), border: OutlineInputBorder()),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  // Asked here because not asking is what made every new
                  // tenant appear overdue the moment they were created: rent
                  // accrues from the start date, and the first month is
                  // usually handed over at the door before the app hears of
                  // it. Ticked, it is recorded as an ordinary rent payment —
                  // receipt number and all — so the web, the SMS and the
                  // database all see the same money.
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    dense: true,
                    value: firstRentSettled,
                    onChanged: (v) => setState(() => firstRentSettled = v ?? false),
                    title: Text(tr('First month already paid')),
                    subtitle: Text(
                      tr('Records one month’s rent as paid, with a receipt.'),
                      style: TextStyle(fontSize: 11.5),
                    ),
                  ),
                  if (firstRentSettled) ...[
                    const SizedBox(height: 4),
                    DropdownButtonFormField<PaymentMethod>(
                      initialValue: firstRentMethod,
                      decoration: InputDecoration(
                        labelText: tr('Paid by'),
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        DropdownMenuItem(value: PaymentMethod.cash, child: Text(tr('💵 Cash'))),
                        DropdownMenuItem(value: PaymentMethod.mpesa, child: Text(tr('📱 M-Pesa (Vodacom)'))),
                        DropdownMenuItem(value: PaymentMethod.tigopesa, child: Text(tr('📱 TigoPesa'))),
                        DropdownMenuItem(value: PaymentMethod.airtelmoney, child: Text(tr('📱 Airtel Money'))),
                        DropdownMenuItem(value: PaymentMethod.bankTransfer, child: Text(tr('🏦 Bank Transfer'))),
                      ],
                      onChanged: (v) {
                        if (v != null) setState(() => firstRentMethod = v);
                      },
                    ),
                  ],
                  const SizedBox(height: 8),
                  TextField(
                    controller: phoneController,
                    decoration: InputDecoration(
                      labelText: tr('Phone Number'),
                      hintText: '+255...',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: emailController,
                    decoration: InputDecoration(labelText: tr('Email Address (Optional)'), border: OutlineInputBorder()),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: rentController,
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(
                      labelText: tr('Agreed Monthly Rent (TZS) *'),
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  // The start date is the only date the landlord picks, and it
                  // does double duty: rent is charged from it, and it sets the
                  // day of the month rent falls due from then on. There is no
                  // separate "rent due day" to fill in and get wrong.
                  InputDecorator(
                    decoration: InputDecoration(
                      labelText: tr('Tenancy Start Date *'),
                      helperText: tr('The day you hand over the room.'),
                      border: OutlineInputBorder(),
                    ),
                    child: InkWell(
                      onTap: () async {
                        final picked = await showDatePicker(
                          context: context,
                          initialDate: startDate,
                          firstDate: DateTime(DateTime.now().year - 5),
                          lastDate: DateTime(DateTime.now().year + 5),
                        );
                        if (picked != null) setState(() => startDate = picked);
                      },
                      child: Row(
                        children: [
                          const Icon(Icons.event_rounded, size: 18),
                          const SizedBox(width: 8),
                          Text(DateFormat('d MMMM yyyy').format(startDate)),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'Rent will be due ${_dueDayPhrase(startDate.day)}.',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogCtx),
              child: Text(tr('Cancel')),
            ),
            ElevatedButton(
              onPressed: () async {
                final first = firstNameController.text.trim();
                final last = lastNameController.text.trim();
                final rent = parseAmount(rentController.text) ?? 0.0;

                if (selectedHouseId == null || selectedRoomId == null || first.isEmpty || last.isEmpty || rent <= 0) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(tr('Please select property, room, and enter name and rent.'))),
                  );
                  return;
                }

                Navigator.pop(dialogCtx);
                final tenantService = context.read<SupabaseTenantService>();
                final houseService = context.read<SupabaseHouseService>();
                final paymentService = context.read<SupabasePaymentService>();
                final messenger = ScaffoldMessenger.of(screenContext);

                final created = await tenantService.assignTenant(
                  houseId: selectedHouseId!,
                  roomId: selectedRoomId!,
                  firstName: first,
                  lastName: last,
                  phone: phoneController.text.trim().isEmpty ? null : phoneController.text.trim(),
                  email: emailController.text.trim().isEmpty ? null : emailController.text.trim(),
                  monthlyRent: rent,
                  startDate: startDate,
                  photoPath: photoPath,
                );

                if (created == null) {
                  if (screenContext.mounted) {
                    showAppError(
                      screenContext,
                      tenantService.lastError ??
                          AppError(message: tr('Could not add that tenant.')),
                    );
                  }
                  return;
                }

                // The first month, when it was handed over at the door, is a
                // real rent payment: one month at the agreed rent, through
                // record_payment, so it carries a receipt number and every
                // balance — here, on the web, in the database — counts it.
                // Dated the day they moved in when that has passed, and now
                // when the money came ahead of the move.
                var firstRentRecorded = false;
                if (firstRentSettled) {
                  final today = DateTime.now();
                  final moveIn = DateTime(startDate.year, startDate.month, startDate.day);
                  final paidOn = moveIn.isBefore(DateTime(today.year, today.month, today.day))
                      ? DateTime(moveIn.year, moveIn.month, moveIn.day, 12)
                      : today;
                  final payment = await paymentService.recordPayment(
                    tenantId: created.id,
                    amount: rent,
                    paymentType: PaymentType.rent,
                    paymentMethod: firstRentMethod,
                    notes: 'First month, paid on moving in',
                    paymentDate: paidOn,
                  );
                  firstRentRecorded = payment != null;
                  if (payment == null) {
                    final why = paymentService.errorMessage;
                    messenger.showSnackBar(SnackBar(
                      content: Text(
                        '${tr('The tenant was added, but the first month’s rent was not recorded. Record it from Payments.')}'
                        '${why == null ? '' : '\n$why'}',
                      ),
                      backgroundColor: AppColors.danger,
                      duration: const Duration(seconds: 6),
                    ));
                  }
                }

                // Refresh: occupancy, and the tenant with their first payment.
                await Future.wait([
                  houseService.fetchHouses(),
                  if (firstRentSettled) tenantService.fetchTenants(),
                ]);

                // Only when no first payment was recorded. Otherwise the
                // reminder would arrive to tell the landlord about a payment
                // they have already accounted for, which is the fastest way to
                // teach someone to ignore notifications.
                if (!firstRentRecorded) {
                  final granted = await NotificationService.ensurePermission();
                  if (granted) {
                    await NotificationService.remindToRecordRent(
                      tenantId: created.id,
                      tenantName: created.firstName,
                      roomLabel: 'Their room',
                    );
                  }
                }

                if (firstRentRecorded || !firstRentSettled) {
                  messenger.showSnackBar(
                    SnackBar(content: Text(trp('Tenant {0} allocated successfully!', [created.fullName]))),
                  );
                }
              },
              child: Text(tr('Assign Tenant')),
            ),
          ],
        );
      },
    ),
  );
}

class TenantsScreen extends StatefulWidget {
  const TenantsScreen({super.key});

  @override
  State<TenantsScreen> createState() => _TenantsScreenState();
}

class _TenantsScreenState extends State<TenantsScreen> {
  final _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  /// Matches the name, the phone, and the building and room they are in.
  ///
  /// The room matters as much as the name: a landlord is as likely to be
  /// holding a receipt that says "Unit 4B" as one that says who lives there.
  bool _matches(Tenant t, House? house, Room? room) {
    final q = _query.trim().toLowerCase();
    if (q.isEmpty) return true;
    final haystack = [
      t.fullName,
      t.phone ?? '',
      t.email ?? '',
      house?.name ?? '',
      room?.roomNumber ?? '',
    ].join(' ').toLowerCase();
    return haystack.contains(q);
  }

  @override
  Widget build(BuildContext context) {
    final tenantService = context.watch<SupabaseTenantService>();
    final houseService = context.watch<SupabaseHouseService>();
    final tenants = tenantService.tenants;

    // Resolved once, here, rather than inside the builder: the filter needs
    // the house and room anyway, so looking them up twice would be waste.
    final rows = [
      for (final t in tenants)
        () {
          // findHouse/findRoom rather than the active list: a former tenant
          // keeps the name of the property they lived in even after it was
          // archived, and the room from their last payment once vacating
          // has cleared their room.
          final house = houseService.findHouse(t.houseId);
          final room = houseService.findRoom(t.lastRoomId);
          return (tenant: t, house: house, room: room);
        }()
    ];
    final shown = rows.where((r) => _matches(r.tenant, r.house, r.room)).toList();

    return Scaffold(
      body: tenantService.isLoading
          ? const Center(child: CircularProgressIndicator())
          : tenants.isEmpty
              ? _empty(context)
              : Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 16, 20, 10),
                      child: SearchField(
                        controller: _search,
                        hint: tr('Search by name, phone, property or room'),
                        onChanged: (v) => setState(() => _query = v),
                      ),
                    ),
                    Expanded(
                      child: shown.isEmpty
                          ? NoSearchResults(
                              message:
                                  trp('No tenant matches “{0}”.', [_query]),
                              clearLabel: tr('Clear search'),
                              onClear: () {
                                _search.clear();
                                setState(() => _query = '');
                              },
                            )
                          : ListView.separated(
                              // Clear of the floating button.
                              padding:
                                  const EdgeInsets.fromLTRB(20, 4, 20, 96),
                              itemCount: shown.length,
                              separatorBuilder: (_, __) =>
                                  const SizedBox(height: 12),
                              itemBuilder: (context, index) {
                                final r = shown[index];
                                return TenantCard(
                                  tenant: r.tenant,
                                  houseName: r.house?.name,
                                  roomNumber: r.room == null
                                      ? null
                                      : trp('Unit {0}', [r.room!.roomNumber]),
                                  onTap: () =>
                                      showTenantActions(context, r.tenant),
                                  onMenu: () =>
                                      showTenantActions(context, r.tenant),
                                );
                              },
                            ),
                    ),
                  ],
                ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => showAssignTenantDialog(context),
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: Text(tr('Assign Tenant')),
      ),
    );
  }

  Widget _empty(BuildContext context) {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(Icons.people_outline_rounded,
              size: 64, color: AppColors.borderStrong),
          const SizedBox(height: 16),
          Text(
            tr('No Tenants Registered'),
            style: Theme.of(context)
                .textTheme
                .titleLarge
                ?.copyWith(color: AppColors.text2),
          ),
          const SizedBox(height: 8),
          Text(
            tr('Assign tenants to vacant rooms to track rent and payments.'),
            style: TextStyle(color: AppColors.text3),
          ),
          const SizedBox(height: 20),
          ElevatedButton.icon(
            onPressed: () => showAssignTenantDialog(context),
            icon: const Icon(Icons.person_add_rounded),
            label: Text(tr('Assign Tenant')),
          ),
        ],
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
            title: Text(tr('Send on WhatsApp')),
            enabled: hasPhone,
            onTap: () => Navigator.pop(sheetContext, ReminderChannel.whatsapp),
          ),
          ListTile(
            leading: const Icon(Icons.sms_outlined),
            title: Text(tr('Send by SMS')),
            enabled: hasPhone,
            onTap: () => Navigator.pop(sheetContext, ReminderChannel.sms),
          ),
          ListTile(
            leading: const Icon(Icons.mail_outline),
            title: Text(tr('Send by email')),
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
      content: Text(trp('Could not open {0}.', [channel.label])),
    ));
  }
}

/// What a tenant card opens: the three things a landlord does to a tenancy.
///
/// These used to be three buttons crammed along the bottom of every card,
/// which on a phone left each one about 90dp wide and pushed the figures —
/// the rent, the balance — off the bottom of the card. A sheet costs one tap
/// and gives the card back to the information.
void showTenantActions(BuildContext context, Tenant tenant) {
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheetCtx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Text(tenant.fullName,
                style: const TextStyle(
                    fontSize: 16, fontWeight: FontWeight.w700)),
          ),
          ListTile(
            leading: const Icon(Icons.payment_rounded, color: AppColors.green700),
            title: Text(tr('Record a payment')),
            subtitle: Text(tenant.balanceDue > 0
                ? 'Owes TZS ${tenant.balanceDue.toInt()}'
                : 'Up to date'),
            onTap: () {
              Navigator.pop(sheetCtx);
              showRecordPaymentDialog(
                context,
                initialTenantId: tenant.id,
                initialHouseId: tenant.houseId,
                initialRoomId: tenant.roomId,
                // What they owe; if square, a month — unless they have moved
                // out, when there is no next month to pay.
                defaultAmount: tenant.balanceDue > 0
                    ? tenant.balanceDue
                    : (tenant.isActive ? tenant.monthlyRent : null),
              );
            },
          ),
          if (tenant.isOverdue)
            ListTile(
              leading: const Icon(Icons.sms_outlined, color: AppColors.green700),
              title: Text(tr('Remind by SMS')),
              subtitle: Text(tr('Sent from TENANCY, and logged')),
              onTap: () {
                Navigator.pop(sheetCtx);
                TenantSms.remind(context, tenant);
              },
            ),
          ListTile(
            leading: const Icon(Icons.campaign_outlined),
            title: Text(tr('Send a message')),
            subtitle: Text(tr('Write something to this tenant only')),
            onTap: () {
              Navigator.pop(sheetCtx);
              TenantSms.announce(context, tenant);
            },
          ),
          if (tenant.isOverdue)
            ListTile(
              leading: const Icon(Icons.forward_to_inbox_outlined),
              title: Text(tr('Chase from my phone')),
              subtitle: Text(tr('Opens WhatsApp, SMS or mail — free')),
              onTap: () {
                Navigator.pop(sheetCtx);
                _remindTenant(context, tenant);
              },
            ),
          if (tenant.status == TenantStatus.active && tenant.roomId != null)
            ListTile(
              leading: const Icon(Icons.logout_rounded, color: AppColors.warn),
              title: Text(tr('Move out'),
                  style: TextStyle(color: AppColors.warn)),
              subtitle: Text(tr('Ends the tenancy and frees the room')),
              onTap: () async {
                Navigator.pop(sheetCtx);
                final confirmed = await showDialog<bool>(
                  context: context,
                  builder: (ctx) => AlertDialog(
                    title: Text(tr('Move this tenant out?')),
                    content: Text(
                        '${tenant.fullName} is checked out and the room becomes '
                        'vacant. Their record and receipts are kept.'),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(ctx, false),
                          child: Text(tr('Cancel'))),
                      TextButton(
                        style: TextButton.styleFrom(
                            foregroundColor: AppColors.danger),
                        onPressed: () => Navigator.pop(ctx, true),
                        child: Text(tr('Move out')),
                      ),
                    ],
                  ),
                );
                if (confirmed != true || !context.mounted) return;
                final tenantService = context.read<SupabaseTenantService>();
                final ok = await tenantService.vacateTenant(
                      tenantId: tenant.id,
                      roomId: tenant.roomId!,
                      houseId: tenant.houseId,
                    );
                if (!context.mounted) return;
                if (!ok) {
                  showAppError(
                    context,
                    tenantService.lastError ??
                        AppError(message: tr('Could not move out tenant.')),
                  );
                  return;
                }
                await context.read<SupabaseHouseService>().fetchHouses();
              },
            ),
          const SizedBox(height: 8),
        ],
      ),
    ),
  );
}
