import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// One destination in the app's navigation.
class NavDestination {
  const NavDestination({
    required this.label,
    required this.shortLabel,
    required this.icon,
    required this.selectedIcon,
  });

  final String label;

  /// The bottom bar has roughly 70px per tab, so long names are shortened
  /// there rather than clipped.
  final String shortLabel;
  final IconData icon;
  final IconData selectedIcon;
}

/// The app shell.
///
/// There are eight destinations now that Utilities, Reports, Support and
/// Settings exist. A bottom bar stops being usable past about five, so phones
/// get the four the landlord touches daily plus a **More** sheet holding the
/// rest; the desktop rail shows all eight, where there is room.
class ResponsiveScaffold extends StatelessWidget {
  const ResponsiveScaffold({
    super.key,
    required this.currentIndex,
    required this.onNavigationChanged,
    required this.body,
    required this.title,
    this.actions,
    this.floatingActionButton,
  });

  final int currentIndex;
  final ValueChanged<int> onNavigationChanged;
  final Widget body;
  final String title;
  final List<Widget>? actions;
  final FloatingActionButton? floatingActionButton;

  /// Index order must match `_titles` and `screens` in main.dart.
  static const destinations = <NavDestination>[
    NavDestination(
      label: 'Dashboard', shortLabel: 'Home',
      icon: Icons.dashboard_outlined, selectedIcon: Icons.dashboard_rounded),
    NavDestination(
      label: 'Properties & Rooms', shortLabel: 'Property',
      icon: Icons.home_work_outlined, selectedIcon: Icons.home_work_rounded),
    NavDestination(
      label: 'Tenants', shortLabel: 'Tenants',
      icon: Icons.people_alt_outlined, selectedIcon: Icons.people_alt_rounded),
    NavDestination(
      label: 'Payments', shortLabel: 'Payments',
      icon: Icons.payments_outlined, selectedIcon: Icons.payments_rounded),
    NavDestination(
      label: 'Utilities', shortLabel: 'Utilities',
      icon: Icons.water_drop_outlined, selectedIcon: Icons.water_drop_rounded),
    NavDestination(
      label: 'Reports', shortLabel: 'Reports',
      icon: Icons.bar_chart_outlined, selectedIcon: Icons.bar_chart_rounded),
    NavDestination(
      label: 'Help & Support', shortLabel: 'Support',
      icon: Icons.help_outline, selectedIcon: Icons.help_rounded),
    NavDestination(
      label: 'Settings', shortLabel: 'Settings',
      icon: Icons.settings_outlined, selectedIcon: Icons.settings_rounded),
  ];

  /// How many appear in the bottom bar before **More** takes over.
  static const _primaryCount = 4;

  @override
  Widget build(BuildContext context) {
    final isDesktop = MediaQuery.of(context).size.width >= 900;
    final colorScheme = Theme.of(context).colorScheme;

    if (isDesktop) {
      return Scaffold(
        body: Row(
          children: [
            NavigationRail(
              selectedIndex: currentIndex,
              onDestinationSelected: onNavigationChanged,
              labelType: NavigationRailLabelType.all,
              leading: Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Column(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: colorScheme.primaryContainer,
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Icon(Icons.apartment_rounded,
                          size: 32, color: colorScheme.primary),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'TenantVision',
                      style: GoogleFonts.outfit(
                        fontWeight: FontWeight.w600,
                        fontSize: 14,
                        color: colorScheme.onSurface,
                      ),
                    ),
                  ],
                ),
              ),
              destinations: destinations
                  .map((d) => NavigationRailDestination(
                        icon: Icon(d.icon),
                        selectedIcon: Icon(d.selectedIcon),
                        label: Text(d.shortLabel),
                      ))
                  .toList(),
            ),
            const VerticalDivider(thickness: 1, width: 1),
            Expanded(
              child: Scaffold(
                appBar: AppBar(
                  title: Text(title),
                  actions: actions,
                  elevation: 0,
                  scrolledUnderElevation: 1,
                ),
                body: body,
                floatingActionButton: floatingActionButton,
              ),
            ),
          ],
        ),
      );
    }

    // Phone: four primary tabs, then More.
    final onSecondary = currentIndex >= _primaryCount;

    return Scaffold(
      appBar: AppBar(title: Text(title), actions: actions),
      body: body,
      bottomNavigationBar: NavigationBar(
        // "More" stays highlighted while any of the screens behind it is open,
        // so the bar never shows nothing selected.
        selectedIndex: onSecondary ? _primaryCount : currentIndex,
        onDestinationSelected: (index) {
          if (index == _primaryCount) {
            _showMore(context);
          } else {
            onNavigationChanged(index);
          }
        },
        destinations: [
          ...destinations.take(_primaryCount).map((d) => NavigationDestination(
                icon: Icon(d.icon),
                selectedIcon: Icon(d.selectedIcon),
                label: d.shortLabel,
              )),
          NavigationDestination(
            icon: const Icon(Icons.more_horiz),
            selectedIcon: const Icon(Icons.more_horiz),
            label: onSecondary ? destinations[currentIndex].shortLabel : 'More',
          ),
        ],
      ),
      floatingActionButton: floatingActionButton,
    );
  }

  void _showMore(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (var i = _primaryCount; i < destinations.length; i++)
              ListTile(
                leading: Icon(currentIndex == i
                    ? destinations[i].selectedIcon
                    : destinations[i].icon),
                title: Text(destinations[i].label),
                selected: currentIndex == i,
                onTap: () {
                  Navigator.pop(sheetContext);
                  onNavigationChanged(i);
                },
              ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}
