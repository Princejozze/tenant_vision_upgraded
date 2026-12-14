import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/payment.dart';
import '../models/tenant.dart';
import '../services/supabase_auth_service.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_payment_service.dart';
import '../services/supabase_tenant_service.dart';
import '../theme/app_theme.dart';
import 'sms_settings_screen.dart';

/// The landlord's first screen.
///
/// Arranged the way money apps arrange this screen, because a landlord opens
/// it for the same reason: to find out where they stand this month, and what
/// needs doing today.
///
///   greeting     who and when, so the screen is addressed to a person
///   the figure   ONE number, large — what came in this month
///   the week     the next seven days, with rent-due days ringed
///   the tiles    occupancy large, overdue and vacant beside it
///   noticed      the handful of things actually worth acting on
///   jump to      the three destinations reached most often
///
/// The order is deliberate: the figure answers "how am I doing", the week
/// answers "what is coming", and only then does the screen offer anything to
/// tap. The previous version opened with a gradient banner advertising the
/// database it was built on, which answered neither.
class DashboardScreen extends StatelessWidget {
  final Function(int) onNavigate;

  const DashboardScreen({super.key, required this.onNavigate});

  @override
  Widget build(BuildContext context) {
    final houses = context.watch<SupabaseHouseService>();
    final tenants = context.watch<SupabaseTenantService>();
    final payments = context.watch<SupabasePaymentService>();
    final auth = context.watch<SupabaseAuthService>();

    final now = DateTime.now();
    final money = NumberFormat.decimalPattern('en_US');

    // This month's takings, not all time. "Total revenue since you installed
    // the app" is a vanity number; what a landlord needs to know is whether
    // THIS month has come in.
    //
    // Completed payments only, as on the web: a pending or failed attempt is
    // not money that came in. Payment dates are local time (Payment parses
    // them so), so a payment taken late on the last evening of the month
    // counts in that month.
    final thisMonth = payments.payments
        .where((p) =>
            p.status == PaymentStatus.completed &&
            p.paymentDate.year == now.year &&
            p.paymentDate.month == now.month)
        .fold<double>(0, (sum, p) => sum + p.amount);

    final overdue = tenants.overdueTenants;
    final totalRooms = houses.totalRoomsCount;
    final occupied = houses.totalOccupiedCount;
    final vacant = houses.totalVacantCount;
    final rate = totalRooms == 0 ? 0.0 : (occupied / totalRooms) * 100;

    final fullName = (auth.profile?['full_name'] as String?)?.trim();
    final firstName =
        (fullName != null && fullName.isNotEmpty) ? fullName.split(' ').first : null;

    return RefreshIndicator(
      onRefresh: () async {
        await Future.wait([
          houses.fetchHouses(),
          tenants.fetchTenants(),
          payments.fetchPayments(),
        ]);
      },
      child: ListView(
        padding: const EdgeInsets.fromLTRB(
            AppSpace.s4, AppSpace.s4, AppSpace.s4, AppSpace.s8),
        children: [
          _Greeting(firstName: firstName, now: now),
          const SizedBox(height: AppSpace.s6),
          _MonthFigure(
            amount: thisMonth,
            money: money,
            now: now,
            houses: houses.totalPropertiesCount,
            rooms: totalRooms,
          ),
          const SizedBox(height: AppSpace.s5),
          // Running tenancies only: a former tenant's due day is not rent
          // that is coming.
          _WeekStrip(
              now: now,
              tenants: tenants.tenants.where((t) => t.isActive).toList()),
          const SizedBox(height: AppSpace.s6),
          _Tiles(
            rate: rate,
            occupied: occupied,
            totalRooms: totalRooms,
            vacant: vacant,
            overdue: overdue.length,
            onOverdue: () => onNavigate(2),
            onVacant: () => onNavigate(1),
          ),
          const SizedBox(height: AppSpace.s6),
          _Noticed(
            overdue: overdue,
            vacant: vacant,
            houses: houses.totalPropertiesCount,
            money: money,
            onNavigate: onNavigate,
          ),
          const SizedBox(height: AppSpace.s6),
          Text(tr('Jump to'),
              style: GoogleFonts.inter(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.text)),
          const SizedBox(height: AppSpace.s3),
          _JumpTile(
            title: tr('Houses & rooms'),
            subtitle: tr('Add rooms, check vacancies, set rent'),
            icon: Icons.meeting_room_rounded,
            onTap: () => onNavigate(1),
          ),
          const SizedBox(height: AppSpace.s2),
          _JumpTile(
            title: tr('Tenants'),
            subtitle: tr('Move a tenant in, track overdue, move out'),
            icon: Icons.group_rounded,
            onTap: () => onNavigate(2),
          ),
          const SizedBox(height: AppSpace.s2),
          _JumpTile(
            title: tr('Record a payment'),
            subtitle: tr('Enter rent received and issue a receipt'),
            icon: Icons.receipt_long_rounded,
            onTap: () => onNavigate(3),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------

class _Greeting extends StatelessWidget {
  const _Greeting({required this.firstName, required this.now});
  final String? firstName;
  final DateTime now;

  @override
  Widget build(BuildContext context) {
    final hour = now.hour;
    final part = hour < 12
        ? tr('Good morning')
        : (hour < 17 ? tr('Good afternoon') : tr('Good evening'));
    final greeting =
        firstName == null ? part : trp('{0}, {1}', [part, firstName]);

    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(greeting,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.3,
                    color: AppColors.text,
                  )),
              const SizedBox(height: 2),
              // Built from the parts rather than one 'EEEE, d MMMM' pattern,
              // so the weekday and the month can each go through tr(). intl
              // would need its Swahili locale data loaded to do this itself.
              Text(
                  trp('{0}, {1} {2}', [
                    tr(DateFormat('EEEE').format(now)),
                    now.day,
                    tr(DateFormat('MMMM').format(now)),
                  ]),
                  style: GoogleFonts.inter(
                      fontSize: 13, color: AppColors.text3)),
            ],
          ),
        ),
        // Texting tenants is the one thing on this screen a landlord does to
        // somebody else, and it was four taps away under Account → Security.
        // It sits beside the avatar because that is where the "this is about
        // you and your account" controls already are.
        IconButton(
          onPressed: () => Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const SmsSettingsScreen()),
          ),
          icon: const Icon(Icons.sms_outlined, size: 22),
          color: AppColors.text2,
          tooltip: tr('SMS to tenants'),
          visualDensity: VisualDensity.compact,
        ),
        const SizedBox(width: 2),
        Container(
          width: 40,
          height: 40,
          decoration: const BoxDecoration(
              color: AppColors.green100, shape: BoxShape.circle),
          alignment: Alignment.center,
          child: Text(
            (firstName?.isNotEmpty ?? false) ? firstName![0].toUpperCase() : 'T',
            style: GoogleFonts.inter(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: AppColors.green700),
          ),
        ),
      ],
    );
  }
}

