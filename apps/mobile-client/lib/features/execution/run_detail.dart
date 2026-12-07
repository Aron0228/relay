import 'dart:async';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import '../../theme.dart';
import 'execution_api.dart';
import 'activity_timeline.dart';
import 'run_media.dart';
import 'run_status.dart';
import 'run_knowledge.dart';
import 'run_metrics.dart';

class RunDetailPage extends StatefulWidget {
  const RunDetailPage({
    super.key,
    required this.sessions,
    required this.id,
    required this.liveView,
  });
  final SessionService sessions;
  final String id;
  final bool liveView;

  @override
  State<RunDetailPage> createState() => _RunDetailPageState();
}

class _RunDetailPageState extends State<RunDetailPage> {
  late final ExecutionApi _api = ExecutionApi(widget.sessions);
  final _stream = http.Client();
  final _activityScroll = ScrollController();
  final _inspectorScroll = ScrollController();
  final _areaOffsets = <_InspectionArea, double>{};
  final _eventIds = <String>{};
  int _loadVersion = 0;
  bool get _phoneInspector =>
      MediaQuery.sizeOf(context).width <= RelayTokens.mobileBreakpoint;
  bool get _phoneSession => _phoneInspector && widget.liveView;
  bool get _phoneHistory => _phoneInspector && !widget.liveView;
  bool _follow = true;
  _InspectionArea _area = _InspectionArea.replay;
  final List<RunEvent> _events = [];
  TestRun? _run;
  Map<String, dynamic>? _result;
  bool _resultLoaded = false;
  String? _error;
  Timer? _timer;
  bool _connected = false;
  bool _cancelling = false;
  // Keep the expansion flag separate from SelectableText's saved scroll offset.
  bool _detailsExpanded = false;

  @override
  void initState() {
    super.initState();
    _activityScroll.addListener(() {
      _follow =
          _activityScroll.position.maxScrollExtent - _activityScroll.offset <
          80;
    });
    _load();
    _watch();
  }

  Future<void> _load() async {
    _timer?.cancel();
    final version = ++_loadVersion;
    try {
      final run = await _api.get(widget.id);
      if (!mounted || version != _loadVersion) return;
      setState(() {
        _run = run;
        _error = null;
      });
      if (!run.active) {
        try {
          final result = await _api.result(widget.id);
          if (mounted && version == _loadVersion) {
            setState(() {
              _result = result;
              _resultLoaded = true;
            });
          }
        } catch (_) {
          if (mounted && version == _loadVersion) {
            setState(() => _error = 'Could not load the test outcome.');
          }
        }
      }
    } catch (_) {
      if (mounted && version == _loadVersion) {
        setState(() => _error = 'Could not load this run.');
      }
    } finally {
      if (mounted && version == _loadVersion && (_run?.active ?? false)) {
        _timer = Timer(const Duration(seconds: 3), _load);
      }
    }
  }

  Future<void> _watch() async {
    while (mounted) {
      try {
        await for (final event in _api.activity(
          widget.id,
          _events.isEmpty ? 0 : _events.last.sequence,
          _stream,
        )) {
          if (!mounted) return;

          setState(() {
            _connected = true;

            if (_eventIds.add(event.id)) {
              _events.add(event);
            }
          });

          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted &&
                (_run?.active ?? false) &&
                _follow &&
                _activityScroll.hasClients) {
              _activityScroll.jumpTo(_activityScroll.position.maxScrollExtent);
            }
          });

          if ([
            'run.completed',
            'run.failed',
            'run.cancelled',
          ].contains(event.type)) {
            await _load();

            return;
          }
        }

