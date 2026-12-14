import 'package:intl/intl.dart';
import 'language_service.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../models/payment.dart';
import '../models/tenant.dart';
import '../utils/amount_in_words.dart';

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

  // ---- the words on every receipt, the same as showReceipt() on the web ----
  //
  // ASCII only: the PDF is set in the built-in Helvetica, which has no glyph
  // for an em dash (see TenantDossierService._none).

  /// A cancelled payment keeps its receipt number and its record, stamped void.
  static bool isVoid(Payment p) => p.status == PaymentStatus.cancelled;

  /// "Rent receipt", "Deposit receipt"… — the kind of payment heads the
  /// document: a deposit receipt and a rent receipt are not the same promise.
  static String titleFor(Payment p) => trp('{0} receipt', [_typeLabel(p.paymentType)]);

  /// What the stamp says. It records money received — never "paid in full",
  /// which a part payment could not honour.
  static String stampFor(Payment p) {
    if (isVoid(p)) return tr('VOID - PAYMENT CANCELLED');
    if (p.status == PaymentStatus.completed) return tr('PAYMENT RECEIVED');
    return _statusWord(p.status).toUpperCase();
  }

  /// "Rent, Room 4", or "Rent, Premises" when the payment names no room. The
  /// room is the PAYMENT's own (passed in by the caller), never wherever the
  /// tenant happens to be now — a vacated tenant has no room at all.
  static String forLine(Payment p, String roomNumber) => roomNumber.isNotEmpty
      ? '${_typeLabel(p.paymentType)}, ${trp('Room {0}', [roomNumber])}'
      : '${_typeLabel(p.paymentType)}, ${tr('Premises')}';

  static String _statusWord(PaymentStatus s) => switch (s) {
        PaymentStatus.completed => tr('completed'),
        PaymentStatus.pending => tr('pending'),
        PaymentStatus.initiated => tr('started'),
        PaymentStatus.failed => tr('failed'),
        PaymentStatus.cancelled => tr('cancelled'),
      };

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
    const danger = PdfColor.fromInt(0xFFB42318);
    final stampColour = isVoid(payment) ? danger : brand;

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
        margin: const pw.EdgeInsets.all(30),
        build: (context) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.stretch,
          children: [
            // Letterhead. The property is the issuer, not us — a tenant
            // receiving a receipt branded by their landlord's software would
            // have no idea who it was from. Tenant Vision appears once, at the
            // foot, as the system that recorded it.
            pw.Row(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                pw.Expanded(
                  child: pw.Text(
                    propertyName,
                    style: pw.TextStyle(
                        fontSize: 15,
                        fontWeight: pw.FontWeight.bold,
                        color: const PdfColor.fromInt(0xFF062A2A)),
                  ),
                ),
                pw.SizedBox(width: 16),
                pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.end,
                  children: [
                    pw.Text(titleFor(payment).toUpperCase(),
                        style: pw.TextStyle(
                            fontSize: 7.5,
                            color: brand,
                            fontWeight: pw.FontWeight.bold,
                            letterSpacing: 1.8)),
                    pw.SizedBox(height: 4),
                    pw.Text(payment.receiptNumber ?? '-',
                        style: pw.TextStyle(
                            fontSize: 12,
                            fontWeight: pw.FontWeight.bold,
                            color: ink)),
                    pw.SizedBox(height: 2),
                    pw.Text(_dateTime.format(payment.paymentDate),
                        style: const pw.TextStyle(fontSize: 8, color: muted)),
                  ],
                ),
              ],
            ),
            pw.SizedBox(height: 10),
            pw.Container(height: 1.6, color: brand),
            pw.SizedBox(height: 18),

            // The money. One number, large enough that nothing competes with
            // it, and the same number in words underneath.
            pw.Text(tr('RECEIVED WITH THANKS FROM'),
                style: const pw.TextStyle(
                    fontSize: 7, color: muted, letterSpacing: 1.6)),
            pw.SizedBox(height: 4),
            pw.Text(tenant.fullName,
                style: pw.TextStyle(
                    fontSize: 13, fontWeight: pw.FontWeight.bold, color: ink)),
            pw.SizedBox(height: 12),
            pw.RichText(
              text: pw.TextSpan(children: [
                pw.TextSpan(
                    text: 'TZS ',
                    style: const pw.TextStyle(fontSize: 10, color: muted)),
                pw.TextSpan(
                  text: _money.format(payment.amount),
                  style: pw.TextStyle(
                      fontSize: 30,
                      fontWeight: pw.FontWeight.bold,
                      color: const PdfColor.fromInt(0xFF062A2A)),
                ),
              ]),
            ),
            pw.SizedBox(height: 7),
            pw.Text(amountInWords(payment.amount),
                style: pw.TextStyle(
                    fontSize: 9,
                    color: const PdfColor.fromInt(0xFF47605C),
                    fontStyle: pw.FontStyle.italic)),

            pw.SizedBox(height: 16),
            pw.Divider(color: rule, height: 1),

            // Every remaining fact, once each.
            row(tr('For'), '${forLine(payment, roomNumber)}, $propertyName'),
            row(tr('Payment method'), _methodLabel(payment.paymentMethod)),
            if ((payment.reference ?? '').isNotEmpty)
              row(tr('Reference'), payment.reference!),
            if ((tenant.phone ?? '').isNotEmpty)
              row(tr('Tenant contact'), tenant.phone!),
            if ((payment.notes ?? '').isNotEmpty) row(tr('Note'), payment.notes!),

            pw.Spacer(),

            pw.Divider(color: rule, height: 1),
            pw.SizedBox(height: 14),
            pw.Row(
              crossAxisAlignment: pw.CrossAxisAlignment.end,
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                // "Payment received", or void — never "paid in full", a
                // promise a part payment could not keep.
                pw.Container(
                  padding: const pw.EdgeInsets.symmetric(
                      horizontal: 12, vertical: 5),
                  decoration: pw.BoxDecoration(
                    border: pw.Border.all(color: stampColour, width: 1.4),
                    borderRadius: pw.BorderRadius.circular(2),
                  ),
                  child: pw.Text(stampFor(payment),
                      style: pw.TextStyle(
                          fontSize: 9,
                          fontWeight: pw.FontWeight.bold,
                          color: stampColour,
                          letterSpacing: 1.6)),
                ),
                pw.SizedBox(
                  width: 150,
                  child: pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.end,
                    children: [
                      pw.Container(height: 0.8, color: rule),
                      pw.SizedBox(height: 4),
                      pw.Text(trp('For and on behalf of {0}', [propertyName]),
                          textAlign: pw.TextAlign.right,
                          style: const pw.TextStyle(fontSize: 7, color: muted)),
                    ],
                  ),
                ),
              ],
            ),
            // The same Code 128 the web receipt prints, from the same string,
            // so a scanner reads back the receipt number whichever client the
            // landlord printed from.
            if ((payment.receiptNumber ?? '').isNotEmpty) ...[
              pw.SizedBox(height: 14),
              pw.Center(
                child: pw.BarcodeWidget(
                  barcode: pw.Barcode.code128(),
                  data: payment.receiptNumber!,
                  width: 190,
                  height: 34,
                  drawText: false,
                  color: const PdfColor.fromInt(0xFF000000),
                ),
              ),
              pw.SizedBox(height: 4),
              pw.Center(
                child: pw.Text(
                  payment.receiptNumber!,
                  style: const pw.TextStyle(
                      fontSize: 7, color: muted, letterSpacing: 1.8),
                ),
              ),
            ],
            pw.SizedBox(height: 10),
            pw.Center(
              child: pw.Text(
                trp('RECORDED IN TENANT VISION - {0}', [_date.format(DateTime.now())]),
                style: const pw.TextStyle(
                    fontSize: 6.5, color: muted, letterSpacing: 1.2),
              ),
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
    // The labels used to carry their own padding — 'For:           '. They are
    // translated now, and a Kiswahili label is not the same length, so the
    // column is measured from the longest label instead of typed in.
    final fields = <String, String>{
      tr('Received from'): tenant.fullName,
      tr('For'): forLine(payment, roomNumber),
      tr('Date'): _dateTime.format(payment.paymentDate),
      tr('Method'): _methodLabel(payment.paymentMethod),
      if ((payment.reference ?? '').isNotEmpty)
        tr('Reference'): payment.reference!,
    };
    final width =
        fields.keys.fold<int>(0, (w, k) => k.length > w ? k.length : w) + 2;

    return [
      '$propertyName - ${titleFor(payment).toUpperCase()}',
      payment.receiptNumber ?? '',
      '',
      for (final f in fields.entries) '${'${f.key}:'.padRight(width)}${f.value}',
      '',
      '${isVoid(payment) ? tr('AMOUNT (VOID)') : tr('AMOUNT PAID')}: ${_tzs(payment.amount)}',
      amountInWords(payment.amount),
      '',
      isVoid(payment)
          ? tr('VOID - this payment was cancelled.')
          : payment.status == PaymentStatus.completed
              ? tr('Payment received. Thank you.')
              : stampFor(payment),
    ].join('\n');
  }

  static String _methodLabel(PaymentMethod m) => switch (m) {
        PaymentMethod.cash => tr('Cash'),
        PaymentMethod.mpesa => 'M-Pesa',
        PaymentMethod.tigopesa => 'TigoPesa',
        PaymentMethod.airtelmoney => 'Airtel Money',
        PaymentMethod.bankTransfer => tr('Bank transfer'),
        PaymentMethod.pesapal => 'Pesapal',
        PaymentMethod.stripe => tr('Card'),
      };

  static String _typeLabel(PaymentType t) => switch (t) {
        PaymentType.rent => tr('Rent'),
        PaymentType.deposit => tr('Deposit'),
        PaymentType.utility => tr('Utility'),
        PaymentType.penalty => tr('Penalty'),
        PaymentType.other => tr('Other'),
      };
}
