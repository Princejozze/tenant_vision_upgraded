import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/receipt_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';
import '../models/payment.dart';

void showRecordPaymentDialog(
  BuildContext context, {
  String? initialTenantId,
  String? initialHouseId,
  String? initialRoomId,
  double? defaultAmount,
}) {
  final amountController = TextEditingController(
    text: defaultAmount != null && defaultAmount > 0 ? defaultAmount.toInt().toString() : '',
  );
  final referenceController = TextEditingController();
  final notesController = TextEditingController();

  PaymentMethod selectedMethod = PaymentMethod.cash;
  PaymentType selectedType = PaymentType.rent;
  String? selectedTenantId = initialTenantId;

  showDialog(
    context: context,
    builder: (dialogCtx) => StatefulBuilder(
      builder: (context, setState) {
        final tenantService = context.watch<SupabaseTenantService>();
        final tenants = tenantService.tenants;

        if (selectedTenantId == null && tenants.isNotEmpty) {
          selectedTenantId = tenants.first.id;
          amountController.text = tenants.first.monthlyRent.toInt().toString();
        }

        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: const Row(
            children: [
              Icon(Icons.point_of_sale_rounded, color: Colors.green),
              SizedBox(width: 8),
              Text('Record Rental Payment'),
            ],
          ),
          content: SingleChildScrollView(
            child: SizedBox(
              width: 460,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: selectedTenantId,
                    decoration: const InputDecoration(labelText: 'Tenant *', border: OutlineInputBorder()),
                    items: tenants
                        .map((t) => DropdownMenuItem(
                              value: t.id,
                              child: Text('${t.fullName} (Rent: TZS ${t.monthlyRent.toInt()})'),
                            ))
                        .toList(),
                    onChanged: (val) {
                      setState(() {
                        selectedTenantId = val;
                        final t = tenants.firstWhere((item) => item.id == val);
                        amountController.text = (t.balanceDue > 0 ? t.balanceDue : t.monthlyRent).toInt().toString();
                      });
                    },
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: amountController,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Amount Paid (TZS) *',
                      hintText: 'e.g. 250000',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  DropdownButtonFormField<PaymentMethod>(
                    initialValue: selectedMethod,
                    decoration: const InputDecoration(labelText: 'Payment Method *', border: OutlineInputBorder()),
                    items: const [
                      DropdownMenuItem(value: PaymentMethod.cash, child: Text('💵 Cash')),
                      DropdownMenuItem(value: PaymentMethod.mpesa, child: Text('📱 M-Pesa (Vodacom)')),
                      DropdownMenuItem(value: PaymentMethod.tigopesa, child: Text('📱 TigoPesa')),
                      DropdownMenuItem(value: PaymentMethod.airtelmoney, child: Text('📱 Airtel Money')),
                      DropdownMenuItem(value: PaymentMethod.bankTransfer, child: Text('🏦 Bank Transfer')),
                    ],
                    onChanged: (val) {
                      if (val != null) setState(() => selectedMethod = val);
                    },
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: referenceController,
                    decoration: const InputDecoration(
                      labelText: 'Transaction Reference / Receipt ID',
                      hintText: 'e.g. MPESA-QW892 or Bank Slip #',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: notesController,
                    decoration: const InputDecoration(
                      labelText: 'Notes / Remarks (Optional)',
                      hintText: 'e.g. Rent for October 2026',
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
            ElevatedButton.icon(
              icon: const Icon(Icons.receipt_long_rounded),
              onPressed: () async {
                final amt = double.tryParse(amountController.text.trim()) ?? 0.0;
                if (selectedTenantId == null || amt <= 0) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Please select tenant and enter a valid payment amount.')),
                  );
                  return;
                }

                Navigator.pop(dialogCtx);
                final paymentService = context.read<SupabasePaymentService>();
                final tenantService = context.read<SupabaseTenantService>();

                final tenant = tenants.firstWhere((t) => t.id == selectedTenantId);

                final created = await paymentService.recordPayment(
                  tenantId: tenant.id,
                  houseId: tenant.houseId,
                  roomId: tenant.roomId,
                  amount: amt,
                  paymentType: selectedType,
                  paymentMethod: selectedMethod,
                  reference: referenceController.text.trim().isEmpty ? null : referenceController.text.trim(),
                  notes: notesController.text.trim().isEmpty ? null : notesController.text.trim(),
                );

                // Refresh tenant and payment state
                await tenantService.fetchTenants();

                if (context.mounted && created != null) {
                  _showReceiptModal(context, created, tenant.fullName);
                }
              },
              label: const Text('Confirm & Issue Receipt'),
            ),
          ],
        );
      },
    ),
  );
}

void _showReceiptModal(BuildContext context, Payment payment, String tenantName) {
  final currency = NumberFormat.currency(symbol: 'TZS ', decimalDigits: 0);
  final dateFormat = DateFormat('dd MMM yyyy, HH:mm');

  showDialog(
    context: context,
    builder: (ctx) => AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      content: Container(
        width: 420,
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.green.shade50,
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.check_circle_rounded, color: Colors.green, size: 48),
            ),
            const SizedBox(height: 12),
            const Text(
              'PAYMENT RECEIPT',
              style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18, letterSpacing: 1.2),
            ),
            Text(
              payment.receiptNumber ?? 'REC-OFFICIAL',
              style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
            ),
            const SizedBox(height: 16),
            const Divider(),
            const SizedBox(height: 12),
            _buildReceiptRow('Tenant Name', tenantName),
            _buildReceiptRow('Date & Time', dateFormat.format(payment.paymentDate)),
            _buildReceiptRow('Method', payment.paymentMethod.name.toUpperCase()),
            if (payment.reference != null) _buildReceiptRow('Reference', payment.reference!),
            _buildReceiptRow('Payment Type', payment.paymentType.name.toUpperCase()),
            const SizedBox(height: 8),
            const Divider(),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Amount Paid', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                Text(
                  currency.format(payment.amount),
                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Colors.green),
                ),
              ],
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: const Text('Close'),
        ),
        // Generates a real PDF now. This used to be a snackbar saying the
        // receipt was "ready" while producing nothing at all.
        TextButton.icon(
          onPressed: () => _handOverReceipt(ctx, payment, share: false),
          icon: const Icon(Icons.print_outlined, size: 16),
          label: const Text('Print'),
        ),
        ElevatedButton.icon(
          onPressed: () => _handOverReceipt(ctx, payment, share: true),
          icon: const Icon(Icons.share_rounded, size: 16),
          label: const Text('Share'),
        ),
      ],
    ),
  );
}

