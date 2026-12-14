import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../models/house.dart';
import '../models/room.dart';
import '../models/tenant.dart';
import '../services/image_service.dart';
import '../services/tenant_dossier_service.dart';
import '../theme/app_theme.dart';
import 'photo_field.dart';
import 'tenant_sms_actions.dart';

final _money = NumberFormat.decimalPattern('en_US');

/// What each room status means, in the app's own palette.
///
/// The old card reached for Material's stock colours — `Colors.blue.shade200`
/// for an occupied border, `Colors.purple` for reserved, `Colors.orange` for
/// the move-out button. None of those mean anything in this product, and they
/// made the one screen that is mostly status the least on-brand screen there
/// is.
({Color fg, Color bg, Color br, String label}) _statusOf(RoomStatus s) =>
    switch (s) {
      RoomStatus.vacant => (
          fg: AppColors.ok, bg: AppColors.okBg,
          br: AppColors.okBr, label: tr('Vacant')),
      RoomStatus.occupied => (
          fg: AppColors.green700, bg: AppColors.green50,
          br: AppColors.green200, label: tr('Let')),
      RoomStatus.maintenance => (
          fg: AppColors.warn, bg: AppColors.warnBg,
          br: AppColors.warnBr, label: tr('Repairs')),
      RoomStatus.reserved => (
          fg: AppColors.info, bg: AppColors.infoBg,
          br: AppColors.infoBr, label: tr('Reserved')),
    };

// ===========================================================================
// The room card
// ===========================================================================

/// One room, sized to what it actually has to say.
///
/// The previous card was a single column at an aspect ratio of 2.2, so on a
/// phone each room took a 400px-tall box to hold a number, a name and a rent
/// figure — with `spaceBetween` pushing those three apart into the emptiness.
/// A landlord with twelve rooms scrolled through four screens of white space.
///
/// This one is a fixed-height strip: the status colour runs down the left edge
/// so a column of rooms can be read at a glance without reading any words, and
/// everything else sits on two lines.
class RoomCard extends StatelessWidget {
  const RoomCard({
    super.key,
    required this.room,
    required this.onTap,
    required this.onAssign,
    required this.onVacate,
  });

  final Room room;

  /// Opens the tenant's card. Null when the room is empty — there is nobody
  /// to show, and a tap that does nothing is worse than no tap.
  final VoidCallback? onTap;
  final VoidCallback onAssign;
  final VoidCallback onVacate;

  @override
  Widget build(BuildContext context) {
    final s = _statusOf(room.status);
    final tenant = room.tenant;

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          clipBehavior: Clip.antiAlias,
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                // The status, as a colour you can scan a whole list by.
                Container(width: 4, color: s.fg),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(
                        AppSpace.s3 + 2, AppSpace.s3, AppSpace.s3, AppSpace.s3),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                'Unit ${room.roomNumber}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: GoogleFonts.inter(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: -0.2,
                                  color: AppColors.text,
                                ),
                              ),
                            ),
                            StatusPill(
                              label: s.label,
                              tone: switch (room.status) {
                                RoomStatus.vacant => StatusTone.ok,
                                RoomStatus.occupied => StatusTone.ok,
                                RoomStatus.maintenance => StatusTone.warn,
                                RoomStatus.reserved => StatusTone.info,
                              },
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        if (tenant != null)
                          Row(
                            children: [
                              PhotoAvatar(
                                kind: ImageKind.tenant,
                                path: tenant.photoUrl,
                                fallback: _initials(tenant),
                                size: 26,
                              ),
                              const SizedBox(width: 7),
                              Expanded(
                                child: Text(
                                  tenant.fullName,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: GoogleFonts.inter(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w500,
                                      color: AppColors.text2),
                                ),
                              ),
                            ],
                          )
                        else
                          Text(
                            room.status == RoomStatus.vacant
                                ? 'Empty — ready to let'
                                : s.label,
                            style: GoogleFonts.inter(
                                fontSize: 13, color: AppColors.text3),
                          ),
                        const SizedBox(height: AppSpace.s3),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            Expanded(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.baseline,
                                textBaseline: TextBaseline.alphabetic,
                                children: [
                                  Flexible(
                                    child: Text(
                                      room.rentAmount > 0
                                          ? 'TZS ${_money.format(room.rentAmount)}'
                                          : 'No rent set',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: GoogleFonts.inter(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                        color: room.rentAmount > 0
                                            ? AppColors.text
                                            : AppColors.text3,
                                        fontFeatures: const [
                                          FontFeature.tabularFigures()
                                        ],
                                      ),
                                    ),
                                  ),
                                  if (room.rentAmount > 0)
                                    Text(tr(' /mo'),
                                        style: GoogleFonts.inter(
                                            fontSize: 11,
                                            color: AppColors.text3)),
                                ],
                              ),
                            ),
                            const SizedBox(width: AppSpace.s2),
                            if (room.isVacant)
                              _SmallButton(
                                label: tr('Assign'),
                                icon: Icons.person_add_alt_1_rounded,
                                onTap: onAssign,
                              )
                            else if (tenant != null)
                              _SmallButton(
                                label: tr('Move out'),
                                icon: Icons.logout_rounded,
                                tone: AppColors.warn,
                                onTap: onVacate,
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  static String _initials(Tenant t) {
    final a = t.firstName.isNotEmpty ? t.firstName[0] : '';
    final b = t.lastName.isNotEmpty ? t.lastName[0] : '';
    final s = (a + b).toUpperCase();
    return s.isEmpty ? 'T' : s;
  }
}

