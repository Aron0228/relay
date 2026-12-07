import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/markdown_content.dart';
import 'assistant_source.dart';

String assistantToolLabel(String name) =>
    const {
      'listEnvironments': 'Finding environments',
      'searchRuns': 'Finding relevant runs',
      'getRun': 'Reading run details',
      'getRunEvents': 'Reviewing saved observations',
      'getRunMetrics': 'Comparing run metrics',
      'searchEnvironmentKnowledge': 'Checking environment knowledge',
      'getSystemGuide': 'Checking how the system works',
      'finish': 'Preparing the answer',
    }[name] ??
    'Checking sources';

class AssistantMessageCard extends StatelessWidget {
  const AssistantMessageCard({
    super.key,
    required this.message,
    required this.sessions,
    this.onRetry,
  });
  final Map<String, dynamic> message;
  final SessionService sessions;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) {
    final user = message['role'] == 'user',
        pending = message['status'] == 'pending';
    final text = message['content'] as String;
    final sources =
        (message['sources'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    final tools =
        (message['toolCalls'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    final uncertainties =
        (message['uncertainties'] as List?)?.cast<String>() ?? [];
    if (user) {
      return Align(
        alignment: Alignment.centerRight,
        child: Container(
          constraints: const BoxConstraints(maxWidth: 560),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          decoration: BoxDecoration(
            color: RelayTokens.surface,
            borderRadius: BorderRadius.circular(16),
          ),
          child: SelectableText(
            text,
            style: const TextStyle(height: 1.6, fontSize: 14),
          ),
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (message['status'] == 'failed')
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(
                LucideIcons.circleAlert,
                size: 18,
                color: RelayTokens.error,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  text,
                  style: const TextStyle(
                    color: RelayTokens.error,
                    fontSize: 13,
                    height: 1.6,
                  ),
                ),
              ),
            ],
          )
        else if (text.isNotEmpty)
          MarkdownContent(
            content: text,
            baseUrl: sessions.apiBaseUrl,
            allowImages: false,
          )
        else if (pending)
          Row(
            children: [
              const SizedBox(
                width: 12,
                height: 12,
                child: CircularProgressIndicator(strokeWidth: 1.5),
              ),
              const SizedBox(width: 10),
              Text(
                assistantToolLabel(tools.lastOrNull?['name'] as String? ?? ''),
                style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
              ),
            ],
          ),
        if (pending && text.isNotEmpty)
          const Padding(
            padding: EdgeInsets.only(top: 10),
            child: Text(
              'Writing · sources are checked before the answer is final',
              style: TextStyle(color: RelayTokens.muted, fontSize: 11),
            ),
          ),
        if (message['status'] == 'cancelled')
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Text(
              text.isEmpty
                  ? 'Response stopped'
                  : 'Response stopped · this draft is incomplete',
              style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
            ),
          ),
        if (uncertainties.isNotEmpty)
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            shape: const Border(),
            title: Text(
              message['certainty'] == 'tentative'
                  ? 'A possible explanation, not a confirmed cause'
                  : 'What remains uncertain',
              style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
            children: [
              for (final item in uncertainties)
                Align(
                  alignment: Alignment.centerLeft,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      item,
                      style: const TextStyle(
                        fontSize: 13,
                        color: RelayTokens.muted,
                        height: 1.6,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        if (sources.isNotEmpty)
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            shape: const Border(),
            title: Text(
              '${sources.length} ${sources.length == 1 ? 'source' : 'sources'}',
              style: const TextStyle(fontSize: 12),
            ),
            children: [
              for (final source in sources)
                AssistantSourceCard(source: source, sessions: sessions),
            ],
          ),
        if (tools.isNotEmpty)
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            shape: const Border(),
            title: const Text(
              'View activity',
              style: TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
            children: [
              for (final tool in tools)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Icon(
                        tool['status'] == 'failed'
                            ? LucideIcons.circleAlert
                            : LucideIcons.check,
                        size: 12,
                        color: RelayTokens.muted,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          assistantToolLabel(tool['name'] as String),
                          style: const TextStyle(
                            fontSize: 12,
                            color: RelayTokens.muted,
                          ),
                        ),
                      ),
                      Text(
                        tool['status'] == 'failed'
                            ? 'Unsuccessful'
                            : tool['status'] == 'running'
                            ? 'In progress'
                            : 'Done',
                        style: const TextStyle(
                          fontSize: 10,
                          color: RelayTokens.muted,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        if (!pending)
          Row(
            children: [
              IconButton(
                tooltip: 'Copy response',
                visualDensity: VisualDensity.compact,
                icon: const Icon(
                  LucideIcons.copy,
                  size: 15,
                  color: RelayTokens.muted,
                ),
                onPressed: () async {
                  try {
                    await Clipboard.setData(ClipboardData(text: text));
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Response copied.')),
                      );
                    }
                  } catch (_) {
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(
                          content: Text('Clipboard access is unavailable.'),
                        ),
                      );
                    }
                  }
                },
              ),
              if (onRetry != null &&
                  (message['status'] == 'failed' ||
                      message['status'] == 'cancelled'))
                TextButton.icon(
                  onPressed: onRetry,
                  icon: const Icon(LucideIcons.rotateCcw, size: 14),
                  label: const Text('Try again'),
                ),
            ],
          ),
      ],
    );
  }
}
