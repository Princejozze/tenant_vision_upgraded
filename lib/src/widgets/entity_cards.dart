import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../models/house.dart';
import '../models/tenant.dart';
import '../services/image_service.dart';
import '../theme/app_theme.dart';
import 'photo_field.dart';

final _money = NumberFormat.decimalPattern('en_US');
String _tzs(num v) => 'TZS ${_money.format(v)}';

// ===========================================================================
// Property
// ===========================================================================

/// A property, shaped like the web app's `.tv-prop-card`.
///
/// Same parts in the same order, because the two apps show the same thing:
/// a photograph with the vacancy pill over it, the name and where it is, an
/// occupancy bar, and a 2x2 grid of the four figures that decide whether this
/// building is doing its job.
///
/// The photograph earns its place — it is how a landlord tells "Mikocheni" from
/// "Sinza" at a glance, which a row of identical grey icons never did.
class PropertyCard extends StatelessWidget {
  const PropertyCard({
    super.key,
    required this.house,
    required this.onTap,
    this.onMenu,
  });

  final House house;
  final VoidCallback onTap;
  final VoidCallback? onMenu;

  @override
  Widget build(BuildContext context) {
    final total = house.totalRooms;
    final occupied = house.occupiedRooms;
    final vacant = (total - occupied).clamp(0, total);
    final rate = total == 0 ? 0.0 : (occupied / total) * 100;

    // The bar earns its colour from the number, the same thresholds the web
    // card uses: full is brand, most-full is a warning, half-empty is a problem.
    final barColour = rate >= 100
        ? AppColors.green700
        : rate >= 60
            ? AppColors.warn
            : AppColors.danger;

    final rentValue = house.rooms
        .where((r) => r.isOccupied)
        .fold<double>(0, (sum, r) => sum + r.rentAmount);

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.lg),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        child: Container(
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.lg),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _Media(house: house, total: total, vacant: vacant),
              Padding(
                padding: const EdgeInsets.all(AppSpace.s4),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // The menu sits on the name, down here on the white, rather
                    // than floating over the photograph. On the photo it landed
                    // on whatever happened to be in that corner — sky on one
                    // property, a dark wall on the next — so it needed its own
                    // white disc to stay visible, and that disc read as damage
                    // to the picture.
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Text(
                            house.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(
                              fontSize: 16.5,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.3,
                              color: AppColors.text,
                            ),
                          ),
                        ),
                        if (onMenu != null)
                          SizedBox(
                            width: 32,
                            height: 26,
                            child: IconButton(
                              onPressed: onMenu,
                              padding: EdgeInsets.zero,
                              visualDensity: VisualDensity.compact,
                              splashRadius: 18,
                              tooltip: tr('Property options'),
                              icon: const Icon(Icons.more_vert_rounded,
                                  size: 19, color: AppColors.text3),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Row(
                      children: [
                        const Icon(Icons.location_on_outlined,
                            size: 13, color: AppColors.text3),
                        const SizedBox(width: 4),
                        Expanded(
                          child: Text(
                            [house.location, house.address]
                                .where((s) => s.trim().isNotEmpty)
                                .join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(
                                fontSize: 12.5, color: AppColors.text3),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: AppSpace.s4),
                    Row(
                      children: [
                        Text(tr('Occupancy'),
                            style: GoogleFonts.inter(
                                fontSize: 12, color: AppColors.text3)),
                        const Spacer(),
                        Text('${rate.round()}%',
                            style: GoogleFonts.inter(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: AppColors.text,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            )),
                      ],
                    ),
                    const SizedBox(height: 6),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(AppRadius.pill),
                      child: LinearProgressIndicator(
                        value: total == 0 ? 0 : occupied / total,
                        minHeight: 6,
                        backgroundColor: AppColors.border,
                        valueColor: AlwaysStoppedAnimation(barColour),
                      ),
                    ),
                    const SizedBox(height: AppSpace.s4),
                    // 2x2, as on the web card. A row of four would put each
                    // figure in 80dp on a phone and wrap every label.
                    Row(children: [
                      Expanded(
                        child: _Stat(
                          label: tr('Rooms'),
                          value: '$total',
                          trailing: '($occupied let)',
                        ),
                      ),
                      Expanded(
                        child: _Stat(
                          label: tr('Monthly rent'),
                          value: _money.format(rentValue),
                        ),
                      ),
                    ]),
                    const SizedBox(height: AppSpace.s3),
                    Row(children: [
                      Expanded(
                        child: _Stat(
                          label: tr('Vacancies'),
                          value: '$vacant',
                          valueColour:
                              vacant > 0 ? AppColors.warn : AppColors.ok,
                          trailing: vacant == 0 ? tr('all let') : tr('to fill'),
                        ),
                      ),
                      Expanded(
                        child: _Stat(
                          label: tr('Utilities'),
                          pill: StatusPill(
                            label: house.hasUtilities ? tr('Included') : tr('Metered'),
                            tone: house.hasUtilities
                                ? StatusTone.ok
                                : StatusTone.neutral,
                          ),
                        ),
                      ),
                    ]),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The same property as one row.
///
/// The card gives a photograph and eight figures and costs about 300dp of
/// height; six of them fill a phone screen. Past a dozen properties a landlord
/// is no longer browsing, they are looking for one particular building, and
/// for that the photograph is in the way. This shows the name, where it is, and
/// the single number that decides whether to open it.
class PropertyRow extends StatelessWidget {
  const PropertyRow({
    super.key,
    required this.house,
    required this.onTap,
    this.onMenu,
  });

  final House house;
  final VoidCallback onTap;
  final VoidCallback? onMenu;

  @override
  Widget build(BuildContext context) {
    final total = house.totalRooms;
    final occupied = house.occupiedRooms;
    final vacant = (total - occupied).clamp(0, total);
    final where = [house.location, house.address]
        .where((s) => s.trim().isNotEmpty)
        .join(' · ');

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.fromLTRB(
              AppSpace.s3, AppSpace.s3, AppSpace.s2, AppSpace.s3),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            children: [
              // A thumbnail, not a banner: enough to recognise the building,
              // not enough to push the next one off the screen.
              ClipRRect(
                borderRadius: BorderRadius.circular(AppRadius.sm),
                child: SizedBox(
                  width: 52,
                  height: 52,
                  child: _Photo(path: house.imageUrl, compact: true),
                ),
              ),
              const SizedBox(width: AppSpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      house.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: GoogleFonts.inter(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.2,
                        color: AppColors.text,
                      ),
                    ),
                    if (where.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        where,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 12, color: AppColors.text3),
                      ),
                    ],
                    const SizedBox(height: 5),
                    Text(
                      total == 0
                          ? tr('No rooms')
                          : trp('{0} of {1} rooms taken', [occupied, total]),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: GoogleFonts.inter(
                          fontSize: 11.5, color: AppColors.text3),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: AppSpace.s2),
              if (total > 0)
                StatusPill(
                  label: vacant == 0
                      ? tr('Full')
                      : trp('{0} vacant', [vacant]),
                  tone: vacant == 0 ? StatusTone.ok : StatusTone.warn,
                ),
              if (onMenu != null)
                SizedBox(
                  width: 32,
                  child: IconButton(
                    onPressed: onMenu,
                    padding: EdgeInsets.zero,
                    visualDensity: VisualDensity.compact,
                    splashRadius: 18,
                    tooltip: tr('Property options'),
                    icon: const Icon(Icons.more_vert_rounded,
                        size: 19, color: AppColors.text3),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Media extends StatelessWidget {
  const _Media({
    required this.house,
    required this.total,
    required this.vacant,
  });

  final House house;
  final int total;
  final int vacant;

  @override
  Widget build(BuildContext context) {
    final pill = total == 0
        ? StatusPill(label: tr('No rooms'), tone: StatusTone.neutral)
        : vacant == 0
            ? StatusPill(label: tr('Full'), tone: StatusTone.ok)
            : StatusPill(label: trp('{0} vacant', [vacant]), tone: StatusTone.warn);

    return SizedBox(
      height: 132,
      width: double.infinity,
      child: Stack(
        fit: StackFit.expand,
        children: [
          _Photo(path: house.imageUrl),
          Positioned(left: AppSpace.s3, bottom: AppSpace.s3, child: pill),
        ],
      ),
    );
  }
}

class _Photo extends StatelessWidget {
  const _Photo({required this.path, this.compact = false});
  final String? path;

  /// The 52dp thumbnail on a row. There is no room for the words, and an icon
  /// at that size reads as "no picture" on its own.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    // The web card's fallback says "No photo provided" rather than showing a
    // blank grey box, so the landlord knows it is missing rather than broken.
    final fallback = Container(
      color: AppColors.green50,
      alignment: Alignment.center,
      child: compact
          ? const Icon(Icons.apartment_rounded,
              size: 22, color: AppColors.green600)
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.apartment_rounded,
                    size: 26, color: AppColors.green600),
                const SizedBox(height: 4),
                Text(tr('No photo yet'),
                    style:
                        GoogleFonts.inter(fontSize: 11, color: AppColors.text3)),
              ],
            ),
    );

    if (path == null || path!.isEmpty) return fallback;

    return FutureBuilder<String?>(
      future: ImageService.urlFor(ImageKind.property, path),
      builder: (context, snap) {
        final url = snap.data;
        if (url == null) return fallback;
        return Image.network(
          url,
          fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => fallback,
          // Without this the card shows a white void for as long as the photo
          // takes to arrive, which on a slow connection is several seconds of
          // looking broken. frameBuilder holds the placeholder until the first
          // frame is decoded, then fades the photograph in over it.
          frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
            if (wasSynchronouslyLoaded) return child;
            return Stack(
              fit: StackFit.expand,
              children: [
                if (frame == null) fallback,
                AnimatedOpacity(
                  opacity: frame == null ? 0 : 1,
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOut,
                  child: child,
                ),
              ],
            );
          },
        );
      },
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({
    required this.label,
    this.value,
    this.trailing,
    this.valueColour,
    this.pill,
  });

  final String label;
  final String? value;
  final String? trailing;
  final Color? valueColour;
  final Widget? pill;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label.toUpperCase(),
            style: GoogleFonts.inter(
              fontSize: 9.5,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.6,
              color: AppColors.text3,
            )),
        const SizedBox(height: 3),
        if (pill != null)
          pill!
        else
          Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Flexible(
                child: Text(
                  value ?? '',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: valueColour ?? AppColors.text,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
              if (trailing != null) ...[
                const SizedBox(width: 4),
                Flexible(
                  child: Text(
                    trailing!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.inter(
                        fontSize: 10.5, color: AppColors.text3),
                  ),
                ),
              ],
            ],
          ),
      ],
    );
  }
}

// ===========================================================================
// Tenant
// ===========================================================================

/// A tenant, carrying the columns the web table shows: who, where, the rent,
/// what they owe, and whether they are straight.
///
/// The web shows this as a table because a desktop has the width for eight
/// columns. A phone does not, so the same facts are stacked — but they are the
/// same facts, in the same order of importance, which is what stops the two
/// apps disagreeing about what matters.
class TenantCard extends StatelessWidget {
  const TenantCard({
    super.key,
    required this.tenant,
    required this.houseName,
    required this.roomNumber,
    required this.onTap,
    this.onMenu,
  });

