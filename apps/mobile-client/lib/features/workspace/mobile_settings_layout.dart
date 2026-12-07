import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../theme.dart';

class MobileSettingsLayout extends StatelessWidget {
  const MobileSettingsLayout({
    super.key,
    required this.title,
    required this.child,
  });
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        title,
        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
      leading: IconButton(
        tooltip: 'Back',
        icon: const Icon(LucideIcons.arrowLeft, size: 22),
        onPressed: () => Navigator.pop(context),
      ),
      centerTitle: true,
      backgroundColor: RelayTokens.background,
      scrolledUnderElevation: 0,
      surfaceTintColor: Colors.transparent,
      shape: const Border(bottom: BorderSide(color: RelayTokens.border)),
    ),
    body: SafeArea(
      child: SingleChildScrollView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
        child: SizedBox(width: double.infinity, child: child),
      ),
    ),
  );
}

ThemeData mobileSettingsTheme(BuildContext context) {
  final theme = Theme.of(context);
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(8));
  final border = OutlineInputBorder(borderRadius: BorderRadius.circular(8));
  return theme.copyWith(
    dividerColor: RelayTokens.border,
    inputDecorationTheme: theme.inputDecorationTheme.copyWith(
      filled: true,
      fillColor: RelayTokens.surface,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
      border: border,
      enabledBorder: border.copyWith(
        borderSide: const BorderSide(color: RelayTokens.border),
      ),
      focusedBorder: border.copyWith(
        borderSide: const BorderSide(color: RelayTokens.focus),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        foregroundColor: RelayTokens.text,
        side: const BorderSide(color: RelayTokens.border),
        shape: shape,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        textStyle: theme.textTheme.labelLarge,
        shape: shape,
      ),
    ),
  );
}

class SettingsBadge extends StatelessWidget {
  const SettingsBadge(this.label, {super.key, this.color = RelayTokens.muted});
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
    decoration: BoxDecoration(
      color: RelayTokens.surface,
      border: Border.all(color: RelayTokens.border),
      borderRadius: BorderRadius.circular(5),
    ),
    child: Text(label, style: TextStyle(color: color, fontSize: 12)),
  );
}

String? formatSettingsDate(BuildContext context, Object? value) {
  final date = value is String ? DateTime.tryParse(value)?.toLocal() : null;
  if (date == null) return null;
  final locale = MaterialLocalizations.of(context);
  final time = locale.formatTimeOfDay(
    TimeOfDay.fromDateTime(date),
    alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
  );
  return '${locale.formatMediumDate(date)} · $time';
}