class _SmallButton extends StatelessWidget {
  const _SmallButton({
    required this.label,
    required this.icon,
    required this.onTap,
    this.tone,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final c = tone ?? AppColors.green700;
    return Material(
      color: Colors.transparent,
      borderRadius: BorderRadius.circular(AppRadius.pill),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.pill),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
          decoration: BoxDecoration(
            border: Border.all(color: c.withValues(alpha: 0.35)),
            borderRadius: BorderRadius.circular(AppRadius.pill),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 13, color: c),
              const SizedBox(width: 5),
              Text(label,
                  style: GoogleFonts.inter(
                      fontSize: 11.5, fontWeight: FontWeight.w600, color: c)),
            ],
          ),
        ),
      ),
    );
  }
}

// ===========================================================================
// The tenant card
// ===========================================================================

/// The tenancy, as a card you can hold up.
///
/// Keeps the shape of a real ID badge — dark header, portrait, name, a block
/// of facts, dark footer — because that is the thing it is imitating and the
/// shape is what makes it legible at a glance.
///
/// What changed is the colour. It was navy `#132238`, carried over from the
/// badge this was modelled on, which made it the only screen in the app that
/// was not Tenant Vision green.
void showTenantIdCard(
  BuildContext context,
  Tenant tenant,
  String roomNumber, {
  String? houseName,
  House? house,

  /// The tenancy actions — record a payment, edit, move out. Passed in rather
  /// than imported so this widget stays independent of the screens.
  VoidCallback? onOptions,
}) {
  showDialog<void>(
    context: context,
    builder: (ctx) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.symmetric(horizontal: AppSpace.s6, vertical: AppSpace.s6),
      child: _IdCard(
        tenant: tenant,
        roomNumber: roomNumber,
        houseName: houseName,
        house: house,
        onOptions: onOptions,
      ),
    ),
  );
}

/// The overflow menu on the badge.
///
/// Stateful only so it can show progress: building the record fetches the
/// tenant's photograph over the network, which on a slow connection is several
/// seconds of nothing happening unless the menu says otherwise.
class _IdCardMenu extends StatefulWidget {
  const _IdCardMenu({
    required this.tenant,
    required this.roomNumber,
    this.house,
    this.onOptions,
  });

  final Tenant tenant;
  final String roomNumber;
  final House? house;
  final VoidCallback? onOptions;

  @override
  State<_IdCardMenu> createState() => _IdCardMenuState();
}

class _IdCardMenuState extends State<_IdCardMenu> {
  bool _busy = false;