  final Tenant tenant;
  final String? houseName;
  final String? roomNumber;
  final VoidCallback onTap;
  final VoidCallback? onMenu;

  @override
  Widget build(BuildContext context) {
    // Moved out or evicted: a record, not a tenancy to act on. Their balance
    // stops growing on the move-out date and is still shown below.
    final vacated = !tenant.isActive;
    final owes = tenant.balanceDue > 0;
    final tone = vacated
        ? StatusTone.neutral
        : owes
            ? StatusTone.danger
            : StatusTone.ok;

    final initials = [
      tenant.firstName.isNotEmpty ? tenant.firstName[0] : '',
      tenant.lastName.isNotEmpty ? tenant.lastName[0] : '',
    ].join().toUpperCase();

    final where = [houseName, roomNumber]
        .where((s) => s != null && s.trim().isNotEmpty)
        .join(' · ');

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(AppSpace.s4),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Column(
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  PhotoAvatar(
                    kind: ImageKind.tenant,
                    path: tenant.photoUrl,
                    fallback: initials.isEmpty ? 'T' : initials,
                    size: 46,
                  ),
                  const SizedBox(width: AppSpace.s3),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          tenant.fullName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: GoogleFonts.inter(
                            fontSize: 15.5,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.2,
                            color: AppColors.text,
                          ),
                        ),
                        const SizedBox(height: 2),
                        if (where.isNotEmpty)
                          Text(
                            where,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(
                                fontSize: 12.5, color: AppColors.text3),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: AppSpace.s2),
                  StatusPill(label: tenant.paymentStatusBadge, tone: tone),
                  if (onMenu != null)
                    InkWell(
                      onTap: onMenu,
                      customBorder: const CircleBorder(),
                      child: const Padding(
                        padding: EdgeInsets.only(left: 4),
                        child: Icon(Icons.more_vert_rounded,
                            size: 18, color: AppColors.text3),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: AppSpace.s3),
              const Divider(height: 1),
              const SizedBox(height: AppSpace.s3),
              Row(
                children: [
                  Expanded(
                    child: _Stat(
                      label: tr('Rent / month'),
                      value: _tzs(tenant.monthlyRent),
                    ),
                  ),
                  Expanded(
                    child: _Stat(
                      label: owes ? tr('Owes') : tr('Balance'),
                      value: _tzs(tenant.balanceDue),
                      valueColour: owes ? AppColors.danger : AppColors.ok,
                    ),
                  ),
                  Expanded(
                    child: _Stat(
                      label: tr('Paid to'),
                      value: vacated
                          ? '—'
                          : DateFormat('d MMM').format(tenant.paidThroughDate),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
