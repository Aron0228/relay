import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/app_layout.dart';
import '../../widgets/app_dropdown.dart';
import '../../widgets/markdown_content.dart';
import '../assistant/assistant_source.dart';
import '../workspace/workspace_api.dart';
import 'metric_card.dart';
import 'daily_chart.dart';
import 'insight_approval_dialog.dart';

class DashboardPage extends StatefulWidget {
  const DashboardPage({
    super.key,
    required this.sessions,
    required this.admin,
    this.api,
  });
  final SessionService sessions;
  final bool admin;
  final WorkspaceApi? api;
  @override
  State<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends State<DashboardPage> {
  late final _api = widget.api ?? WorkspaceApi(widget.sessions);
  late final _base = '/workspaces/${widget.sessions.workspaceId}';
  List<Map<String, dynamic>> _environments = [], _insights = [];
  Map<String, dynamic>? _snapshot;
  String? _environmentId, _error;
  int _days = 1, _version = 0;
  bool _loading = true, _generating = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    try {
      _environments = await _api.list('$_base/environments');
      await _load();
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = error.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _load() async {
    _timer?.cancel();
    final version = ++_version;
    if (mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final query =
          'days=$_days${_environmentId == null ? '' : '&environmentId=$_environmentId'}';
      final values = await Future.wait([
        _api.request('GET', '$_base/dashboard?$query'),
        _api.list(
          '$_base/dashboard/insights${_environmentId == null ? '' : '?environmentId=$_environmentId'}',
        ),
      ]);
      if (!mounted || version != _version) return;
      setState(() {
        _snapshot = values[0] as Map<String, dynamic>;
        _insights = (values[1] as List).cast<Map<String, dynamic>>();
      });
      if (_insights.any(
        (item) =>
            item['status'] == 'pending' ||
            ['pending', 'sending'].contains(item['publicationStatus']) ||
            (item['publicationStatus'] == 'failed' &&
                (item['publicationAttempts'] as int? ?? 5) < 5),
      )) {
        _timer = Timer(const Duration(seconds: 5), _load);
      }
    } catch (error) {
      if (mounted && version == _version) {
        setState(() => _error = error.toString());
      }
    } finally {
      if (mounted && version == _version) setState(() => _loading = false);
    }
  }

  String _requestId() {
    final random = Random.secure();
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final hex = bytes
        .map((value) => value.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  Future<void> _generate() async {
    if (_generating || _environmentId == null) return;
    setState(() {
      _generating = true;
      _error = null;
    });
    try {
      await _api.request('POST', '$_base/dashboard/insights', {
        'environmentId': _environmentId,
        'days': _days,
        'requestId': _requestId(),
      });
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _generating = false);
    }
  }

  Future<void> _review(Map<String, dynamic> insight) async {
    final draft = await showDialog<({String title, String description})>(
      context: context,
      builder: (_) => InsightApprovalDialog(insight: insight),
    );

    if (draft == null || !mounted) return;

    try {
      await _api.request(
        'POST',
        '$_base/dashboard/insights/${insight['id']}/approve',
        {
          'approve': true,
          'title': draft.title,
          'description': draft.description,
        },
      );
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  num _value(Map<String, dynamic> data, String field) =>
      data[field] as num? ?? 0;
  String _rate(
    Map<String, dynamic> data,
    String numerator,
    String denominator,
  ) {
    final count = _value(data, denominator);
    return '${(count == 0 ? 0 : _value(data, numerator) / count * 100).toStringAsFixed(1)}%';
  }

  String _conclusive(Map<String, dynamic> data) {
    final count = _value(data, 'conclusive') + _value(data, 'inconclusive');
    return '${(count == 0 ? 0 : _value(data, 'conclusive') / count * 100).toStringAsFixed(1)}%';
  }

  String _duration(Map<String, dynamic> data) {
    final count = _value(data, 'timedRuns');
    return '${(count == 0 ? 0 : _value(data, 'durationSeconds') / count).toStringAsFixed(1)} s';
  }

  @override
  void dispose() {
    _timer?.cancel();
    if (widget.api == null) _api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final data = _snapshot;
    return AppStack(
      children: [
        AppSectionHeading(
          title: 'Testing dashboard',
          description:
              'Performance and result indicators from complete UTC days.',
          actions: TextButton(
            onPressed: _loading ? null : _load,
            child: const Text('Refresh'),
          ),
        ),
        AppDropdown<String>(
          initialValue: _environmentId ?? '',
          decoration: const InputDecoration(labelText: 'Environment'),
          items: [
            const DropdownMenuItem(value: '', child: Text('All environments')),
            for (final environment in _environments)
              DropdownMenuItem(
                value: environment['id'] as String,
                child: Text(environment['name'] as String),
              ),
          ],
          onChanged: (value) {
            setState(() => _environmentId = value == '' ? null : value);
            _load();
          },
        ),
        AppDropdown<int>(
          initialValue: _days,
          decoration: const InputDecoration(labelText: 'Period'),
          items: [
            for (final days in [1, 7, 30, 90])
              DropdownMenuItem(
                value: days,
                child: Text(
                  days == 1 ? 'Last complete day' : 'Last $days complete days',
                ),
              ),
          ],
          onChanged: (value) {
            setState(() => _days = value!);
            _load();
          },
        ),
        if (_error != null)
          Text(_error!, style: const TextStyle(color: Color(0xffe9968a))),
        if (_loading) const LinearProgressIndicator(),
        if (data != null) ...[
          Text(
            'Updated ${data['generatedAt']} · UTC · Today excluded${data['stale'] == true ? ' · Update delayed' : ''}',
            style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
          ),
          LayoutBuilder(
            builder: (context, constraints) {
              final totals = data['totals'] as Map<String, dynamic>,
                  previous = data['previous'] as Map<String, dynamic>;
              final cards = [
                (
                  'Runs',
                  '${totals['runs']}',
                  '${previous['runs']}',
                  'Counts execution runs, not independent investigations.',
                ),
                (
                  'Technical failure rate',
                  _rate(totals, 'failed', 'runs'),
                  _rate(previous, 'failed', 'runs'),
                  'Execution failures, not product defects.',
                ),
                (
                  'Conclusive results',
                  _conclusive(totals),
                  _conclusive(previous),
                  'Among available results; not measured accuracy.',
                ),
                (
                  'Average duration',
                  _duration(totals),
                  _duration(previous),
                  'Started, finished runs only.',
                ),
                (
                  'Reported tokens',
                  '${_value(totals, 'inputTokens') + _value(totals, 'outputTokens')}',
                  '${_value(previous, 'inputTokens') + _value(previous, 'outputTokens')}',
                  'Persisted provider-reported usage.',
                ),
                (
                  'Failed tool calls',
                  '${totals['failedToolCalls']}',
                  '${previous['failedToolCalls']}',
                  'Tool errors do not establish product bugs.',
                ),
              ];
              final columns = constraints.maxWidth > 1000
                  ? 3
                  : constraints.maxWidth > 550
                  ? 2
                  : 1;
              return Wrap(
                spacing: 16,
                runSpacing: 16,
                children: [
                  for (final card in cards)
                    SizedBox(
                      width:
                          (constraints.maxWidth - (columns - 1) * 16) / columns,
                      child: DashboardMetricCard(
                        label: card.$1,
                        value: card.$2,
                        previous: card.$3,
                        description: card.$4,
                      ),
                    ),
                ],
              );
            },
          ),
          if (data['totals']['runs'] == 0)
            const Text(
              "No runs in this period. Today's runs appear after the next daily refresh.",
            ),
          DashboardDailyChart(
            days: (data['days'] as List).cast<Map<String, dynamic>>(),
          ),
          ExpansionTile(
            title: const Text('How these values are calculated'),
            children: [
              Text(data['note'] as String),
              Text(
                "Product findings: ${data['totals']['findings']} · Inconclusive: ${data['totals']['inconclusive']} · Without result: ${data['totals']['withoutResult']} · Requests without usage: ${data['totals']['unreportedRequests']} · Runs without usage: ${data['totals']['runsWithoutUsage'] ?? 0}",
              ),
            ],
          ),
        ],
        AppSectionHeading(
          title: 'AI insights',
          description:
              'Possible causes remain hypotheses. Select an environment to analyze its dashboard.',
          actions: FilledButton(
            onPressed:
                _generating ||
                    _loading ||
                    _environmentId == null ||
                    (data?['totals']['runs'] ?? 0) == 0
                ? null
                : _generate,
            child: Text(_generating ? 'Analyzing…' : 'Generate insight'),
          ),
        ),
        for (final insight in _insights) _insight(insight),
        if (_insights.isEmpty)
          const Text(
            'No insights yet.',
            style: TextStyle(color: RelayTokens.muted),
          ),
      ],
    );
  }

  Widget _insight(Map<String, dynamic> insight) {
    final answer = insight['answer'] as Map<String, dynamic>?;
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: AppStack(
        children: [
          AppSectionHeading(
            title: insight['status'] == 'pending'
                ? 'Analyzing dashboard…'
                : 'Dashboard insight',
            description: insight['createdAt'] as String,
          ),
          if (insight['error'] != null) Text(insight['error'] as String),
          if (answer != null) ...[
            Text(
              answer['certainty'] == 'tentative'
                  ? 'Possible explanation'
                  : answer['certainty'] == 'insufficient'
                  ? 'Insufficient evidence'
                  : 'Supported by cited observations',
              style: const TextStyle(color: RelayTokens.primary, fontSize: 12),
            ),
            MarkdownContent(
              content: answer['answer'] as String,
              baseUrl: widget.sessions.apiBaseUrl,
              allowImages: false,
            ),
            for (final uncertainty in answer['uncertainties'] as List)
              Text(
                '• $uncertainty',
                style: const TextStyle(color: RelayTokens.muted),
              ),
            ExpansionTile(
              title: const Text('Sources and saved dashboard'),
              children: [
                for (final source in answer['sources'] as List)
                  AssistantSourceCard(
                    source: source as Map<String, dynamic>,
                    sessions: widget.sessions,
                  ),
                Text(
                  "${insight['snapshot']['since']} – ${insight['snapshot']['until']} (exclusive, UTC). Snapshot: ${insight['snapshot']['generatedAt']}",
                ),
              ],
            ),
            if (insight['publicationError'] != null)
              Text(insight['publicationError'] as String),
            if (['pending', 'sending'].contains(insight['publicationStatus']))
              const Text('GitHub publication queued…'),
            if (insight['githubUrl'] != null)
              FilledButton(
                onPressed: () => launchUrl(
                  Uri.parse(insight['githubUrl'] as String),
                  mode: LaunchMode.externalApplication,
                ),
                child: const Text('View GitHub issue'),
              )
            else if (widget.admin &&
                insight['publishable'] == true &&
                ['unapproved', 'failed'].contains(insight['publicationStatus']))
              OutlinedButton(
                onPressed: () => _review(insight),
                child: Text(
                  insight['publicationStatus'] == 'failed'
                      ? 'Review publication retry'
                      : 'Review GitHub issue',
                ),
              )
            else if (insight['publishable'] != true)
              const Text(
                'Issue publication requires evidence from at least two independent investigations.',
                style: TextStyle(fontSize: 12, color: RelayTokens.muted),
              ),
          ],
        ],
      ),
    );
  }
}
