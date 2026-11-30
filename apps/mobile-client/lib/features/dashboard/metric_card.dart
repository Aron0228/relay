import 'package:flutter/material.dart';
import '../../theme.dart';

class DashboardMetricCard extends StatelessWidget {
  const DashboardMetricCard({
    super.key,
    required this.label,
    required this.value,
    required this.previous,
    required this.description,
  });
  final String label, value, previous, description;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(20),
    decoration: BoxDecoration(
      color: RelayTokens.surface,
      border: Border.all(color: RelayTokens.border),
      borderRadius: BorderRadius.circular(12),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
        const SizedBox(height: 12),
        Text(
          value,
          style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 12),
        Text(
          description,
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
        const SizedBox(height: 8),
        Text(
          'Previous period: $previous',
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
      ],
    ),
  );
}
