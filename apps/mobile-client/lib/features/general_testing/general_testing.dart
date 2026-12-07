import '../workspace/mobile_settings_layout.dart';
import '../../theme.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../../session_service.dart';
import '../workspace/workspace_api.dart';
import '../workspace/workspace_side_panel.dart';
import '../execution/run_detail.dart';
import '../execution/run_status.dart';
import '../execution/run_metrics.dart';
import 'test_schedule_form.dart';
import 'issue_candidate_card.dart';

class GeneralTesting extends StatefulWidget {
  const GeneralTesting({
    super.key,
    this.mobile = false,
    required this.sessions,
    required this.workspaceId,
    required this.admin,
  });
  final SessionService sessions;
  final String workspaceId;
  final bool admin, mobile;
  @override
  State<GeneralTesting> createState() => _GeneralTestingState();
}

class _GeneralTestingState extends State<GeneralTesting> {
  late final _api = WorkspaceApi(widget.sessions);
  List<Map<String, dynamic>> _schedules = [], _tasks = [], _environments = [];
  Map<String, dynamic>? _detail;
  String? _error;
  Timer? _timer;
  bool _busy = false;
  bool _initialLoading = true;
  String get _path => '/workspaces/${widget.workspaceId}';
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _api.close();
    super.dispose();
  }

  Future<void> _load() async {
    _timer?.cancel();
    try {
      final schedules = await _api.list('$_path/test-schedules');
      final tasks = await _api.list('$_path/general-tests');
      final environments = await _api.list('$_path/environments');
      final detail = _detail == null
          ? null
          : await _api.request(
                  'GET',
                  '$_path/general-tests/${_detail!['task']['id']}',
                )
                as Map<String, dynamic>;
      if (mounted) {
        setState(() {
          _schedules = schedules;
          _tasks = tasks;
          _environments = environments;
          _detail = detail;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) {
        if (_initialLoading) setState(() => _initialLoading = false);
        _timer = Timer(const Duration(seconds: 4), _load);
      }
    }
  }

  Future<void> _edit([Map<String, dynamic>? schedule]) async {
    await showWorkspaceSidePanel(
      context: context,
      title: schedule == null ? 'New test schedule' : 'Edit test schedule',
      builder: (panelContext) => TestScheduleForm(
        api: _api,
        workspaceId: widget.workspaceId,
        environments: _environments,
        schedule: schedule,
        onSaved: () => Navigator.of(panelContext).pop(),
      ),
    );
    if (mounted) await _load();
  }

  Future<void> _open(String id) async {
    try {
      final detail =
          await _api.request('GET', '$_path/general-tests/$id')
              as Map<String, dynamic>;
      if (mounted) setState(() => _detail = detail);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  Future<void> _action(String method, String path) async {
    setState(() => _busy = true);
    try {
      await _api.request(method, path, method == 'POST' ? {} : null);
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _run(Map<String, dynamic> run) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => RunDetailPage(
          sessions: widget.sessions,
          id: run['id'] as String,
          liveView: run['status'] == 'running',
        ),
      ),
    );
  }

  Widget _entry(Widget content) => widget.mobile
      ? Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            content,
            const Divider(height: 1, color: RelayTokens.border),
          ],
        )
      : Card(child: content);

  Widget _scheduleDetail(String label, String value) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text(
        label,
        style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
      ),
      const SizedBox(height: 3),
      Text(value, style: const TextStyle(fontSize: 14)),
    ],
  );

  Color _resultColor(Object? value) => switch (value) {
    'failed' || 'not_fixed' || 'reproduced' => RelayTokens.error,
    'inconclusive' || 'cancelled' => RelayTokens.muted,
    _ => RelayTokens.primary,
  };

  @override
  Widget build(BuildContext context) {
    final detail = _detail;
    final task = detail?['task'] as Map<String, dynamic>?;
    final metrics = detail?['metrics'] as Map<String, dynamic>?;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        Row(
          children: [
            Expanded(
              child: Text(
                'Test schedules',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            if (widget.admin)
              FilledButton(
                onPressed: _busy ? null : () => _edit(),
                child: const Text('New schedule'),
              ),
          ],
        ),
        const SizedBox(height: 20),
        if (widget.mobile && (_busy || _initialLoading))
          const LinearProgressIndicator(),
        if (!_busy &&
            (!widget.mobile || (!_initialLoading && _error == null)) &&
            _schedules.isEmpty)
          const Text(
            'No schedules configured. Choose a quiet time to run general checks.',
          ),
        for (final schedule in _schedules)
          _entry(
            Padding(
              padding: widget.mobile
                  ? const EdgeInsets.symmetric(vertical: 10)
                  : const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    schedule['name'] as String,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 8),
                  if (widget.mobile) ...[
                    SettingsBadge(
                      schedule['enabled'] == true ? 'Enabled' : 'Paused',
                      color: schedule['enabled'] == true
                          ? RelayTokens.success
                          : RelayTokens.muted,
                    ),
                    if (formatSettingsDate(context, schedule['nextRunAt'])
                        case final String next) ...[
                      const SizedBox(height: 12),
                      _scheduleDetail('Next run (local time)', next),
                    ],
                    const SizedBox(height: 10),
                    const Divider(height: 1, color: RelayTokens.border),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 24,
                      runSpacing: 10,
                      children: [
                        _scheduleDetail(
                          'Timezone',
                          schedule['timezone'] as String,
                        ),
                        _scheduleDetail(
                          'Cron',
                          schedule['cron'] as String,
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                  ] else ...[
                    Text(
                      '${schedule['enabled'] == true ? 'Enabled' : 'Paused'} · ${schedule['cron']} · ${schedule['timezone']}',
                    ),
                    Text(
                      'Next: ${DateTime.parse(schedule['nextRunAt'] as String).toLocal()}',
                    ),
                  ],
                  if (schedule['lastError'] != null)
                    Text(schedule['lastError'] as String),
                  if (widget.admin)
                    Wrap(
                      spacing: 12,
                      children: [
                        TextButton(
                          onPressed: () => _edit(schedule),
                          child: const Text('Edit'),
                        ),
                        TextButton(
                          onPressed: _busy
                              ? null
                              : () => _action(
                                  'DELETE',
                                  '$_path/test-schedules/${schedule['id']}',
                                ),
                          child: const Text('Delete'),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          ),
        const SizedBox(height: 32),
        Row(
          children: [
            Expanded(
              child: Text(
                'General tests',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            OutlinedButton(
              onPressed: _busy ? null : _load,
              child: const Text('Refresh'),
            ),
          ],
        ),
        const SizedBox(height: 16),
        if ((!widget.mobile || (!_initialLoading && _error == null)) &&
            _tasks.isEmpty)
          const Text(
            'No general tests yet. A scheduled occurrence starts them automatically.',
          ),
        for (final item in _tasks)
          _entry(
            ListTile(
              contentPadding: widget.mobile ? EdgeInsets.zero : null,
              title: Text(item['issueTitle'] as String),
              subtitle: widget.mobile
                  ? Padding(
                      padding: const EdgeInsets.only(top: 5),
                      child: Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: [
                          SettingsBadge(
                            'Execution: ${item['status']}',
                            color: _resultColor(item['status']),
                          ),
                          if (item['outcome'] case final String outcome)
                            SettingsBadge(
                              'Outcome: $outcome',
                              color: _resultColor(outcome),
                            ),
                          if (formatSettingsDate(context, item['createdAt'])
                              case final String date)
                            Text(date),
                        ],
                      ),
                    )
                  : Text(
                      '${item['generalState']?['phase']} · ${item['outcome'] ?? item['status']}',
                    ),
              onTap: () => _open(item['id'] as String),
            ),
          ),
        if (task != null && detail != null && metrics != null) ...[
          const SizedBox(height: 32),
          Text(
            task['issueTitle'] as String,
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 12),
          Text(
            task['result']?['summary'] as String? ??
                task['generalState']?['summary'] as String? ??
                'Planning test areas.',
          ),
          const SizedBox(height: 20),
          RunMetrics(
            failedToolCalls: metrics['failedToolCalls'] as num,
            totalTokens: (metrics['reportedRequests'] as num) > 0
                ? metrics['totalTokens'] as num
                : null,
            inputTokens: metrics['inputTokens'] as num,
            outputTokens: metrics['outputTokens'] as num,
            partial: (metrics['unreportedRequests'] as num) > 0,
            toolCalls: metrics['toolCalls'] as num,
            elapsedSeconds: metrics['elapsedSeconds'] as num,
          ),
          if ((metrics['unreportedRequests'] as num) > 0)
            const Text(
              'Some requests did not report token usage; totals are incomplete.',
            ),
          if (task['endedAt'] == null)
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton(
                onPressed: _busy
                    ? null
                    : () => _action(
                        'POST',
                        '$_path/general-tests/${task['id']}/cancel',
                      ),
                child: const Text('Stop test'),
              ),
            ),
          const SizedBox(height: 20),
          for (final run in detail['runs'] as List)
            Card(
              child: ListTile(
                title: Text(run['title'] as String),
                subtitle: Text(run['stage'] as String),
                trailing: RunStatusBadge(status: run['status'] as String),
                onTap: () => _run(run as Map<String, dynamic>),
              ),
            ),
          const SizedBox(height: 20),
          for (final candidate in detail['candidates'] as List)
            IssueCandidateCard(
              key: ValueKey(candidate['id']),
              candidate: candidate as Map<String, dynamic>,
              api: _api,
              sessions: widget.sessions,
              workspaceId: widget.workspaceId,
              taskId: task['id'] as String,
              admin: widget.admin,
              complete:
                  task['endedAt'] != null && task['status'] != 'cancelled',
              onChanged: _load,
            ),
          if ((detail['candidates'] as List).isEmpty)
            const Text('No issue candidates recorded.'),
        ],
      ],
    );
  }
}
