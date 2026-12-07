import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../theme.dart';
import 'mobile_settings_layout.dart';
import '../../session_service.dart';
import '../../widgets/app_layout.dart';
import '../../widgets/app_choice_field.dart';
import '../../widgets/app_disclosure.dart';
import '../../widgets/app_pagination.dart';
import 'knowledge_change.dart';
import 'knowledge_evidence.dart';
import '../../widgets/app_segmented_control.dart';
import '../execution/run_detail.dart';
import 'workspace_api.dart';
import 'knowledge_patches.dart';

class EnvironmentKnowledge extends StatefulWidget {
  const EnvironmentKnowledge({
    super.key,
    required this.sessions,
    required this.workspaceId,
    required this.environments,
    required this.admin,
    this.mobile = false,
  });
  final SessionService sessions;
  final String workspaceId;
  final List<Map<String, dynamic>> environments;
  final bool admin, mobile;

  @override
  State<EnvironmentKnowledge> createState() => _EnvironmentKnowledgeState();
}

class _EnvironmentKnowledgeState extends State<EnvironmentKnowledge> {
  late final _api = WorkspaceApi(widget.sessions);
  final _search = TextEditingController();
  String? _environment;
  String _type = '', _status = '';
  List<Map<String, dynamic>> _records = [], _patches = [];
  bool _busy = false;
  bool _showPatches = false;
  String? _error;
  String _appliedSearch = '';
  static const _types = {
    '': 'All types',
    'navigation': 'Navigation',
    'workflow': 'Workflow',
    'precondition': 'Precondition',
    'behavior': 'Behavior',
  };
  static const _statuses = {
    '': 'All statuses',
    'unverified': 'Unverified',
    'verified': 'Verified',
    'retired': 'Retired',
    'stale': 'Needs rechecking',
  };
  final Map<String, List<Map<String, dynamic>>> _sources = {};
  int _generation = 0, _offset = 0;

  Future<void> _showSources(String id) async {
    try {
      final result =
          await _api.request(
                'GET',
                '/workspaces/${widget.workspaceId}/environments/$_environment/knowledge/$id',
              )
              as Map<String, dynamic>;
      if (mounted) {
        setState(
          () => _sources[id] = (result['sources'] as List)
              .cast<Map<String, dynamic>>(),
        );
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Could not load source observations.');
      }
    }
  }

  @override
  void initState() {
    super.initState();
    _environment = widget.environments.firstOrNull?['id'] as String?;
    _load();
  }

