import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../theme.dart';
import 'execution_api.dart';

const _toolTypes = {
  'agent.tool_called',
  'agent.tool_completed',
  'agent.tool_failed',
};

const _actions = {
  'browserNavigate': ('Navigate to a page', LucideIcons.arrowUpRight),
  'browserClick': ('Click element', LucideIcons.mousePointer),
  'browserFill': ('Fill input', LucideIcons.keyboard),
  'browserPress': ('Press key', LucideIcons.keyboard),
  'browserText': ('Read element text', LucideIcons.fileText),
  'browserSnapshot': ('Inspect accessibility tree', LucideIcons.listTree),
  'browserScreenshot': ('Capture screenshot', LucideIcons.camera),
  'searchEnvironmentKnowledge': (
    'Search environment knowledge',
    LucideIcons.bookOpen,
  ),
  'searchKnowledgePatches': ('Search candidate patches', LucideIcons.bookOpen),
  'verifyKnowledgePatch': ('Check candidate patch', LucideIcons.bookOpen),
  'proposeEnvironmentKnowledge': ('Propose knowledge', LucideIcons.bookOpen),
  'patchEnvironmentKnowledge': (
    'Propose a knowledge change',
    LucideIcons.bookOpen,
  ),
  'finish': ('Submit result', LucideIcons.fileText),
  'reportProgress': ('Report progress', LucideIcons.sparkles),
};

List<List<RunEvent>> _groupEvents(List<RunEvent> events) {
  final ordered = [...events]..sort((a, b) => a.sequence.compareTo(b.sequence));
  final groups = <String, List<RunEvent>>{};
  for (final event in ordered) {
    final id = event.payload['callId'];
    if (!_toolTypes.contains(event.type) ||
        id is! String ||
        id.trim().isEmpty) {
      continue;
    }
    groups.putIfAbsent(id, () => []).add(event);
  }

  final matched = <String, List<RunEvent>>{};
  final consumed = <String>{};
  for (final group in groups.values) {
    if (group.length != 2) continue;
    final start = group
        .where((e) => e.type == 'agent.tool_called')
        .singleOrNull;
    final end = group.where((e) => e.type != 'agent.tool_called').singleOrNull;
    if (start == null ||
        end == null ||
        start.payload['name'] is! String ||
        start.payload['name'] != end.payload['name']) {
      continue;
    }
    matched[start.id] = [start, end];
    consumed.add(end.id);
  }

  return [
    for (final event in ordered)
      if (!consumed.contains(event.id)) matched[event.id] ?? [event],
  ];
}

Object? _parse(Object? value) {
  if (value is! String) return value;
  try {
    return jsonDecode(value);
  } on FormatException {
    return value;
  }
}

String _format(Object? value) =>
    value is String ? value : const JsonEncoder.withIndent('  ').convert(value);

String? _context(String tool, Map<String, dynamic> args) {
  if (tool == 'browserPress' && args['key'] is String) return args['key'];
  if (![
    'browserClick',
    'browserFill',
    'browserText',
    'browserPress',
  ].contains(tool)) {
    return null;
  }
  for (final key in ['selector', 'name', 'role']) {
    final value = args[key];
    if (value is String && value.isNotEmpty) return value;
  }
  return null;
}

DateTime? _date(RunEvent event) =>
    DateTime.tryParse(event.data['createdAt']?.toString() ?? '');

class ActivityTimeline extends StatefulWidget {
  const ActivityTimeline({
    super.key,
    required this.events,
    this.active = false,
  });
  final List<RunEvent> events;
  final bool active;

  @override
  State<ActivityTimeline> createState() => _ActivityTimelineState();
}

class _ActivityTimelineState extends State<ActivityTimeline> {
  bool _failedOnly = false;
  final _expandedMessages = <String>{};

