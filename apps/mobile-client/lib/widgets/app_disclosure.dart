import 'package:flutter/material.dart';
import 'app_layout.dart';

class AppDisclosure extends StatelessWidget {
  const AppDisclosure({
    super.key,
    required this.title,
    required this.children,
    this.subtitle,
    this.compact = false,
    this.onExpansionChanged,
  });
  final String title;
  final String? subtitle;
  final bool compact;
  final List<Widget> children;
  final ValueChanged<bool>? onExpansionChanged;

  @override
  Widget build(BuildContext context) {
    final tile = ExpansionTile(
      title: Text(title),
      subtitle: subtitle == null ? null : Text(subtitle!),
      onExpansionChanged: onExpansionChanged,
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      tilePadding: compact ? const EdgeInsets.symmetric(horizontal: 10) : null,
      childrenPadding: EdgeInsets.all(compact ? 10 : AppSpacing.group),
      children: [
        AppStack(gap: compact ? 10 : AppSpacing.group, children: children),
      ],
    );

    return compact
        ? Material(
            color: Theme.of(context).cardColor,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
            child: tile,
          )
        : Card(child: tile);
  }
}