        if (_run != null && !_run!.active) return;
        if (mounted && _connected) setState(() => _connected = false);
      } catch (_) {
        if (!mounted) return;

        setState(() => _connected = false);
      }

      await Future<void>.delayed(const Duration(seconds: 2));
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _activityScroll.dispose();
    _inspectorScroll.dispose();
    _stream.close();
    _api.close();
    super.dispose();
  }

  Future<void> _cancel() async {
    if (_cancelling || _run?.active != true || _run?.stopping == true) return;
    setState(() => _cancelling = true);

    try {
      await _api.cancel(widget.id);
      await _load();
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not stop this run.');
    } finally {
      if (mounted) setState(() => _cancelling = false);
    }
  }

  Map<String, dynamic>? get _latestMetrics => _events
      .where(
        (event) =>
            (event.type == 'agent.metrics' ||
                event.type == 'agent.completed') &&
            event.payload['tokenUsage'] != null,
      )
      .lastOrNull
      ?.payload;

  Widget _metrics(TestRun run) {
    final latest = _latestMetrics;
    final usage = latest?['tokenUsage'] as Map<String, dynamic>?;
    final failed =
        latest?['failedToolCalls'] ??
        _events.where((event) => event.type == 'agent.tool_failed').length;
    final reported = (usage?['reportedRequests'] as num? ?? 0) > 0;
    final partial = reported && (usage?['unreportedRequests'] as num? ?? 0) > 0;

    final start = _timestamp(run, 'startedAt');
    final end = _timestamp(run, 'endedAt');
    final duration = start != null && end != null && !end.isBefore(start)
        ? end.difference(start).inMilliseconds / 1000
        : null;

    return DefaultTextStyle.merge(
      style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
      child: RunMetrics(
        compact: _phoneHistory,
        failedToolCalls: _phoneInspector && _events.isEmpty
            ? null
            : failed as num,
        totalTokens: reported ? usage!['totalTokens'] as num : null,
        showTokenBreakdown: false,
        partial: partial,
        elapsedSeconds: duration,
        elapsedLabel: 'Execution time',
      ),
    );
  }

  DateTime? _timestamp(TestRun run, String field) =>
      DateTime.tryParse(run.data[field]?.toString() ?? '')?.toLocal();

  String _date(DateTime value) {
    final localizations = MaterialLocalizations.of(context);
    return '${localizations.formatMediumDate(value)} · ${TimeOfDay.fromDateTime(value).format(context)}';
  }

  String _label(String text) => text
      .split('_')
      .map(
        (word) => word.isEmpty
            ? word
            : '${word[0].toUpperCase()}${word.substring(1)}',
      )
      .join(' ');

  String _resultLabel(TestRun run) =>
      run.data['taskId'] == null && run.data['stage'] == null
      ? 'Test outcome'
      : 'Stage result';

  Color _verdictColor(String? verdict) => switch (verdict) {
    'failed' || 'not_fixed' => RelayTokens.error,
    'passed' || 'fixed' => RelayTokens.success,
    'inconclusive' => RelayTokens.primaryHover,
    _ => RelayTokens.text,
  };

  List<Widget> _reportedEvidence(Map<String, dynamic>? result) {
    final steps = result?['steps'] as List? ?? const [];
    final observations = result?['observations'] as List? ?? const [];
    return [
      if (steps.isNotEmpty) ...[
        const Text('Steps', style: TextStyle(fontWeight: FontWeight.w600)),
        for (final (index, step) in steps.indexed)
          SelectableText('${index + 1}. $step'),
      ],
      if (observations.isNotEmpty) ...[
        const Text(
          'Observations',
          style: TextStyle(fontWeight: FontWeight.w600),
        ),
        for (final observation in observations)
          SelectableText('• $observation'),
      ],
    ];
  }

  Widget _historicalOutcome(TestRun run) {
    final result = _result?['result'] as Map<String, dynamic>?;
    final verdict = result?['verdict']?.toString();
    final error = run.data['error']?.toString();
    final summary = result?['summary']?.toString();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _mobileStatus(run),
        if (error != null && error.isNotEmpty)
          _RunNarrative(
            heading: 'Execution error',
            text: error,
            color: RelayTokens.error,
          ),
        if (summary != null && summary.isNotEmpty)
          _RunNarrative(heading: 'Result summary', text: summary),
        if (!run.active &&
            _resultLoaded &&
            verdict == null &&
            error?.isNotEmpty != true &&
            summary?.isNotEmpty != true)
          const Text(
            'No test result was reported.',
            style: TextStyle(color: RelayTokens.muted),
          ),
      ],
    );
  }

  Widget _outcome(TestRun run) {
    final result = _result?['result'] as Map<String, dynamic>?;
    final verdict = result?['verdict']?.toString();
    final tone = _verdictColor(verdict);
    final reported = _reportedEvidence(result);
    final error = run.data['error']?.toString();
    final summary = result?['summary']?.toString();

    return DecoratedBox(
      decoration: BoxDecoration(
        color: RelayTokens.surface,
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 18,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                _OutcomeField(
                  label: 'Execution status',
                  value: RunStatusBadge(status: run.status),
                ),
                if (!widget.liveView)
                  _OutcomeField(
                    label: run.data['taskId'] == null
                        ? 'Verdict'
                        : 'Stage result',
                    value: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Text(
                        verdict == null
                            ? (run.active ? 'Pending' : 'Unavailable')
                            : _label(verdict),
                        style: TextStyle(
                          color: tone,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                if (run.active)
                  OutlinedButton(
                    onPressed: _cancelling || run.stopping ? null : _cancel,
                    child: Text(run.stopping ? 'Stopping…' : 'Stop run'),
                  ),
              ],
            ),
            if (!widget.liveView && !run.active) ...[
              const SizedBox(height: 10),
              SelectableText(
                summary ?? error ?? 'No AI verdict was produced for this run.',
              ),
              if (summary != null && error != null)
                SelectableText(
                  error,
                  style: const TextStyle(color: RelayTokens.error),
                ),
              if (reported.isNotEmpty)
                _InspectorDisclosure(
                  title: 'Reported steps and observations',
                  children: reported,
                ),
            ],
            if (widget.liveView && !run.active)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => Navigator.of(context).pushReplacement(
                    MaterialPageRoute<void>(
                      settings: RouteSettings(name: '/runs/${widget.id}'),
                      builder: (_) => RunDetailPage(
                        sessions: widget.sessions,
                        id: widget.id,
                        liveView: false,
                      ),
                    ),
                  ),
                  child: const Text('View the completed run'),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _evidence(TestRun run, bool wide, _InspectionArea area) {
    final replay = _EvidencePanel(
      title: run.active ? 'Browser session' : 'Session recording',
      child: RunMedia(
        api: _api,
        run: run,
        visible: wide || area == _InspectionArea.replay,
        embedded: true,
        compactEmpty: _phoneHistory,
      ),
    );
    final timeline = ActivityTimeline(events: _events, active: run.active);
    final activity = _EvidencePanel(
      title: 'Agent activity',
      status: run.status == 'queued'
          ? 'Waiting for an agent'
          : run.active
          ? (_connected ? 'Live' : 'Connecting…')
          : 'Saved activity',
      child: wide
          ? ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 560),
              child: SingleChildScrollView(
                controller: _activityScroll,
                child: timeline,
              ),
            )
          : timeline,
    );
    final evidenceContext = _EvidencePanel(
      title: 'Execution context',
      framed: !_phoneHistory,
      child:
          run.data['workspaceId'] != null && run.data['environmentId'] != null
          ? RunKnowledge(
              sessions: widget.sessions,
              runId: run.id,
              workspaceId: run.data['workspaceId'] as String,
              flat: _phoneInspector,
              visible: wide || area == _InspectionArea.context,
            )
          : const Padding(
              padding: EdgeInsets.all(12),
              child: Text(
                'Workspace context is unavailable for this run.',
                style: TextStyle(color: RelayTokens.muted),
              ),
            ),
    );

    return wide
        ? Column(
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(flex: 3, child: replay),
                  const SizedBox(width: 14),
                  Expanded(flex: 2, child: activity),
                ],
              ),
              const SizedBox(height: 14),
              evidenceContext,
            ],
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Offstage(offstage: area != _InspectionArea.replay, child: replay),
              Offstage(
                offstage: area != _InspectionArea.activity,
                child: activity,
              ),
              Offstage(
                offstage: area != _InspectionArea.context,
                child: evidenceContext,
              ),
            ],
          );
  }

  void _selectArea(_InspectionArea area) {
    if (area == _area) return;
    if (_phoneInspector && _inspectorScroll.hasClients) {
      _areaOffsets[_area] = _inspectorScroll.offset;
    }
    setState(() => _area = area);
    if (_phoneInspector) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || !_inspectorScroll.hasClients || area != _area) return;
        _inspectorScroll.jumpTo(
          (_areaOffsets[area] ?? 0)
              .clamp(0, _inspectorScroll.position.maxScrollExtent)
              .toDouble(),
        );
      });
    }
  }

  Widget _mobileStatus(TestRun run) {
    final verdict = _result?['result']?['verdict'] as String?;
    return Wrap(
      spacing: 10,
      runSpacing: 4,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        RunStatusBadge(status: run.status),
        if (verdict != null && !run.active)
          Text(
            '${_phoneHistory ? _resultLabel(run) : 'Outcome'}: ${_label(verdict)}',
            style: TextStyle(
              color: _verdictColor(verdict),
              fontWeight: FontWeight.w600,
            ),
          ),
        if (run.active)
          TextButton(
            onPressed: run.stopping || _cancelling ? null : _cancel,
            style: TextButton.styleFrom(
              foregroundColor: RelayTokens.error,
              minimumSize: const Size(0, 44),
            ),
            child: Text(run.stopping || _cancelling ? 'Stopping…' : 'Stop run'),
          ),
      ],
    );
  }

  Widget _completedLink() => Align(
    alignment: AlignmentDirectional.centerStart,
    child: TextButton(
      onPressed: () => Navigator.of(context).pushReplacement(
        MaterialPageRoute<void>(
          settings: RouteSettings(name: '/runs/${widget.id}'),
          builder: (_) => RunDetailPage(
            sessions: widget.sessions,
            id: widget.id,
            liveView: false,
          ),
        ),
      ),
      child: const Text('View the completed run'),
    ),
  );

  Widget _metadataRow(String label, String value, {bool copyable = false}) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              label,
              style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
            ),
            const SizedBox(height: 3),
            if (copyable) SelectableText(value) else Text(value),
          ],
        ),
      );

  Widget _technicalDetails(
    TestRun run,
    String goal,
    String? target,
    Map<String, dynamic>? usage,
  ) => _InspectorDisclosure(
    title: 'Execution details',
    initiallyExpanded: _detailsExpanded,
    onExpansionChanged: (expanded) => _detailsExpanded = expanded,
    children: [
      if (_phoneHistory) ...[
        _metadataGroup('Identification'),
        _metadataRow('Run ID', run.id, copyable: true),
        _metadataGroup('Configuration'),
      ],
      if (_phoneInspector) _metadataRow('Test goal', goal, copyable: true),
      if (_phoneHistory) ...[
        if (target != null) _metadataRow('Target URL', target, copyable: true),
        if (run.data['stage'] case final String stage)
          _metadataRow('Stage', _label(stage)),
        if (run.data['attempt'] case final num attempt)
          _metadataRow('Attempt', '$attempt'),
        if (!run.active &&
            _resultLoaded &&
            _result?['result']?['verdict'] == null)
          _metadataRow(_resultLabel(run), 'Not reported'),
        _metadataGroup('Token usage'),
      ],
      if ((usage?['reportedRequests'] as num? ?? 0) > 0) ...[
        if (_phoneHistory)
          _metadataRow(
            'Total tokens',
            '${MaterialLocalizations.of(context).formatDecimal((usage!['totalTokens'] as num).toInt())}'
                '${(usage['unreportedRequests'] as num? ?? 0) > 0 ? ' (partial)' : ''}',
          ),
        _metadataRow(
          'Input tokens',
          MaterialLocalizations.of(
            context,
          ).formatDecimal((usage!['inputTokens'] as num? ?? 0).toInt()),
        ),
        _metadataRow(
          'Output tokens',
          MaterialLocalizations.of(
            context,
          ).formatDecimal((usage['outputTokens'] as num? ?? 0).toInt()),
        ),
      ],
      if (!_phoneHistory) ...[
        _metadataRow('Run ID', run.id, copyable: true),
        if (target != null) _metadataRow('Target URL', target, copyable: true),
        if (run.data['stage'] case final String stage)
          _metadataRow('Stage', _label(stage)),
        if (run.data['attempt'] case final num attempt)
          _metadataRow('Attempt', '$attempt'),
      ] else ...[
        if ((usage?['reportedRequests'] as num? ?? 0) <= 0)
          _metadataRow('Tokens', 'Not reported'),
        _metadataGroup('Execution timeline'),
      ],
      for (final (field, label) in [
        ('createdAt', 'Created'),
        ('queuedAt', 'Queued'),
        ('startedAt', 'Started'),
        ('endedAt', 'Ended'),
      ])
        if (_timestamp(run, field) case final stamp?)
          _metadataRow(
            label,
            _phoneHistory
                ? '${stamp.toIso8601String().replaceFirst('T', ' ')} ${stamp.timeZoneName}'
                : _date(stamp),
          ),
    ],
  );

  Widget _metadataGroup(String title) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
  );

  Widget _areaSelector() => _phoneInspector
      ? ColoredBox(
          color: RelayTokens.background,
          child: Row(
            children: [
              for (final item in _InspectionArea.values)
                Expanded(
                  child: Semantics(
                    selected: item == _area,
                    child: TextButton(
                      style: TextButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        foregroundColor: item == _area
                            ? RelayTokens.primary
                            : RelayTokens.muted,
                        shape: const RoundedRectangleBorder(),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 8,
                        ),
                      ),
                      onPressed: () => _selectArea(item),
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          border: Border(
                            bottom: BorderSide(
                              color: item == _area
                                  ? RelayTokens.primary
                                  : Colors.transparent,
                            ),
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.only(bottom: 3),
                          child: Text(_label(item.name)),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        )
      : ColoredBox(
          color: RelayTokens.background,
          child: Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 10),
            child: SegmentedButton<_InspectionArea>(
              segments: [
                for (final item in _InspectionArea.values)
                  ButtonSegment(value: item, label: Text(_label(item.name))),
              ],
              selected: {_area},
              showSelectedIcon: false,
              onSelectionChanged: (selected) => _selectArea(selected.single),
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
          ),
        );

  Widget _inspector(TestRun run) {
    final stage = run.data['stage'] as String?;
    final prefix = '${stage?.replaceAll('_', ' ')}: ';
    final goal = stage != null && run.title.startsWith(prefix)
        ? run.title.substring(prefix.length)
        : run.title;
    final target = run.data['targetUrl']?.toString();
    final host = target == null ? '' : Uri.tryParse(target)?.host ?? '';
    final created = _timestamp(run, 'createdAt');
    final reported = _phoneHistory
        ? _reportedEvidence(_result?['result'] as Map<String, dynamic>?)
        : const <Widget>[];
    final usage = _latestMetrics?['tokenUsage'] as Map<String, dynamic>?;
    final metadata = [
      stage == null ? 'Browser test' : _label(stage),
      if (run.data['attempt'] != null) 'Attempt ${run.data['attempt']}',
      if (target != null) host.isEmpty ? target : host,
      if (created != null)
        MaterialLocalizations.of(context).formatMediumDate(created),
    ];

    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 900;
        final horizontal = wide || _phoneInspector ? 16.0 : 8.0;
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1400),
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: horizontal),
              child: CustomScrollView(
                controller: _inspectorScroll,
                slivers: [
                  SliverToBoxAdapter(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const SizedBox(height: 4),
                        if (_phoneSession) _mobileStatus(run),
                        Semantics(
                          header: true,
                          child: Text(
                            goal,
                            maxLines: _phoneInspector ? 3 : null,
                            overflow: _phoneInspector
                                ? TextOverflow.ellipsis
                                : null,
                            style: TextStyle(
                              fontSize: wide ? 34 : 24,
                              height: 1.15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          _phoneSession
                              ? (host.isEmpty ? 'Browser test' : host)
                              : metadata.join(' · '),
                          style: const TextStyle(
                            fontSize: 12,
                            color: RelayTokens.muted,
                          ),
                        ),
                        SizedBox(height: _phoneSession ? 8 : 16),
                        if (_phoneHistory)
                          _historicalOutcome(run)
                        else if (!_phoneSession)
                          _outcome(run),
                        if (!_phoneSession &&
                            widget.liveView &&
                            run.data['error'] is String)
                          SelectableText(
                            run.data['error'] as String,
                            style: const TextStyle(color: RelayTokens.error),
                          ),
                        if (_error != null)
                          TextButton(onPressed: _load, child: Text(_error!)),
                        if (_phoneHistory) const SizedBox(height: 8),
                        _metrics(run),
                        if (!_phoneInspector)
                          _technicalDetails(run, goal, target, usage),
                        const SizedBox(height: 8),
                      ],
                    ),
                  ),
                  if (!wide) PinnedHeaderSliver(child: _areaSelector()),
                  SliverPadding(
                    padding: EdgeInsets.only(bottom: _phoneInspector ? 8 : 24),
                    sliver: SliverToBoxAdapter(
                      child: _evidence(run, wide, _area),
                    ),
                  ),
                  if (_phoneInspector)
                    SliverPadding(
                      padding: const EdgeInsets.only(bottom: 24),
                      sliver: SliverToBoxAdapter(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (_phoneSession && !run.active) _completedLink(),
                            if (reported.isNotEmpty)
                              _InspectorDisclosure(
                                title: 'Reported steps and observations',
                                children: reported,
                              ),
                            if (_phoneSession && run.data['error'] is String)
                              SelectableText(
                                run.data['error'] as String,
                                style: const TextStyle(
                                  color: RelayTokens.error,
                                ),
                              ),
                            _technicalDetails(run, goal, target, usage),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      backgroundColor: RelayTokens.background,
      surfaceTintColor: Colors.transparent,
      scrolledUnderElevation: 0,
      shape: const Border(bottom: BorderSide(color: RelayTokens.border)),
      toolbarHeight: _phoneInspector ? 56 : 48,
      leading: _phoneInspector && Navigator.of(context).canPop()
          ? IconButton(
              tooltip: _phoneSession ? 'Back to Workers' : 'Back',
              icon: const Icon(LucideIcons.arrowLeft, size: 22),
              onPressed: () => Navigator.pop(context),
            )
          : null,
      titleSpacing: 12,
      title: Text(
        _phoneSession
            ? 'Worker session'
            : _phoneHistory
            ? 'Run details'
            : '${widget.liveView ? 'Workers' : 'Runs'} / #${_run?.shortId ?? widget.id.split('-').first}',
        style: _phoneInspector
            ? const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)
            : const TextStyle(fontSize: 13, color: RelayTokens.muted),
      ),
    ),
    body: _run == null
        ? Center(
            child: _error == null
                ? const CircularProgressIndicator()
                : TextButton(onPressed: _load, child: Text(_error!)),
          )
        : SafeArea(top: false, child: _inspector(_run!)),
  );
}

enum _InspectionArea { replay, activity, context }

class _InspectorDisclosure extends StatelessWidget {
  const _InspectorDisclosure({
    required this.title,
    required this.children,
    this.initiallyExpanded = false,
    this.onExpansionChanged,
  });
  final String title;
  final List<Widget> children;
  final bool initiallyExpanded;
  final ValueChanged<bool>? onExpansionChanged;

  @override
  Widget build(BuildContext context) => ExpansionTile(
    initiallyExpanded: initiallyExpanded,
    onExpansionChanged: onExpansionChanged,
    tilePadding: EdgeInsets.zero,
    shape: const Border(),
    collapsedShape: const Border(),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    title: Text(
      title,
      style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
    ),
    children: [
      for (final child in children)
        Padding(padding: const EdgeInsets.only(bottom: 6), child: child),
    ],
  );
}

class _OutcomeField extends StatelessWidget {
  const _OutcomeField({required this.label, required this.value});
  final String label;
  final Widget value;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        label,
        style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
      ),
      const SizedBox(height: 4),
      value,
    ],
  );
}

