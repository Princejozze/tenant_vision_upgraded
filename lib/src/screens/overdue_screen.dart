import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/house.dart';
import '../models/tenant.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../theme/app_theme.dart';
import '../widgets/entity_cards.dart';
import 'tenants_screen.dart';

/// Who is behind, and by how much.
///
/// The web app gives this its own page with a badge in the sidebar, because it
/// is the one list a landlord opens with a purpose rather than out of interest.
/// Sorted by the size of the debt: the tenant owing three months is a different
/// conversation from the one owing three days, and the list should not bury the
/// first under the second.
class OverdueScreen extends StatelessWidget {
  const OverdueScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final tenants = context.watch<SupabaseTenantService>();
    final houses = context.watch<SupabaseHouseService>();
    final money = NumberFormat.decimalPattern('en_US');

    final overdue = [...tenants.overdueTenants]
      ..sort((a, b) => b.balanceDue.compareTo(a.balanceDue));

    final total = overdue.fold<double>(0, (s, t) => s + t.balanceDue);

    if (overdue.isEmpty) {
      return RefreshIndicator(
        onRefresh: () => tenants.fetchTenants(),
        child: ListView(
          children: [
            SizedBox(height: MediaQuery.of(context).size.height * 0.22),
            const Icon(Icons.check_circle_outline_rounded,
                size: 52, color: AppColors.ok),
            const SizedBox(height: AppSpace.s4),
            Center(
              child: Text(tr('Nobody is behind'),
                  style: GoogleFonts.inter(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: AppColors.text)),
            ),
            const SizedBox(height: 6),
            Center(
              child: Text(tr('Every tenancy is paid up to date.'),
                  style: GoogleFonts.inter(
                      fontSize: 13.5, color: AppColors.text3)),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => tenants.fetchTenants(),
      child: ListView(
        padding: const EdgeInsets.all(AppSpace.s4),
        children: [
          Container(
            padding: const EdgeInsets.all(AppSpace.s4),
            decoration: BoxDecoration(
              color: AppColors.dangerBg,
              border: Border.all(color: AppColors.dangerBr),
              borderRadius: BorderRadius.circular(AppRadius.md),
            ),
            child: Row(
              children: [
                const Icon(Icons.warning_amber_rounded,
                    color: AppColors.danger, size: 26),
                const SizedBox(width: AppSpace.s3),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'TZS ${money.format(total)} outstanding',
                        style: GoogleFonts.inter(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: AppColors.danger,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${overdue.length} '
                        '${overdue.length == 1 ? "tenancy is" : "tenancies are"} '
                        'behind, largest first.',
                        style: GoogleFonts.inter(
                            fontSize: 12.5, color: AppColors.danger),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpace.s4),
          for (final t in overdue) ...[
            _OverdueTile(
              tenant: t,
              house: _houseOf(houses.houses, t),
              money: money,
            ),
            const SizedBox(height: AppSpace.s3),
          ],
        ],
      ),
    );
  }

  static House? _houseOf(List<House> houses, Tenant t) {
    for (final h in houses) {
      if (h.id == t.houseId) return h;
    }
    return null;
  }
}

class _OverdueTile extends StatelessWidget {
  const _OverdueTile({
    required this.tenant,
    required this.house,
    required this.money,
  });

  final Tenant tenant;
  final House? house;
  final NumberFormat money;

  @override
  Widget build(BuildContext context) {
    String? roomNumber;
    for (final r in house?.rooms ?? const []) {
      if (r.id == tenant.roomId) roomNumber = 'Unit ${r.roomNumber}';
    }

    // How far behind, in months, rounded up — "two months" is what a landlord
    // says, not "TZS 500,000 of accrued arrears".
    final months = tenant.monthlyRent > 0
        ? (tenant.balanceDue / tenant.monthlyRent).ceil()
        : 0;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TenantCard(
          tenant: tenant,
          houseName: house?.name,
          roomNumber: roomNumber,
          onTap: () => showTenantActions(context, tenant),
          onMenu: () => showTenantActions(context, tenant),
        ),
        if (months > 0)
          Padding(
            padding: const EdgeInsets.only(left: AppSpace.s3, top: 4),
            child: Text(
              months == 1 ? 'About a month behind' : 'About $months months behind',
              style: GoogleFonts.inter(fontSize: 11.5, color: AppColors.danger),
            ),
          ),
      ],
    );
  }
}
