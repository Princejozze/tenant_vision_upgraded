import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:mailer/mailer.dart';
import 'package:mailer/smtp_server.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/widgets.dart' as pw;

import '../models/payment.dart';
import '../models/tenant.dart';
import 'receipt_service.dart';

/// Service to send automatic emails to tenants, specifically for receipts.
///
/// NOT CONFIGURED, and it should stay that way in a shipped build. SMTP
/// credentials compiled into an APK can be read by anyone who unzips it, and
/// would then send mail as the landlord. Until a server-side sender exists
/// (a Supabase Edge Function via SendGrid or Resend), [sendReceiptEmail] does
/// nothing at all — it used to build the PDF and write it to disk on every
/// payment and then not send it.
class EmailService {
  EmailService._();

  // Placeholders. See the class comment before putting real values here.
  static const String _smtpUsername = 'your-email@example.com';
  static const String _smtpPassword = 'your-app-password';
  static const String _smtpHost = 'smtp.gmail.com';
  static const int _smtpPort = 465;

  static bool get isConfigured =>
      _smtpUsername != 'your-email@example.com' &&
      _smtpPassword != 'your-app-password';

  /// Sends an email to the tenant with their payment receipt attached as a PDF.
  static Future<void> sendReceiptEmail({
    required Payment payment,
    required Tenant tenant,
    required String propertyName,
    String roomNumber = '',
  }) async {
    if (!isConfigured) return;

    if (tenant.email == null || tenant.email!.trim().isEmpty) {
      debugPrint('Cannot send receipt email: Tenant has no email address.');
      return;
    }

    try {
      // 1. Generate the PDF Document
      final pw.Document pdf = await ReceiptService.build(
        payment: payment,
        tenant: tenant,
        propertyName: propertyName,
        roomNumber: roomNumber,
      );

      final List<int> pdfBytes = await pdf.save();
      final directory = await getTemporaryDirectory();
      final String filename = '${payment.receiptNumber ?? 'Receipt'}.pdf';
      final file = File('${directory.path}/$filename');
      await file.writeAsBytes(pdfBytes);

      // 2. Configure SMTP Server
      final smtpServer = SmtpServer(
        _smtpHost,
        port: _smtpPort,
        ssl: true,
        username: _smtpUsername,
        password: _smtpPassword,
      );

      // 3. Create the Email Message
      final message = Message()
        ..from = Address(_smtpUsername, propertyName)
        ..recipients.add(tenant.email!)
        ..subject = 'Payment Receipt: ${payment.receiptNumber ?? ''}'
        ..text = ReceiptService.asText(
          payment: payment,
          tenant: tenant,
          propertyName: propertyName,
          roomNumber: roomNumber,
        )
        ..attachments.add(FileAttachment(file)..contentType = 'application/pdf');

      // 4. Send the Email
      await send(message, smtpServer);
    } catch (e) {
      debugPrint('Failed to send receipt email: $e');
    }
  }
}
