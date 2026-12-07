import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../theme.dart';
import 'issue_status.dart';

class ExecutionHistory extends StatefulWidget {
  const ExecutionHistory({
    super.key,
    required this.groups,
    required this.verification,
    required this.dateLabel,
    required this.viewResult,
    required this.openRun,
  });

  final List<Map<String, dynamic>> groups;
  final bool verification;
  final String Function(String) dateLabel;
  final ValueChanged<String> viewResult;
  final ValueChanged<String> openRun;

  @override
  State<ExecutionHistory> createState() => _ExecutionHistoryState();
}

class _ExecutionHistoryState extends State<ExecutionHistory> {
  final _expanded = <String>{};

  static const _muted = TextStyle(color: RelayTokens.muted, fontSize: 12);
  static const _operational = ['failed', 'running', 'queued'];

  @override
  void initState() {
    super.initState();
    Map<String, dynamic>? newest;
    DateTime? latest;
    for (final group in widget.groups) {
      final created = DateTime.parse(
        group['investigation']['createdAt'] as String,
      );
      if (latest == null || created.isAfter(latest)) {
        newest = group;
        latest = created;
      }
    }
    if (newest != null && (newest['runs'] as List).isNotEmpty) {
      _expanded.add(newest['investigation']['id'] as String);
    }
  }

  String _humanize(String value) {
    final words = value.replaceAll('_', ' ');
    return words.isEmpty
        ? words
        : '${words[0].toUpperCase()}${words.substring(1)}';
  }

  String _status(String status) =>
      status == 'running' ? 'In progress' : _humanize(status);

  Color _statusColor(String status) => switch (status) {
    'failed' => RelayTokens.error,
    'running' => RelayTokens.primaryHover,
    _ => RelayTokens.muted,
  };

  String _stageResult(Map<String, dynamic> run) {
    final verdict = run['result']?['verdict'] as String?;
    if (verdict == 'inconclusive') return 'Inconclusive';
    if (verdict != null) return _humanize(issueOutcomeLabel(verdict));
    return ['queued', 'running'].contains(run['status'])
        ? 'Result pending'
        : 'No stage result';
  }

