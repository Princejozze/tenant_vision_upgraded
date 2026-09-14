import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/payment.dart';
import '../services/expense_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';

/// Reports — income, expenses and net profit.
///
/// Ported from `financial_screen.dart` / `analytics_screen.dart`, keeping their
/// Monthly / Yearly toggle. Tables only, no charts: the design system rules them
/// out, and a landlord reconciling shillings wants the exact figure anyway.
class ReportsScreen extends StatefulWidget {
  const ReportsScreen({super.key});

  @override
  State<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends State<ReportsScreen> {
  bool _monthly = true;
  final _money = NumberFormat.decimalPattern('en_US');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<ExpenseService>().fetchExpenses();
    });
  }

  String _tzs(num v) => 'TZS ${_money.format(v)}';

  String _key(DateTime d) => _monthly
      ? '${d.year}-${d.month.toString().padLeft(2, '0')}'
      : '${d.year}';

  String _label(String key) {
    if (!_monthly) return key;
    final parts = key.split('-');
    return DateFormat('MMM yyyy')
        .format(DateTime(int.parse(parts[0]), int.parse(parts[1])));
  }

  @override
  Widget build(BuildContext context) {
    final payments = context.watch<SupabasePaymentService>();
    final expenses = context.watch<ExpenseService>();
    final houses = context.watch<SupabaseHouseService>();
    final tenants = context.watch<SupabaseTenantService>();

    // Bucket income and expenses by period.
    final buckets = <String, _Bucket>{};
    for (final p in payments.payments) {
      if (p.status != PaymentStatus.completed) continue;
      final b = buckets.putIfAbsent(_key(p.paymentDate), () => _Bucket());
      b.income += p.amount;
      b.count += 1;
    }
    for (final e in expenses.expenses) {
      buckets.putIfAbsent(_key(e.date), () => _Bucket()).expenses += e.amount;
    }

    final keys = buckets.keys.toList()..sort((a, b) => b.compareTo(a));
    final totalIncome = buckets.values.fold(0.0, (s, b) => s + b.income);
    final totalExpenses = buckets.values.fold(0.0, (s, b) => s + b.expenses);
    final outstanding = tenants.totalOverdueAmount;

    return RefreshIndicator(
      onRefresh: () async {
        await payments.fetchPayments();
        await expenses.fetchExpenses();
      },
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _summary(totalIncome, totalExpenses, outstanding),
          const SizedBox(height: 16),

          Row(
            children: [
              Text('Income and expenses',
                  style: GoogleFonts.outfit(
                      fontSize: 16, fontWeight: FontWeight.w600)),
              const Spacer(),
              SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: true, label: Text('Monthly')),
                  ButtonSegment(value: false, label: Text('Yearly')),
                ],
                selected: {_monthly},
                onSelectionChanged: (s) => setState(() => _monthly = s.first),
              ),
            ],
          ),
          const SizedBox(height: 12),

          if (keys.isEmpty)
            _emptyCard(
              'Nothing to report yet',
              'Once you record payments and expenses, they are summarised here.',
            )
          else
            Card(
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: DataTable(
                  columnSpacing: 22,
                  columns: [
                    DataColumn(label: Text(_monthly ? 'Month' : 'Year')),
                    const DataColumn(label: Text('Payments'), numeric: true),
                    const DataColumn(label: Text('Income'), numeric: true),
                    const DataColumn(label: Text('Expenses'), numeric: true),
                    const DataColumn(label: Text('Net profit'), numeric: true),
                  ],
                  rows: keys.map((k) {
                    final b = buckets[k]!;
                    final net = b.income - b.expenses;
                    return DataRow(cells: [
                      DataCell(Text(_label(k))),
                      DataCell(Text('${b.count}')),
                      DataCell(Text(_money.format(b.income),
                          style: GoogleFonts.robotoMono(fontSize: 12.5))),
                      DataCell(Text(
                          b.expenses == 0 ? '—' : _money.format(b.expenses),
                          style: GoogleFonts.robotoMono(fontSize: 12.5))),
                      DataCell(Text(_money.format(net),
                          style: GoogleFonts.robotoMono(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: net >= 0
                                  ? const Color(0xFF067647)
                                  : const Color(0xFFB42318)))),
                    ]);
                  }).toList(),
                ),
              ),
            ),

          const SizedBox(height: 24),
          Row(
            children: [
              Text('Expenses',
                  style: GoogleFonts.outfit(
                      fontSize: 16, fontWeight: FontWeight.w600)),
              const Spacer(),
              TextButton.icon(
                onPressed: _addExpense,
                icon: const Icon(Icons.add, size: 18),
                label: const Text('Add expense'),
              ),
            ],
          ),
          const SizedBox(height: 8),

          if (expenses.expenses.isEmpty)
            _emptyCard(
              'No expenses recorded',
              'Add repairs, levies and salaries to see true net profit.',
            )
          else
            ...expenses.expenses.map((e) {
              final house = e.houseId == null
                  ? null
                  : houses.getHouseById(e.houseId!);
              return Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  leading: const Icon(Icons.receipt_outlined),
                  title: Text(e.category),
                  subtitle: Text(
                    '${DateFormat('d MMM yyyy').format(e.date)}'
                    '${house == null ? '' : ' · ${house.name}'}'
                    '${(e.notes ?? '').isEmpty ? '' : ' · ${e.notes}'}',
                    style: GoogleFonts.inter(fontSize: 12),
                  ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_money.format(e.amount),
                          style: GoogleFonts.robotoMono(
                              fontSize: 13.5, fontWeight: FontWeight.w600)),
                      IconButton(
                        icon: const Icon(Icons.delete_outline, size: 19),
                        onPressed: () => _deleteExpense(e),
                      ),
                    ],
                  ),
                ),
              );
            }),

          const SizedBox(height: 40),
        ],
      ),
    );
  }

  Widget _summary(double income, double expenses, double outstanding) {
    Widget tile(String label, String value, Color colour) => Expanded(
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label,
                      style: GoogleFonts.inter(
                          fontSize: 10,
                          fontWeight: FontWeight.w600,
                          letterSpacing: 0.7,
                          color: const Color(0xFF94A3B8))),
                  const SizedBox(height: 6),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(value,
                        style: GoogleFonts.robotoMono(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: colour)),
                  ),
                ],
              ),
            ),
          ),
        );

    return Column(
      children: [
        Row(children: [
          tile('TOTAL INCOME', _tzs(income), const Color(0xFF067647)),
          const SizedBox(width: 8),
          tile('TOTAL EXPENSES', _tzs(expenses), const Color(0xFFB54708)),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          tile('NET PROFIT', _tzs(income - expenses),
              income - expenses >= 0
                  ? const Color(0xFF0F172A)
                  : const Color(0xFFB42318)),
          const SizedBox(width: 8),
          tile('STILL OWED', _tzs(outstanding),
              outstanding > 0 ? const Color(0xFFB42318) : const Color(0xFF067647)),
        ]),
      ],
    );
  }

  Widget _emptyCard(String title, String text) => Card(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            children: [
              Text(title,
                  style: GoogleFonts.outfit(
                      fontSize: 15, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(text,
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(
                      fontSize: 12.5, color: const Color(0xFF64748B))),
            ],
          ),
        ),
      );

  Future<void> _addExpense() async {
    final houses = context.read<SupabaseHouseService>();
    final expenses = context.read<ExpenseService>();
    final messenger = ScaffoldMessenger.of(context);

    final amount = TextEditingController();
    final notes = TextEditingController();
    var category = ExpenseService.categories.first;
    String? houseId;
    var date = DateTime.now();

    final saved = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) => AlertDialog(
          title: const Text('Add an expense'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: category,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: ExpenseService.categories
                      .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                      .toList(),
                  onChanged: (v) => setDialogState(() => category = v ?? category),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: amount,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                      labelText: 'Amount', prefixText: 'TZS '),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String?>(
                  initialValue: houseId,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Property'),
                  items: [
                    const DropdownMenuItem<String?>(
                        value: null, child: Text('All properties')),
                    ...houses.houses.map((h) =>
                        DropdownMenuItem<String?>(value: h.id, child: Text(h.name))),
                  ],
                  onChanged: (v) => setDialogState(() => houseId = v),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Date'),
                  subtitle: Text(DateFormat('d MMM yyyy').format(date)),
                  trailing: const Icon(Icons.calendar_today, size: 18),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: builderContext,
                      initialDate: date,
                      firstDate: DateTime(2020),
                      lastDate: DateTime(2100),
                    );
                    if (picked != null) setDialogState(() => date = picked);
                  },
                ),
                TextField(
                  controller: notes,
                  decoration: const InputDecoration(
                      labelText: 'Notes', hintText: 'e.g. Roof repair, block B'),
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

    if (saved != true) return;

    final value = double.tryParse(amount.text.replaceAll(RegExp(r'[^\d.]'), ''));
    if (value == null || value <= 0) {
      messenger.showSnackBar(
          const SnackBar(content: Text('Enter an amount greater than zero.')));
      return;
    }

    final ok = await expenses.addExpense(
      category: category,
      amount: value,
      houseId: houseId,
      date: date,
      notes: notes.text.trim(),
    );
    messenger.showSnackBar(SnackBar(
      content: Text(ok
          ? 'Expense recorded.'
          : expenses.errorMessage ?? 'Could not save the expense.'),
    ));
  }

  Future<void> _deleteExpense(Expense e) async {
    final expenses = context.read<ExpenseService>();
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Delete this expense?'),
        content: Text('${_tzs(e.amount)} — ${e.category} on '
            '${DateFormat('d MMM yyyy').format(e.date)}.'),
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
    if (yes == true) await expenses.deleteExpense(e.id);
  }
}

class _Bucket {
  double income = 0;
  double expenses = 0;
  int count = 0;
}