  Future<void> _download() async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);

    final error = await TenantDossierService.share(
      tenant: widget.tenant,
      house: widget.house,
      roomNumber: widget.roomNumber,
    );

    if (!mounted) return;
    setState(() => _busy = false);
    if (error != null) {
      messenger.showSnackBar(SnackBar(
        content: Text(trp('Could not build the record: {0}', [error])),
        backgroundColor: AppColors.danger,
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_busy) {
      // 48 square, the same as the PopupMenuButton this stands in for, so the
      // header does not shuffle sideways while the record is being built.
      return const SizedBox(
        width: 48,
        height: 48,
        child: Center(
          child: SizedBox(
              width: 16, height: 16,
              child: CircularProgressIndicator(strokeWidth: 2)),
        ),
      );
    }

    return PopupMenuButton<String>(
      tooltip: tr('Tenant options'),
      icon: const Icon(Icons.more_vert_rounded, size: 19, color: AppColors.text3),
      position: PopupMenuPosition.under,
      onSelected: (v) async {
        switch (v) {
          case 'download':
            await _download();
          case 'remind':
            await TenantSms.remind(context, widget.tenant);
          case 'message':
            await TenantSms.announce(context, widget.tenant);
          case 'options':
            // Close the badge first: the actions sheet replaces it rather than
            // stacking a second sheet on top of a dialog.
            Navigator.pop(context);
            widget.onOptions?.call();
        }
      },
      itemBuilder: (ctx) => [
        PopupMenuItem(
          value: 'download',
          child: _MenuRow(
            icon: Icons.download_rounded,
            label: tr('Download tenant record'),
            note: tr('Details, photo and every payment, as a PDF'),
          ),
        ),
        const PopupMenuDivider(),
        PopupMenuItem(
          value: 'remind',
          child: _MenuRow(
            icon: Icons.sms_outlined,
            label: tr('Send a rent reminder'),
          ),
        ),
        PopupMenuItem(
          value: 'message',
          child: _MenuRow(
            icon: Icons.chat_bubble_outline_rounded,
            label: tr('Message this tenant'),
          ),
        ),
        if (widget.onOptions != null) ...[
          const PopupMenuDivider(),
          PopupMenuItem(
            value: 'options',
            child: _MenuRow(
              icon: Icons.tune_rounded,
              label: tr('Tenancy options'),
            ),
          ),
        ],
      ],
    );
  }
}

class _MenuRow extends StatelessWidget {
  const _MenuRow({required this.icon, required this.label, this.note});
  final IconData icon;
  final String label;
  final String? note;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(icon, size: 18, color: AppColors.text2),
        const SizedBox(width: AppSpace.s3),
        Flexible(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label,
                  style: GoogleFonts.inter(
                      fontSize: 13.5, fontWeight: FontWeight.w500)),
              if (note != null)
                Text(note!,
                    style: GoogleFonts.inter(
                        fontSize: 11, color: AppColors.text3)),
            ],
          ),
        ),
      ],
    );
  }
}

class _IdCard extends StatelessWidget {
  const _IdCard({
    required this.tenant,
    required this.roomNumber,
    required this.houseName,
    this.house,
    this.onOptions,
  });

  final Tenant tenant;
  final String roomNumber;
  final String? houseName;

  /// Only needed for the export, which prints the property's name on the
  /// record. The card itself gets by with [houseName].
  final House? house;

  final VoidCallback? onOptions;

