import 'dart:async';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/markdown_content.dart';
import '../workspace/workspace_api.dart';
import '../execution/run_detail.dart';
import 'execution_history.dart';
import 'issue_status.dart';

class IssueDetailPage extends StatefulWidget {
  const IssueDetailPage({
    super.key,
    required this.sessions,
    required this.id,
    this.pullRequests = false,
  });
  final SessionService sessions;
  final String id;
  final bool pullRequests;

  @override
  State<IssueDetailPage> createState() => _IssueDetailPageState();
}

class _IssueDetailPageState extends State<IssueDetailPage> {
  late final _api = WorkspaceApi(widget.sessions);
  Map<String, dynamic>? _issue;
  String? _taskId;
  String? _error;
  String _tab = 'Overview';

  String get _resource => widget.pullRequests ? 'Pull Requests' : 'Issues';
  bool _stopping = false;
  Timer? _timer;
  final _scroll = ScrollController();
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _revision++;
    _timer?.cancel();
    _api.close();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final revision = ++_revision;
    _timer?.cancel();
    try {
      final query = _taskId == null
          ? ''
          : '?${Uri(queryParameters: {'taskId': _taskId}).query}';
      final issue =
          await _api.request(
                'GET',
                '/${widget.pullRequests ? 'pull-requests' : 'issues'}/${widget.id}$query',
              )
              as Map<String, dynamic>;
      if (!mounted || revision != _revision) return;
      setState(() {
        _issue = issue;
        _error = null;
      });
    } catch (_) {
      if (mounted && revision == _revision) {
        setState(
          () => _error =
              'Could not load this issue or you no longer have access.',
        );
      }
    } finally {
      if (mounted && revision == _revision) {
        _timer = Timer(const Duration(seconds: 3), _load);
      }
    }
  }

  Future<void> _cancel() async {
    setState(() => _stopping = true);
    try {
      await _api.request('POST', '/tasks/${_issue!['task']['id']}/cancel');
      await _load();
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not stop the investigation.');
    } finally {
      if (mounted) setState(() => _stopping = false);
    }
  }

  Widget _section(String title, Widget child) => Padding(
    padding: const EdgeInsets.only(top: 24),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 10),
        child,
      ],
    ),
  );

  String _dateLabel(String value) {
    final date = DateTime.parse(value).toLocal();
    final localization = MaterialLocalizations.of(context);
    return '${localization.formatMediumDate(date)} · ${localization.formatTimeOfDay(TimeOfDay.fromDateTime(date))}';
  }

  void _viewResult(String id) {
    setState(() {
      _taskId = id;
      _tab = 'Overview';
    });
    if (_scroll.hasClients) _scroll.jumpTo(0);
    _load();
  }

  Future<void> _openRun(String id) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            RunDetailPage(sessions: widget.sessions, id: id, liveView: false),
      ),
    );
    if (mounted) _load();
  }

  Widget _contextContent(
    Map<String, dynamic>? contextData, {
    required bool finished,
  }) {
    if (contextData == null) {
      return Text(
        finished
            ? 'No context was recorded for this investigation.'
            : 'Waiting for context collection.',
      );
    }

    final data = contextData['data'] as Map<String, dynamic>?;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Context: ${contextData['status']}'),
        if (contextData['headSha'] case final String head when head.isNotEmpty)
          SelectableText('Captured head · $head'),
        if (contextData['model'] != null)
          Text(
            [
              contextData['model'],
              contextData['promptVersion'],
            ].whereType<String>().join(' · '),
          ),
        if (contextData['error'] != null)
          Text(
            contextData['error'] as String,
            style: const TextStyle(color: RelayTokens.error),
          ),
        if (data != null) ...[
          _section('Test objective', Text(data['summary'] as String)),
          for (final field in [
            ('affectedSurfaces', 'Affected surfaces'),
            ('preconditions', 'Preconditions'),
            ('steps', 'Planned checks'),
            ('uncertainties', 'Uncertainties'),
          ])
            _section(
              field.$2,
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final value in data[field.$1] as List)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(value.toString()),
                    ),
                  if ((data[field.$1] as List).isEmpty)
                    const Text('None reported.'),
                ],
              ),
            ),
          _section(
            'Expected behavior',
            Text(data['expectedBehavior'] as String),
          ),
        ],
        _section(
          'Captured sources',
          Column(
            children: [
              for (final source in contextData['sources'] as List)
                ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                  shape: const Border(
                    bottom: BorderSide(color: RelayTokens.border),
                  ),
                  collapsedShape: const Border(
                    bottom: BorderSide(color: RelayTokens.border),
                  ),
                  title: Text(
                    '${source['kind']} · ${source['id']}${source['truncated'] == true ? ' · Truncated' : ''}',
                  ),
                  children: [
                    TextButton(
                      onPressed: () async {
                        final uri = Uri.parse(source['url'] as String);
                        if (['https', 'http'].contains(uri.scheme)) {
                          await launchUrl(
                            uri,
                            mode: LaunchMode.externalApplication,
                          );
                        }
                      },
                      child: const Text('View source on GitHub'),
                    ),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 320),
                      child: SingleChildScrollView(
                        child: Container(
                          padding: const EdgeInsets.all(12),
                          color: RelayTokens.surface,
                          child: SelectableText(
                            source['content'] as String,
                            style: const TextStyle(
                              fontSize: 12,
                              fontFamily: 'monospace',
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
            ],
          ),
        ),
      ],
    );
  }

  String _outcome(Map<String, dynamic> task) {
    final outcome = task['outcome'] as String?;
    if (outcome == 'passed') return 'Passed';
    if (outcome == 'failed') return 'Failed';
    if (outcome != null) return issueOutcomeLabel(outcome);
    return switch (task['status']) {
      'cancelled' => 'Investigation cancelled',
      'failed' => 'Investigation failed',
      'queued' => 'Investigation queued',
      'completed' => 'No outcome reported',
      _ =>
        task['endedAt'] == null
            ? 'Investigation in progress'
            : 'No outcome reported',
    };
  }

  Widget _prose(String text) => Align(
    alignment: Alignment.centerLeft,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 720),
      child: SelectableText(
        text,
        style: const TextStyle(fontSize: 14, height: 1.55),
      ),
    ),
  );

  Widget _disclosure(String title, List<Widget> children) => ExpansionTile(
    tilePadding: EdgeInsets.zero,
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    shape: const Border(),
    collapsedShape: const Border(),
    title: Text(title, style: const TextStyle(fontSize: 14)),
    children: [
      for (final child in children)
        Padding(padding: const EdgeInsets.only(bottom: 8), child: child),
    ],
  );

  String _reported(Object? value, String fallback) =>
      value is String && value.trim().isNotEmpty ? value : fallback;

  Widget _behavior(Map<String, dynamic> result) {
    final fields = [
      (
        'Expected behavior',
        _reported(
          result['expectedBehavior'],
          'No expected behavior was reported.',
        ),
      ),
      (
        'Observed behavior',
        _reported(
          result['actualBehavior'],
          'No observed behavior was reported.',
        ),
      ),
    ];
    return LayoutBuilder(
      builder: (context, constraints) {
        final panels = [
          for (final (label, text) in fields)
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 6),
                  _prose(text),
                ],
              ),
            ),
        ];
        return Container(
          decoration: BoxDecoration(
            border: Border.all(color: RelayTokens.border),
            borderRadius: BorderRadius.circular(10),
          ),
          child: constraints.maxWidth >= 640
              ? Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    for (final panel in panels) Expanded(child: panel),
                  ],
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    panels.first,
                    const Divider(height: 1, color: RelayTokens.border),
                    panels.last,
                  ],
                ),
        );
      },
    );
  }

  Widget _overview(Map<String, dynamic> item, Map<String, dynamic> task) {
    final result = task['result'] as Map<String, dynamic>?;
    final preconditions = result?['preconditions'] as List? ?? [];
    final steps = result?['steps'] as List? ?? [];
    final description = item['description'] as String? ?? '';
    final tone = switch (task['outcome']) {
      'reproduced' || 'fixed' => RelayTokens.success,
      'inconclusive' => RelayTokens.primaryHover,
      _ => RelayTokens.text,
    };

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: RelayTokens.surface,
            border: Border.all(color: RelayTokens.border),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Investigation outcome',
                style: TextStyle(color: RelayTokens.muted, fontSize: 12),
              ),
              const SizedBox(height: 4),
              Text(
                _outcome(task),
                style: TextStyle(
                  color: tone,
                  fontSize: 19,
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (result?['summary'] case final String summary
                  when summary.isNotEmpty) ...[
                const SizedBox(height: 8),
                _prose(summary),
              ] else if (task['endedAt'] == null) ...[
                const SizedBox(height: 8),
                _prose('Waiting for the next stage.'),
              ],
            ],
          ),
        ),
        if (result != null &&
            (result['expectedBehavior'] != null ||
                result['actualBehavior'] != null)) ...[
          const SizedBox(height: 16),
          _behavior(result),
        ],
        if (preconditions.isNotEmpty || steps.isNotEmpty)
          _disclosure('Preconditions and checked steps', [
            if (preconditions.isNotEmpty)
              const Text(
                'Preconditions',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
            for (final condition in preconditions) _prose(condition.toString()),
            if (steps.isNotEmpty)
              const Text(
                'Checked steps',
                style: TextStyle(fontWeight: FontWeight.w600),
              ),
            for (final (index, step) in steps.indexed)
              _prose('${index + 1}. ${step['action']}'),
          ]),
        _section(
          widget.pullRequests ? 'Pull request description' : 'Reported issue',
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720),
            child: MarkdownContent(
              content: description.isEmpty
                  ? 'No description provided.'
                  : description,
              baseUrl: item['url'] as String,
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Divider(color: RelayTokens.border),
        _disclosure('Investigation details', [
          if (item['targetUrl'] case final String url when url.isNotEmpty)
            _prose('Environment · $url'),
          if (item['headSha'] case final String head when head.isNotEmpty)
            _prose('Captured head · $head'),
          if (task['createdAt'] case final String created)
            _prose('Created · ${_dateLabel(created)}'),
          if (task['endedAt'] case final String ended)
            _prose('Ended · ${_dateLabel(ended)}'),
        ]),
      ],
    );
  }

  Future<void> _openGithub(String url) async {
    if (!await launchUrl(
          Uri.parse(url),
          mode: LaunchMode.externalApplication,
        ) &&
        mounted) {
      setState(() => _error = 'Could not open GitHub.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = _issue;
    final task = item?['task'] as Map<String, dynamic>?;
    return Scaffold(
      backgroundColor: RelayTokens.content,
      appBar: AppBar(
        toolbarHeight: 48,
        title: Text(
          item == null ? _resource : '$_resource / #${item['number']}',
          style: const TextStyle(fontSize: 13, color: RelayTokens.muted),
        ),
        backgroundColor: RelayTokens.content,
      ),
      body: SafeArea(
        top: false,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final wide = constraints.maxWidth >= 700;
            return SingleChildScrollView(
              controller: _scroll,
              padding: EdgeInsets.fromLTRB(wide ? 16 : 8, 4, wide ? 16 : 8, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null)
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            _error!,
                            style: const TextStyle(color: RelayTokens.error),
                          ),
                        ),
                        TextButton(
                          onPressed: _load,
                          child: const Text('Retry'),
                        ),
                      ],
                    ),
                  if (item == null && _error == null)
                    const Center(child: CircularProgressIndicator()),
                  if (item != null && task != null) ...[
                    Semantics(
                      header: true,
                      child: Text(
                        item['title'] as String,
                        style: TextStyle(
                          fontSize: wide ? 34 : 24,
                          height: 1.15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      item['repository'] as String,
                      style: const TextStyle(
                        fontSize: 13,
                        color: RelayTokens.muted,
                      ),
                    ),
                    Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      children: [
                        TextButton.icon(
                          onPressed: () => _openGithub(item['url'] as String),
                          icon: const Icon(LucideIcons.externalLink, size: 15),
                          label: const Text('View on GitHub'),
                        ),
                        if (task['endedAt'] == null)
                          OutlinedButton(
                            onPressed: _stopping ? null : _cancel,
                            child: Text(
                              _stopping ? 'Stopping…' : 'Stop investigation',
                            ),
                          ),
                      ],
                    ),
                    SegmentedButton<String>(
                      segments: [
                        for (final view in [
                          'Overview',
                          if (widget.pullRequests) 'Context',
                          'Runs',
                        ])
                          ButtonSegment(value: view, label: Text(view)),
                      ],
                      selected: {_tab},
                      showSelectedIcon: false,
                      onSelectionChanged: (selected) =>
                          setState(() => _tab = selected.single),
                      style: SegmentedButton.styleFrom(
                        textStyle: Theme.of(context).textTheme.labelSmall,
                        minimumSize: const Size(0, 44),
                        selectedBackgroundColor: RelayTokens.selected,
                        selectedForegroundColor: RelayTokens.text,
                        foregroundColor: RelayTokens.muted,
                        side: const BorderSide(color: RelayTokens.border),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(9),
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    if (_tab == 'Overview')
                      _overview(item, task)
                    else if (_tab == 'Context')
                      _contextContent(
                        item['context'] as Map<String, dynamic>?,
                        finished: task['endedAt'] != null,
                      )
                    else
                      ExecutionHistory(
                        groups: (item['runGroups'] as List)
                            .cast<Map<String, dynamic>>(),
                        verification: widget.pullRequests,
                        dateLabel: _dateLabel,
                        viewResult: _viewResult,
                        openRun: _openRun,
                      ),
                  ],
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