  Widget _attempt(String stage, Map<String, dynamic> run, String groupDate) {
    final status = run['status'] as String;
    final attempt = run['attempt'];
    final timestamp = run['createdAt'] as String;
    final date = widget.dateLabel(timestamp);

    final dateParts = date.split(' · ');
    final timeLabel = dateParts.first == groupDate.split(' · ').first
        ? dateParts.last
        : date;

    return Tooltip(
      message: '$date\n$timestamp',
      excludeFromSemantics: true,
      child: Semantics(
        label: 'Open $stage in Run Inspector',
        tooltip: timestamp,
        child: InkWell(
          onTap: () => widget.openRun(run['id'] as String),
          borderRadius: BorderRadius.circular(6),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              child: Row(
                children: [
                  Flexible(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          _stageResult(run),
                          style: const TextStyle(fontSize: 13),
                        ),
                        Wrap(
                          spacing: 8,
                          children: [
                            if (attempt != null)
                              Text('Attempt $attempt', style: _muted),
                            Text(
                              status == 'failed'
                                  ? 'Execution failed'
                                  : _status(status),
                              style: _muted.copyWith(
                                color: _statusColor(status),
                              ),
                            ),
                            Text(timeLabel, style: _muted),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Icon(
                    LucideIcons.chevronRight,
                    size: 14,
                    color: RelayTokens.muted,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _record(Map<String, dynamic> group, bool first, bool wide) {
    final task = group['investigation'] as Map<String, dynamic>;
    final runs = (group['runs'] as List).cast<Map<String, dynamic>>();
    final id = task['id'] as String;
    final open = _expanded.contains(id);
    final timestamp = task['createdAt'] as String;
    final date = widget.dateLabel(timestamp);
    final stages = <String, List<Map<String, dynamic>>>{};
    for (final run in runs) {
      stages.putIfAbsent(run['stage'] as String? ?? '', () => []).add(run);
    }

    final verdict = task['outcome'] as String?;
    final status = task['status'] as String;
    final active =
        ['queued', 'pending', 'running'].contains(status) &&
        task['endedAt'] == null;
    final outcome = verdict != null
        ? _humanize(issueOutcomeLabel(verdict))
        : active
        ? 'Awaiting outcome'
        : 'No outcome recorded';
    final (icon, tone) = switch (verdict) {
      'reproduced' ||
      'fixed' ||
      'passed' => (LucideIcons.circleCheck, RelayTokens.success),
      'not_reproduced' ||
      'not_fixed' ||
      'failed' => (LucideIcons.circleMinus, RelayTokens.muted),
      'inconclusive' => (LucideIcons.circleHelp, RelayTokens.primaryHover),
      _ => (LucideIcons.circleHelp, RelayTokens.muted),
    };
    final target = task['targetUrl'] as String?;
    final host = target == null ? null : Uri.tryParse(target)?.host;
    final head = widget.verification ? task['headSha'] as String? : null;
    final summary = task['result']?['summary'] as String?;
    final stageCount = stages.isEmpty
        ? 'No stage runs recorded'
        : '${stages.length} ${stages.length == 1 ? 'stage' : 'stages'}'
              '${stages.length < runs.length ? ' · ${runs.length} attempts' : ''}';

    final actions = Wrap(
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        TextButton.icon(
          onPressed: () => widget.viewResult(id),
          style: TextButton.styleFrom(
            foregroundColor: RelayTokens.text,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            minimumSize: const Size(44, 44),
          ),
          iconAlignment: IconAlignment.end,
          icon: const Icon(LucideIcons.arrowUpRight, size: 14),
          label: const Text('View result', style: TextStyle(fontSize: 12)),
        ),
        if (stages.isNotEmpty)
          Semantics(
            expanded: open,
            child: IconButton(
              tooltip: '${open ? 'Hide' : 'Show'} stages for $outcome, $date',
              onPressed: () => setState(() {
                if (open) {
                  _expanded.remove(id);
                } else {
                  _expanded.add(id);
                }
              }),
              icon: Icon(
                open ? LucideIcons.chevronDown : LucideIcons.chevronRight,
                size: 18,
              ),
              color: RelayTokens.muted,
            ),
          ),
        if (wide && stages.isEmpty) const SizedBox(width: 48),
      ],
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!first) const Divider(height: 1, color: RelayTokens.border),
        Padding(
          padding: EdgeInsets.fromLTRB(12, 12, 12, wide ? 12 : 2),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Icon(icon, size: 17, color: tone),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      header: true,
                      child: Text(
                        outcome,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(height: 3),
                    Wrap(
                      spacing: 8,
                      runSpacing: 2,
                      children: [
                        Tooltip(
                          message: timestamp,
                          child: Text(date, style: _muted),
                        ),
                        Text(stageCount, style: _muted),
                        if (status == 'failed' ||
                            status == 'cancelled' ||
                            active)
                          Text(
                            status == 'failed'
                                ? 'Execution failed'
                                : _status(status),
                            style: _muted.copyWith(color: _statusColor(status)),
                          )
                        else
                          for (final state in _operational)
                            if (runs
                                    .where((run) => run['status'] == state)
                                    .length
                                case final count when count > 0)
                              Text(
                                '$count $state ${count == 1 ? 'run' : 'runs'}',
                                style: _muted.copyWith(
                                  color: _statusColor(state),
                                ),
                              ),
                      ],
                    ),
                    if (head != null && head.isNotEmpty ||
                        target != null && target.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 3),
                        child: Wrap(
                          spacing: 8,
                          children: [
                            if (head != null && head.isNotEmpty)
                              Tooltip(
                                message: head,
                                child: Text(
                                  'Head ${head.length > 8 ? head.substring(0, 8) : head}',
                                  style: _muted,
                                ),
                              ),
                            if (target != null && target.isNotEmpty)
                              Tooltip(
                                message: target,
                                child: Text(
                                  host?.isNotEmpty == true ? host! : target,
                                  style: _muted,
                                ),
                              ),
                          ],
                        ),
                      ),
                    if (summary != null && summary.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(
                          summary,
                          style: _muted,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    if (!wide) actions,
                  ],
                ),
              ),
              if (wide) ...[const SizedBox(width: 8), actions],
            ],
          ),
        ),
        if (open && stages.isNotEmpty)
          Container(
            margin: const EdgeInsets.fromLTRB(30, 0, 12, 12),
            padding: const EdgeInsets.only(left: 7),
            decoration: const BoxDecoration(
              border: Border(left: BorderSide(color: RelayTokens.border)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final stage in stages.entries) ...[
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 3, 0, 0),
                    child: Text(
                      stage.key.isEmpty ? 'Stage run' : _humanize(stage.key),
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  for (final run in stage.value)
                    _attempt(
                      stage.key.isEmpty ? 'stage run' : _humanize(stage.key),
                      run,
                      date,
                    ),
                ],
              ],
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => Align(
    alignment: AlignmentDirectional.centerStart,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 800),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final wide =
              constraints.maxWidth >= 600 &&
              MediaQuery.textScalerOf(context).scale(12) <= 16;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 6, bottom: 12),
                child: Row(
                  children: [
                    Icon(
                      widget.verification
                          ? LucideIcons.gitPullRequest
                          : LucideIcons.search,
                      size: 18,
                      color: RelayTokens.muted,
                    ),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          widget.verification
                              ? 'Verification history'
                              : 'Investigation history',
                          style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              Material(
                color: RelayTokens.surface,
                shape: RoundedRectangleBorder(
                  side: const BorderSide(color: RelayTokens.border),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (widget.groups.isEmpty)
                      Padding(
                        padding: const EdgeInsets.all(14),
                        child: Text(
                          widget.verification
                              ? 'No verifications recorded.'
                              : 'No investigations recorded.',
                          style: _muted,
                        ),
                      ),
                    for (final (index, group) in widget.groups.indexed)
                      _record(group, index == 0, wide),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}