/// The one number the screen is really for.
class _MonthFigure extends StatelessWidget {
  const _MonthFigure({
    required this.amount,
    required this.money,
    required this.now,
    required this.houses,
    required this.rooms,
  });

  final double amount;
  final NumberFormat money;
  final DateTime now;
  final int houses;
  final int rooms;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // The month name goes through tr() too. Asking intl for a Swahili
        // month would mean initialising its locale data; the twelve names are
        // in the dictionary already, so look them up the same way as any
        // other word.
        Text(trp('Collected in {0}', [tr(DateFormat('MMMM').format(now))]),
            style: GoogleFonts.inter(fontSize: 13, color: AppColors.text3)),
        const SizedBox(height: AppSpace.s1),
        // Currency small and set back, figure large: the shilling amount is
        // what is being read, and "TZS" is the same on every line of the app.
        Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text('TZS ',
                style: GoogleFonts.inter(
                    fontSize: 19,
                    fontWeight: FontWeight.w600,
                    color: AppColors.text3)),
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  money.format(amount),
                  maxLines: 1,
                  style: GoogleFonts.inter(
                    fontSize: 40,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -1.4,
                    height: 1.05,
                    color: AppColors.text,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.s2),
        Row(
          children: [
            // Both forms are whole dictionary entries rather than a stem plus
            // an "s", because Kiswahili pluralises by changing the prefix —
            // chumba/vyumba — and some words not at all.
            _Chip(label: trp(houses == 1 ? '{0} house' : '{0} houses', [houses])),
            const SizedBox(width: 6),
            _Chip(label: trp(rooms == 1 ? '{0} room' : '{0} rooms', [rooms])),
          ],
        ),
      ],
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: AppColors.surface2,
        border: Border.all(color: AppColors.border),
        borderRadius: BorderRadius.circular(AppRadius.pill),
      ),
      child: Text(label,
          style: GoogleFonts.inter(
              fontSize: 11.5,
              fontWeight: FontWeight.w600,
              color: AppColors.text2)),
    );
  }
}