class _EvidencePanel extends StatelessWidget {
  const _EvidencePanel({
    required this.title,
    this.status,
    this.framed = true,
    required this.child,
  });
  final String title;
  final String? status;
  final bool framed;
  final Widget child;

  @override
  Widget build(BuildContext context) => framed
      ? Container(
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: RelayTokens.content,
            border: Border.all(color: RelayTokens.border),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 13,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          title,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                    if (status != null)
                      Text(
                        status!,
                        style: const TextStyle(
                          fontSize: 11,
                          color: RelayTokens.muted,
                        ),
                      ),
                  ],
                ),
              ),
              const Divider(height: 1, color: RelayTokens.border),
              Material(type: MaterialType.transparency, child: child),
            ],
          ),
        )
      : child;
}

class _RunNarrative extends StatefulWidget {
  const _RunNarrative({required this.heading, required this.text, this.color});
  final String heading;
  final String text;
  final Color? color;

  @override
  State<_RunNarrative> createState() => _RunNarrativeState();
}

class _RunNarrativeState extends State<_RunNarrative> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final long =
        widget.text.length > 180 || '\n'.allMatches(widget.text).length > 2;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            widget.heading,
            style: TextStyle(color: widget.color, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 3),
          if (!long || _expanded)
            SelectableText(widget.text)
          else
            Text(widget.text, maxLines: 3, overflow: TextOverflow.ellipsis),
          if (long)
            TextButton(
              onPressed: () => setState(() => _expanded = !_expanded),
              child: Text(
                _expanded
                    ? 'Show less'
                    : 'Show full ${widget.heading == 'Execution error' ? 'error' : 'summary'}',
              ),
            ),
        ],
      ),
    );
  }
}
