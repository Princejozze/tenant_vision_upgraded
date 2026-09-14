import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/tenant.dart';
import '../models/utility.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/supabase_utility_service.dart';

/// Utilities — the Flutter counterpart of `landing/utilities.html`.
///
/// Ported from the legacy `house_utilities_screen.dart` and
/// `split_bill_dialog.dart`: utility types per property, and bills split across
/// the tenants living in that property.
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
        title: 'No utility bills yet',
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
            final house = houses.getHouseById(bill.houseId);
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
                          child: const Text('Who owes what'),
                        ),
                        IconButton(
                          icon: const Icon(Icons.delete_outline, size: 20),
                          tooltip: 'Delete bill',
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
            label: const Text('New bill'),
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
                              await utilities.setTenantPaid(
                                  current.id, entry.key, !paid);
                              setSheetState(() {});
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
                      child: const Text('Done'),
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
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Delete this bill?'),
        content: Text('${bill.utilityTypeName} for '
            '${DateFormat('MMM yyyy').format(bill.month)}, '
            '${_tzs(bill.totalAmount)}. This cannot be undone.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Cancel')),
          ElevatedButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: const Text('Delete')),
        ],
      ),
    );
    if (yes == true) await utilities.deleteBill(bill.id);
  }

  // --- types -----------------------------------------------------------------

  Widget _typesTab(SupabaseUtilityService utilities) {
    final houses = context.watch<SupabaseHouseService>();

    if (utilities.types.isEmpty) {
      return _empty(
        icon: Icons.bolt_outlined,
        title: 'No utility types yet',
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
          final house = houses.getHouseById(type.houseId);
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
                '${house?.name ?? '—'} · ${type.billingType.label}'
                '${type.isActive ? '' : ' · inactive'}',
                style: GoogleFonts.inter(fontSize: 12),
              ),
              trailing: PopupMenuButton<String>(
                onSelected: (value) async {
                  if (value == 'edit') {
                    _addType(existing: type);
                  } else if (value == 'toggle') {
                    await utilities
                        .updateType(type.copyWith(isActive: !type.isActive));
                  } else if (value == 'delete') {
                    await utilities.deleteType(type.id);
                  }
                },
                itemBuilder: (menuContext) => [
                  const PopupMenuItem(value: 'edit', child: Text('Edit')),
                  PopupMenuItem(
                    value: 'toggle',
                    child: Text(type.isActive ? 'Make inactive' : 'Make active'),
                  ),
                  const PopupMenuItem(value: 'delete', child: Text('Delete')),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () => _addType(),
          icon: const Icon(Icons.add),
          label: const Text('Add utility type'),
        ),
      ],
    );
  }

  Future<void> _addType({UtilityType? existing}) async {
    final houses = context.read<SupabaseHouseService>();
    final utilities = context.read<SupabaseUtilityService>();
    final messenger = ScaffoldMessenger.of(context);

    if (houses.houses.isEmpty) {
      messenger.showSnackBar(const SnackBar(
          content: Text('Add a property first — utility types belong to one.')));
      return;
    }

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
                  decoration: const InputDecoration(
                      labelText: 'Utility name',
                      hintText: 'e.g. Water, Electricity'),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: houseId,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Property'),
                  items: houses.houses
                      .map((h) =>
                          DropdownMenuItem(value: h.id, child: Text(h.name)))
                      .toList(),
                  onChanged: (v) => setDialogState(() => houseId = v ?? houseId),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<UtilityBillingType>(
                  initialValue: billing,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'How it splits'),
                  items: UtilityBillingType.values
                      .map((b) => DropdownMenuItem(
                          value: b,
                          child: Text(b.label,
                              style: const TextStyle(fontSize: 13))))
                      .toList(),
                  onChanged: (v) => setDialogState(() => billing = v ?? billing),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: amount,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                      labelText: 'Usual amount per tenant (optional)',
                      prefixText: 'TZS '),
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Show in new bills'),
                  value: active,
                  onChanged: (v) => setDialogState(() => active = v),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Cancel')),
            ElevatedButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Save')),
          ],
        ),
      ),
    );

    if (saved != true || name.text.trim().isEmpty) return;

    final type = UtilityType(
      id: existing?.id ?? '',
      houseId: houseId,
      name: name.text.trim(),
      billingType: billing,
      defaultAmount: double.tryParse(amount.text.replaceAll(RegExp(r'[^\d.]'), '')),
      isActive: active,
    );

    final ok = existing == null
        ? await utilities.addType(type)
        : await utilities.updateType(type);
    if (!ok) {
      messenger.showSnackBar(
          SnackBar(content: Text(utilities.errorMessage ?? 'Could not save.')));
    }
  }

  // --- new bill --------------------------------------------------------------

  Future<void> _addBill() async {
    final utilities = context.read<SupabaseUtilityService>();
    final tenants = context.read<SupabaseTenantService>();
    final messenger = ScaffoldMessenger.of(context);

    final active = utilities.activeTypes;
    if (active.isEmpty) {
      messenger.showSnackBar(const SnackBar(
          content: Text('Add a utility type before raising a bill.')));
      return;
    }

    final total = TextEditingController();
    final notes = TextEditingController();
    var typeId = active.first.id;
    var month = DateTime(DateTime.now().year, DateTime.now().month);

    final go = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) => AlertDialog(
          title: const Text('New utility bill'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: typeId,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Utility'),
                  items: active
                      .map((t) =>
                          DropdownMenuItem(value: t.id, child: Text(t.name)))
                      .toList(),
                  onChanged: (v) => setDialogState(() => typeId = v ?? typeId),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: total,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                      labelText: 'Total bill', prefixText: 'TZS '),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Billing month'),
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
                      setDialogState(
                          () => month = DateTime(picked.year, picked.month));
                    }
                  },
                ),
                TextField(
                  controller: notes,
                  decoration: const InputDecoration(labelText: 'Notes (optional)'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Cancel')),
            ElevatedButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Next')),
          ],
        ),
      ),
    );

    if (go != true) return;

    final amount = double.tryParse(total.text.replaceAll(RegExp(r'[^\d.]'), ''));
    if (amount == null || amount <= 0) {
      messenger.showSnackBar(
          const SnackBar(content: Text('Enter an amount greater than zero.')));
      return;
    }

    final type = active.firstWhere((t) => t.id == typeId);
    final inHouse = tenants.tenants
        .where((t) => t.houseId == type.houseId && t.status == TenantStatus.active)
        .toList();

    if (inHouse.isEmpty) {
      messenger.showSnackBar(const SnackBar(
          content:
              Text('That property has no active tenants to split the bill between.')));
      return;
    }

    final split = SupabaseUtilityService.splitEqually(
        amount, inHouse.map((t) => t.id).toList());

    if (!mounted) return;
    final confirmed = await _confirmSplit(inHouse, split, amount);
    if (confirmed != true) return;

    final ok = await utilities.addBill(UtilityBill(
      id: '',
      houseId: type.houseId,
      utilityTypeId: type.id,
      utilityTypeName: type.name,
      month: month,
      totalAmount: amount,
      tenantAmounts: split,
      tenantPaidStatus: {for (final t in inHouse) t.id: false},
      notes: notes.text.trim().isEmpty ? null : notes.text.trim(),
    ));

    messenger.showSnackBar(SnackBar(
      content: Text(ok
          ? '${type.name} bill raised for ${DateFormat('MMM yyyy').format(month)}.'
          : utilities.errorMessage ?? 'Could not save the bill.'),
    ));
  }

  /// Step two: show each share and let the landlord adjust it, with a running
  /// total so the parts always add up to the bill.
  Future<bool?> _confirmSplit(
    List<Tenant> tenants,
    Map<String, double> split,
    double total,
  ) {
    final controllers = {
      for (final t in tenants)
        t.id: TextEditingController(text: split[t.id]!.toStringAsFixed(0)),
    };

    return showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) {
          var sum = 0.0;
          for (final c in controllers.values) {
            sum += double.tryParse(c.text.replaceAll(RegExp(r'[^\d.]'), '')) ?? 0;
          }
          final diff = (sum - total);

          return AlertDialog(
            title: const Text('Check the split'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ...tenants.map((t) => Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: TextField(
                          controller: controllers[t.id],
                          keyboardType: TextInputType.number,
                          onChanged: (_) => setDialogState(() {}),
                          decoration: InputDecoration(
                              labelText: t.fullName, prefixText: 'TZS '),
                        ),
                      )),
                  Text(
                    diff.abs() < 0.5
                        ? 'Shares total ${_tzs(sum)} — balanced.'
                        : diff > 0
                            ? 'Shares total ${_tzs(sum)} — ${_tzs(diff)} too much.'
                            : 'Shares total ${_tzs(sum)} — ${_tzs(-diff)} short.',
                    style: GoogleFonts.inter(
                      fontSize: 12.5,
                      color: diff.abs() < 0.5
                          ? const Color(0xFF067647)
                          : const Color(0xFFB54708),
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(dialogContext, false),
                  child: const Text('Cancel')),
              ElevatedButton(
                onPressed: () {
                  for (final t in tenants) {
                    split[t.id] = double.tryParse(controllers[t.id]!
                            .text
                            .replaceAll(RegExp(r'[^\d.]'), '')) ??
                        0;
                  }
                  Navigator.pop(dialogContext, true);
                },
                child: const Text('Raise bill'),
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
