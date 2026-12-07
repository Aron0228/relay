import 'package:flutter/material.dart';
import '../../theme.dart';

class RunStatusBadge extends StatelessWidget {
  const RunStatusBadge({super.key, required this.status, this.compact = false});
  final String status;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final labels = {
      'queued': 'Queued',
      'running': 'In progress',
      'completed': 'Completed',
      'failed': 'Failed',
      'cancelled': 'Cancelled',
    };
    final color = switch (status) {
      'running' => RelayTokens.primaryHover,
      'completed' => RelayTokens.success,
      'failed' => RelayTokens.error,
      _ => RelayTokens.muted,
    };

    if (compact) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.circle, size: 6, color: color),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              labels[status] ?? status,
              style: TextStyle(color: color, fontSize: 12),
            ),
          ),
        ],
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: status == 'running' ? RelayTokens.selected : RelayTokens.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: status == 'running' ? Colors.transparent : RelayTokens.border,
        ),
      ),
      child: Text(
        labels[status] ?? status,
        style: TextStyle(color: color, fontSize: 11),
      ),
    );
  }
}
