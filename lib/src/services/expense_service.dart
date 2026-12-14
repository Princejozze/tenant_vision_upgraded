import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'paged_query.dart';
import 'supabase_auth_service.dart';
import 'supabase_config.dart';

/// Property expenses — what powers the Reports screen's net-profit figure.
///
/// The legacy `expense_service.dart` kept these in SharedPreferences under
/// `expenses_data_v1`, so they never synced, never reached the web app, and did
/// not survive a reinstall. They are now rows in `public.expenses`.
class ExpenseService extends ChangeNotifier {
  final SupabaseClient _client = SupabaseConfig.client;

  static const categories = <String>[
    'Maintenance',
    'Utilities',
    'Taxes',
    'Salaries',
    'Other',
  ];

  List<Expense> _expenses = [];
  bool _isLoading = false;
  String? _errorMessage;

  List<Expense> get expenses => _expenses;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;

  double get total => _expenses.fold(0.0, (sum, e) => sum + e.amount);

  Future<void> fetchExpenses() async {
    _isLoading = true;
    notifyListeners();
    try {
      // Paged: a plain select stops at 1000 rows without saying so.
      final rows = await fetchAllRows(() => _client
          .from('expenses')
          .select()
          .order('expense_date', ascending: false)
          .order('id'));
      _expenses = rows.map(Expense.fromSupabase).toList();
      _errorMessage = null;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<bool> addExpense({
    required String category,
    required double amount,
    String? houseId,
    DateTime? date,
    String? notes,
  }) async {
    try {
      final row = await _client
          .from('expenses')
          .insert({
            'category': category,
            'amount': amount,
            if (houseId != null) 'house_id': houseId,
            'expense_date':
                (date ?? DateTime.now()).toIso8601String().split('T').first,
            if (notes != null && notes.isNotEmpty) 'notes': notes,
          })
          .select()
          .single();
      _expenses.insert(0, Expense.fromSupabase(row));
      _errorMessage = null;
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  Future<bool> deleteExpense(String id) async {
    try {
      await _client.from('expenses').delete().eq('id', id);
      _expenses.removeWhere((e) => e.id == id);
      notifyListeners();
      return true;
    } catch (e) {
      _errorMessage = friendlyAuthMessage(e);
      notifyListeners();
      return false;
    }
  }

  /// Totals per category between two dates, for the Reports breakdown.
  Map<String, double> sumByCategory({
    required DateTime start,
    required DateTime end,
  }) {
    final out = <String, double>{};
    for (final e in _expenses) {
      if (e.date.isBefore(start) || e.date.isAfter(end)) continue;
      out[e.category] = (out[e.category] ?? 0) + e.amount;
    }
    return out;
  }
}

class Expense {
  final String id;
  final String category;
  final double amount;
  final DateTime date;
  final String? houseId;
  final String? notes;

  Expense({
    required this.id,
    required this.category,
    required this.amount,
    required this.date,
    this.houseId,
    this.notes,
  });

  factory Expense.fromSupabase(Map<String, dynamic> json) => Expense(
        id: json['id'] as String,
        category: json['category'] as String? ?? 'Other',
        amount: (json['amount'] as num?)?.toDouble() ?? 0.0,
        date: DateTime.tryParse('${json['expense_date']}') ?? DateTime.now(),
        houseId: json['house_id'] as String?,
        notes: json['notes'] as String?,
      );
}
