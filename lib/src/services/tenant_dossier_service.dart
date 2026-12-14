import 'dart:typed_data';

import 'package:flutter/services.dart' show rootBundle;
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../models/house.dart';
import '../models/payment.dart';
import '../models/tenant.dart';
import 'image_service.dart';
import 'language_service.dart';

/// Everything held about one tenant, as a single document.
///
/// A landlord needs this when a tenancy ends, when a tenant asks for proof of
/// what they have paid, or when someone official wants the file. Before this
/// the answer was to read figures off the screen and copy them out by hand.
///
/// It is a PDF rather than a spreadsheet because the audience is a person, and
/// it goes out through the system share sheet rather than to a folder: the
/// landlord then chooses WhatsApp, Gmail, Drive or Files, and the app needs no
/// storage permission to do any of it.
class TenantDossierService {
  TenantDossierService._();

  static final _money = NumberFormat.decimalPattern('en_US');
  static final _date = DateFormat('d MMM yyyy');
  static final _dateTime = DateFormat('d MMM yyyy, HH:mm');

  static String _tzs(num v) => 'TZS ${_money.format(v)}';

  /// What an empty field shows.
  ///
  /// A plain hyphen, not an em dash. These pages are set in the PDF built-in
  /// Helvetica, which has no glyph for U+2014 — it came out as a hollow box on
  /// every blank line of the first record this produced. Anything drawn into
  /// the PDF has to stay inside ASCII unless a full font is embedded, which
  /// would mean shipping or downloading one.
  static const _none = '-';

  static const _ink = PdfColor.fromInt(0xFF0B1F1C);
  static const _brand = PdfColor.fromInt(0xFF0F766E);
  static const _muted = PdfColor.fromInt(0xFF64807B);
  static const _rule = PdfColor.fromInt(0xFFD9E3E0);
  static const _band = PdfColor.fromInt(0xFFF1F7F5);

  /// Build the document and hand it to the share sheet.
  ///
  /// Returns an error string, or null when it went out. The caller shows it;
  /// throwing from a menu item would take the whole screen down.
  static Future<String?> share({
    required Tenant tenant,
    House? house,
    String? roomNumber,
  }) async {
    try {
      final doc = await build(
        tenant: tenant,
        house: house,
        roomNumber: roomNumber,
      );
      final safeName = tenant.fullName
          .replaceAll(RegExp(r'[^A-Za-z0-9 ]'), '')
          .trim()
          .replaceAll(RegExp(r'\s+'), '-');
      await Printing.sharePdf(
        bytes: await doc.save(),
        filename: '${safeName.isEmpty ? 'tenant' : safeName}-record.pdf',
      );
      return null;
    } catch (e) {
      return e.toString().replaceFirst('Exception: ', '');
    }
  }