Widget _buildReceiptRow(String label, String value) {
  return Padding(
    padding: const EdgeInsets.symmetric(vertical: 4.0),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: TextStyle(color: Colors.grey.shade600, fontSize: 13)),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
      ],
    ),
  );
}

class PaymentsScreen extends StatelessWidget {
  const PaymentsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final paymentService = context.watch<SupabasePaymentService>();
    final tenantService = context.watch<SupabaseTenantService>();
    final payments = paymentService.payments;
    final currency = NumberFormat.currency(symbol: 'TZS ', decimalDigits: 0);
    final dateFormat = DateFormat('dd MMM yyyy');

    return Scaffold(
      body: paymentService.isLoading
          ? const Center(child: CircularProgressIndicator())
          : payments.isEmpty
              ? Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.receipt_long_outlined, size: 64, color: Colors.grey.shade400),
                      const SizedBox(height: 16),
                      Text(
                        'No Payments Recorded',
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                              color: Colors.grey.shade700,
                            ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Collect rent, issue receipts, and track revenue seamlessly.',
                        style: TextStyle(color: Colors.grey.shade500),
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton.icon(
                        onPressed: () => showRecordPaymentDialog(context),
                        icon: const Icon(Icons.add_card_rounded),
                        label: const Text('Record First Payment'),
                      ),
                    ],
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.all(20),
                  itemCount: payments.length,
                  itemBuilder: (context, index) {
                    final payment = payments[index];
                    final tenant = tenantService.tenants.cast<dynamic>().firstWhere(
                          (t) => t.id == payment.tenantId,
                          orElse: () => null,
                        );

                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                        side: BorderSide(color: Colors.grey.withValues(alpha: 0.2)),
                      ),
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
                        leading: Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.green.shade50,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(Icons.check_circle_outline_rounded, color: Colors.green),
                        ),
                        title: Row(
                          children: [
                            Text(
                              tenant?.fullName ?? 'Tenant Payment',
                              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                            ),
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: Colors.grey.shade100,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                payment.paymentMethod.name.toUpperCase(),
                                style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold),
                              ),
                            ),
                          ],
                        ),
                        subtitle: Text(
                          '${payment.receiptNumber ?? ''} • ${dateFormat.format(payment.paymentDate)}',
                          style: TextStyle(color: Colors.grey.shade600, fontSize: 12),
                        ),
                        trailing: Text(
                          currency.format(payment.amount),
                          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: Colors.green),
                        ),
                        onTap: () {
                          _showReceiptModal(context, payment, tenant?.fullName ?? 'Tenant');
                        },
                      ),
                    );
                  },
                ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => showRecordPaymentDialog(context),
        icon: const Icon(Icons.add_card_rounded),
        label: const Text('Record Payment'),
      ),
    );
  }
}


/// Builds the PDF and hands it to the system print or share sheet.
Future<void> _handOverReceipt(
  BuildContext context,
  Payment payment, {
  required bool share,
}) async {
  final messenger = ScaffoldMessenger.of(context);
  final tenants = context.read<SupabaseTenantService>();
  final houses = context.read<SupabaseHouseService>();
  Navigator.pop(context);

  final tenant = tenants.tenants.where((t) => t.id == payment.tenantId).firstOrNull;
  if (tenant == null) {
    messenger.showSnackBar(const SnackBar(
      content: Text('That tenant is no longer on file, so the receipt cannot be rebuilt.'),
    ));
    return;
  }

  final house = houses.getHouseById(tenant.houseId);
  final room = house?.rooms.where((r) => r.id == tenant.roomId).firstOrNull;

  try {
    if (share) {
      await ReceiptService.shareReceipt(
        payment: payment,
        tenant: tenant,
        propertyName: house?.name ?? '',
        roomNumber: room?.roomNumber ?? '',
      );
    } else {
      await ReceiptService.printReceipt(
        payment: payment,
        tenant: tenant,
        propertyName: house?.name ?? '',
        roomNumber: room?.roomNumber ?? '',
      );
    }
  } catch (e) {
    messenger.showSnackBar(SnackBar(
      content: Text('Could not produce the receipt: $e'),
    ));
  }
}