  @override
  Widget build(BuildContext context) {
    final entries = _groupEvents(widget.events).where((group) {
      final type = group.first.type;
      return _toolTypes.contains(type) ||
          [
            'agent.activity',
            'agent.summary',
            'agent.knowledge_verification',
            'planner.surface',
            'planner.surface_unavailable',
          ].contains(type);
    }).toList();
    final failed = entries.where(
      (group) => group.last.type == 'agent.tool_failed',
    );

    if (entries.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(14),
        child: Text(
          widget.active
              ? 'Waiting for agent activity…'
              : 'No agent activity reported.',
          style: const TextStyle(color: RelayTokens.muted, fontSize: 13),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (failed.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            child: Wrap(
              spacing: 8,
              children: [
                ChoiceChip(
                  label: const Text('All activity'),
                  showCheckmark: false,
                  selectedColor: RelayTokens.selected,
                  backgroundColor: RelayTokens.content,
                  side: const BorderSide(color: RelayTokens.border),
                  labelStyle: Theme.of(context).textTheme.labelSmall,
                  selected: !_failedOnly,
                  onSelected: (_) => setState(() => _failedOnly = false),
                ),
                ChoiceChip(
                  label: Text('Failed tools (${failed.length})'),
                  showCheckmark: false,
                  selectedColor: RelayTokens.selected,
                  backgroundColor: RelayTokens.content,
                  side: const BorderSide(color: RelayTokens.border),
                  labelStyle: Theme.of(context).textTheme.labelSmall,
                  selected: _failedOnly,
                  onSelected: (_) => setState(() => _failedOnly = true),
                ),
              ],
            ),
          ),
        for (final group in _failedOnly && failed.isNotEmpty ? failed : entries)
          DecoratedBox(
            key: ValueKey(group.first.id),
            decoration: const BoxDecoration(
              border: Border(top: BorderSide(color: RelayTokens.border)),
            ),
            child: _toolTypes.contains(group.first.type)
                ? _Invocation(events: group, active: widget.active)
                : _ActivityMessage(
                    event: group.first,
                    expanded: _expandedMessages.contains(group.first.id),
                    toggle: () => setState(() {
                      final id = group.first.id;
                      if (!_expandedMessages.remove(id)) {
                        _expandedMessages.add(id);
                      }
                    }),
                  ),
          ),
      ],
    );
  }
}

class _Invocation extends StatelessWidget {
  const _Invocation({required this.events, required this.active});
  final List<RunEvent> events;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final start = events.first;
    final end = events.last;
    final tool = start.payload['name']?.toString() ?? 'Unknown tool';
    final (label, icon) = _actions[tool] ?? (tool, LucideIcons.code);
    final state = switch (end.type) {
      'agent.tool_failed' => 'Failed',
      'agent.tool_completed' => 'Completed',
      _ => active ? 'In progress' : 'Incomplete',
    };
    final date = _date(start);
    final ended = _date(end);
    final duration = events.length > 1 && date != null && ended != null
        ? ended.difference(date).inMilliseconds
        : null;
    final timing = duration != null && duration >= 0
        ? duration < 1000
              ? '$duration ms'
              : '${(duration / 1000).toStringAsFixed(1)} s'
        : date == null
        ? null
        : TimeOfDay.fromDateTime(date.toLocal()).format(context);
    final input = _parse(start.payload['arguments']);
    final args = input is Map<String, dynamic> ? input : <String, dynamic>{};
    final target = _context(tool, args);
    final output = end.payload['output'] ?? end.payload['error'];