/// The next seven days, with rent-due days ringed.
///
/// Rent in these houses is not all due on the 1st — each tenancy carries its
/// own due day — so "what is coming this week" is genuinely hard to hold in
/// your head. Seven columns answer it at a glance.
class _WeekStrip extends StatelessWidget {
  const _WeekStrip({required this.now, required this.tenants});
  final DateTime now;
  final List<Tenant> tenants;

  @override
  Widget build(BuildContext context) {
    final today = DateTime(now.year, now.month, now.day);
    final days = [for (var i = 0; i < 7; i++) today.add(Duration(days: i))];

    // How many tenancies fall due on each of those days.
    int dueOn(DateTime d) => tenants.where((t) {
          final due = t.dueDayIn(d.year, d.month);
          return due == d.day;
        }).length;

    final counts = {for (final d in days) d: dueOn(d)};
    final totalDue = counts.values.fold<int>(0, (a, b) => a + b);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(
              horizontal: AppSpace.s2, vertical: AppSpace.s3),
          decoration: BoxDecoration(
            color: AppColors.white,
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceAround,
            children: [
              for (final d in days)
                _Day(
                  date: d,
                  isToday: d == today,
                  dueCount: counts[d] ?? 0,
                ),
            ],
          ),
        ),
        const SizedBox(height: AppSpace.s2),
        Text(
          totalDue == 0
              ? tr('No rent falls due in the next 7 days.')
              : trp(
                  totalDue == 1
                      ? '{0} tenancy falls due in the next 7 days.'
                      : '{0} tenancies fall due in the next 7 days.',
                  [totalDue]),
          style: GoogleFonts.inter(fontSize: 12, color: AppColors.text3),
        ),
      ],
    );
  }
}

class _Day extends StatelessWidget {
  const _Day({required this.date, required this.isToday, required this.dueCount});
  final DateTime date;
  final bool isToday;
  final int dueCount;

  @override
  Widget build(BuildContext context) {
    final due = dueCount > 0;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        // The abbreviation is a dictionary entry of its own, not the first
        // three letters of the full name: five Kiswahili weekdays begin
        // "Juma-", so cutting them short would label most of the week "Jum".
        Text(tr(DateFormat('E').format(date)),
            style: GoogleFonts.inter(fontSize: 10.5, color: AppColors.text3)),
        const SizedBox(height: 5),
        Container(
          width: 31,
          height: 31,
          decoration: BoxDecoration(
            color: isToday ? AppColors.green700 : Colors.transparent,
            shape: BoxShape.circle,
            // A ring, not a fill, for a due day: today is where you are, a due
            // day is something to look at. They must not read as the same.
            border: due && !isToday
                ? Border.all(color: AppColors.green600, width: 1.6)
                : null,
          ),
          alignment: Alignment.center,
          child: Text('${date.day}',
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: isToday || due ? FontWeight.w700 : FontWeight.w500,
                color: isToday ? AppColors.white : AppColors.text,
                fontFeatures: const [FontFeature.tabularFigures()],
              )),
        ),
        const SizedBox(height: 4),
        // The dot carries the same fact as the ring, for anyone who cannot
        // tell the ring apart at this size.
        SizedBox(
          height: 4,
          child: due
              ? Container(
                  width: 4,
                  height: 4,
                  decoration: const BoxDecoration(
                      color: AppColors.green600, shape: BoxShape.circle),
                )
              : null,
        ),
      ],
    );
  }
}

