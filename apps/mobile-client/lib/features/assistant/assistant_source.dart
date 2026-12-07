import 'package:flutter/material.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../execution/run_detail.dart';

class AssistantSourceCard extends StatelessWidget {
  const AssistantSourceCard({
    super.key,
    required this.source,
    required this.sessions,
  });
  final Map<String, dynamic> source;
  final SessionService sessions;

  @override
  Widget build(BuildContext context) {
    final data = source['data'] as Map<String, dynamic>;
    final groups =
        (data['groups'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    final result = data['result'] as Map<String, dynamic>?;
    final text =
        data['summary'] ??
        data['text'] ??
        data['content'] ??
        data['name'] ??
        result?['summary'];
    final runId = source['kind'] == 'run'
        ? data['id']
        : data['runId'] ?? data['sourceRunId'];

    return Container(
      decoration: const BoxDecoration(),
      child: ExpansionTile(
        shape: const Border(),
        collapsedShape: const Border(),
        title: Text(
          source['title'] as String,
          style: const TextStyle(fontSize: 14),
        ),
        subtitle: Text(
          source['kind'] as String,
          style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
        ),
        childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (source['kind'] == 'metrics') ...[
            Text(
              '${data['since']} – ${data['until']}',
              style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: DataTable(
                columns: const [
                  DataColumn(label: Text('Stage')),
                  DataColumn(label: Text('Status')),
                  DataColumn(label: Text('Runs')),
                  DataColumn(label: Text('Failed tools')),
                  DataColumn(label: Text('Tokens')),
                ],
                rows: groups
                    .map(
                      (group) => DataRow(
                        cells: [
                          DataCell(
                            Text(group['stage'] as String? ?? 'Standalone'),
                          ),
                          DataCell(Text(group['status'] as String)),
                          DataCell(Text('${group['runs']}')),
                          DataCell(Text('${group['failedToolCalls']}')),
                          DataCell(
                            Text(
                              '${(group['inputTokens'] as num) + (group['outputTokens'] as num)}',
                            ),
                          ),
                        ],
                      ),
                    )
                    .toList(),
              ),
            ),
            const Text(
              'Run-level counts, not measured accuracy. One investigation can contain several runs.',
              style: TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
          ],
          if (text != null) SelectableText(text.toString()),
          if (data['verificationStatus'] != null)
            Text(
              'Verification: ${data['verificationStatus']} · Version ${data['version']}',
            ),
          if (data['scopeOrigin'] != null)
            Text('${data['scopeOrigin']}${data['scopePath']}'),
          if (source['kind'] == 'guide') ...[
            for (final item in [
              ...data['workflows'] as List,
              ...data['limitations'] as List,
            ])
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('- $item'),
              ),
          ],
          if (data['truncated'] == true)
            const Text(
              'This is an excerpt. Open the run for full observations.',
            ),
          if (runId != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: OutlinedButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => RunDetailPage(
                      sessions: sessions,
                      id: runId as String,
                      liveView: false,
                    ),
                  ),
                ),
                child: const Text('Open source run'),
              ),
            ),
        ],
      ),
    );
  }
}
