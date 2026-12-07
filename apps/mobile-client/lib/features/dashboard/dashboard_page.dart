import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/app_layout.dart';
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
    this.showRefresh = true,
  });
  final SessionService sessions;
  final bool admin, showRefresh;
  final WorkspaceApi? api;
  @override
  DashboardPageState createState() => DashboardPageState();
}

class DashboardPageState extends State<DashboardPage> {
  late final _api = widget.api ?? WorkspaceApi(widget.sessions);
  late final _base = '/workspaces/${widget.sessions.workspaceId}';
  List<Map<String, dynamic>> _environments = [], _insights = [];
  Map<String, dynamic>? _snapshot;
  String? _environmentId, _error, _insightError;
  int _days = 1, _version = 0;
  bool _loading = true, _generating = false, _environmentsLoaded = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final environments = await _api.list('$_base/environments');
      if (!mounted) return;
      _environments = environments;
      _environmentsLoaded = true;
      await _load();
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = _message(error);
          _loading = false;
        });
      }
    }
  }

  Future<void> refresh() async {
    if (_loading) return;
    if (_environmentsLoaded) {
      await _load();
    } else {
      await _initialize();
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
        setState(() => _error = _message(error));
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
    final environment = _environmentId;
    final days = _days;
    setState(() {
      _generating = true;
      _insightError = null;
    });
    try {
      await _api.request('POST', '$_base/dashboard/insights', {
        'environmentId': environment,
        'days': days,
        'requestId': _requestId(),
      });
      if (mounted) await _load();
    } catch (error) {
      if (mounted && _environmentId == environment && _days == days) {
        setState(() => _insightError = _message(error));
      }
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
      if (mounted) setState(() => _error = _message(error));
    }
  }

  String _message(Object error) =>
      error.toString().replaceFirst('Exception: ', '');

  num _value(Map<String, dynamic> data, String field) =>
      data[field] as num? ?? 0;

  String? _rate(num numerator, num denominator) => denominator > 0
      ? '${(numerator / denominator * 100).toStringAsFixed(1)}%'
      : null;

  String? _conclusive(Map<String, dynamic> data) => _rate(
    _value(data, 'conclusive'),
    _value(data, 'conclusive') + _value(data, 'inconclusive'),
  );

  String? _duration(Map<String, dynamic> data) {
    final count = _value(data, 'timedRuns');
    return count > 0
        ? '${(_value(data, 'durationSeconds') / count).toStringAsFixed(1)} s'
        : null;
  }

  String _count(num value) =>
      MaterialLocalizations.of(context).formatDecimal(value.toInt());

  String? _tokens(Map<String, dynamic> data) {
    final tokens = _value(data, 'inputTokens') + _value(data, 'outputTokens');
    final incomplete =
        _value(data, 'runsWithoutUsage') > 0 ||
        _value(data, 'unreportedRequests') > 0;
    return _value(data, 'runs') > 0 && (tokens > 0 || !incomplete)
        ? _count(tokens)
        : null;
  }

  String? _toolFailures(Map<String, dynamic> data) =>
      _value(data, 'runs') > _value(data, 'withoutResult')
      ? _count(_value(data, 'failedToolCalls'))
      : null;

  String _date(DateTime date) =>
      MaterialLocalizations.of(context).formatShortMonthDay(date);

  String? _timestamp(Object? value) {
    final date = value is String ? DateTime.tryParse(value)?.toUtc() : null;
    if (date == null) return null;
    final time = MaterialLocalizations.of(context).formatTimeOfDay(
      TimeOfDay.fromDateTime(date),
      alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
    );
    return '${_date(date)}, $time UTC';
  }

  String _periodLabel(int days) =>
      days == 1 ? 'Last complete day' : 'Last $days complete days';

  Future<T?> _selectFilter<T>(
    String title,
    T selected,
    List<({T value, String label})> options,
  ) => showModalBottomSheet<T>(
    context: context,
    useSafeArea: true,
    showDragHandle: true,
    builder: (context) => SafeArea(
      top: false,
      child: ListView(
        shrinkWrap: true,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Text(title, style: Theme.of(context).textTheme.titleMedium),
          ),
          for (final option in options)
            ListTile(
              title: Text(option.label),
              selected: selected == option.value,
              trailing: selected == option.value
                  ? const Icon(LucideIcons.check, size: 18)
                  : null,
              onTap: () => Navigator.pop(context, option.value),
            ),
        ],
      ),
    ),
  );

  Future<void> _selectEnvironment() async {
    final value =
        await _selectFilter<String>('Environment', _environmentId ?? '', [
          (value: '', label: 'All environments'),
          for (final item in _environments)
            (value: item['id'] as String, label: item['name'] as String),
        ]);
    if (!mounted || value == null || value == (_environmentId ?? '')) return;
    setState(() {
      _environmentId = value.isEmpty ? null : value;
      _snapshot = null;
      _insights = [];
      _insightError = null;
    });
    await _load();
  }

  Future<void> _selectPeriod() async {
    final value = await _selectFilter<int>('Period', _days, [
      for (final days in [1, 7, 30, 90])
        (value: days, label: _periodLabel(days)),
    ]);
    if (!mounted || value == null || value == _days) return;
    setState(() {
      _days = value;
      _snapshot = null;
      _insightError = null;
    });
    await _load();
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
    final updated = _timestamp(data?['generatedAt']);
    final totals = updated == null
        ? null
        : data?['totals'] as Map<String, dynamic>?;
    final previous = updated == null
        ? null
        : data?['previous'] as Map<String, dynamic>?;
    final since = DateTime.tryParse("${data?['since']}T00:00:00Z");
    final until = DateTime.tryParse("${data?['until']}T00:00:00Z");
    final end = until?.subtract(const Duration(days: 1));
    final range = since == null || end == null
        ? 'Complete UTC days'
        : since == end
        ? '${_date(since)} · UTC'
        : '${_date(since)} – ${_date(end)} · UTC';
    final pending = _insights.any((item) => item['status'] == 'pending');
    final environment =
        _environments
                .where((item) => item['id'] == _environmentId)
                .firstOrNull?['name']
            as String? ??
        'All environments';
    return AppStack(
      gap: 18,
      children: [
        AppStack(
          gap: 6,
          children: [
            Row(
              children: [
                Expanded(
                  child: _ResponsivePair(
                    children: [
                      _filter(
                        'Environment',
                        environment,
                        _environmentsLoaded ? _selectEnvironment : null,
                      ),
                      _filter(
                        'Period',
                        _days == 1 ? 'Last full day' : 'Last $_days days',
                        _environmentsLoaded ? _selectPeriod : null,
                      ),
                    ],
                  ),
                ),
                if (widget.showRefresh)
                  IconButton(
                    tooltip: 'Refresh dashboard',
                    onPressed: _loading ? null : refresh,
                    icon: const Icon(LucideIcons.refreshCw, size: 18),
                  ),
              ],
            ),
            Text(
              '$range · Today excluded',
              style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
          ],
        ),
        if (_error != null)
          Semantics(
            liveRegion: true,
            child: AppActions(
              children: [
                Text(_error!, style: const TextStyle(color: RelayTokens.error)),
                TextButton(
                  onPressed: _loading ? null : refresh,
                  child: const Text('Retry'),
                ),
              ],
            ),
          ),
        if (_loading)
          const LinearProgressIndicator(
            semanticsLabel: 'Loading testing activity',
          ),
        if (data != null && updated == null)
          const Text('Dashboard data is unavailable.'),
        if (totals != null && previous != null) ...[
          _ResponsivePair(
            children: [
              DashboardMetricCard(
                label: 'Runs',
                value: _count(_value(totals, 'runs')),
                previous: _count(_value(previous, 'runs')),
              ),
              DashboardMetricCard(
                label: 'Technical failure rate',
                value: _rate(_value(totals, 'failed'), _value(totals, 'runs')),
                previous: _rate(
                  _value(previous, 'failed'),
                  _value(previous, 'runs'),
                ),
              ),
              DashboardMetricCard(
                label: 'Conclusive results',
                value: _conclusive(totals),
                previous: _conclusive(previous),
              ),
              DashboardMetricCard(
                label: 'Average duration',
                value: _duration(totals),
                previous: _duration(previous),
              ),
            ],
          ),
          DashboardDailyChart(
            days: (data!['days'] as List).cast<Map<String, dynamic>>(),
            empty: _value(totals, 'runs') == 0,
            onChangePeriod: _selectPeriod,
          ),
          AppStack(
            gap: 10,
            children: [
              const Divider(height: 1, color: RelayTokens.border),
              _sectionTitle('Execution diagnostics'),
              _ResponsivePair(
                children: [
                  DashboardMetricCard(
                    label: 'Reported tokens',
                    value: _tokens(totals),
                    previous: _tokens(previous),
                    diagnostic: true,
                  ),
                  DashboardMetricCard(
                    label: 'Failed tool calls',
                    value: _toolFailures(totals),
                    previous: _toolFailures(previous),
                    diagnostic: true,
                  ),
                ],
              ),
            ],
          ),
        ],
        _insightSection(totals, pending),
        if (totals != null) ...[
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            dense: true,
            title: const Text('How these values are calculated'),
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(data!['note'] as String),
              const SizedBox(height: 8),
              const Text(
                'One investigation may include multiple runs. Comparisons use the preceding equal UTC period.\n\n'
                'The technical failure rate divides execution failures by all runs. Confirmed product defects are tracked separately.\n\n'
                'Conclusive results are verdicts among recorded results. The accuracy of those verdicts is unmeasured.\n\n'
                'Average duration includes started, finished runs with recorded timestamps, including technical failures and cancellations.\n\n'
                'Reported tokens total the input and output usage reported by providers. A zero total is unavailable when some usage is missing.\n\n'
                'Failed tool calls count recorded tool errors. Runs without results may be absent from the count. Product bugs require separate evidence.',
              ),
              const SizedBox(height: 8),
              Text(
                "Product findings: ${totals['findings']} · Inconclusive: ${totals['inconclusive']} · Without result: ${totals['withoutResult']} · Requests without usage: ${totals['unreportedRequests']} · Runs without usage: ${totals['runsWithoutUsage'] ?? 0}",
              ),
            ],
          ),
          Text(
            "Updated $updated${data['stale'] == true ? ' · Update delayed' : ''}",
            style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
          ),
        ],
      ],
    );
  }

  Widget _filter(String label, String selected, VoidCallback? onPressed) =>
      Tooltip(
        message: selected,
        excludeFromSemantics: true,
        child: Semantics(
          label: label,
          child: OutlinedButton(
            onPressed: onPressed,
            style: OutlinedButton.styleFrom(
              backgroundColor: RelayTokens.surface,
              foregroundColor: RelayTokens.text,
              minimumSize: const Size(0, 48),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              side: const BorderSide(color: RelayTokens.border),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    selected,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const SizedBox(width: 4),
                const Icon(LucideIcons.chevronDown, size: 16),
              ],
            ),
          ),
        ),
      );

  Widget _sectionTitle(String title) => Semantics(
    header: true,
    child: Text(title, style: Theme.of(context).textTheme.titleMedium),
  );

  Widget _insightSection(Map<String, dynamic>? totals, bool pending) =>
      Material(
        color: RelayTokens.content,
        shape: RoundedRectangleBorder(
          side: const BorderSide(color: RelayTokens.border),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: AppStack(
            gap: 8,
            children: [
              Row(
                children: [
                  const Icon(
                    LucideIcons.sparkle,
                    color: RelayTokens.primary,
                    size: 18,
                  ),
                  const SizedBox(width: 8),
                  Expanded(child: _sectionTitle('AI insights')),
                ],
              ),
              if (_generating || pending)
                Semantics(
                  liveRegion: true,
                  child: const Text('Analyzing testing activity…'),
                ),
              if (_environmentId == null && _environments.isNotEmpty)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: OutlinedButton(
                    onPressed: _selectEnvironment,
                    style: OutlinedButton.styleFrom(
                      side: const BorderSide(color: RelayTokens.border),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    child: const Text('Select an environment'),
                  ),
                )
              else if (!_loading &&
                  _environmentsLoaded &&
                  _environmentId == null)
                const Text('Insights require a configured environment.')
              else if (!_loading && totals == null && _insights.isEmpty)
                const Text('Dashboard data is unavailable.')
              else if (!_loading &&
                  totals != null &&
                  _value(totals, 'runs') == 0 &&
                  _insights.isEmpty)
                const Text('Insights need runs in the selected period.')
              else if (totals != null &&
                  _value(totals, 'runs') > 0 &&
                  !_generating &&
                  !pending)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: FilledButton(
                    onPressed: _loading ? null : _generate,
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, 48),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 8,
                      ),
                      textStyle: Theme.of(context).textTheme.labelLarge,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    child: const Text('Generate insight'),
                  ),
                ),
              if (_insightError != null)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    _insightError!,
                    style: const TextStyle(color: RelayTokens.error),
                  ),
                ),
              for (final insight in _insights)
                if (insight['status'] != 'pending') _insight(insight),
            ],
          ),
        ),
      );

  Widget _insight(Map<String, dynamic> insight) {
    final answer = insight['answer'] as Map<String, dynamic>?;
    return Container(
      padding: const EdgeInsets.only(top: 12),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: RelayTokens.border)),
      ),
      child: AppStack(
        children: [
          AppSectionHeading(
            title: insight['status'] == 'pending'
                ? 'Analyzing dashboard…'
                : 'Dashboard insight',
            description: _timestamp(insight['createdAt']),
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
                  "${insight['snapshot']['since']} – ${insight['snapshot']['until']} (exclusive, UTC)",
                ),
                if (_timestamp(insight['snapshot']['generatedAt'])
                    case final generated?)
                  Text('Updated $generated'),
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

class _ResponsivePair extends StatelessWidget {
  const _ResponsivePair({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      const gap = 8.0;
      final minimum = MediaQuery.textScalerOf(context).scale(135);
      if (constraints.maxWidth < minimum * 2 + gap) {
        return AppStack(gap: gap, children: children);
      }
      return AppStack(
        gap: gap,
        children: [
          for (var index = 0; index < children.length; index += 2)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(child: children[index]),
                  const SizedBox(width: gap),
                  Expanded(child: children[index + 1]),
                ],
              ),
            ),
        ],
      );
    },
  );
}