    return ExpansionTile(
      leading: Icon(icon, size: 17, color: RelayTokens.muted),
      tilePadding: const EdgeInsets.symmetric(horizontal: 12),
      expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
      childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
      shape: const Border(),
      collapsedShape: const Border(),
      title: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            state,
            style: TextStyle(
              fontSize: 11,
              color: state == 'Failed' ? RelayTokens.error : RelayTokens.muted,
            ),
          ),
        ],
      ),
      subtitle: (target != null || timing != null)
          ? Row(
              children: [
                Expanded(
                  child: Text(
                    target ?? '',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 11,
                      color: RelayTokens.muted,
                    ),
                  ),
                ),
                if (timing != null)
                  Text(
                    timing,
                    style: const TextStyle(
                      fontSize: 10,
                      color: RelayTokens.muted,
                    ),
                  ),
              ],
            )
          : null,
      children: [
        Builder(
          builder: (context) => DecoratedBox(
            decoration: BoxDecoration(
              color: RelayTokens.surface,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Padding(
              padding: const EdgeInsets.all(10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _Code(text: tool),
                  if (input != null) ...[
                    const _DetailLabel('Input'),
                    if (args.isEmpty) _Code(text: _format(input)),
                    for (final entry in args.entries)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Flexible(
                              flex: 1,
                              fit: FlexFit.tight,
                              child: Text(
                                entry.key,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: RelayTokens.muted,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              flex: 2,
                              child: _Code(text: _format(entry.value)),
                            ),
                          ],
                        ),
                      ),
                  ],
                  if (output != null) ...[
                    _DetailLabel(state == 'Failed' ? 'Error output' : 'Output'),
                    _Code(text: _format(_parse(output))),
                  ],
                  ExpansionTile(
                    tilePadding: EdgeInsets.zero,
                    shape: const Border(),
                    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
                    title: const Text(
                      'Lifecycle events',
                      style: TextStyle(fontSize: 12),
                    ),
                    children: [
                      for (final event in events)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: _Code(text: _format(event.data)),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _ActivityMessage extends StatelessWidget {
  const _ActivityMessage({
    required this.event,
    required this.expanded,
    required this.toggle,
  });
  final RunEvent event;
  final bool expanded;
  final VoidCallback toggle;

  @override
  Widget build(BuildContext context) {
    final payload = event.payload;
    final patch = event.type == 'agent.knowledge_verification';
    final inspection = switch (event.type) {
      'planner.surface' => 'Page inspected',
      'planner.surface_unavailable' => 'Page inspection failed',
      _ => null,
    };
    final message =
        event.type == 'agent.summary' || payload['kind'] == 'message';
    final title = patch
        ? 'Knowledge patch · ${payload['result']}'
        : inspection ?? (message ? 'Relay' : 'Observation');
    final text =
        (payload[inspection != null ? 'path' : (patch ? 'reason' : 'text')] ?? '')
            .toString();
    final date = _date(event);
    final longMessage =
        !patch &&
        message &&
        (text.length > 300 || '\n'.allMatches(text).length > 4);
    const textStyle = TextStyle(fontSize: 13, height: 1.5);
    final messageToggle = Semantics(
      expanded: expanded,
      child: TextButton(
        onPressed: toggle,
        style: TextButton.styleFrom(
          minimumSize: const Size(0, 44),
          padding: EdgeInsets.zero,
        ),
        child: Text(expanded ? 'Collapse message' : 'Show full message'),
      ),
    );

    return Padding(
      padding: const EdgeInsets.all(12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(LucideIcons.sparkles, size: 16, color: RelayTokens.muted),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        title,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (date != null)
                      Text(
                        TimeOfDay.fromDateTime(date.toLocal()).format(context),
                        style: const TextStyle(
                          fontSize: 10,
                          color: RelayTokens.muted,
                        ),
                      ),
                  ],
                ),
                if (longMessage) messageToggle,
                if (text.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: longMessage && !expanded
                        ? Text(
                            text,
                            style: textStyle,
                            maxLines: 4,
                            overflow: TextOverflow.ellipsis,
                          )
                        : SelectableText(text, style: textStyle),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _DetailLabel extends StatelessWidget {
  const _DetailLabel(this.label);
  final String label;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 10, bottom: 4),
    child: Text(
      label,
      style: const TextStyle(fontSize: 12, color: RelayTokens.muted),
    ),
  );
}

class _Code extends StatelessWidget {
  const _Code({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    final content = SelectableText(
      text,
      style: const TextStyle(
        fontSize: 11,
        height: 1.5,
        fontFamily: 'monospace',
      ),
    );
    return text.length > 500
        ? ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 224),
            child: SingleChildScrollView(primary: false, child: content),
          )
        : content;
  }
}
