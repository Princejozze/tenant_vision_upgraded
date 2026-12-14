import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/tenant.dart';
import '../models/utility.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/supabase_utility_service.dart';
import '../utils/app_errors.dart';
import '../utils/money.dart';
import '../utils/natural_order.dart';
import '../widgets/upgrade_prompt.dart';

/// One tenant a bill can be split between, with the room that orders them.
typedef _BillTenant = ({Tenant tenant, String room});

/// Utilities — the Flutter counterpart of `landing/utilities.html`.
///
/// Ported from the legacy `house_utilities_screen.dart` and
/// `split_bill_dialog.dart`: utility types per property, and bills split across
/// the tenants living in that property.
///
/// A bill is split by its type's rule, the same rule the web app uses and the
/// database checks (see [SupabaseUtilityService]): whole shillings, every
/// share above zero, the shares adding up to the total exactly.
class UtilitiesScreen extends StatefulWidget {
  const UtilitiesScreen({super.key});

  @override
  State<UtilitiesScreen> createState() => _UtilitiesScreenState();
}

class _UtilitiesScreenState extends State<UtilitiesScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 2, vsync: this);
  final _money = NumberFormat.decimalPattern('en_US');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<SupabaseUtilityService>().fetchAll();
    });
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  String _tzs(num v) => 'TZS ${_money.format(v)}';

  void _say(ScaffoldMessengerState messenger, String text) =>
      messenger.showSnackBar(SnackBar(content: Text(text)));

  @override
  Widget build(BuildContext context) {
    final utilities = context.watch<SupabaseUtilityService>();

    return Column(
      children: [
        TabBar(
          controller: _tabs,
          tabs: const [Tab(text: 'Bills'), Tab(text: 'Utility types')],
        ),
        Expanded(
          child: TabBarView(
            controller: _tabs,
            children: [
              _billsTab(utilities),
              _typesTab(utilities),
            ],
          ),
        ),
      ],
    );
  }

  // --- bills -----------------------------------------------------------------

  Widget _billsTab(SupabaseUtilityService utilities) {
    if (utilities.isLoading && utilities.bills.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (utilities.bills.isEmpty) {
      return _empty(
        icon: Icons.water_drop_outlined,
        title: tr('No utility bills yet'),
        text: utilities.activeTypes.isEmpty
            ? 'First add a utility type — water or electricity — then raise a bill against it.'
            : 'Raise a bill and it is split between the tenants in that property.',
        actionLabel: utilities.activeTypes.isEmpty ? 'Add utility type' : 'New bill',
        onAction: utilities.activeTypes.isEmpty ? _addType : _addBill,
      );
    }

    final houses = context.watch<SupabaseHouseService>();

    return RefreshIndicator(
      onRefresh: utilities.fetchAll,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _summaryRow(utilities),
          const SizedBox(height: 8),
          ...utilities.bills.map((bill) {
            // findHouse: a bill from a property since archived keeps its name.
            final house = houses.findHouse(bill.houseId);
            return Card(
              margin: const EdgeInsets.only(bottom: 12),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${bill.utilityTypeName} · '
                                '${DateFormat('MMM yyyy').format(bill.month)}',
                                style: GoogleFonts.outfit(
                                    fontSize: 15, fontWeight: FontWeight.w600),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                '${house?.name ?? 'Unknown property'} · '
                                '${bill.paidCount} of ${bill.tenantCount} paid',
                                style: GoogleFonts.inter(
                                    fontSize: 12, color: const Color(0xFF64748B)),
                              ),
                            ],
                          ),
                        ),
                        _statusChip(bill.status),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Text(_tzs(bill.totalAmount),
                            style: GoogleFonts.robotoMono(
                                fontSize: 17, fontWeight: FontWeight.w600)),
                        const Spacer(),
                        TextButton(
                          onPressed: () => _openBill(bill),
                          child: Text(tr('Who owes what')),
                        ),
                        IconButton(
                          icon: const Icon(Icons.delete_outline, size: 20),
                          tooltip: tr('Delete bill'),
                          onPressed: () => _deleteBill(bill),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: _addBill,
            icon: const Icon(Icons.add),
            label: Text(tr('New bill')),
          ),
          const SizedBox(height: 40),
        ],
      ),
    );
  }

  Widget _summaryRow(SupabaseUtilityService utilities) {
    Widget cell(String label, String value, Color colour) => Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label,
                  style: GoogleFonts.inter(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 0.8,
                      color: const Color(0xFF94A3B8))),
              const SizedBox(height: 4),
              Text(value,
                  style: GoogleFonts.robotoMono(
                      fontSize: 16, fontWeight: FontWeight.w600, color: colour)),
            ],
          ),
        );

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(
          children: [
            cell('TOTAL BILLED', _tzs(utilities.totalBilled),
                const Color(0xFF0F172A)),
            cell('OUTSTANDING', _tzs(utilities.totalOutstanding),
                utilities.totalOutstanding > 0
                    ? const Color(0xFFB42318)
                    : const Color(0xFF067647)),
          ],
        ),
      ),
    );
  }

  Widget _statusChip(String status) {
    final (label, fg, bg) = switch (status) {
      'settled' => ('Settled', const Color(0xFF067647), const Color(0xFFDCFAE6)),
      'partial' => ('Part paid', const Color(0xFFB54708), const Color(0xFFFEF0C7)),
      _ => ('Unpaid', const Color(0xFFB42318), const Color(0xFFFEE4E2)),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Text(label,
          style: GoogleFonts.inter(
              fontSize: 11.5, fontWeight: FontWeight.w600, color: fg)),
    );
  }

  /// Per-tenant breakdown with a mark-paid toggle on each share.
  Future<void> _openBill(UtilityBill bill) async {
    final tenants = context.read<SupabaseTenantService>();
    final utilities = context.read<SupabaseUtilityService>();

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) => StatefulBuilder(
        builder: (builderContext, setSheetState) {
          final current = utilities.bills.firstWhere(
            (b) => b.id == bill.id,
            orElse: () => bill,
          );

          return SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${current.utilityTypeName} — '
                    '${DateFormat('MMM yyyy').format(current.month)}',
                    style: GoogleFonts.outfit(
                        fontSize: 18, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${_tzs(current.totalAmount)} split between '
                    '${current.tenantCount} tenants',
                    style: GoogleFonts.inter(
                        fontSize: 13, color: const Color(0xFF64748B)),
                  ),
                  const SizedBox(height: 16),
                  Flexible(
                    child: ListView(
                      shrinkWrap: true,
                      children: current.tenantAmounts.entries.map((entry) {
                        final tenant = tenants.tenants
                            .where((t) => t.id == entry.key)
                            .firstOrNull;
                        final paid = current.tenantPaidStatus[entry.key] == true;

                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(tenant?.fullName ?? 'Former tenant'),
                          subtitle: Text(_tzs(entry.value),
                              style: GoogleFonts.robotoMono(fontSize: 12.5)),
                          trailing: TextButton(
                            onPressed: () async {
                              final messenger =
                                  ScaffoldMessenger.of(builderContext);
                              // One flag, flipped in the database — not the
                              // whole map written back from this copy.
                              final ok = await utilities.setTenantPaid(
                                  current.id, entry.key, !paid);
                              if (!ok) {
                                _say(
                                    messenger,
                                    utilities.errorMessage ??
                                        tr('Could not update that share.'));
                              }
                              if (builderContext.mounted) setSheetState(() {});
                            },
                            child: Text(paid ? 'Mark unpaid' : 'Mark paid'),
                          ),
                          leading: Icon(
                            paid ? Icons.check_circle : Icons.circle_outlined,
                            color: paid
                                ? const Color(0xFF067647)
                                : const Color(0xFFCBD5E1),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: () => Navigator.pop(sheetContext),
                      child: Text(tr('Done')),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Future<void> _deleteBill(UtilityBill bill) async {
    final utilities = context.read<SupabaseUtilityService>();
    final messenger = ScaffoldMessenger.of(context);
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(tr('Delete this bill?')),
        content: Text(trp('{0} for {1}, {2}. This cannot be undone.', [
          tr(bill.utilityTypeName),
          DateFormat('MMM yyyy').format(bill.month),
          _tzs(bill.totalAmount),
        ])),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: Text(tr('Cancel'))),
          ElevatedButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: Text(tr('Delete'))),
        ],
      ),
    );
    if (yes != true) return;
    if (!await utilities.deleteBill(bill.id)) {
      _say(messenger,
          utilities.errorMessage ?? tr('Could not delete that bill.'));
    }
  }

  // --- types -----------------------------------------------------------------

  Widget _typesTab(SupabaseUtilityService utilities) {
    final houses = context.watch<SupabaseHouseService>();

    if (utilities.types.isEmpty) {
      return _empty(
        icon: Icons.bolt_outlined,
        title: tr('No utility types yet'),
        text: 'Define what you bill for — water, electricity, rubbish — and how '
            'the cost is shared.',
        actionLabel: 'Add utility type',
        onAction: _addType,
      );
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        ...utilities.types.map((type) {
          final house = houses.findHouse(type.houseId);
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: ListTile(
              leading: Icon(
                type.name.toLowerCase().contains('water')
                    ? Icons.water_drop_outlined
                    : Icons.bolt_outlined,
              ),
              title: Text(type.name),
              subtitle: Text(
                '${house?.name ?? '—'} · ${tr(type.billingType.label)}'
                '${type.isActive ? '' : ' · inactive'}',
                style: GoogleFonts.inter(fontSize: 12),
              ),
              trailing: PopupMenuButton<String>(
                // The values are fixed words, never translated. They used to
                // be tr('edit') and so on, which in Kiswahili became 'hariri'
                // while this compared against 'edit' — so Edit, Make inactive
                // and Delete all silently did nothing.
                onSelected: (value) async {
                  switch (value) {
                    case 'edit':
                      await _addType(existing: type);
                    case 'toggle':
                      await _toggleType(type);
                    case 'delete':
                      await _deleteType(type);
                  }
                },
                itemBuilder: (menuContext) => [
                  PopupMenuItem(value: 'edit', child: Text(tr('Edit'))),
                  PopupMenuItem(
                    value: 'toggle',
                    child: Text(
                        type.isActive ? tr('Make inactive') : tr('Make active')),
                  ),
                  PopupMenuItem(value: 'delete', child: Text(tr('Delete'))),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () => _addType(),
          icon: const Icon(Icons.add),
          label: Text(tr('Add utility type')),
        ),
      ],
    );
  }

  Future<void> _toggleType(UtilityType type) async {
    final utilities = context.read<SupabaseUtilityService>();
    final ok = await utilities.updateType(type.copyWith(isActive: !type.isActive));
    if (!ok && mounted) {
      showAppError(context,
          utilities.lastError ?? AppError(message: tr('Could not save.')));
    }
  }

  /// Deleting a type is asked about first. Bills already raised keep their
  /// name and amounts (utility_type_id is set to null, not cascaded).
  Future<void> _deleteType(UtilityType type) async {
    final utilities = context.read<SupabaseUtilityService>();
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(trp('Delete {0}?', [type.name])),
        content: Text(
          tr('Bills already raised for it are kept, with their amounts.'),
          style: const TextStyle(fontSize: 13.5, height: 1.5),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: Text(tr('Cancel'))),
          TextButton(
            style: TextButton.styleFrom(foregroundColor: const Color(0xFFB42318)),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(tr('Delete')),
          ),
        ],
      ),
    );
    if (yes != true || !mounted) return;

    final ok = await utilities.deleteType(type.id);
    if (!ok && mounted) {
      showAppError(
          context,
          utilities.lastError ??
              AppError(message: tr('Could not delete that utility type.')));
    }
  }

  Future<void> _addType({UtilityType? existing}) async {
    final houses = context.read<SupabaseHouseService>();
    final utilities = context.read<SupabaseUtilityService>();
    final messenger = ScaffoldMessenger.of(context);

    if (houses.houses.isEmpty) {
      messenger.showSnackBar(SnackBar(
          content: Text(tr('Add a property first — utility types belong to one.'))));
      return;
    }

    // An existing type whose property was archived keeps it as a choice, so
    // the dropdown is never handed a value that is not among its items.
    final archivedOwner = existing == null ||
            houses.getHouseById(existing.houseId) != null
        ? null
        : houses.findHouse(existing.houseId);
    final houseChoices = [
      ...houses.houses,
      if (archivedOwner != null) archivedOwner,
    ];

    final name = TextEditingController(text: existing?.name ?? '');
    final amount = TextEditingController(
        text: existing?.defaultAmount?.toStringAsFixed(0) ?? '');
    var houseId = existing?.houseId ?? houses.houses.first.id;
    var billing = existing?.billingType ?? UtilityBillingType.equalSplit;
    var active = existing?.isActive ?? true;

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) => AlertDialog(
          title: Text(existing == null ? 'Add utility type' : 'Edit utility type'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: name,
                  decoration: InputDecoration(
                      labelText: tr('Utility name'),
                      hintText: tr('e.g. Water, Electricity')),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: houseId,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: tr('Property')),
                  items: houseChoices
                      .map((h) =>
                          DropdownMenuItem(value: h.id, child: Text(h.name)))
                      .toList(),
                  onChanged: (v) => setDialogState(() => houseId = v ?? houseId),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<UtilityBillingType>(
                  initialValue: billing,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: tr('How it splits')),
                  items: UtilityBillingType.values
                      .map((b) => DropdownMenuItem(
                          value: b,
                          child: Text(tr(b.label),
                              style: const TextStyle(fontSize: 13))))
                      .toList(),
                  onChanged: (v) => setDialogState(() => billing = v ?? billing),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: amount,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                      labelText: tr('Usual amount per tenant (optional)'),
                      prefixText: 'TZS '),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(tr('Show in new bills')),
                  value: active,
                  onChanged: (v) => setDialogState(() => active = v),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: Text(tr('Cancel'))),
            ElevatedButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: Text(tr('Save'))),
          ],
        ),
      ),
    );

    if (saved != true || name.text.trim().isEmpty) return;

    // Whole shillings, digits only. A share is built from this, and shares
    // are whole shillings — the database refuses anything else.
    double? usual;
    if (amount.text.trim().isNotEmpty) {
      usual = parseAmount(amount.text, wholeShillings: true);
      if (usual == null) {
        _say(messenger,
            tr('Enter the usual amount in whole shillings, digits only.'));
        return;
      }
    }
    if (billing == UtilityBillingType.fixedPerTenant &&
        (usual == null || usual <= 0)) {
      _say(messenger,
          tr('A fixed amount per tenant needs the amount, in whole shillings.'));
      return;
    }

    final type = UtilityType(
      id: existing?.id ?? '',
      houseId: houseId,
      name: name.text.trim(),
      billingType: billing,
      defaultAmount: usual,
      isActive: active,
    );

    final ok = existing == null
        ? await utilities.addType(type)
        : await utilities.updateType(type);
    if (!ok && mounted) {
      showAppError(context,
          utilities.lastError ?? AppError(message: tr('Could not save.')));
    }
  }

  // --- new bill --------------------------------------------------------------

  /// Still living there. 'overdue' and 'grace_period' are legacy statuses for
  /// people who have not left; only vacated and evicted tenants have moved out.
  static bool _isCurrent(Tenant t) =>
      t.status != TenantStatus.vacated && t.status != TenantStatus.evicted;

  /// Did this tenancy overlap the bill month? It started on or before the
  /// month's last day, and either is still running or ended on or after its
  /// first — so a tenant who moved out mid-month is on that month's water.
  /// livedThere() on the web.
  static bool _livedThere(Tenant t, DateTime month) {
    final first = DateTime(month.year, month.month, 1);
    final last = DateTime(month.year, month.month + 1, 0);
    final start = DateTime(t.startDate.year, t.startDate.month, t.startDate.day);
    if (start.isAfter(last)) return false;
    if (_isCurrent(t)) return true;
    final end = t.leaseEndDate;
    return end != null &&
        !DateTime(end.year, end.month, end.day).isBefore(first);
  }

  /// Who a bill for [type] in [month] is split between: everyone who lived in
  /// its property that month, in room-number order ("Room 2" before
  /// "Room 10"), a tenant with no room on file last, then by name, then id —
  /// the order the leftover shillings of an equal split follow, and the same
  /// order as tenantsForMonth() on the web. A former tenant's room is the one
  /// on their last payment.
  List<_BillTenant> _billTenants(UtilityType type, DateTime month) {
    final tenants = context.read<SupabaseTenantService>().tenants;
    final houses = context.read<SupabaseHouseService>();
    final rows = <_BillTenant>[
      for (final t in tenants)
        if (t.houseId == type.houseId && _livedThere(t, month))
          (
            tenant: t,
            room: (houses.findRoom(t.lastRoomId)?.roomNumber ?? '').trim(),
          ),
    ];
    rows.sort((a, b) {
      if (a.room.isNotEmpty && b.room.isEmpty) return -1;
      if (a.room.isEmpty && b.room.isNotEmpty) return 1;
      final byRoom = a.room == b.room ? 0 : compareNatural(a.room, b.room);
      if (byRoom != 0) return byRoom;
      final na = a.tenant.fullName.toLowerCase();
      final nb = b.tenant.fullName.toLowerCase();
      if (na != nb) return na.compareTo(nb) < 0 ? -1 : 1;
      return a.tenant.id.compareTo(b.tenant.id);
    });
    return rows;
  }

  /// The name a share is shown under; a former tenant says so.
  String _who(_BillTenant p) => _isCurrent(p.tenant)
      ? p.tenant.fullName
      : '${p.tenant.fullName} ${tr('(moved out)')}';

  /// Equal and opt-in bills are raised from a total; fixed and custom ones
  /// add up to theirs.
  static bool _asksForTotal(UtilityBillingType b) =>
      b == UtilityBillingType.equalSplit || b == UtilityBillingType.optInOnly;

  Future<void> _addBill() async {
    final utilities = context.read<SupabaseUtilityService>();
    final houses = context.read<SupabaseHouseService>();
    final messenger = ScaffoldMessenger.of(context);

    // Archived properties take no new bills.
    final active = utilities.activeTypes
        .where((t) => houses.getHouseById(t.houseId) != null)
        .toList();
    if (active.isEmpty) {
      _say(messenger, tr('Add a utility type before raising a bill.'));
      return;
    }

    final total = TextEditingController();
    final notes = TextEditingController();
    var typeId = active.first.id;
    var month = DateTime(DateTime.now().year, DateTime.now().month);

    final go = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) {
          final type = active.firstWhere((t) => t.id == typeId);
          return AlertDialog(
            title: Text(tr('New utility bill')),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: typeId,
                    isExpanded: true,
                    decoration: InputDecoration(labelText: tr('Utility')),
                    items: active
                        .map((t) => DropdownMenuItem(
                            value: t.id,
                            child: Text(
                              '${t.name} · ${houses.findHouse(t.houseId)?.name ?? ''}',
                              overflow: TextOverflow.ellipsis,
                            )))
                        .toList(),
                    onChanged: (v) => setDialogState(() => typeId = v ?? typeId),
                  ),
                  const SizedBox(height: 12),
                  if (_asksForTotal(type.billingType))
                    TextField(
                      controller: total,
                      keyboardType: TextInputType.number,
                      decoration: InputDecoration(
                        labelText: tr('Total bill'),
                        prefixText: 'TZS ',
                        helperText: tr('Whole shillings.'),
                      ),
                    )
                  else
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        type.billingType == UtilityBillingType.fixedPerTenant
                            ? trp(
                                'Each tenant pays the usual amount set on this utility: TZS {0}.',
                                [_money.format(type.defaultAmount ?? 0)])
                            : tr('You enter each tenant’s share next. The bill '
                                'total is what they add up to.'),
                        style: GoogleFonts.inter(
                            fontSize: 12.5,
                            height: 1.45,
                            color: const Color(0xFF64748B)),
                      ),
                    ),
                  const SizedBox(height: 12),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(tr('Billing month')),
                    subtitle: Text(DateFormat('MMMM yyyy').format(month)),
                    trailing: const Icon(Icons.calendar_today, size: 18),
                    onTap: () async {
                      final picked = await showDatePicker(
                        context: builderContext,
                        initialDate: month,
                        firstDate: DateTime(2020),
                        lastDate: DateTime(2100),
                      );
                      if (picked != null) {
                        // A bill is for a month; it is stored as the 1st.
                        setDialogState(
                            () => month = DateTime(picked.year, picked.month));
                      }
                    },
                  ),
                  TextField(
                    controller: notes,
                    decoration: InputDecoration(labelText: tr('Notes (optional)')),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(dialogContext, false),
                  child: Text(tr('Cancel'))),
              ElevatedButton(
                  onPressed: () => Navigator.pop(dialogContext, true),
                  child: Text(tr('Next'))),
            ],
          );
        },
      ),
    );

    if (go != true || !mounted) return;

    final type = active.firstWhere((t) => t.id == typeId);
    final people = _billTenants(type, month);
    if (people.isEmpty) {
      _say(messenger,
          tr('That property has no active tenants to split the bill between.'));
      return;
    }

    Map<String, double> split;
    double billTotal;
    switch (type.billingType) {
      case UtilityBillingType.equalSplit:
        final amount = parseAmount(total.text, wholeShillings: true);
        if (amount == null || amount <= 0) {
          _say(messenger,
              tr('Enter the bill total in whole shillings, more than zero.'));
          return;
        }
        billTotal = amount;
        split = SupabaseUtilityService.splitEqually(
            amount, [for (final p in people) p.tenant.id]);
        if (!await _confirmShares(people, split, billTotal,
            note: tr('Split equally. Where it does not divide exactly, the '
                'first tenants by room number pay one shilling more.'))) {
          return;
        }

      case UtilityBillingType.fixedPerTenant:
        final each = type.defaultAmount;
        if (each == null || each <= 0 || each != each.roundToDouble()) {
          _say(messenger,
              tr('Set a whole-shilling amount per tenant on this utility type first.'));
          return;
        }
        split = {for (final p in people) p.tenant.id: each};
        billTotal = each * people.length;
        if (!await _confirmShares(people, split, billTotal,
            note: trp('TZS {0} for each tenant.', [_money.format(each)]))) {
          return;
        }

      case UtilityBillingType.customPerTenant:
        final entered = await _enterShares(people, type);
        if (entered == null) return;
        split = entered;
        billTotal = entered.values.fold(0.0, (s, v) => s + v);

      case UtilityBillingType.optInOnly:
        final amount = parseAmount(total.text, wholeShillings: true);
        if (amount == null || amount <= 0) {
          _say(messenger,
              tr('Enter the bill total in whole shillings, more than zero.'));
          return;
        }
        final picked = await _pickTenants(people, amount);
        if (picked == null) return;
        split = picked;
        billTotal = amount;
    }

    if (!mounted) return;

    // The rules the database will hold the bill to, checked first so the
    // landlord hears about a problem in words rather than as a refusal.
    final problem = SupabaseUtilityService.checkShares(billTotal, split);
    if (problem != null) {
      _say(messenger, tr(problem));
      return;
    }

    final ok = await utilities.addBill(UtilityBill(
      id: '',
      houseId: type.houseId,
      utilityTypeId: type.id,
      utilityTypeName: type.name,
      month: DateTime(month.year, month.month, 1),
      totalAmount: billTotal,
      tenantAmounts: split,
      tenantPaidStatus: {for (final id in split.keys) id: false},
      notes: notes.text.trim().isEmpty ? null : notes.text.trim(),
    ));

    if (!mounted) return;
    if (ok) {
      _say(
          messenger,
          trp('{0} bill raised for {1}.',
              [type.name, DateFormat('MMM yyyy').format(month)]));
    } else {
      final err = utilities.lastError;
      showAppError(
          context,
          err == null
              ? AppError(message: tr('Could not save the bill.'))
              : AppError(code: err.code, message: tr(err.message)));
    }
  }

  /// One tenant and their share, as a row.
  Widget _shareRow(_BillTenant p, double amount) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_who(p),
                      style: GoogleFonts.inter(
                          fontSize: 13.5, fontWeight: FontWeight.w600)),
                  if (p.room.isNotEmpty)
                    Text(trp('Unit {0}', [p.room]),
                        style: GoogleFonts.inter(
                            fontSize: 11.5, color: const Color(0xFF64748B))),
                ],
              ),
            ),
            Text(_tzs(amount),
                style: GoogleFonts.robotoMono(
                    fontSize: 13, fontWeight: FontWeight.w600)),
          ],
        ),
      );

  /// Step two for equal and fixed bills: the shares as they will be saved.
  ///
  /// Read-only. These used to be editable boxes that could be left adding up
  /// to more or less than the bill, and the bill was then saved anyway.
  Future<bool> _confirmShares(
    List<_BillTenant> people,
    Map<String, double> split,
    double total, {
    required String note,
  }) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(tr('Check the split')),
        content: SizedBox(
          width: 420,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(note,
                    style: GoogleFonts.inter(
                        fontSize: 12.5,
                        height: 1.45,
                        color: const Color(0xFF64748B))),
                const SizedBox(height: 8),
                for (final p in people)
                  if (split.containsKey(p.tenant.id))
                    _shareRow(p, split[p.tenant.id]!),
                const Divider(),
                Row(
                  children: [
                    Expanded(
                      child: Text(tr('Total bill'),
                          style: GoogleFonts.inter(
                              fontSize: 13.5, fontWeight: FontWeight.w700)),
                    ),
                    Text(_tzs(total),
                        style: GoogleFonts.robotoMono(
                            fontSize: 14, fontWeight: FontWeight.w700)),
                  ],
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: Text(tr('Cancel'))),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(tr('Raise bill')),
          ),
        ],
      ),
    );
    return ok == true;
  }

  /// Step two for a custom bill: each tenant's share, typed. The total is
  /// what they add up to. An empty share leaves that tenant off the bill —
  /// every share that IS on it must be a whole number of shillings above zero.
  Future<Map<String, double>?> _enterShares(
      List<_BillTenant> people, UtilityType type) {
    final usual = type.defaultAmount;
    final start = usual != null && usual > 0 && usual == usual.roundToDouble()
        ? usual.toStringAsFixed(0)
        : '';
    final controllers = {
      for (final p in people) p.tenant.id: TextEditingController(text: start),
    };

    return showDialog<Map<String, double>>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) {
          // Read every box on each rebuild, in room order.
          final shares = <String, double>{};
          var unreadable = false;
          for (final p in people) {
            final text = controllers[p.tenant.id]!.text.trim();
            if (text.isEmpty) continue;
            final v = parseAmount(text, wholeShillings: true);
            if (v == null) {
              unreadable = true;
            } else if (v > 0) {
              shares[p.tenant.id] = v;
            }
          }
          final sum = shares.values.fold(0.0, (s, v) => s + v);
          final canRaise = !unreadable && shares.isNotEmpty;

          return AlertDialog(
            title: Text(tr('Each tenant’s share')),
            content: SizedBox(
              width: 420,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr('Leave a share empty to leave that tenant off this bill.'),
                      style: GoogleFonts.inter(
                          fontSize: 12.5,
                          height: 1.45,
                          color: const Color(0xFF64748B)),
                    ),
                    const SizedBox(height: 12),
                    for (final p in people)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TextField(
                          controller: controllers[p.tenant.id],
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDialogState(() {}),
                          decoration: InputDecoration(
                            labelText: p.room.isEmpty
                                ? _who(p)
                                : '${_who(p)} · ${trp('Unit {0}', [p.room])}',
                            prefixText: 'TZS ',
                          ),
                        ),
                      ),
                    Text(
                      unreadable
                          ? tr('Shares are whole shillings, in digits only.')
                          : trp('Bill total: {0}', [_tzs(sum)]),
                      style: GoogleFonts.inter(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: unreadable
                            ? const Color(0xFFB54708)
                            : const Color(0xFF067647),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(dialogContext),
                  child: Text(tr('Cancel'))),
              ElevatedButton(
                onPressed: canRaise
                    ? () => Navigator.pop(dialogContext, shares)
                    : null,
                child: Text(tr('Raise bill')),
              ),
            ],
          );
        },
      ),
    );
  }

  /// Step two for an opt-in bill: the landlord ticks who it is for — nobody
  /// is ticked to begin with — and it is split equally between them, the
  /// shares shown as the boxes are ticked.
  Future<Map<String, double>?> _pickTenants(
      List<_BillTenant> people, double total) {
    final ticked = <String>{};

    return showDialog<Map<String, double>>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) {
          final chosen = [
            for (final p in people)
              if (ticked.contains(p.tenant.id)) p.tenant.id,
          ];
          final split = SupabaseUtilityService.splitEqually(total, chosen);
          // Fewer shillings than tenants would leave someone a share of 0.
          final tooSmall = split.values.any((v) => v <= 0);

          return AlertDialog(
            title: Text(tr('Who is this bill for?')),
            content: SizedBox(
              width: 420,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tr('Tick the tenants this bill is for. It is split '
                          'equally between them.'),
                      style: GoogleFonts.inter(
                          fontSize: 12.5,
                          height: 1.45,
                          color: const Color(0xFF64748B)),
                    ),
                    const SizedBox(height: 8),
                    for (final p in people)
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        dense: true,
                        value: ticked.contains(p.tenant.id),
                        onChanged: (v) => setDialogState(() {
                          if (v == true) {
                            ticked.add(p.tenant.id);
                          } else {
                            ticked.remove(p.tenant.id);
                          }
                        }),
                        title: Text(_who(p)),
                        subtitle: p.room.isEmpty
                            ? null
                            : Text(trp('Unit {0}', [p.room])),
                        secondary: split.containsKey(p.tenant.id)
                            ? Text(_tzs(split[p.tenant.id]!),
                                style: GoogleFonts.robotoMono(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600))
                            : null,
                      ),
                    const SizedBox(height: 8),
                    Text(
                      trp('Bill total: {0}', [_tzs(total)]),
                      style: GoogleFonts.inter(
                          fontSize: 12.5, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(dialogContext),
                  child: Text(tr('Cancel'))),
              ElevatedButton(
                onPressed: chosen.isEmpty || tooSmall
                    ? null
                    : () => Navigator.pop(dialogContext, split),
                child: Text(tr('Raise bill')),
              ),
            ],
          );
        },
      ),
    );
  }

  // --- shared ----------------------------------------------------------------

  Widget _empty({
    required IconData icon,
    required String title,
    required String text,
    required String actionLabel,
    required VoidCallback onAction,
  }) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 44, color: const Color(0xFF94A3B8)),
            const SizedBox(height: 16),
            Text(title,
                style:
                    GoogleFonts.outfit(fontSize: 17, fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            Text(text,
                textAlign: TextAlign.center,
                style: GoogleFonts.inter(
                    fontSize: 13, color: const Color(0xFF64748B), height: 1.5)),
            const SizedBox(height: 20),
            ElevatedButton(onPressed: onAction, child: Text(actionLabel)),
          ],
        ),
      ),
    );
  }
}
