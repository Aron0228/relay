import 'package:flutter/material.dart';

class RunMetrics extends StatelessWidget {
  const RunMetrics({
    super.key,
    required this.failedToolCalls,
    this.totalTokens,
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.partial = false,
    this.showTokenBreakdown = true,
    this.toolCalls,
    this.elapsedSeconds,
    this.elapsedLabel = 'Elapsed',
    this.compact = false,
  });

  final num? failedToolCalls;
  final num? totalTokens;
  final num inputTokens;
  final num outputTokens;
  final bool partial;
  final bool showTokenBreakdown;
  final num? toolCalls;
  final num? elapsedSeconds;
  final String elapsedLabel;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    String format(num value) =>
        MaterialLocalizations.of(context).formatDecimal(value.toInt());
    if (compact) {
      return Wrap(
        spacing: 20,
        runSpacing: 8,
        children: [
          for (final (label, value) in [
            (
              'Duration',
              elapsedSeconds == null ? null : _duration(elapsedSeconds!),
            ),
            (
              'Failed tools',
              failedToolCalls == null ? null : format(failedToolCalls!),
            ),
            (
              'Tokens used',
              totalTokens == null
                  ? null
                  : '${format(totalTokens!)}${partial ? ' (partial)' : ''}',
            ),
          ])
            Semantics(
              label: '$label, ${value ?? 'Not reported'}',
              excludeSemantics: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(label),
                  Text(
                    value ?? '—',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w600,
                      color: value == null
                          ? null
                          : Theme.of(context).colorScheme.onSurface,
                    ),
                  ),
                ],
              ),
            ),
        ],
      );
    }
    return Wrap(
      spacing: 16,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (failedToolCalls case final num failed)
          Text('Failed tool calls: ${format(failed)}'),
        Text(
          'Tokens used: ${totalTokens == null ? 'Unavailable' : format(totalTokens!)}${partial ? ' (partial)' : ''}',
        ),
        if (showTokenBreakdown && totalTokens != null)
          Text(
            'Input: ${format(inputTokens)} · Output: ${format(outputTokens)}',
          ),
        if (toolCalls != null) Text('Tool calls: $toolCalls'),
        if (elapsedSeconds != null)
          Text('$elapsedLabel: ${elapsedSeconds!.round()} s'),
      ],
    );
  }

  String _duration(num elapsed) {
    final seconds = elapsed.round();
    final hours = seconds ~/ 3600;
    final minutes = seconds ~/ 60 % 60;
    return [
      if (hours > 0) '${hours}h',
      if (hours > 0 || minutes > 0) '${minutes}m',
      '${seconds % 60}s',
    ].join(' ');
  }
}
