import 'package:flutter/material.dart';
import '../services/language_service.dart';

import '../theme/app_theme.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/receipt_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/email_service.dart';
import '../utils/amount_in_words.dart';
import '../utils/app_errors.dart';
import '../utils/money.dart';
import '../widgets/upgrade_prompt.dart';
import '../models/payment.dart';
import '../models/tenant.dart';

void showRecordPaymentDialog(
  BuildContext context, {
  String? initialTenantId,
  String? initialHouseId,
  String? initialRoomId,
  double? defaultAmount,
}) {
  // The screen that opened this. The dialog's own context is gone by the time
  // the payment comes back, so the receipt — or the reason there is none —
  // is shown from here. (Shown from the dialog's, it never appeared at all.)
  final screenContext = context;

  final amountController = TextEditingController(
    text: defaultAmount != null && defaultAmount > 0 ? defaultAmount.toInt().toString() : '',
  );
  final referenceController = TextEditingController();
  final notesController = TextEditingController();

  PaymentMethod selectedMethod = PaymentMethod.cash;
  PaymentType selectedType = PaymentType.rent;
  String? selectedTenantId = initialTenantId;

  /// Default to what they owe; if they are square, to one month — unless they
  /// have moved out, when there is no next month to pay. amountFor() on the web.
  String amountFor(Tenant t) {
    if (t.balanceDue > 0) return t.balanceDue.toInt().toString();
    return t.isActive && t.monthlyRent > 0 ? t.monthlyRent.toInt().toString() : '';
  }

  showDialog(
    context: context,
    builder: (dialogCtx) => StatefulBuilder(
      builder: (context, setState) {
        final tenantService = context.watch<SupabaseTenantService>();

        // Who can be paid for: the tenants living there now — and the tenant
        // this was opened for, moved out or not. record_payment takes any of
        // the landlord's tenants, which is what lets arrears be collected
        // after someone has left; the dialog never swaps in somebody else.
        // Same rule as recordPayment() on the web.
        final preset =
            initialTenantId == null ? null : tenantService.byId(initialTenantId);
        final tenants = [
          if (preset != null && !preset.isActive) preset,
          ...tenantService.tenants.where((t) => t.isActive),
        ];

        if (selectedTenantId != null &&
            !tenants.any((t) => t.id == selectedTenantId)) {
          // Gone since this opened. The landlord chooses; nobody is swapped in.
          selectedTenantId = null;
        } else if (selectedTenantId == null &&
            initialTenantId == null &&
            tenants.isNotEmpty) {
          selectedTenantId = tenants.first.id;
          amountController.text = amountFor(tenants.first);
        }
        final selected = tenants.where((t) => t.id == selectedTenantId).firstOrNull;

        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          title: Row(
            children: [
              Icon(Icons.point_of_sale_rounded, color: Colors.green),
              SizedBox(width: 8),
              Text(tr('Record Rental Payment')),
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
                    isExpanded: true,
                    decoration: InputDecoration(labelText: tr('Tenant *'), border: OutlineInputBorder()),
                    items: tenants
                        .map((t) => DropdownMenuItem(
                              value: t.id,
                              child: Text(
                                t.isActive
                                    ? trp('{0} (Rent: TZS {1})', [t.fullName, t.monthlyRent.toInt()])
                                    : t.balanceDue > 0
                                        ? trp('{0} (moved out, owes TZS {1})',
                                            [t.fullName, t.balanceDue.toInt()])
                                        : '${t.fullName} ${tr('(moved out)')}',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ))
                        .toList(),
                    onChanged: (val) {
                      setState(() {
                        selectedTenantId = val;
                        final t = tenants.firstWhere((item) => item.id == val);
                        amountController.text = amountFor(t);
                      });
                    },
                  ),
                  if (selected != null && !selected.isActive) ...[
                    const SizedBox(height: 6),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        trp('{0} has moved out. Record what they paid towards what they owe.',
                            [selected.fullName]),
                        style: TextStyle(fontSize: 12, color: AppColors.text3),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  TextField(
                    controller: amountController,
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(
                      labelText: tr('Amount Paid (TZS) *'),
                      hintText: tr('e.g. 250000'),
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  DropdownButtonFormField<PaymentMethod>(
                    initialValue: selectedMethod,
                    decoration: InputDecoration(labelText: tr('Payment Method *'), border: OutlineInputBorder()),
                    items: [
                      DropdownMenuItem(value: PaymentMethod.cash, child: Text(tr('💵 Cash'))),
                      DropdownMenuItem(value: PaymentMethod.mpesa, child: Text(tr('📱 M-Pesa (Vodacom)'))),
                      DropdownMenuItem(value: PaymentMethod.tigopesa, child: Text(tr('📱 TigoPesa'))),
                      DropdownMenuItem(value: PaymentMethod.airtelmoney, child: Text(tr('📱 Airtel Money'))),
                      DropdownMenuItem(value: PaymentMethod.bankTransfer, child: Text(tr('🏦 Bank Transfer'))),
                    ],
                    onChanged: (val) {
                      if (val != null) setState(() => selectedMethod = val);
                    },
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: referenceController,
                    decoration: InputDecoration(
                      labelText: tr('Transaction Reference / Receipt ID'),
                      hintText: tr('e.g. MPESA-QW892 or Bank Slip #'),
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: notesController,
                    decoration: InputDecoration(
                      labelText: tr('Notes / Remarks (Optional)'),
                      hintText: tr('e.g. Rent for October 2026'),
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
              child: Text(tr('Cancel')),
            ),
            ElevatedButton.icon(
              icon: const Icon(Icons.receipt_long_rounded),
              onPressed: () async {
                // Letters are refused rather than stripped: "25O000" is a typo.
                final amt = parseAmount(amountController.text) ?? 0.0;
                if (selectedTenantId == null || amt <= 0) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text(tr('Please select tenant and enter a valid payment amount.'))),
                  );
                  return;
                }

                Navigator.pop(dialogCtx);
                final paymentService = context.read<SupabasePaymentService>();
                final tenantService = context.read<SupabaseTenantService>();
                final houseService = context.read<SupabaseHouseService>();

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

                if (created == null) {
                  if (screenContext.mounted) {
                    showAppError(
                      screenContext,
                      paymentService.lastError ??
                          AppError(message: tr('Could not record that payment.')),
                    );
                  }
                  return;
                }

                // Refresh tenant and payment state
                await tenantService.fetchTenants();

                if (screenContext.mounted) {
                  _showReceiptModal(screenContext, created, tenant.fullName);
                }

                final house = houseService.findHouse(created.houseId ?? tenant.houseId);
                if (house != null) {
                  final room = houseService.findRoom(created.roomId ?? tenant.lastRoomId);

                  // Fire-and-forget the email receipt
                  EmailService.sendReceiptEmail(
                    payment: created,
                    tenant: tenant,
                    propertyName: house.name,
                    roomNumber: room?.roomNumber ?? '',
                  );
                }
              },
              label: Text(tr('Confirm & Issue Receipt')),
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

  // The property is the issuer, so the letterhead needs its name. Resolved here
  // rather than threaded through every call site. Both the property and the
  // room come from the PAYMENT row — where the money was paid — never from
  // wherever the tenant is now: a vacated tenant has no room at all, and an
  // archived property (findHouse) still names its old receipts.
  final houses = context.read<SupabaseHouseService>();
  final propertyName = houses.findHouse(payment.houseId)?.name ?? 'Property';
  final roomNumber = houses.findRoom(payment.roomId)?.roomNumber ?? '';
  final isVoid = ReceiptService.isVoid(payment);
  final stampColour = isVoid ? AppColors.danger : const Color(0xFF0F766E);

  showDialog(
    context: context,
    builder: (ctx) => AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      content: Container(
        width: 420,
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Letterhead — the property issues this, not the software. Mirrors
            // the web receipt and the PDF from ReceiptService.
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    propertyName,
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.bold,
                      color: Color(0xFF062A2A),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    // "RENT RECEIPT", "DEPOSIT RECEIPT"… — the kind of payment
                    // heads the document, as on the web and the PDF.
                    Text(
                      ReceiptService.titleFor(payment).toUpperCase(),
                      style: TextStyle(
                        fontSize: 9,
                        fontWeight: FontWeight.bold,
                        letterSpacing: 1.6,
                        color: Color(0xFF0F766E),
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      payment.receiptNumber ?? '—',
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold),
                    ),
                    Text(
                      dateFormat.format(payment.paymentDate),
                      style: TextStyle(color: AppColors.text3, fontSize: 11),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(height: 2, color: const Color(0xFF0F766E)),
            const SizedBox(height: 18),

            // The money, and the same figure in words beneath it.
            Text(
              tr('RECEIVED WITH THANKS FROM'),
              style: TextStyle(
                fontSize: 9,
                letterSpacing: 1.4,
                fontWeight: FontWeight.w600,
                color: AppColors.text3,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              tenantName,
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 10),
            Text(
              currency.format(payment.amount),
              style: const TextStyle(
                fontSize: 32,
                fontWeight: FontWeight.bold,
                color: Color(0xFF062A2A),
                height: 1.05,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              amountInWords(payment.amount),
              style: TextStyle(
                fontSize: 12,
                fontStyle: FontStyle.italic,
                color: AppColors.text2,
              ),
            ),

            const SizedBox(height: 16),
            const Divider(height: 1),
            _buildReceiptRow('For', ReceiptService.forLine(payment, roomNumber)),
            _buildReceiptRow('Payment method', payment.paymentMethod.name.toUpperCase()),
            if (payment.reference != null)
              _buildReceiptRow('Reference', payment.reference!),
            if ((payment.notes ?? '').isNotEmpty)
              _buildReceiptRow('Note', payment.notes!),
            const SizedBox(height: 14),
            const Divider(height: 1),
            const SizedBox(height: 14),

            // It records money received — "PAYMENT RECEIVED" — never "paid
            // in full", a promise a part payment could not keep. A cancelled
            // payment keeps its receipt, stamped void in red.
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              decoration: BoxDecoration(
                border: Border.all(color: stampColour, width: 2),
                borderRadius: BorderRadius.circular(3),
              ),
              child: Text(
                ReceiptService.stampFor(payment),
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 1.6,
                  color: stampColour,
                ),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: Text(tr('Close')),
        ),
        // Generates a real PDF now. This used to be a snackbar saying the
        // receipt was "ready" while producing nothing at all.
        TextButton.icon(
          onPressed: () => _handOverReceipt(ctx, payment, share: false),
          icon: const Icon(Icons.print_outlined, size: 16),
          label: Text(tr('Print')),
        ),
        ElevatedButton.icon(
          onPressed: () => _handOverReceipt(ctx, payment, share: true),
          icon: const Icon(Icons.share_rounded, size: 16),
          label: Text(tr('Share')),
        ),
      ],
    ),
  );
}

/// One fact on the receipt: a quiet label in a fixed column, the value beside
/// it. Same shape as the `.rc-fact` rows on the web receipt and the PDF.
Widget _buildReceiptRow(String label, String value) {
  return Container(
    padding: const EdgeInsets.symmetric(vertical: 9.0),
    decoration: const BoxDecoration(
      border: Border(bottom: BorderSide(color: Color(0xFFE3E9E6))),
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 130,
          child: Text(
            label.toUpperCase(),
            style: TextStyle(
              color: AppColors.text3,
              fontSize: 10,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.8,
            ),
          ),
        ),
        Expanded(
          child: Text(value, style: const TextStyle(fontSize: 13)),
        ),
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
                      Icon(Icons.receipt_long_outlined, size: 64, color: AppColors.borderStrong),
                      const SizedBox(height: 16),
                      Text(
                        tr('No Payments Recorded'),
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                              color: AppColors.text2,
                            ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        tr('Collect rent, issue receipts, and track revenue seamlessly.'),
                        style: TextStyle(color: AppColors.text3),
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton.icon(
                        onPressed: () => showRecordPaymentDialog(context),
                        icon: const Icon(Icons.add_card_rounded),
                        label: Text(tr('Record First Payment')),
                      ),
                    ],
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.all(20),
                  itemCount: payments.length,
                  itemBuilder: (context, index) {
                    final payment = payments[index];
                    // where(...).firstOrNull keeps Tenant; cast<dynamic>()
                    // with orElse erased it, which is what made the Assign
                    // Tenant dialog throw at runtime rather than compile time.
                    final tenant = tenantService.tenants
                        .where((t) => t.id == payment.tenantId)
                        .firstOrNull;
                    // Only a completed payment is money in. A voided one
                    // (status 'cancelled') keeps its receipt number and its
                    // row, marked as such; nothing counts it.
                    final counted = payment.status == PaymentStatus.completed;
                    final isVoid = ReceiptService.isVoid(payment);

                    return Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                        side: const BorderSide(color: AppColors.border),
                      ),
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
                        leading: Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: counted ? AppColors.okBg : AppColors.surface2,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Icon(
                            counted
                                ? Icons.check_circle_outline_rounded
                                : isVoid
                                    ? Icons.block_rounded
                                    : Icons.schedule_rounded,
                            color: counted
                                ? Colors.green
                                : isVoid
                                    ? AppColors.danger
                                    : AppColors.text3,
                          ),
                        ),
                        title: Row(
                          children: [
                            Flexible(
                              child: Text(
                                tenant?.fullName ?? 'Tenant Payment',
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: AppColors.surface2,
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Text(
                                payment.paymentMethod.name.toUpperCase(),
                                style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold),
                              ),
                            ),
                            if (!counted) ...[
                              const SizedBox(width: 6),
                              StatusPill(
                                label: isVoid
                                    ? tr('Void')
                                    : ReceiptService.stampFor(payment),
                                tone: isVoid ? StatusTone.danger : StatusTone.neutral,
                              ),
                            ],
                          ],
                        ),
                        subtitle: Text(
                          '${payment.receiptNumber ?? ''} • ${dateFormat.format(payment.paymentDate)}',
                          style: TextStyle(color: AppColors.text3, fontSize: 12),
                        ),
                        trailing: Text(
                          currency.format(payment.amount),
                          style: TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 16,
                            color: counted ? Colors.green : AppColors.text3,
                            decoration: isVoid ? TextDecoration.lineThrough : null,
                          ),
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
        label: Text(tr('Record Payment')),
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
    messenger.showSnackBar(SnackBar(
      content: Text(tr('That tenant is no longer on file, so the receipt cannot be rebuilt.')),
    ));
    return;
  }

  // The property and room the payment was taken for — which is where the
  // tenant was then, archived or vacated since or not.
  final house = houses.findHouse(payment.houseId ?? tenant.houseId);
  final room = houses.findRoom(payment.roomId ?? tenant.lastRoomId);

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
      content: Text(trp('Could not produce the receipt: {0}', [e])),
    ));
  }
}