  @override
  Widget build(BuildContext context) {
    final df = DateFormat('d MMM yyyy');
    final owes = tenant.balanceDue > 0;

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 340),
      child: Material(
        color: AppColors.white,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        clipBehavior: Clip.antiAlias,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // ---- header -------------------------------------------------
              //
              // White, with the real mark on it. This was a solid green band
              // carrying a generic building glyph, which fought the diagonal
              // green footer for attention and made the card read as two
              // coloured bars with a person trapped between them. The colour
              // now belongs to the footer alone, which is the part that says
              // something — whether they are straight on rent.
              Padding(
                padding: const EdgeInsets.fromLTRB(
                    AppSpace.s4, AppSpace.s3, AppSpace.s2, 0),
                child: Row(
                  children: [
                    Image.asset(
                      'assets/images/logo-icon.png',
                      width: 26,
                      height: 26,
                      filterQuality: FilterQuality.medium,
                      errorBuilder: (_, __, ___) => const Icon(
                          Icons.remove_red_eye_outlined,
                          size: 20,
                          color: AppColors.green700),
                    ),
                    const SizedBox(width: AppSpace.s2),
                    Expanded(
                      child: Text(
                        'TENANT VISION',
                        style: GoogleFonts.inter(
                          color: AppColors.green800,
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 1.4,
                        ),
                      ),
                    ),
                    _IdCardMenu(
                      tenant: tenant,
                      house: house,
                      roomNumber: roomNumber,
                      onOptions: onOptions,
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(context),
                      icon: const Icon(Icons.close_rounded,
                          color: AppColors.text3, size: 19),
                      visualDensity: VisualDensity.compact,
                      tooltip: tr('Close'),
                    ),
                  ],
                ),
              ),

              // ---- portrait and name --------------------------------------
              Padding(
                // Less top space than before: the header is now a light row
                // rather than a band, so the portrait no longer needs to clear
                // a block of colour.
                padding: const EdgeInsets.fromLTRB(
                    AppSpace.s5, AppSpace.s3, AppSpace.s5, 0),
                child: Column(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        border: Border.all(color: AppColors.border, width: 2),
                        borderRadius: BorderRadius.circular(AppRadius.sm),
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(5),
                        child: SizedBox(
                          width: 104,
                          height: 118,
                          child: _Portrait(tenant: tenant),
                        ),
                      ),
                    ),
                    const SizedBox(height: AppSpace.s4),
                    Text(
                      tenant.fullName,
                      textAlign: TextAlign.center,
                      style: GoogleFonts.inter(
                        fontSize: 19,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.3,
                        color: AppColors.text,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      houseName == null
                          ? trp('Unit {0}', [roomNumber])
                          : trp('{0} · Unit {1}', [houseName, roomNumber]),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.inter(
                          fontSize: 12.5, color: AppColors.text3),
                    ),
                    const SizedBox(height: AppSpace.s4),
                    const Divider(height: 1),
                    const SizedBox(height: AppSpace.s3),
                  ],
                ),
              ),

              // ---- the facts ----------------------------------------------
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: AppSpace.s5),
                child: Column(
                  children: [
                    _Line(label: tr('Phone'), value: tenant.phone ?? '—'),
                    _Line(
                        label: tr('Rent'),
                        value: trp('TZS {0} / month',
                            [_money.format(tenant.monthlyRent)])),
                    _Line(
                        label: tr('Due day'),
                        value: trp('the {0} of each month',
                            [tenant.effectiveRentDueDay])),
                    _Line(
                        label: tr('Moved in'),
                        value: df.format(tenant.startDate)),
                    _Line(
                      label: owes ? tr('Owes') : tr('Balance'),
                      value: 'TZS ${_money.format(tenant.balanceDue)}',
                      tone: owes ? AppColors.danger : AppColors.ok,
                    ),
                  ],
                ),
              ),

              const SizedBox(height: AppSpace.s5),

              // ---- footer -------------------------------------------------
              //
              // The badge this imitates has an angled block at the bottom; the
              // same diagonal here keeps the resemblance while carrying the
              // one thing worth repeating — whether they are straight.
              ClipPath(
                clipper: _DiagonalTop(),
                child: Container(
                  width: double.infinity,
                  color: AppColors.green900,
                  padding: const EdgeInsets.fromLTRB(
                      AppSpace.s5, AppSpace.s6, AppSpace.s5, AppSpace.s4),
                  child: Row(
                    children: [
                      Icon(
                        owes
                            ? Icons.error_outline_rounded
                            : Icons.check_circle_outline_rounded,
                        size: 17,
                        color: owes ? AppColors.warnBr : AppColors.green500,
                      ),
                      const SizedBox(width: AppSpace.s2),
                      Expanded(
                        child: Text(
                          owes
                              ? tr('Behind on rent')
                              : trp('Paid to {0}',
                                  [df.format(tenant.paidThroughDate)]),
                          style: GoogleFonts.inter(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: AppColors.white,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Portrait extends StatelessWidget {
  const _Portrait({required this.tenant});
  final Tenant tenant;

  @override
  Widget build(BuildContext context) {
    final initials = [
      tenant.firstName.isNotEmpty ? tenant.firstName[0] : '',
      tenant.lastName.isNotEmpty ? tenant.lastName[0] : '',
    ].join().toUpperCase();

    final fallback = Container(
      color: AppColors.green50,
      alignment: Alignment.center,
      child: Text(
        initials.isEmpty ? 'T' : initials,
        style: GoogleFonts.inter(
            fontSize: 30, fontWeight: FontWeight.w700, color: AppColors.green700),
      ),
    );

    if (tenant.photoUrl == null || tenant.photoUrl!.isEmpty) return fallback;

    return FutureBuilder<String?>(
      future: ImageService.urlFor(ImageKind.tenant, tenant.photoUrl),
      builder: (context, snap) {
        final url = snap.data;
        if (url == null) return fallback;
        return Image.network(url,
            fit: BoxFit.cover, errorBuilder: (_, __, ___) => fallback);
      },
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.label, required this.value, this.tone});
  final String label;
  final String value;
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 82,
            child: Text(label,
                style: GoogleFonts.inter(
                    fontSize: 12.5, color: AppColors.text3)),
          ),
          Expanded(
            child: Text(
              value,
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: tone ?? AppColors.text,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The angled cut across the top of the footer.
class _DiagonalTop extends CustomClipper<Path> {
  @override
  Path getClip(Size size) => Path()
    ..moveTo(0, 18)
    ..lineTo(size.width, 0)
    ..lineTo(size.width, size.height)
    ..lineTo(0, size.height)
    ..close();

  @override
  bool shouldReclip(covariant CustomClipper<Path> oldClipper) => false;
}
