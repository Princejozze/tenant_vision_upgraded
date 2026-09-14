import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:provider/provider.dart';

import 'src/services/expense_service.dart';
import 'src/services/language_service.dart';
import 'src/services/reminder_service.dart';
import 'src/services/supabase_auth_service.dart';
import 'src/services/supabase_config.dart';
import 'src/services/supabase_house_service.dart';
import 'src/services/supabase_tenant_service.dart';
import 'src/services/supabase_payment_service.dart';
import 'src/services/supabase_utility_service.dart';

import 'src/widgets/responsive_scaffold.dart';
import 'src/screens/dashboard_screen.dart';
import 'src/screens/properties_screen.dart';
import 'src/screens/tenants_screen.dart';
import 'src/screens/payments_screen.dart';
import 'src/screens/auth/auth_gate.dart';
import 'src/screens/settings_screen.dart';
import 'src/screens/reports_screen.dart';
import 'src/screens/support_screen.dart';
import 'src/screens/utilities_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // Initialize Supabase Link
  await SupabaseConfig.initialize();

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
    const seedColor = Color(0xFF4F46E5); // Indigo accent

    final textTheme = GoogleFonts.interTextTheme(Theme.of(context).textTheme);

    return MaterialApp(
      title: 'TenantVision Pro',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: seedColor,
          brightness: Brightness.light,
        ),
        textTheme: textTheme,
        appBarTheme: AppBarTheme(
          elevation: 0,
          backgroundColor: Colors.white,
          foregroundColor: const Color(0xFF1E293B),
          titleTextStyle: GoogleFonts.outfit(
            fontSize: 20,
            fontWeight: FontWeight.bold,
            color: const Color(0xFF0F172A),
          ),
        ),
        cardTheme: CardThemeData(
          elevation: 0,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          color: Colors.white,
        ),
        elevatedButtonTheme: ElevatedButtonThemeData(
          style: ElevatedButton.styleFrom(
            elevation: 0,
            backgroundColor: seedColor,
            foregroundColor: Colors.white,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
            textStyle: GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 14),
          ),
        ),
        outlinedButtonTheme: OutlinedButtonThemeData(
          style: OutlinedButton.styleFrom(
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            textStyle: GoogleFonts.inter(fontWeight: FontWeight.w600, fontSize: 13),
          ),
        ),
      ),
      home: const AuthGate(child: MainNavigationShell()),
    );
  }
}

class MainNavigationShell extends StatefulWidget {
  const MainNavigationShell({super.key});

  @override
  State<MainNavigationShell> createState() => _MainNavigationShellState();
}

class _MainNavigationShellState extends State<MainNavigationShell> {
  int _selectedIndex = 0;

  final List<String> _titles = [
    'Executive Dashboard',
    'Properties & Room Units',
    'Tenant Lease Ledger',
    'Payment Procedures & Receipts',
    'Utilities',
    'Reports',
    'Help & Support',
    'Settings',
  ];

  @override
  Widget build(BuildContext context) {
    final screens = [
      DashboardScreen(onNavigate: (index) => setState(() => _selectedIndex = index)),
      const PropertiesScreen(),
      const TenantsScreen(),
      const PaymentsScreen(),
      const UtilitiesScreen(),
      const ReportsScreen(),
      const SupportScreen(),
      const SettingsScreen(),
    ];

    return ResponsiveScaffold(
      currentIndex: _selectedIndex,
      onNavigationChanged: (index) => setState(() => _selectedIndex = index),
      title: _titles[_selectedIndex],
      body: screens[_selectedIndex],
    );
  }
}