  @override
  void didUpdateWidget(covariant EnvironmentKnowledge oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.workspaceId != widget.workspaceId ||
        !widget.environments.any((item) => item['id'] == _environment)) {
      _environment = widget.environments.firstOrNull?['id'] as String?;
      _load();
    }
  }

  @override
  void dispose() {
    _api.close();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool reset = true}) async {
    final generation = ++_generation;
    if (_environment == null) {
      setState(() {
        _records = [];
        _patches = [];
        _busy = false;
        _error = null;
      });
      return;
    }
    if (reset) _offset = 0;
    setState(() {
      _busy = true;
      _error = null;
      _sources.clear();
      _appliedSearch = _search.text.trim();
    });
    final path = '/workspaces/${widget.workspaceId}/environments/$_environment';
    final query = Uri(
      queryParameters: {
        if (_search.text.trim().isNotEmpty) 'search': _search.text.trim(),
        if (_type.isNotEmpty) 'type': _type,
        if (_status.isNotEmpty) 'status': _status,
        'offset': '$_offset',
      },
    ).query;

    try {
      final results = await Future.wait([
        _api.list('$path/knowledge?$query'),
        _api.list('$path/knowledge-patches'),
      ]);
      if (!mounted || generation != _generation) return;
      setState(() {
        _records = results[0];
        _patches = results[1];
      });
    } catch (_) {
      if (mounted && generation == _generation) {
        setState(
          () => _error = 'Could not load environment knowledge. Try again.',
        );
      }
    } finally {
      if (mounted && generation == _generation) setState(() => _busy = false);
    }
  }

  void _source(String id) => Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) =>
          RunDetailPage(sessions: widget.sessions, id: id, liveView: false),
    ),
  );

  Future<void> _decide(String id, bool accept) async {
    setState(() => _busy = true);
    try {
      await _api.request(
        'PATCH',
        '/workspaces/${widget.workspaceId}/environments/$_environment/knowledge-patches/$id',
        {'accept': accept},
      );
      await _load(reset: false);
    } catch (_) {
      if (mounted) {
        setState(
          () => _error =
              'Could not apply this change. Refresh to check its current version.',
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _label(Object? value, Map<String, String> labels) =>
      labels[value] ??
      (value is String && value.isNotEmpty ? value : 'Unavailable');

  String? _confidence(Map<String, dynamic> record) {
    final value = record['confidence'];
    return value is num ? 'Confidence ${(value * 100).round()}%' : null;
  }

  Color _statusColor(Object? status) => switch (status) {
    'verified' => RelayTokens.success,
    'retired' => RelayTokens.muted,
    _ => RelayTokens.primary,
  };

  IconData _typeIcon(Object? type) => switch (type) {
    'navigation' => LucideIcons.compass,
    'workflow' => LucideIcons.workflow,
    'precondition' => LucideIcons.listChecks,
    'behavior' => LucideIcons.activity,
    _ => LucideIcons.bookOpen,
  };

  List<Map<String, dynamic>> _relatedPatches(Object? id) =>
      _patches.where((patch) => patch['knowledgeId'] == id).toList();

  Widget _record(Map<String, dynamic> record) => AppDisclosure(
    title: record['title'] as String,
    subtitle: [
      record['type'],
      record['verificationStatus'],
      _confidence(record),
    ].nonNulls.join(' · '),
    children: _recordContent(record, _relatedPatches(record['id'])),
  );

  List<Widget> _recordContent(
    Map<String, dynamic> record,
    List<Map<String, dynamic>> patches, {
    List<Map<String, dynamic>>? sources,
    VoidCallback? requestSources,
    Future<void> Function(String, bool)? decide,
  }) {
    final sourceRun = record['sourceRunId'] as String?;
    final eventIds = record['sourceEventIds'] as List? ?? [];
    final checkedAt = formatSettingsDate(context, record['lastVerifiedAt']);
    final updatedAt = formatSettingsDate(context, record['updatedAt']);
    return [
      SelectableText(record['content'] as String),
      SelectableText(
        '${record['scopeOrigin'] ?? ''}${record['scopePath'] ?? '/'} · Version ${record['version']}',
        style: const TextStyle(color: RelayTokens.muted),
      ),
      if (updatedAt != null) Text('Updated $updatedAt'),
      Text('Last independently checked: ${checkedAt ?? 'Not yet checked'}'),
      if (sourceRun != null && sourceRun.isNotEmpty)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton(
            onPressed: () => _source(sourceRun),
            child: const Text('View source run and observations'),
          ),
        ),
      if (eventIds.isNotEmpty)
        AppDisclosure(
          title: 'Source observation IDs',
          children: [for (final id in eventIds) SelectableText('$id')],
        ),
      if (!widget.mobile && eventIds.isNotEmpty)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton(
            onPressed: () => _showSources(record['id'] as String),
            child: const Text('Show source observations'),
          ),
        ),
      if (requestSources != null)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: TextButton(
            onPressed: requestSources,
            child: const Text('Retry source observations'),
          ),
        ),
      if ((sources ?? _sources[record['id']])?.isNotEmpty == true)
        KnowledgeEvidenceList(sources: sources ?? _sources[record['id']]!),
      if (patches.isNotEmpty || !widget.mobile)
        Text(
          'Changes and proposals',
          style: Theme.of(context).textTheme.titleSmall,
        ),
      for (final patch in patches)
        KnowledgeChangeCard(
          patch: patch,
          sourceLabel: 'View evidence run',
          onViewRun: () => _source(patch['sourceRunId'] as String),
          actions: widget.admin && patch['status'] == 'pending'
              ? [
                  OutlinedButton(
                    onPressed:
                        _busy ||
                            patch['latestVerification']?['result'] !=
                                'confirmed'
                        ? null
                        : () =>
                              (decide ?? _decide)(patch['id'] as String, true),
                    child: const Text('Apply confirmed change'),
                  ),
                  TextButton(
                    onPressed: _busy
                        ? null
                        : () =>
                              (decide ?? _decide)(patch['id'] as String, false),
                    child: const Text('Reject'),
                  ),
                ]
              : [],
        ),
    ];
  }

  String? get _environmentName =>
      widget.environments
              .where((item) => item['id'] == _environment)
              .firstOrNull?['name']
          as String?;

  Future<void> _openRecord(Map<String, dynamic> record) async {
    final path =
        '/workspaces/${widget.workspaceId}/environments/$_environment/knowledge/${record['id']}';
    final environment = _environmentName;
    Future<dynamic> loadDetail() => _api.request('GET', path);
    var detail = loadDetail();
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => Theme(
          data: mobileSettingsTheme(context),
          child: MobileSettingsLayout(
            title: 'Observation',
            child: StatefulBuilder(
              builder: (context, update) => FutureBuilder<dynamic>(
                future: detail,
                builder: (context, snapshot) {
                  final data = snapshot.data as Map<String, dynamic>?;
                  final current =
                      data?['record'] as Map<String, dynamic>? ?? record;
                  final latest = {
                    for (final patch in _relatedPatches(record['id']))
                      patch['id']: patch['latestVerification'],
                  };
                  final patches = data == null
                      ? _relatedPatches(record['id'])
                      : [
                          for (final patch
                              in (data['patches'] as List? ?? [])
                                  .cast<Map<String, dynamic>>())
                            {
                              ...patch,
                              'latestVerification': latest[patch['id']],
                            },
                        ];
                  final sources = (data?['sources'] as List? ?? [])
                      .cast<Map<String, dynamic>>();
                  return AppStack(
                    gap: 12,
                    children: [
                      if (environment != null)
                        Text(
                          environment,
                          style: const TextStyle(color: RelayTokens.muted),
                        ),
                      _observationLabels(current),
                      Semantics(
                        header: true,
                        child: Text(
                          current['title'] as String,
                          style: Theme.of(context).textTheme.headlineSmall,
                        ),
                      ),
                      if (_confidence(current) case final String confidence)
                        Text(
                          confidence,
                          style: const TextStyle(color: RelayTokens.muted),
                        ),
                      if (snapshot.connectionState == ConnectionState.waiting)
                        const LinearProgressIndicator(
                          semanticsLabel: 'Loading observation evidence',
                        ),
                      if (_error != null)
                        Text(
                          _error!,
                          style: const TextStyle(color: RelayTokens.error),
                        ),
                      ..._recordContent(
                        current,
                        patches,
                        sources: sources,
                        requestSources: snapshot.hasError
                            ? () => update(() => detail = loadDetail())
                            : null,
                        decide: (id, accept) async {
                          final pending = _decide(id, accept);
                          update(() {});
                          await pending;
                          if (context.mounted && mounted) {
                            update(() => detail = loadDetail());
                          }
                        },
                      ),
                    ],
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _observationLabels(Map<String, dynamic> record) => Wrap(
    spacing: 6,
    runSpacing: 4,
    children: [
      SettingsBadge(_label(record['type'], _types)),
      SettingsBadge(
        _label(record['verificationStatus'], _statuses),
        color: _statusColor(record['verificationStatus']),
      ),
    ],
  );

  Widget _observation(Map<String, dynamic> record) => Material(
    color: RelayTokens.content,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(8),
      side: const BorderSide(color: RelayTokens.border),
    ),
    child: InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () => _openRecord(record),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Expanded(
              child: AppStack(
                gap: 6,
                children: [
                  _observationLabels(record),
                  Text(
                    record['title'] as String,
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  if (record['content'] case final String preview
                      when preview.isNotEmpty)
                    Text(
                      preview,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: RelayTokens.muted),
                    ),
                  if (_confidence(record) case final String confidence)
                    Text(
                      confidence,
                      style: const TextStyle(
                        color: RelayTokens.muted,
                        fontSize: 12,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Icon(
              _typeIcon(record['type']),
              size: 18,
              color: RelayTokens.primary,
            ),
            const SizedBox(width: 4),
            const Icon(
              LucideIcons.chevronRight,
              size: 16,
              color: RelayTokens.muted,
            ),
          ],
        ),
      ),
    ),
  );

  Future<void> _showFilters() async {
    var type = _type, status = _status;
    final filters = await showModalBottomSheet<({String type, String status})>(
      context: context,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) => Theme(
        data: mobileSettingsTheme(context),
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: StatefulBuilder(
              builder: (context, update) => AppStack(
                gap: 12,
                children: [
                  Text(
                    'Knowledge filters',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  AppChoiceField(
                    key: ValueKey(('type', type)),
                    label: 'Type',
                    value: type,
                    options: _types,
                    onChanged: (value) => update(() => type = value),
                  ),
                  AppChoiceField(
                    key: ValueKey(('status', status)),
                    label: 'Status',
                    value: status,
                    options: _statuses,
                    onChanged: (value) => update(() => status = value),
                  ),
                  AppActions(
                    children: [
                      TextButton(
                        onPressed: () => update(() {
                          type = '';
                          status = '';
                        }),
                        child: const Text('Clear filters'),
                      ),
                      FilledButton(
                        onPressed: () => Navigator.pop(context, (
                          type: type,
                          status: status,
                        )),
                        child: const Text('Apply filters'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    if (!mounted || filters == null) return;
    _type = filters.type;
    _status = filters.status;
    await _load();
  }

  Future<void> _pickEnvironment() async {
    final selection = await showModalBottomSheet<String>(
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
              child: Text(
                'Environment',
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
            for (final item in widget.environments)
              ListTile(
                title: Text(item['name'] as String),
                selected: item['id'] == _environment,
                trailing: item['id'] == _environment
                    ? const Icon(LucideIcons.check, size: 18)
                    : null,
                onTap: () => Navigator.pop(context, item['id'] as String),
              ),
          ],
        ),
      ),
    );
    if (!mounted || selection == null || selection == _environment) return;
    _environment = selection;
    await _load();
  }

  Widget _mobileControls() => AppStack(
    gap: 8,
    children: [
      OutlinedButton(
        onPressed: widget.environments.isEmpty ? null : _pickEnvironment,
        child: Row(
          children: [
            const Icon(LucideIcons.globe, size: 17),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                _environmentName ?? 'Choose an environment',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            const Icon(LucideIcons.chevronDown, size: 17),
          ],
        ),
      ),
      if (_environment != null) ...[
        const Text(
          'Observations saved by previous runs',
          style: TextStyle(color: RelayTokens.muted, fontSize: 12),
        ),
        Row(
          children: [
            for (final (label, patches) in [
              ('Active knowledge', false),
              ('Patches and checks', true),
            ])
              Expanded(
                child: Semantics(
                  selected: patches == _showPatches,
                  child: TextButton(
                    style: TextButton.styleFrom(
                      foregroundColor: patches == _showPatches
                          ? RelayTokens.primary
                          : RelayTokens.muted,
                      minimumSize: const Size(0, 44),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 8,
                      ),
                      shape: const RoundedRectangleBorder(),
                      backgroundColor: patches == _showPatches
                          ? RelayTokens.selected
                          : null,
                    ),
                    onPressed: () => setState(() => _showPatches = patches),
                    child: Text(label, textAlign: TextAlign.center),
                  ),
                ),
              ),
          ],
        ),
        if (!_showPatches)
          Row(
            children: [
              Expanded(
                child: Semantics(
                  label: 'Search knowledge',
                  child: TextField(
                    controller: _search,
                    maxLength: 500,
                    textInputAction: TextInputAction.search,
                    decoration: const InputDecoration(
                      hintText: 'Search',
                      counterText: '',
                      prefixIcon: Icon(LucideIcons.search, size: 17),
                    ),
                    onSubmitted: (_) => _load(),
                  ),
                ),
              ),
              IconButton(
                tooltip: _type.isEmpty && _status.isEmpty
                    ? 'Knowledge filters'
                    : 'Knowledge filters active',
                color: _type.isEmpty && _status.isEmpty
                    ? RelayTokens.muted
                    : RelayTokens.primary,
                onPressed: _showFilters,
                icon: const Icon(LucideIcons.listFilter, size: 19),
              ),
              IconButton(
                tooltip: 'Refresh knowledge',
                onPressed: _busy ? null : _load,
                icon: const Icon(LucideIcons.refreshCw, size: 17),
              ),
            ],
          ),
      ],
    ],
  );

  @override
  Widget build(BuildContext context) => Padding(
    padding: widget.mobile
        ? EdgeInsets.zero
        : const EdgeInsets.only(top: AppSpacing.section),
    child: AppStack(
      gap: widget.mobile ? 10 : AppSpacing.section,
      children: [
        if (widget.mobile)
          _mobileControls()
        else ...[
          const AppSectionHeading(
            title: 'Environment knowledge',
            description:
                'Observations saved by previous runs. They may need checking as the site changes.',
          ),
          AppFilterBar(
            children: [
              AppChoiceField(
                key: ValueKey(_environment),
                label: 'Environment',
                value: _environment,
                options: {
                  for (final item in widget.environments)
                    item['id'] as String: item['name'] as String,
                },
                onChanged: (value) {
                  setState(() => _environment = value);
                  _load();
                },
              ),
              if (!_showPatches) ...[
                TextField(
                  controller: _search,
                  maxLength: 500,
                  decoration: const InputDecoration(
                    labelText: 'Search knowledge',
                  ),
                  onSubmitted: (_) => _load(),
                ),
                AppChoiceField(
                  label: 'Type',
                  value: _type,
                  options: const {
                    '': 'All',
                    'navigation': 'navigation',
                    'workflow': 'workflow',
                    'precondition': 'precondition',
                    'behavior': 'behavior',
                  },
                  onChanged: (value) {
                    _type = value;
                    _load();
                  },
                ),
                AppChoiceField(
                  label: 'Status',
                  value: _status,
                  options: const {
                    '': 'All',
                    'unverified': 'unverified',
                    'verified': 'verified',
                    'retired': 'retired',
                    'stale': 'Needs rechecking',
                  },
                  onChanged: (value) {
                    _status = value;
                    _load();
                  },
                ),
                AppActions(
                  children: [
                    OutlinedButton(
                      onPressed: _busy || _environment == null ? null : _load,
                      child: const Text('Refresh'),
                    ),
                  ],
                ),
              ],
            ],
          ),
          AppSegmentedControl(
            options: const {
              'knowledge': 'Active knowledge',
              'patches': 'Patches and checks',
            },
            selected: _showPatches ? 'patches' : 'knowledge',
            onChanged: (value) =>
                setState(() => _showPatches = value == 'patches'),
          ),
        ],
        if (widget.mobile && _environment == null)
          const Text('Configure an environment to explore its knowledge.'),
        if (_showPatches && _environment != null)
          KnowledgePatches(
            sessions: widget.sessions,
            workspaceId: widget.workspaceId,
            environmentId: _environment!,
            environments: widget.environments,
            admin: widget.admin,
            mobile: widget.mobile,
          ),
        if (!_showPatches) ...[
          if (_busy) const LinearProgressIndicator(),
          if (_error != null) Text(_error!),
          if (!_busy &&
              _error == null &&
              _environment != null &&
              _records.isEmpty)
            Text(
              _appliedSearch.isNotEmpty ||
                      _type.isNotEmpty ||
                      _status.isNotEmpty
                  ? 'No knowledge matches these filters.'
                  : _offset > 0
                  ? 'No more observations.'
                  : 'No knowledge is available for this environment yet.',
            ),
          if (!widget.mobile || (!_busy && _error == null))
            for (final record in _records)
              widget.mobile ? _observation(record) : _record(record),
          if (_offset > 0 ||
              _records.length == 50 ||
              (!widget.mobile && _records.isNotEmpty))
            AppPagination(
              hasPrevious: _offset > 0,
              hasNext: _records.length == 50,
              busy: _busy,
              onChanged: (direction) {
                _offset += direction * 50;
                _load(reset: false);
              },
            ),
        ],
      ],
    ),
  );
}
