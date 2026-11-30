import 'package:flutter/material.dart';

class RunMetrics extends StatelessWidget {
  const RunMetrics({
    super.key,
    required this.failedToolCalls,
    this.totalTokens,
    this.inputTokens = 0,
    this.outputTokens = 0,
    this.partial = false,
    this.toolCalls,
    this.elapsedSeconds,
  });

  final num failedToolCalls;
  final num? totalTokens;
  final num inputTokens;
  final num outputTokens;
  final bool partial;
  final num? toolCalls;
  final num? elapsedSeconds;

  @override
  Widget build(BuildContext context) => Wrap(
    spacing: 24,
    runSpacing: 8,
    crossAxisAlignment: WrapCrossAlignment.center,
    children: [
      Text('Failed tool calls: $failedToolCalls'),
      Text(
        'Tokens used: ${totalTokens ?? 'Unavailable'}${partial ? ' (partial)' : ''}',
      ),
      if (totalTokens != null)
        Text('Input: $inputTokens · Output: $outputTokens'),
      if (toolCalls != null) Text('Tool calls: $toolCalls'),
      if (elapsedSeconds != null) Text('Elapsed: ${elapsedSeconds!.round()} s'),
    ],
  );
}
