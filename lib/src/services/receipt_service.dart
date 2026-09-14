import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../models/payment.dart';
import '../models/tenant.dart';

/// PDF receipts.
///
/// Ported from the legacy `receipt_service.dart`. In the new Supabase app the
/// "Share / Print" button on the payments screen was a stub that only showed a
/// snackbar saying "Receipt ready for print / sharing" — nothing was generated.
///
/// The layout mirrors the receipt modal in the web app so a landlord who prints
/// from their phone and one who prints from the browser hand a tenant the same
/// document.
class ReceiptService {
  ReceiptService._();

  static final _money = NumberFormat.decimalPattern('en_US');
  static final _date = DateFormat('d MMM yyyy');
  static final _dateTime = DateFormat('d MMM yyyy, HH:mm');

  static String _tzs(num value) => 'TZS ${_money.format(value)}';

  /// Builds the receipt document.
  static Future<pw.Document> build({
    required Payment payment,
    required Tenant tenant,
    required String propertyName,
    String roomNumber = '',
  }) async {
    final doc = pw.Document();

    const ink = PdfColor.fromInt(0xFF0E1F1D);
    const muted = PdfColor.fromInt(0xFF7C918D);
    const brand = PdfColor.fromInt(0xFF0F766E);
    const rule = PdfColor.fromInt(0xFFCFD9D5);

    pw.Widget row(String label, String value) => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 5),
          child: pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.SizedBox(
                width: 130,
                child: pw.Text(label,
                    style: const pw.TextStyle(fontSize: 9, color: muted)),
              ),
              pw.Expanded(
                child: pw.Text(value,
                    style: pw.TextStyle(
                        fontSize: 10.5,
                        color: ink,
                        fontWeight: pw.FontWeight.bold)),
              ),
            ],
          ),
        );

    doc.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.a5,
        margin: const pw.EdgeInsets.all(28),
        build: (context) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.stretch,
          children: [
            pw.Center(
              child: pw.Column(children: [
                pw.Text('TENANT VISION',
                    style: pw.TextStyle(
                        fontSize: 13,
                        fontWeight: pw.FontWeight.bold,
                        color: brand,
                        letterSpacing: 2)),
                pw.SizedBox(height: 6),
                pw.Text('PAYMENT RECEIPT',
                    style: const pw.TextStyle(
                        fontSize: 8, color: muted, letterSpacing: 2.4)),
                pw.SizedBox(height: 8),
                pw.Text(payment.receiptNumber ?? '—',
                    style: pw.TextStyle(
                        fontSize: 14, fontWeight: pw.FontWeight.bold, color: ink)),
              ]),
            ),
            pw.SizedBox(height: 16),
            pw.Divider(color: rule, height: 1),
            pw.SizedBox(height: 12),

            row('Tenant', tenant.fullName),
            row('Property', propertyName),
            if (roomNumber.isNotEmpty) row('Room', roomNumber),
            row('Date received', _dateTime.format(payment.paymentDate)),
            row('Paid by', _methodLabel(payment.paymentMethod)),
            row('Payment for', _typeLabel(payment.paymentType)),
            if ((payment.reference ?? '').isNotEmpty)
              row('Reference', payment.reference!),
            if ((payment.notes ?? '').isNotEmpty) row('Notes', payment.notes!),

            pw.SizedBox(height: 12),
            pw.Divider(color: rule, height: 1),
            pw.SizedBox(height: 12),

            pw.Row(
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              crossAxisAlignment: pw.CrossAxisAlignment.end,
              children: [
                pw.Text('AMOUNT PAID',
                    style: const pw.TextStyle(
                        fontSize: 8, color: muted, letterSpacing: 1.6)),
                pw.Text(_tzs(payment.amount),
                    style: pw.TextStyle(
                        fontSize: 20,
                        fontWeight: pw.FontWeight.bold,
                        color: brand)),
              ],
            ),

            pw.Spacer(),
            pw.Divider(color: rule, height: 1),
            pw.SizedBox(height: 8),
            pw.Text(
              'Balance after this payment: ${_tzs(tenant.balanceDue)}',
              style: const pw.TextStyle(fontSize: 8.5, color: muted),
            ),
            pw.SizedBox(height: 3),
            pw.Text(
              'Issued ${_date.format(DateTime.now())} · Tenant Vision',
              style: const pw.TextStyle(fontSize: 8, color: muted),
            ),
          ],
        ),
      ),
    );

    return doc;
  }

  /// Opens the system print / save dialog.
  static Future<void> printReceipt({
    required Payment payment,
    required Tenant tenant,
    required String propertyName,
    String roomNumber = '',
  }) async {
    final doc = await build(
      payment: payment,
      tenant: tenant,
      propertyName: propertyName,
      roomNumber: roomNumber,
    );
    await Printing.layoutPdf(
      onLayout: (format) => doc.save(),
      name: payment.receiptNumber ?? 'receipt',
    );
  }

  /// Shares the PDF through the system share sheet — WhatsApp, email, Drive.
  static Future<void> shareReceipt({
    required Payment payment,
    required Tenant tenant,
    required String propertyName,
    String roomNumber = '',
  }) async {
    final doc = await build(
      payment: payment,
      tenant: tenant,
      propertyName: propertyName,
      roomNumber: roomNumber,
    );
    await Printing.sharePdf(
      bytes: await doc.save(),
      filename: '${payment.receiptNumber ?? 'receipt'}.pdf',
    );
  }

  /// Plain-text fallback, kept from the legacy service for pasting into a chat.
  static String asText({
    required Payment payment,
    required Tenant tenant,
    required String propertyName,
    String roomNumber = '',
  }) {
    return [
      'TENANT VISION — PAYMENT RECEIPT',
      payment.receiptNumber ?? '',
      '',
      'Tenant:   ${tenant.fullName}',
      'Property: $propertyName',
      if (roomNumber.isNotEmpty) 'Room:     $roomNumber',
      'Date:     ${_dateTime.format(payment.paymentDate)}',
      'Method:   ${_methodLabel(payment.paymentMethod)}',
      if ((payment.reference ?? '').isNotEmpty) 'Ref:      ${payment.reference}',
      '',
      'AMOUNT PAID: ${_tzs(payment.amount)}',
      '',
      'Thank you.',
    ].join('\n');
  }

  static String _methodLabel(PaymentMethod m) => switch (m) {
        PaymentMethod.cash => 'Cash',
        PaymentMethod.mpesa => 'M-Pesa',
        PaymentMethod.tigopesa => 'TigoPesa',
        PaymentMethod.airtelmoney => 'Airtel Money',
        PaymentMethod.bankTransfer => 'Bank transfer',
        PaymentMethod.pesapal => 'Pesapal',
        PaymentMethod.stripe => 'Card',
      };

  static String _typeLabel(PaymentType t) => switch (t) {
        PaymentType.rent => 'Rent',
        PaymentType.deposit => 'Deposit',
        PaymentType.utility => 'Utility',
        PaymentType.penalty => 'Penalty',
        PaymentType.other => 'Other',
      };
}
