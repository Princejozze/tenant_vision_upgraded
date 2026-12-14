import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/house.dart';
import '../models/tenant.dart';
import '../services/image_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../theme/app_theme.dart';
import '../widgets/photo_field.dart';

/// Everyone who has lived here and moved on.
///
/// This is the other half of archiving: a tenancy that ends is not deleted, so
/// there has to be somewhere to see it. A landlord asked about a former tenant
/// — for a reference, a deposit dispute, a returning tenant — needs the dates
/// and what they paid, and those outlive the tenancy by years.
class TenantHistoryScreen extends StatelessWidget {
  const TenantHistoryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final tenantService = context.watch<SupabaseTenantService>();
    final houseService = context.watch<SupabaseHouseService>();
    final money = NumberFormat.decimalPattern('en_US');

    final past = tenantService.tenants
        .where((t) => t.status == TenantStatus.vacated ||
            t.status == TenantStatus.evicted)
        .toList()
      ..sort((a, b) => _leftOn(b).compareTo(_leftOn(a)));

    if (past.isEmpty) {
      return RefreshIndicator(
        onRefresh: () => tenantService.fetchTenants(),
        child: ListView(
          children: [
            SizedBox(height: MediaQuery.of(context).size.height * 0.2),
            const Icon(Icons.history_rounded, size: 48, color: AppColors.text3),
            const SizedBox(height: AppSpace.s4),
            Center(
              child: Text(tr('No past tenants yet'),
                  style: GoogleFonts.inter(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: AppColors.text)),
            ),
            const SizedBox(height: 6),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.s8),
              child: Text(
                tr('When a tenant moves out their record stays here, with the '
                'dates and what they paid.'),
                textAlign: TextAlign.center,
                style: GoogleFonts.inter(
                    fontSize: 13.5, height: 1.5, color: AppColors.text3),
              ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => tenantService.fetchTenants(),
      child: ListView.separated(
        padding: const EdgeInsets.all(AppSpace.s4),
        itemCount: past.length,
        separatorBuilder: (_, __) => const SizedBox(height: AppSpace.s3),
        itemBuilder: (context, i) {
          final t = past[i];
          // Archived properties included: a former tenant's record keeps the
          // name of where they lived, and the room from their last payment
          // (vacating clears the room they held).
          return _PastTenantCard(
            tenant: t,
            house: houseService.findHouse(t.houseId),
            roomNumber: houseService.findRoom(t.lastRoomId)?.roomNumber,
            money: money,
          );
        },
      ),
    );
  }
}

/// The day a tenancy ended: the move-out date vacate_tenant stamps. A row
/// without one (older data) falls back to when it was last changed.
DateTime _leftOn(Tenant t) => t.leaseEndDate ?? t.updatedAt;

class _PastTenantCard extends StatelessWidget {
  const _PastTenantCard({
    required this.tenant,
    required this.house,
    required this.roomNumber,
    required this.money,
  });

  final Tenant tenant;
  final House? house;
  final String? roomNumber;
  final NumberFormat money;

  @override
  Widget build(BuildContext context) {
    final initials = [
      tenant.firstName.isNotEmpty ? tenant.firstName[0] : '',
      tenant.lastName.isNotEmpty ? tenant.lastName[0] : '',
    ].join().toUpperCase();

    final df = DateFormat('d MMM yyyy');
    // The move-out date, not the last edit: updated_at moves whenever the row
    // is touched, which made "Stayed" and the dates drift.
    final left = _leftOn(tenant);
    final months = (left.year - tenant.startDate.year) * 12 +
        (left.month - tenant.startDate.month);

    // Rent received, completed payments only — the "Total paid" the web
    // shows. Failed attempts used to be added in.
    final paid = tenant.totalPaid;
    // Rent stopped accruing on the move-out date; this is what was left.
    final owed = tenant.balanceDue;
    final where = [
      house?.name ?? 'Property removed',
      if (roomNumber != null) trp('Unit {0}', [roomNumber]),
    ].join(' · ');

    return Container(
      padding: const EdgeInsets.all(AppSpace.s4),
      decoration: BoxDecoration(
        // Past tenancies sit on the tinted ground, not white. They are records
        // rather than things to act on, and the surface says so before any
        // label does.
        color: AppColors.surface2,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Opacity(
                // Dimmed, because this person no longer lives here.
                opacity: 0.75,
                child: PhotoAvatar(
                  kind: ImageKind.tenant,
                  path: tenant.photoUrl,
                  fallback: initials.isEmpty ? 'T' : initials,
                  size: 42,
                ),
              ),
              const SizedBox(width: AppSpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(tenant.fullName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: AppColors.text)),
                    const SizedBox(height: 2),
                    Text(where,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 12.5, color: AppColors.text3)),
                  ],
                ),
              ),
              StatusPill(
                label: tenant.status == TenantStatus.evicted
                    ? 'Evicted'
                    : 'Moved out',
                tone: tenant.status == TenantStatus.evicted
                    ? StatusTone.danger
                    : StatusTone.neutral,
              ),
            ],
          ),
          const SizedBox(height: AppSpace.s3),
          const Divider(height: 1),
          const SizedBox(height: AppSpace.s3),
          Row(
            children: [
              Expanded(
                child: _Fact(
                  label: tr('Tenancy'),
                  value: '${df.format(tenant.startDate)} → ${df.format(left)}',
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpace.s3),
          Row(
            children: [
              Expanded(
                child: _Fact(
                  label: tr('Stayed'),
                  value: months <= 0
                      ? 'Under a month'
                      : '$months ${months == 1 ? "month" : "months"}',
                ),
              ),
              Expanded(
                child: _Fact(
                  label: tr('Paid in total'),
                  value: 'TZS ${money.format(paid)}',
                ),
              ),
            ],
          ),
          if (owed > 0) ...[
            const SizedBox(height: AppSpace.s3),
            Row(
              children: [
                Expanded(
                  child: _Fact(
                    label: tr('Balance on exit'),
                    value: 'TZS ${money.format(owed)}',
                    tone: AppColors.danger,
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.label, required this.value, this.tone});
  final String label;
  final String value;
  final Color? tone;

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
        const SizedBox(height: 2),
        Text(value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: GoogleFonts.inter(
              fontSize: 13.5,
              fontWeight: FontWeight.w600,
              color: tone ?? AppColors.text2,
              fontFeatures: const [FontFeature.tabularFigures()],
            )),
      ],
    );
  }
}
