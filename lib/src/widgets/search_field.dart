import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../theme/app_theme.dart';

/// The search box above a list.
///
/// One widget for properties and tenants so the two screens cannot drift apart
/// on something this visible. It is deliberately plain — filled, no label, a
/// clear button that only appears once there is something to clear — because a
/// landlord looking for "Mikocheni" among forty houses wants to type and read
/// results, not to be shown a search interface.
class SearchField extends StatelessWidget {
  const SearchField({
    super.key,
    required this.controller,
    required this.hint,
    required this.onChanged,
    this.trailing,
  });

  final TextEditingController controller;
  final String hint;
  final ValueChanged<String> onChanged;

  /// Sits to the right of the box — the view switcher on the property screen.
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final field = TextField(
      controller: controller,
      onChanged: onChanged,
      textInputAction: TextInputAction.search,
      style: GoogleFonts.inter(fontSize: 14, color: AppColors.text),
      decoration: InputDecoration(
        isDense: true,
        filled: true,
        fillColor: AppColors.surface2,
        hintText: hint,
        hintStyle: GoogleFonts.inter(fontSize: 14, color: AppColors.text3),
        prefixIcon:
            const Icon(Icons.search_rounded, size: 20, color: AppColors.text3),
        prefixIconConstraints:
            const BoxConstraints(minWidth: 40, minHeight: 40),
        suffixIcon: controller.text.isEmpty
            ? null
            : IconButton(
                icon: const Icon(Icons.close_rounded,
                    size: 18, color: AppColors.text3),
                splashRadius: 16,
                tooltip: MaterialLocalizations.of(context).cancelButtonLabel,
                onPressed: () {
                  controller.clear();
                  onChanged('');
                },
              ),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: const BorderSide(color: AppColors.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: const BorderSide(color: AppColors.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: const BorderSide(color: AppColors.green600, width: 1.4),
        ),
      ),
    );

    if (trailing == null) return field;

    return Row(
      children: [
        Expanded(child: field),
        const SizedBox(width: AppSpace.s2),
        trailing!,
      ],
    );
  }
}

/// "Nothing matched" — distinct from "you have nothing yet".
///
/// A landlord who mistypes a name and is told they have no tenants will go
/// looking for the bug in their data rather than in the search box.
class NoSearchResults extends StatelessWidget {
  const NoSearchResults({
    super.key,
    required this.message,
    required this.onClear,
    required this.clearLabel,
  });

  /// Already has the search text folded into it, so this widget does not need
  /// to know what was typed.
  final String message;
  final VoidCallback onClear;
  final String clearLabel;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.s6),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.search_off_rounded,
                size: 46, color: AppColors.borderStrong),
            const SizedBox(height: AppSpace.s3),
            Text(
              message,
              textAlign: TextAlign.center,
              style: GoogleFonts.inter(fontSize: 14, color: AppColors.text2),
            ),
            const SizedBox(height: AppSpace.s3),
            TextButton.icon(
              onPressed: onClear,
              icon: const Icon(Icons.close_rounded, size: 17),
              label: Text(clearLabel),
            ),
          ],
        ),
      ),
    );
  }
}