  static Future<pw.Document> build({
    required Tenant tenant,
    House? house,
    String? roomNumber,
  }) async {
    final doc = pw.Document();

    final photo = await _tenantPhoto(tenant);
    final logo = await _logo();

    // Newest first: the question a landlord opens this to answer is almost
    // always "what happened recently", not "what happened in 2019".
    final payments = [...tenant.payments]
      ..sort((a, b) => b.paymentDate.compareTo(a.paymentDate));

    doc.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.fromLTRB(32, 30, 32, 28),
        header: (ctx) => ctx.pageNumber == 1
            ? pw.SizedBox()
            : pw.Container(
                margin: const pw.EdgeInsets.only(bottom: 10),
                child: pw.Text(
                  '${tenant.fullName} - ${tr('Tenant record')}',
                  style: const pw.TextStyle(fontSize: 8, color: _muted),
                ),
              ),
        footer: (ctx) => pw.Container(
          alignment: pw.Alignment.centerRight,
          margin: const pw.EdgeInsets.only(top: 10),
          child: pw.Text(
            '${ctx.pageNumber} / ${ctx.pagesCount}',
            style: const pw.TextStyle(fontSize: 8, color: _muted),
          ),
        ),
        build: (ctx) => [
          _header(logo, tenant, house, roomNumber),
          pw.SizedBox(height: 18),
          _identity(photo, tenant),
          pw.SizedBox(height: 16),
          _section(tr('The tenancy')),
          _facts(tenant, house, roomNumber),
          pw.SizedBox(height: 16),
          _section(tr('Money')),
          _moneyFacts(tenant),
          pw.SizedBox(height: 16),
          _section(trp('Payments ({0})', [payments.length])),
          if (payments.isEmpty)
            pw.Text(tr('No payments recorded.'),
                style: const pw.TextStyle(fontSize: 9.5, color: _muted))
          else
            _paymentsTable(payments),
        ],
      ),
    );

    return doc;
  }

  // -------------------------------------------------------------------------

  static pw.Widget _header(
    pw.ImageProvider? logo,
    Tenant tenant,
    House? house,
    String? roomNumber,
  ) {
    return pw.Column(
      crossAxisAlignment: pw.CrossAxisAlignment.start,
      children: [
        pw.Row(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          children: [
            pw.Row(
              crossAxisAlignment: pw.CrossAxisAlignment.center,
              children: [
                if (logo != null) ...[
                  pw.Image(logo, width: 30, height: 30),
                  pw.SizedBox(width: 8),
                ],
                pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    pw.Text('TENANT VISION',
                        style: pw.TextStyle(
                            fontSize: 12,
                            fontWeight: pw.FontWeight.bold,
                            color: _brand,
                            letterSpacing: 1.4)),
                    pw.Text(house?.name ?? '',
                        style: const pw.TextStyle(fontSize: 9, color: _muted)),
                  ],
                ),
              ],
            ),
            pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.end,
              children: [
                pw.Text(tr('TENANT RECORD'),
                    style: pw.TextStyle(
                        fontSize: 7.5,
                        fontWeight: pw.FontWeight.bold,
                        color: _muted,
                        letterSpacing: 1.6)),
                pw.SizedBox(height: 2),
                pw.Text(_dateTime.format(DateTime.now()),
                    style: const pw.TextStyle(fontSize: 8, color: _muted)),
              ],
            ),
          ],
        ),
        pw.SizedBox(height: 8),
        pw.Container(height: 1.4, color: _brand),
      ],
    );
  }

  static pw.Widget _identity(pw.ImageProvider? photo, Tenant tenant) {
    return pw.Row(
      crossAxisAlignment: pw.CrossAxisAlignment.start,
      children: [
        pw.Container(
          width: 74,
          height: 86,
          decoration: pw.BoxDecoration(
            border: pw.Border.all(color: _rule, width: 1.2),
            borderRadius: pw.BorderRadius.circular(3),
            color: _band,
          ),
          alignment: pw.Alignment.center,
          child: photo == null
              ? pw.Text(tr('No photo'),
                  style: const pw.TextStyle(fontSize: 7, color: _muted))
              : pw.ClipRRect(
                  horizontalRadius: 2,
                  verticalRadius: 2,
                  child: pw.Image(photo, fit: pw.BoxFit.cover,
                      width: 74, height: 86),
                ),
        ),
        pw.SizedBox(width: 14),
        pw.Expanded(
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Text(tenant.fullName,
                  style: pw.TextStyle(
                      fontSize: 18,
                      fontWeight: pw.FontWeight.bold,
                      color: _ink)),
              pw.SizedBox(height: 4),
              _kv(tr('Phone'), tenant.phone ?? _none),
              _kv(tr('Email'), tenant.email ?? _none),
              _kv(tr('National ID'), tenant.nationalId ?? _none),
              _kv(tr('Next of kin'), tenant.emergencyContact ?? _none),
            ],
          ),
        ),
      ],
    );
  }

  static pw.Widget _facts(Tenant tenant, House? house, String? roomNumber) {
    return pw.Column(children: [
      _row(tr('Property'), house?.name ?? _none),
      _row(tr('Room'), roomNumber ?? _none),
      _row(tr('Moved in'), _date.format(tenant.startDate)),
      // A running tenancy has no end date: lease_end_date is the move-out
      // stamp vacate_tenant writes, and rent stops accruing there.
      if (tenant.leaseEndDate != null)
        _row(tr('Moved out'), _date.format(tenant.leaseEndDate!)),
      _row(tr('Status'), _statusLabel(tenant.status)),
    ]);
  }

  static pw.Widget _moneyFacts(Tenant tenant) {
    final owes = tenant.balanceDue > 0;
    return pw.Column(children: [
      _row(tr('Rent'), '${_tzs(tenant.monthlyRent)} / ${tr('month')}'),
      _row(tr('Due day'),
          trp('the {0} of each month', [tenant.effectiveRentDueDay])),
      _row(tr('Rent expected to date'), _tzs(tenant.expectedRent)),
      // Rent alone is set against the rent. Deposits and other payments are
      // listed beside it, as the web shows them, and never reduce the balance.
      _row(tr('Rent received'), _tzs(tenant.totalPaid)),
      // Rent an older version of the app recorded as handed over at move-in,
      // with no payment row. It counts against the balance, so it is shown.
      if (tenant.settledCredit > 0)
        _row(tr('Settled at move-in'), _tzs(tenant.settledCredit)),
      if (tenant.depositPaid > 0)
        _row(tr('Deposit'), _tzs(tenant.depositPaid)),
      if (tenant.otherPaid > 0)
        _row(tr('Other payments'), _tzs(tenant.otherPaid)),
      _row(
        owes ? tr('Outstanding') : tr('Balance'),
        _tzs(tenant.balanceDue),
        strong: true,
      ),
      _row(tr('Paid through'), _date.format(tenant.paidThroughDate)),
    ]);
  }

  static pw.Widget _paymentsTable(List<Payment> payments) {
    pw.Widget cell(String s, {bool head = false, bool right = false}) =>
        pw.Padding(
          padding: const pw.EdgeInsets.symmetric(horizontal: 5, vertical: 4.5),
          child: pw.Text(
            s,
            textAlign: right ? pw.TextAlign.right : pw.TextAlign.left,
            style: pw.TextStyle(
              fontSize: 8.5,
              fontWeight: head ? pw.FontWeight.bold : pw.FontWeight.normal,
              color: head ? _muted : _ink,
            ),
          ),
        );

    return pw.Table(
      border: pw.TableBorder(
        horizontalInside: pw.BorderSide(color: _rule, width: 0.6),
        bottom: pw.BorderSide(color: _rule, width: 0.6),
      ),
      columnWidths: {
        0: const pw.FlexColumnWidth(2.2),
        1: const pw.FlexColumnWidth(2.0),
        2: const pw.FlexColumnWidth(1.9),
        3: const pw.FlexColumnWidth(2.4),
        4: const pw.FlexColumnWidth(2.0),
      },
      children: [
        pw.TableRow(
          decoration: const pw.BoxDecoration(color: _band),
          children: [
            cell(tr('Date'), head: true),
            cell(tr('For'), head: true),
            cell(tr('Method'), head: true),
            cell(tr('Reference'), head: true),
            cell(tr('Amount'), head: true, right: true),
          ],
        ),
        for (final p in payments)
          pw.TableRow(children: [
            cell(_date.format(p.paymentDate)),
            cell(_typeLabel(p.paymentType)),
            cell(_methodLabel(p.paymentMethod)),
            // The receipt number is what a tenant quotes when they query a
            // payment, so it beats the gateway reference for this column.
            cell(p.receiptNumber ?? p.reference ?? _none),
            cell(
              p.status == PaymentStatus.completed
                  ? _tzs(p.amount)
                  // A failed or pending attempt is kept in the record rather
                  // than hidden: "I paid and it did not go through" is exactly
                  // the dispute this document has to be able to answer.
                  : '${_tzs(p.amount)} (${_statusWord(p.status)})',
              right: true,
            ),
          ]),
      ],
    );
  }

  // ---- small pieces -------------------------------------------------------

  static pw.Widget _section(String title) => pw.Container(
        width: double.infinity,
        margin: const pw.EdgeInsets.only(bottom: 6),
        padding: const pw.EdgeInsets.only(bottom: 3),
        decoration: const pw.BoxDecoration(
          border: pw.Border(bottom: pw.BorderSide(color: _rule, width: 0.8)),
        ),
        child: pw.Text(title.toUpperCase(),
            style: pw.TextStyle(
                fontSize: 8,
                fontWeight: pw.FontWeight.bold,
                color: _brand,
                letterSpacing: 1.2)),
      );

  static pw.Widget _kv(String k, String v) => pw.Padding(
        padding: const pw.EdgeInsets.only(bottom: 1.5),
        child: pw.RichText(
          text: pw.TextSpan(children: [
            pw.TextSpan(
                text: '$k: ',
                style: const pw.TextStyle(fontSize: 9, color: _muted)),
            pw.TextSpan(
                text: v, style: const pw.TextStyle(fontSize: 9, color: _ink)),
          ]),
        ),
      );

  static pw.Widget _row(String label, String value, {bool strong = false}) =>
      pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 2.5),
        child: pw.Row(children: [
          pw.SizedBox(
            width: 150,
            child: pw.Text(label,
                style: const pw.TextStyle(fontSize: 9, color: _muted)),
          ),
          pw.Expanded(
            child: pw.Text(value,
                style: pw.TextStyle(
                  fontSize: 9.5,
                  fontWeight:
                      strong ? pw.FontWeight.bold : pw.FontWeight.normal,
                  color: _ink,
                )),
          ),
        ]),
      );

  /// The tenant's photograph, fetched over the signed URL the app already uses.
  ///
  /// Returns null on any failure. A record without the picture is still worth
  /// having, so a flat battery of a connection must not stop the export.
  static Future<pw.ImageProvider?> _tenantPhoto(Tenant tenant) async {
    final path = tenant.photoUrl;
    if (path == null || path.isEmpty) return null;
    try {
      final url = await ImageService.urlFor(ImageKind.tenant, path);
      if (url == null) return null;
      final res = await http
          .get(Uri.parse(url))
          .timeout(const Duration(seconds: 15));
      if (res.statusCode != 200) return null;
      return pw.MemoryImage(Uint8List.fromList(res.bodyBytes));
    } catch (_) {
      return null;
    }
  }

  static Future<pw.ImageProvider?> _logo() async {
    try {
      final data = await rootBundle.load('assets/images/logo-icon.png');
      return pw.MemoryImage(data.buffer.asUint8List());
    } catch (_) {
      return null;
    }
  }

  static String _statusLabel(TenantStatus s) => switch (s) {
        TenantStatus.active => tr('Active'),
        TenantStatus.overdue => tr('Behind on rent'),
        TenantStatus.gracePeriod => tr('In grace period'),
        TenantStatus.vacated => tr('Moved out'),
        TenantStatus.evicted => tr('Evicted'),
      };

  static String _statusWord(PaymentStatus s) => switch (s) {
        PaymentStatus.completed => tr('completed'),
        PaymentStatus.pending => tr('pending'),
        PaymentStatus.initiated => tr('started'),
        PaymentStatus.failed => tr('failed'),
        PaymentStatus.cancelled => tr('cancelled'),
      };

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
