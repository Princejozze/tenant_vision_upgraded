import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'src/services/expense_service.dart';
import 'src/services/language_service.dart';
import 'src/services/reminder_service.dart';
import 'src/services/subscription_service.dart';
import 'src/services/supabase_auth_service.dart';
import 'src/services/notification_service.dart';
import 'src/services/sms_service.dart';
import 'src/services/supabase_config.dart';
import 'src/services/supabase_house_service.dart';
import 'src/services/supabase_tenant_service.dart';
import 'src/services/supabase_payment_service.dart';
import 'src/services/supabase_utility_service.dart';

import 'src/theme/app_theme.dart';
import 'src/widgets/responsive_scaffold.dart';
import 'src/screens/dashboard_screen.dart';
import 'src/screens/properties_screen.dart';
import 'src/screens/tenants_screen.dart';
import 'src/screens/payments_screen.dart';
import 'src/screens/auth/auth_gate.dart';
import 'src/screens/settings_screen.dart';
import 'src/screens/reports_screen.dart';
import 'src/screens/tenant_history_screen.dart';
import 'src/screens/overdue_screen.dart';
import 'src/screens/utilities_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  await SupabaseConfig.initialize();
  // Sets up the channel and timezone only. The permission prompt comes
  // later, when a reminder is first actually worth sending.
  await NotificationService.init();

  runApp(
    MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => SupabaseAuthService()),
        // These deliberately do NOT fetch on creation. With row level security
        // on, a query before sign-in returns nothing; AuthGate kicks them off
        // once there is a session.
        ChangeNotifierProvider(create: (_) => SupabaseHouseService()),
        ChangeNotifierProvider(create: (_) => SupabaseTenantService()),
        ChangeNotifierProvider(create: (_) => SupabasePaymentService()),
        ChangeNotifierProvider(create: (_) => SupabaseUtilityService()),
        ChangeNotifierProvider(create: (_) => ExpenseService()),
        ChangeNotifierProvider(create: (_) => ReminderService()),
        ChangeNotifierProvider(create: (_) => SubscriptionService()),
        ChangeNotifierProvider(create: (_) => SmsService()),
        // Language reads the choice off the landlord profile, so it depends on
        // the auth service rather than holding its own copy.
        ChangeNotifierProxyProvider<SupabaseAuthService, LanguageService>(
          create: (context) => LanguageService(context.read<SupabaseAuthService>()),
          update: (_, auth, previous) => previous ?? LanguageService(auth),
        ),
      ],
      child: const UpgradedTenantVisionApp(),
    ),
  );
}

class UpgradedTenantVisionApp extends StatelessWidget {
  const UpgradedTenantVisionApp({super.key});

  @override
  Widget build(BuildContext context) {
    // Watched here, at the root, on purpose.
    //
    // tr() reads the live LanguageService without a BuildContext, which keeps
    // several hundred call sites from having to thread one through. The cost
    // of that is that nothing below would know to rebuild when the language
    // changes — so the whole tree is rebuilt from here instead, and every
    // tr() in it is re-evaluated at once. Switching to Kiswahili changes the
    // app immediately rather than on the next navigation.
    //
    // The key forces it: MaterialApp would otherwise reuse the same element
    // and keep the old strings in already-built subtrees.
    final language = context.watch<LanguageService>();

    return MaterialApp(
      key: ValueKey(language.isSwahili),
      title: 'Tenant Vision',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      home: const AuthGate(child: MainNavigationShell()),
    );
  }
}

/// One page inside a section — a tab in the strip under the app bar.
class _Page {
  const _Page(this.label, this.builder);
  final String label;
  final Widget Function(BuildContext) builder;
}

/// One bottom-bar section, holding one or more pages.
class _Section {
  const _Section(this.title, this.pages);
  final String title;
  final List<_Page> pages;
}

class MainNavigationShell extends StatefulWidget {
  const MainNavigationShell({super.key});

  @override
  State<MainNavigationShell> createState() => _MainNavigationShellState();
}

class _MainNavigationShellState extends State<MainNavigationShell> {
  int _section = 0;

  /// The sections, in the order of the bottom bar, mirroring the web sidebar.
  ///
  /// Titles are the web app's own page names. The old ones ("Executive
  /// Dashboard", "Tenant Lease Ledger") described the same screens in words
  /// the web app never uses, which is how one product ends up sounding like
  /// two.
  List<_Section> get _sections => [
        _Section(tr('Dashboard'), [
          _Page(tr('Dashboard'), (_) => DashboardScreen(
                onNavigate: (i) => setState(() => _section = i),
              )),
        ]),
        _Section(tr('Property'), [
          _Page(tr('Properties'), (_) => const PropertiesScreen()),
          _Page(tr('Utilities'), (_) => const UtilitiesScreen()),
        ]),
        _Section(tr('Tenants'), [
          _Page(tr('Tenants'), (_) => const TenantsScreen()),
          _Page(tr('History'), (_) => const TenantHistoryScreen()),
        ]),
        _Section(tr('Money'), [
          _Page(tr('Payments'), (_) => const PaymentsScreen()),
          // Between payments and reports on purpose: it is the page a landlord
          // opens with a job to do, and burying it behind Reports would make
          // the one urgent list the hardest to reach.
          _Page(tr('Overdue'), (_) => const OverdueScreen()),
          _Page(tr('Reports'), (_) => const ReportsScreen()),
        ]),
        _Section(tr('Account'), [
          _Page(tr('Account'), (_) => const SettingsScreen()),
        ]),
      ];

  @override
  Widget build(BuildContext context) {
    final section = _sections[_section];
    final single = section.pages.length == 1;

    if (single) {
      return ResponsiveScaffold(
        currentIndex: _section,
        onNavigationChanged: (i) => setState(() => _section = i),
        title: section.title,
        body: section.pages.first.builder(context),
      );
    }

    // A controller per section, keyed by index: without the key, moving from a
    // two-tab section to a three-tab one reuses a controller whose length no
    // longer matches and Flutter throws.
    return DefaultTabController(
      key: ValueKey(_section),
      length: section.pages.length,
      child: ResponsiveScaffold(
        currentIndex: _section,
        onNavigationChanged: (i) => setState(() => _section = i),
        title: section.title,
        bottom: TabBar(
          isScrollable: false,
          tabs: [for (final p in section.pages) Tab(text: p.label)],
        ),
        body: TabBarView(
          children: [for (final p in section.pages) p.builder(context)],
        ),
      ),
    );
  }
}
