import 'package:flutter/material.dart';
import '../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';

import '../theme/app_theme.dart';

/// One destination in the app's navigation.
class NavDestination {
  const NavDestination({
    required this.label,
    required this.shortLabel,
    required this.icon,
    required this.selectedIcon,
  });

  final String label;

  /// The bottom bar gives each tab about a fifth of the screen, so long names
  /// are shortened there rather than clipped.
  final String shortLabel;
  final IconData icon;
  final IconData selectedIcon;
}

/// The app shell: five tabs, mirroring the web app's sidebar groups.
///
/// The web sidebar groups its eleven pages under four headings — Overview,
/// Property, People, Money — plus an account area at the bottom. Those groups
/// ARE the five tabs, so the two apps have one information architecture rather
/// than two:
///
///   Home      Overview  → Dashboard
///   Property  Property  → Properties · Rooms · Utilities
///   Tenants   People    → Tenants · History
///   Money     Money     → Payments · Overdue · Reports
///   Account   (footer)  → Profile · Plan · Support · Sign out
///
/// The pages inside a group are reached by a tab strip under the app bar, which
/// is the ordinary Android pattern for exactly this: a handful of bottom tabs
/// for sections, top tabs for the pages within one. It also means no page is
/// more than two taps away, where the old **More** sheet buried four of them
/// behind a menu nobody opens.
class ResponsiveScaffold extends StatelessWidget {
  const ResponsiveScaffold({
    super.key,
    required this.currentIndex,
    required this.onNavigationChanged,
    required this.body,
    required this.title,
    this.actions,
    this.floatingActionButton,
    this.bottom,
  });

  final int currentIndex;
  final ValueChanged<int> onNavigationChanged;
  final Widget body;
  final String title;
  final List<Widget>? actions;
  final FloatingActionButton? floatingActionButton;

  /// The tab strip for the pages inside this section, when it has more than one.
  final PreferredSizeWidget? bottom;

  /// Index order must match `_sections` in main.dart.
  ///
  /// A getter, not a const list: the labels are translated, so they have to be
  /// rebuilt after the language is switched rather than frozen at first use.
  static List<NavDestination> get destinations => <NavDestination>[
    NavDestination(
      label: tr('Dashboard'), shortLabel: tr('Home'),
      icon: Icons.space_dashboard_outlined,
      selectedIcon: Icons.space_dashboard_rounded),
    NavDestination(
      label: tr('Property'), shortLabel: tr('Property'),
      icon: Icons.home_work_outlined, selectedIcon: Icons.home_work_rounded),
    NavDestination(
      label: tr('Tenants'), shortLabel: tr('Tenants'),
      icon: Icons.people_alt_outlined, selectedIcon: Icons.people_alt_rounded),
    NavDestination(
      label: tr('Money'), shortLabel: tr('Money'),
      icon: Icons.payments_outlined, selectedIcon: Icons.payments_rounded),
    NavDestination(
      label: tr('Account'), shortLabel: tr('Account'),
      icon: Icons.person_outline_rounded, selectedIcon: Icons.person_rounded),
  ];

  @override
  Widget build(BuildContext context) {
    // A rail once there is width for one, which on a phone means landscape.
    //
    // A Pixel 6a on its side is 873dp wide but only 393dp TALL, and the bottom
    // bar was still being used: app bar, tab strip, bottom bar and the system
    // gesture inset together left the navigation bar less height than its own
    // icon and label need, so it overflowed. Material's answer to a short,
    // wide viewport is a rail down the side — which also gives the content
    // back the ~64dp the bar was eating.
    final width = MediaQuery.of(context).size.width;
    if (width >= 600) return _desktop(context);

    return Scaffold(
      appBar: AppBar(title: Text(title), actions: actions, bottom: bottom),
      body: body,
      bottomNavigationBar: _bottomBar(),
      floatingActionButton: floatingActionButton,
    );
  }

  Widget _bottomBar() {
    return DecoratedBox(
      // The hairline the bar sits on. Material would draw a shadow; the web app
      // separates with a border, and the two should not disagree.
      decoration: const BoxDecoration(
        border: Border(top: BorderSide(color: AppColors.border)),
      ),
      child: NavigationBar(
        selectedIndex: currentIndex,
        onDestinationSelected: onNavigationChanged,
        destinations: destinations
            .map((d) => NavigationDestination(
                  icon: Icon(d.icon),
                  selectedIcon: Icon(d.selectedIcon),
                  label: d.shortLabel,
                  tooltip: d.label,
                ))
            .toList(),
      ),
    );
  }

  Widget _desktop(BuildContext context) {
    return Scaffold(
      body: Row(
        children: [
          NavigationRail(
            selectedIndex: currentIndex,
            onDestinationSelected: onNavigationChanged,
            labelType: NavigationRailLabelType.all,
            leading: Padding(
              padding: const EdgeInsets.symmetric(vertical: AppSpace.s3),
              child: Column(
                children: [
                  Container(
                    padding: const EdgeInsets.all(AppSpace.s3),
                    decoration: BoxDecoration(
                      color: AppColors.green100,
                      borderRadius: BorderRadius.circular(AppRadius.lg),
                    ),
                    child: const Icon(Icons.apartment_rounded,
                        size: 28, color: AppColors.green700),
                  ),
                  const SizedBox(height: AppSpace.s2),
                  Text(
                    tr('Tenant Vision'),
                    style: GoogleFonts.inter(
                      fontWeight: FontWeight.w600,
                      fontSize: 13,
                      color: AppColors.text,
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
              appBar: AppBar(title: Text(title), actions: actions, bottom: bottom),
              body: body,
              floatingActionButton: floatingActionButton,
            ),
          ),
        ],
      ),
    );
  }
}
