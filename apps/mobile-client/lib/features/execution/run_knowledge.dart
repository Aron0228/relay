import '../../theme.dart';
import '../workspace/knowledge_verification.dart';
import 'package:flutter/material.dart';
import '../../session_service.dart';
import '../workspace/workspace_api.dart';

class RunKnowledge extends StatefulWidget {
  const RunKnowledge({
    super.key,
    required this.sessions,
    required this.runId,
    required this.workspaceId,
    this.flat = false,
    this.visible = true,
  });
  final SessionService sessions;
  final String runId;
  final String workspaceId;
  final bool flat, visible;

  @override
  State<RunKnowledge> createState() => _RunKnowledgeState();
}

class _RunKnowledgeState extends State<RunKnowledge> {
  late final _api = WorkspaceApi(widget.sessions);
  List<Map<String, dynamic>>? _items;
  List<Map<String, dynamic>> _patches = [], _verifications = [];
  String? _error;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.flat && widget.visible) _load();
  }

  @override
  void didUpdateWidget(covariant RunKnowledge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.flat &&
        widget.visible &&
        (!oldWidget.flat || !oldWidget.visible) &&
        _items == null &&
        !_busy) {
      _load();
    }
  }

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final path = '/workspaces/${widget.workspaceId}/runs/${widget.runId}';
      final results = await Future.wait([
        _api.list('$path/knowledge'),
        _api.request('GET', '$path/knowledge-patches'),
      ]);
      final patchData = results[1] as Map<String, dynamic>;
      if (mounted) {
        setState(() {
          _items = results[0] as List<Map<String, dynamic>>;
          _patches = (patchData['patches'] as List)
              .cast<Map<String, dynamic>>();
          _verifications = (patchData['verifications'] as List)
              .cast<Map<String, dynamic>>();
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Could not load execution context.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => widget.flat
      ? Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: _content(),
          ),
        )
      : ExpansionTile(
          tilePadding: const EdgeInsets.symmetric(horizontal: 12),
          childrenPadding: const EdgeInsets.symmetric(horizontal: 12),
          expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
          shape: const Border(),
          collapsedShape: const Border(),
          title: const Text(
            'Knowledge, candidate patches and patch checks',
            style: TextStyle(fontSize: 13),
          ),
          onExpansionChanged: (open) {
            if (open && !_busy && _items == null) _load();
          },
          children: _content(),
        );

  List<Widget> _content() => [
    if (_busy)
      const Padding(
        padding: EdgeInsets.only(bottom: 12),
        child: Text('Loading execution context…'),
      ),
    if (_error != null)
      Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Text(_error!),
          TextButton(onPressed: _load, child: const Text('Retry')),
        ],
      ),
    if (_items != null) ...[
      _ContextSection(
        title: widget.flat
            ? 'Knowledge supplied (${_items!.length})'
            : 'Knowledge supplied',
        empty: 'No stored knowledge was supplied.',
        children: [
          for (final item in _items!)
            _ContextItem(
              key: ValueKey(item['id'] ?? item['snapshot']['id']),
              title: widget.flat
                  ? item['snapshot']['title'] as String
                  : '${item['snapshot']['title']} · Version ${item['version']}',
              subtitle: widget.flat
                  ? [
                      if (item['snapshot']['type'] != null)
                        item['snapshot']['type'],
                      'Version ${item['version']}',
                      if (item['snapshot']['verificationStatus'] != null)
                        item['snapshot']['verificationStatus'],
                    ].join(' · ')
                  : null,
              content: item['snapshot']['content'] as String,
              metadata: [
                if (item['snapshot']['referenceOnly'] == true)
                  'Reference from another environment or origin',
                if (!widget.flat &&
                    item['snapshot']['verificationStatus'] != null)
                  item['snapshot']['verificationStatus'],
                if (widget.flat)
                  if (item['snapshot']['confidence'] case final num confidence)
                    'Confidence ${(confidence * 100).round()}%',
                if (item['snapshot']['stale'] == true) 'May be outdated',
                if (item['createdAt'] != null) 'Retrieved ${item['createdAt']}',
              ].join(' · '),
            ),
        ],
      ),
      _ContextSection(
        title: widget.flat
            ? 'Candidate patches supplied (${_patches.length})'
            : 'Candidate patches supplied',
        empty: 'No candidate patches were supplied.',
        children: [
          for (final patch in _patches)
            _ContextItem(
              key: ValueKey(patch['id']),
              title: patch['snapshot']['proposal']['title'] as String,
              subtitle: [
                if (patch['snapshot']['scopePath'] != null)
                  patch['snapshot']['scopePath'],
                if (widget.flat) 'Candidate',
                if (widget.flat && patch['snapshot']['operation'] != null)
                  patch['snapshot']['operation'],
              ].join(' · '),
              metadata: widget.flat && patch['snapshot']['id'] != null
                  ? 'Patch ID · ${patch['snapshot']['id']}'
                  : null,
              content: patch['snapshot']['proposal']['content'] as String,
            ),
        ],
      ),
      _ContextSection(
        title: widget.flat
            ? 'Patch checks (${_verifications.length})'
            : 'Patch checks',
        empty: 'No patch checks were reported.',
        children: [
          for (final check in _verifications)
            KnowledgeVerificationCard(verification: check, showPatchId: true),
        ],
      ),
    ],
  ];
}

class _ContextSection extends StatelessWidget {
  const _ContextSection({
    required this.title,
    required this.empty,
    required this.children,
  });
  final String title;
  final String empty;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const Divider(height: 1, color: RelayTokens.border),
      Padding(
        padding: const EdgeInsets.only(top: 10, bottom: 4),
        child: Text(
          title,
          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
        ),
      ),
      if (children.isEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text(
            empty,
            style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
          ),
        )
      else
        ...children,
    ],
  );
}

class _ContextItem extends StatelessWidget {
  const _ContextItem({
    super.key,
    required this.title,
    required this.content,
    this.subtitle,
    this.metadata,
  });
  final String title;
  final String content;
  final String? subtitle;
  final String? metadata;

  @override
  Widget build(BuildContext context) => ExpansionTile(
    tilePadding: EdgeInsets.zero,
    childrenPadding: const EdgeInsets.only(bottom: 12),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    shape: const Border(),
    collapsedShape: const Border(),
    title: Text(title, style: const TextStyle(fontSize: 13)),
    subtitle: subtitle == null
        ? null
        : Text(
            subtitle!,
            style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
          ),
    children: [
      SelectableText(content),
      if (metadata != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(
            metadata!,
            style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
          ),
        ),
    ],
  );
}
