import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../services/supabase_auth_service.dart';
import '../../services/supabase_house_service.dart';
import '../../services/supabase_payment_service.dart';
import '../../services/supabase_tenant_service.dart';
import 'login_screen.dart';

/// Decides what the app shows: the sign-in flow, or the app itself.
///
/// This replaces `home: MainNavigationShell` in main.dart. That went straight
/// into the app with no session, which used to "work" only because row level
/// security was switched off and the anonymous key could read everything. Now
/// that RLS is on, loading data before there is a session simply returns
/// nothing — so the fetches are deliberately kicked off *after* sign-in, here.
class AuthGate extends StatefulWidget {
  const AuthGate({super.key, required this.child});

  final Widget child;

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  String? _loadedForUser;

  void _loadDataFor(String userId) {
    // Guard against re-fetching on every rebuild, and against re-using the
    // previous landlord's data if a different account signs in.
    if (_loadedForUser == userId) return;
    _loadedForUser = userId;

    final houses = context.read<SupabaseHouseService>();
    final tenants = context.read<SupabaseTenantService>();
    final payments = context.read<SupabasePaymentService>();

    WidgetsBinding.instance.addPostFrameCallback((_) {
      houses.fetchHouses();
      tenants.fetchTenants();
      payments.fetchPayments();
    });
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<SupabaseAuthService>();

    if (!auth.isAuthenticated) {
      _loadedForUser = null;
      return const LoginScreen();
    }

    _loadDataFor(auth.user!.id);
    return widget.child;
  }
}
