import 'package:flutter/material.dart';
import '../../theme.dart';

class IssueStatusBadge extends StatelessWidget {
  const IssueStatusBadge({
    super.key,
    required this.status,
    this.outcome,
    this.compact = false,
  });
  final String status;
  final String? outcome;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final active = !['completed', 'failed', 'cancelled'].contains(status);
    final label = active
        ? status == 'running'
              ? 'In progress'
              : 'Queued'
        : status == 'cancelled'
        ? 'Cancelled'
        : outcome == 'fixed'
        ? 'Fixed'
        : outcome == 'not_fixed'
        ? 'Not fixed'
        : outcome == 'reproduced'
        ? 'Reproduced'
        : outcome == 'not_reproduced'
        ? 'Not reproduced'
        : 'Uncertain';

    if (compact) {
      final color = switch (label) {
        'In progress' => RelayTokens.primaryHover,
        'Reproduced' || 'Not fixed' => RelayTokens.warning,
        'Not reproduced' || 'Fixed' => RelayTokens.success,
        _ => RelayTokens.muted,
      };
      final failed = status == 'failed' && label == 'Uncertain';
      final tone = failed ? RelayTokens.error : color;
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.circle, size: 6, color: tone),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              failed ? 'Investigation failed' : label,
              style: TextStyle(color: tone, fontSize: 12),
            ),
          ),
        ],
      );
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(
        color: ['fixed', 'reproduced'].contains(outcome)
            ? RelayTokens.selected
            : RelayTokens.surface,
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(7),
      ),
      child: Text(label, style: const TextStyle(fontSize: 11)),
    );
  }
}

String issueOutcomeLabel(String? outcome) {
  return switch (outcome) {
    'fixed' => 'Fixed',
    'not_fixed' => 'Not fixed',
    'reproduced' => 'Reproduced',
    'not_reproduced' => 'Not reproduced',
    'inconclusive' => 'Uncertain',
    _ => outcome ?? 'Waiting for a result',
  };
}
