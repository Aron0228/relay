import 'package:flutter/material.dart';
import '../../theme.dart';

class DashboardMetricCard extends StatelessWidget {
  const DashboardMetricCard({
    super.key,
    required this.label,
    required this.value,
    required this.previous,
    this.diagnostic = false,
  });

  final String label;
  final String? value, previous;
  final bool diagnostic;

  @override
  Widget build(BuildContext context) {
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
        const SizedBox(height: 4),
        Text(
          value ?? '—',
          semanticsLabel: value == null ? 'Unavailable' : null,
          style: TextStyle(
            fontSize: diagnostic ? 18 : 23,
            fontWeight: FontWeight.w600,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
        const SizedBox(height: 3),
        Text(
          'Prev. ${previous ?? '—'}',
          semanticsLabel: 'Previous period: ${previous ?? 'unavailable'}',
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
      ],
    );
    if (diagnostic) return content;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: RelayTokens.surface,
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(8),
      ),
      child: content,
    );
  }
}