/// Occupancy large, with overdue and vacant stacked beside it.
///
/// Equal tiles say every number matters equally. They do not: occupancy is the
/// business, overdue is the problem, vacant is the opportunity. Size says so.
class _Tiles extends StatelessWidget {
  const _Tiles({
    required this.rate,
    required this.occupied,
    required this.totalRooms,
    required this.vacant,
    required this.overdue,
    required this.onOverdue,
    required this.onVacant,
  });

  final double rate;
  final int occupied;
  final int totalRooms;
  final int vacant;
  final int overdue;
  final VoidCallback onOverdue;
  final VoidCallback onVacant;

  @override
  Widget build(BuildContext context) {
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            flex: 5,
            child: Container(
              padding: const EdgeInsets.all(AppSpace.s4),
              decoration: BoxDecoration(
                color: AppColors.white,
                border: Border.all(color: AppColors.border),
                borderRadius: BorderRadius.circular(AppRadius.md),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(tr('Occupancy'),
                      style: GoogleFonts.inter(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: AppColors.text3)),
                  const SizedBox(height: AppSpace.s4),
                  Text('${rate.toStringAsFixed(0)}%',
                      style: GoogleFonts.inter(
                        fontSize: 34,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -1,
                        height: 1,
                        color: AppColors.text,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      )),
                  const SizedBox(height: AppSpace.s2),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(AppRadius.pill),
                    child: LinearProgressIndicator(
                      value: totalRooms == 0 ? 0 : occupied / totalRooms,
                      minHeight: 6,
                      backgroundColor: AppColors.border,
                      valueColor: const AlwaysStoppedAnimation(AppColors.green700),
                    ),
                  ),
                  const SizedBox(height: AppSpace.s2),
                  Text(trp('{0} of {1} rooms taken', [occupied, totalRooms]),
                      style: GoogleFonts.inter(
                          fontSize: 11.5, color: AppColors.text3)),
                ],
              ),
            ),
          ),
          const SizedBox(width: AppSpace.s3),
          Expanded(
            flex: 4,
            child: Column(
              children: [
                Expanded(
                  child: _MiniTile(
                    label: tr('Overdue'),
                    value: '$overdue',
                    tone: overdue > 0 ? StatusTone.danger : StatusTone.ok,
                    caption: overdue == 0 ? tr('nobody behind') : tr('need chasing'),
                    onTap: onOverdue,
                  ),
                ),
                const SizedBox(height: AppSpace.s3),
                Expanded(
                  child: _MiniTile(
                    label: tr('Vacant'),
                    value: '$vacant',
                    tone: StatusTone.neutral,
                    caption: vacant == 0 ? tr('all let') : tr('to fill'),
                    onTap: onVacant,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _MiniTile extends StatelessWidget {
  const _MiniTile({
    required this.label,
    required this.value,
    required this.tone,
    required this.caption,
    required this.onTap,
  });

  final String label;
  final String value;
  final StatusTone tone;
  final String caption;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final fg = switch (tone) {
      StatusTone.danger => AppColors.danger,
      StatusTone.ok => AppColors.ok,
      _ => AppColors.text,
    };

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(AppSpace.s3 + 2),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(label,
                  style: GoogleFonts.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: AppColors.text3)),
              Row(
                crossAxisAlignment: CrossAxisAlignment.baseline,
                textBaseline: TextBaseline.alphabetic,
                children: [
                  Text(value,
                      style: GoogleFonts.inter(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                        height: 1,
                        color: fg,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      )),
                  const SizedBox(width: 5),
                  Expanded(
                    child: Text(caption,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 10.5, color: AppColors.text3)),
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

/// The handful of things actually worth acting on.
///
/// Only rows with something behind them are shown. An empty "what we noticed"
/// is the honest answer when there is nothing to notice, and it is a better
/// answer than three greyed-out rows implying the app has not loaded.
class _Noticed extends StatelessWidget {
  const _Noticed({
    required this.overdue,
    required this.vacant,
    required this.houses,
    required this.money,
    required this.onNavigate,
  });

  final List<Tenant> overdue;
  final int vacant;
  final int houses;
  final NumberFormat money;
  final Function(int) onNavigate;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];

    if (overdue.isNotEmpty) {
      final owed = overdue.fold<double>(0, (s, t) => s + t.balanceDue);
      rows.add(_NoticeRow(
        icon: Icons.arrow_outward_rounded,
        tone: StatusTone.danger,
        title: trp(
            overdue.length == 1 ? '{0} tenant is behind' : '{0} tenants are behind',
            [overdue.length]),
        subtitle: trp('TZS {0} outstanding', [money.format(owed)]),
        onTap: () => onNavigate(2),
      ));
    }

    if (vacant > 0) {
      rows.add(_NoticeRow(
        icon: Icons.meeting_room_outlined,
        tone: StatusTone.neutral,
        title: trp(vacant == 1 ? '{0} room is empty' : '{0} rooms are empty',
            [vacant]),
        subtitle: tr('Earning nothing while they stay that way'),
        onTap: () => onNavigate(1),
      ));
    }

    if (houses == 0) {
      rows.add(_NoticeRow(
        icon: Icons.add_home_work_outlined,
        tone: StatusTone.info,
        title: tr('Add your first property'),
        subtitle: tr('Rooms are created with it — set the count and go'),
        onTap: () => onNavigate(1),
      ));
    }

    if (rows.isEmpty) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(tr('What we noticed'),
            style: GoogleFonts.inter(
                fontSize: 15.5,
                fontWeight: FontWeight.w600,
                color: AppColors.text)),
        const SizedBox(height: AppSpace.s3),
        for (var i = 0; i < rows.length; i++) ...[
          if (i > 0) const SizedBox(height: AppSpace.s2),
          rows[i],
        ],
      ],
    );
  }
}

class _NoticeRow extends StatelessWidget {
  const _NoticeRow({
    required this.icon,
    required this.tone,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final StatusTone tone;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = switch (tone) {
      StatusTone.danger => (AppColors.danger, AppColors.dangerBg),
      StatusTone.info => (AppColors.info, AppColors.infoBg),
      _ => (AppColors.green700, AppColors.green50),
    };

    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(AppSpace.s3),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
                child: Icon(icon, size: 18, color: fg),
              ),
              const SizedBox(width: AppSpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title,
                        style: GoogleFonts.inter(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: AppColors.text)),
                    const SizedBox(height: 1),
                    Text(subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 12, color: AppColors.text3)),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded,
                  color: AppColors.text3, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}

class _JumpTile extends StatelessWidget {
  const _JumpTile({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.white,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.all(AppSpace.s3),
          decoration: BoxDecoration(
            border: Border.all(color: AppColors.border),
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: const BoxDecoration(
                    color: AppColors.green50, shape: BoxShape.circle),
                child: Icon(icon, size: 18, color: AppColors.green700),
              ),
              const SizedBox(width: AppSpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title,
                        style: GoogleFonts.inter(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            color: AppColors.text)),
                    const SizedBox(height: 1),
                    Text(subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 12, color: AppColors.text3)),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded,
                  color: AppColors.text3, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}
