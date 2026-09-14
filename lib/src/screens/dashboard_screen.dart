import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../services/supabase_house_service.dart';
import '../services/supabase_tenant_service.dart';
import '../services/supabase_payment_service.dart';

class DashboardScreen extends StatelessWidget {
  final Function(int) onNavigate;

  const DashboardScreen({super.key, required this.onNavigate});

  @override
  Widget build(BuildContext context) {
    final houseService = context.watch<SupabaseHouseService>();
    final tenantService = context.watch<SupabaseTenantService>();
    final paymentService = context.watch<SupabasePaymentService>();
    final colorScheme = Theme.of(context).colorScheme;

    final currencyFormat = NumberFormat.currency(symbol: 'TZS ', decimalDigits: 0);

    final totalRooms = houseService.totalRoomsCount;
    final occupiedRooms = houseService.totalOccupiedCount;
    final vacantRooms = houseService.totalVacantCount;
    final occupancyRate = totalRooms > 0 ? (occupiedRooms / totalRooms) * 100 : 0.0;
    final totalRevenue = paymentService.totalCollected;
    final overdueTenants = tenantService.overdueTenants;

    return RefreshIndicator(
      onRefresh: () async {
        await Future.wait([
          houseService.fetchHouses(),
          tenantService.fetchTenants(),
          paymentService.fetchPayments(),
        ]);
      },
      child: ListView(
        padding: const EdgeInsets.all(20.0),
        children: [
          // Header Card
          Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              gradient: LinearGradient(
                colors: [colorScheme.primary, colorScheme.tertiary],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              borderRadius: BorderRadius.circular(20),
              boxShadow: [
                BoxShadow(
                  color: colorScheme.primary.withValues(alpha: 0.25),
                  blurRadius: 16,
                  offset: const Offset(0, 6),
                ),
              ],
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Rental Management Dashboard',
                        style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                              color: Colors.white,
                              fontWeight: FontWeight.bold,
                            ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Powered by Supabase Cloud • Live Synchronization',
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: 0.9),
                          fontSize: 14,
                        ),
                      ),
                    ],
                  ),
                ),
                ElevatedButton.icon(
                  onPressed: () => onNavigate(1), // Go to properties
                  icon: const Icon(Icons.add_home_work_rounded),
                  label: const Text('Add House'),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.white,
                    foregroundColor: colorScheme.primary,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),

          // Overdue Alert Banner if any
          if (overdueTenants.isNotEmpty) ...[
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.red.shade50,
                border: Border.all(color: Colors.red.shade300),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Row(
                children: [
                  const Icon(Icons.warning_amber_rounded, color: Colors.red, size: 28),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${overdueTenants.length} Overdue Tenant${overdueTenants.length > 1 ? 's' : ''}',
                          style: const TextStyle(fontWeight: FontWeight.bold, color: Colors.red),
                        ),
                        Text(
                          'Total Overdue Balance: ${currencyFormat.format(tenantService.totalOverdueAmount)}',
                          style: TextStyle(color: Colors.red.shade800, fontSize: 13),
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    onPressed: () => onNavigate(2), // Go to tenants
                    child: const Text('Review', style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
          ],

          // KPI Metrics Grid
          LayoutBuilder(
            builder: (context, constraints) {
              final crossAxisCount = constraints.maxWidth > 800 ? 4 : (constraints.maxWidth > 500 ? 2 : 1);
              return GridView.count(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                crossAxisCount: crossAxisCount,
                crossAxisSpacing: 16,
                mainAxisSpacing: 16,
                childAspectRatio: crossAxisCount == 1 ? 2.5 : 1.4,
                children: [
                  _buildMetricCard(
                    context,
                    title: 'Total Properties',
                    value: '${houseService.totalPropertiesCount}',
                    subtitle: 'Managed Houses',
                    icon: Icons.apartment_rounded,
                    color: Colors.indigo,
                  ),
                  _buildMetricCard(
                    context,
                    title: 'Room Occupancy',
                    value: '$occupiedRooms / $totalRooms',
                    subtitle: '$vacantRooms Vacant Rooms',
                    icon: Icons.bedroom_parent_rounded,
                    color: Colors.teal,
                  ),
                  _buildMetricCard(
                    context,
                    title: 'Occupancy Rate',
                    value: '${occupancyRate.toStringAsFixed(1)}%',
                    subtitle: occupancyRate > 75 ? 'Optimal Capacity' : 'Available Capacity',
                    icon: Icons.pie_chart_rounded,
                    color: Colors.deepPurple,
                  ),
                  _buildMetricCard(
                    context,
                    title: 'Total Revenue',
                    value: currencyFormat.format(totalRevenue),
                    subtitle: '${paymentService.payments.length} Payments recorded',
                    icon: Icons.account_balance_wallet_rounded,
                    color: const Color(0xFF059669),
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: 24),

          // Quick Action Hub
          Text(
            'Quick Operations',
            style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.bold),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _buildActionTile(
                  context,
                  title: 'Manage Houses & Rooms',
                  description: 'Add rooms, inspect vacancies & update rent',
                  icon: Icons.meeting_room_rounded,
                  color: Colors.blue,
                  onTap: () => onNavigate(1),
                ),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: _buildActionTile(
                  context,
                  title: 'Tenant Leases',
                  description: 'Allocate rooms, track overdue & vacate tenants',
                  icon: Icons.group_rounded,
                  color: Colors.purple,
                  onTap: () => onNavigate(2),
                ),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: _buildActionTile(
                  context,
                  title: 'Record Payment',
                  description: 'Enter cash/mobile rent & issue instant receipts',
                  icon: Icons.receipt_long_rounded,
                  color: Colors.green,
                  onTap: () => onNavigate(3),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildMetricCard(
    BuildContext context, {
    required String title,
    required String value,
    required String subtitle,
    required IconData icon,
    required Color color,
  }) {
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.withValues(alpha: 0.2)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(20.0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: Colors.grey.shade600,
                  ),
                ),
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, color: color, size: 20),
                ),
              ],
            ),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  value,
                  style: const TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.bold,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 12,
                    color: Colors.grey.shade600,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildActionTile(
    BuildContext context, {
    required String title,
    required String description,
    required IconData icon,
    required Color color,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          border: Border.all(color: Colors.grey.withValues(alpha: 0.2)),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: color.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, color: color),
            ),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                  const SizedBox(height: 4),
                  Text(description, style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
                ],
              ),
            ),
            const Icon(Icons.chevron_right_rounded, color: Colors.grey),
          ],
        ),
      ),
    );
  }
}
