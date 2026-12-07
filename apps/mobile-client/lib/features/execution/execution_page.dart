import '../general_testing/general_testing.dart';
import '../../widgets/app_dropdown.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/mobile_index_row.dart';
import '../../widgets/relay_search_field.dart';
import 'execution_api.dart';
import 'run_detail.dart';
import 'run_media.dart';
import 'run_status.dart';
import '../workspace/workspace_api.dart';
import '../workspace/mobile_settings_layout.dart';

class ExecutionPage extends StatefulWidget {
  const ExecutionPage({
    super.key,
    required this.sessions,
    required this.workers,
  });
  final SessionService sessions;
  final bool workers;

  @override
  State<ExecutionPage> createState() => ExecutionPageState();
}

class ExecutionPageState extends State<ExecutionPage> {
  late final ExecutionApi _api = ExecutionApi(widget.sessions);
  final _search = TextEditingController();
  List<TestRun> _runs = [];
  List<TestRun> _queue = [];
  String? _cursor;
  String? _queueCursor;
  int _queuePages = 1;
  String? _error;
  bool _loading = true;
  bool _capacityLoading = true;
  bool _newRunOpen = false;
  WorkerAvailability? _capacity;
  bool get _phone =>
      MediaQuery.sizeOf(context).width <= RelayTokens.mobileBreakpoint;
  bool _runsLoading = true;
  int _runPages = 1;
  String _query = '';
  Timer? _timer;
  Timer? _debounce;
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
    _debounce?.cancel();
    _search.dispose();
    _api.close();
    super.dispose();
  }

  Future<void> refresh() async {
    if (!widget.workers && !_runsLoading) await _load();
  }

  void _searchChanged(String query) {
    if (_query == query) return;
    _query = query;
    _revision++;
    _debounce?.cancel();
    setState(() {
      _runsLoading = true;
      _runPages = 1;
      _cursor = null;
      _runs = [];
      _error = null;
    });
    _debounce = Timer(const Duration(milliseconds: 250), _load);
  }

  Future<void> _load({bool more = false}) async {
    if (more && _runsLoading) return;
    final revision = ++_revision;
    _timer?.cancel();
    final workspace = widget.sessions.workspaceId;
    if (!widget.workers) setState(() => _runsLoading = true);
    if (widget.workers && workspace != null) {
      unawaited(_loadCapacity(workspace, revision));
    }

    try {
      final query = _query;
      var page = await _api.list(
        scope: widget.workers ? 'active' : 'all',
        search: query,
        before: more ? _cursor : null,
      );
      var loaded = 1;
      if (!widget.workers && !more) {
        while (mounted &&
            revision == _revision &&
            workspace == widget.sessions.workspaceId &&
            page.cursor != null &&
            loaded < _runPages) {
          final next = await _api.list(search: query, before: page.cursor);
          page = (items: [...page.items, ...next.items], cursor: next.cursor);
          loaded++;
        }
      }
      var queue = widget.workers ? await _api.list(scope: 'queued') : null;

      for (var page = 1; page < _queuePages && queue?.cursor != null; page++) {
        final next = await _api.list(scope: 'queued', before: queue!.cursor);
        queue = (items: [...queue.items, ...next.items], cursor: next.cursor);
      }

      if (!mounted ||
          revision != _revision ||
          workspace != widget.sessions.workspaceId) {
        return;
      }

      setState(() {
        final ids = <String>{};
        _runs = [
          for (final run in [if (more) ..._runs, ...page.items])
            if (ids.add(run.id)) run,
        ];
        if (!widget.workers) _runPages = more ? _runPages + 1 : loaded;
        _queue = queue?.items ?? [];
        _queueCursor = queue?.cursor;
        _cursor = page.cursor;
        _error = null;
        _loading = false;
      });
    } catch (_) {
      if (mounted && revision == _revision) {
        setState(() {
          _error = widget.workers && (_runs.isNotEmpty || _queue.isNotEmpty)
              ? 'Could not refresh sessions. Displayed sessions may be out of date.'
              : widget.workers
              ? 'Could not load sessions. Please try again.'
              : 'Could not load runs. Please try again.';
          _loading = false;
        });
      }
    } finally {
      if (mounted && revision == _revision) {
        if (widget.workers) {
          _timer = Timer(const Duration(seconds: 4), _load);
        } else {
          setState(() => _runsLoading = false);
        }
      }
    }
  }

  Future<void> _loadCapacity(String workspace, int revision) async {
    WorkerAvailability? snapshot;
    try {
      snapshot = await _api.availability(workspace);
    } catch (_) {
      // The session list remains usable on older servers and during capacity outages.
    }
    if (mounted && revision == _revision) {
      setState(() {
        _capacity = snapshot;
        _capacityLoading = false;
      });
    }
  }

  Future<void> _newRun() async {
    if (_newRunOpen) return;
    setState(() => _newRunOpen = true);
    try {
      await _createRun();
    } finally {
      if (mounted) setState(() => _newRunOpen = false);
    }
  }

  Future<void> _open(TestRun run) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        settings: RouteSettings(
          name: '/${widget.workers ? 'workers' : 'runs'}/${run.id}',
        ),
        builder: (_) => RunDetailPage(
          sessions: widget.sessions,
          id: run.id,
          liveView: widget.workers,
        ),
      ),
    );

    if (mounted) {
      if (widget.workers) {
        await _load();
      } else {
        await refresh();
      }
    }
  }

  Future<void> _createRun() async {
    final workspaceApi = WorkspaceApi(widget.sessions);
    List<Map<String, dynamic>> environments;

    try {
      environments = await workspaceApi.list(
        '/workspaces/${widget.sessions.workspaceId}/environments',
      );
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not load environments.')),
        );
      }
      return;
    } finally {
      workspaceApi.close();
    }

    if (!mounted) return;

    environments = environments
        .where((item) => (item['baseUrl'] as String?)?.isNotEmpty == true)
        .toList();

    String? environmentId = environments.firstOrNull?['id'] as String?;
    final form = GlobalKey<FormState>();
    var goal = '';
    var busy = false;
    String? error;
    final phone = _phone;
    Widget dialog(BuildContext context) => StatefulBuilder(
      builder: (context, update) {
        Future<void> submit() async {
          if (busy || !form.currentState!.validate()) return;
          update(() {
            busy = true;
            error = null;
          });
          try {
            final run = await _api.create(goal.trim(), environmentId!);
            if (context.mounted && ModalRoute.of(context)?.isCurrent == true) {
              Navigator.pop(context, run);
            }
          } catch (_) {
            if (context.mounted && ModalRoute.of(context)?.isCurrent == true) {
              update(() {
                busy = false;
                error =
                    'Could not start the test. Check the approved target URL.';
              });
            }
          }
        }

        final environment = AppDropdown<String>(
          initialValue: environmentId,
          decoration: const InputDecoration(labelText: 'Environment'),
          items: [
            for (final item in environments)
              DropdownMenuItem(
                value: item['id'] as String,
                child: Text(
                  item['name'] as String,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
          ],
          onChanged: busy
              ? null
              : (value) => update(() => environmentId = value),
          validator: (value) => value == null
              ? 'Configure an environment in Workspace Settings first'
              : null,
        );
        final prompt = TextFormField(
          enabled: !busy,
          onChanged: (value) => goal = value,
          minLines: phone ? 3 : null,
          maxLines: 3,
          maxLength: 4000,
          buildCounter: phone
              ? (
                  context, {
                  required currentLength,
                  required isFocused,
                  required maxLength,
                }) => currentLength > 0
                    ? Text('$currentLength / $maxLength')
                    : null
              : null,
          decoration: InputDecoration(
            labelText: 'Test goal',
            hintText: phone ? 'Describe what Relay should check' : null,
          ),
          validator: (value) => value == null || value.trim().isEmpty
              ? 'Enter a test goal'
              : null,
        );
        final target =
            environments
                    .where((item) => item['id'] == environmentId)
                    .firstOrNull?['baseUrl']
                as String?;
        final capacity = _capacity;
        final fields = Form(
          key: form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (phone) ...[
                environment,
                if (target != null) ...[
                  const SizedBox(height: 6),
                  Text(
                    target,
                    style: const TextStyle(
                      fontSize: 12,
                      color: RelayTokens.muted,
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                prompt,
                if (capacity != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    capacity.admissionSlots == 0 ||
                            ['paused', 'no-consumers'].contains(capacity.state)
                        ? 'This run will wait in the queue.'
                        : capacity.state == 'unknown'
                        ? 'Worker connection status is unavailable.'
                        : 'Scheduler slots are available. Runs still enter the queue.',
                    style: const TextStyle(
                      fontSize: 12,
                      color: RelayTokens.muted,
                    ),
                  ),
                ],
              ] else ...[
                prompt,
                environment,
              ],
              if (error != null)
                Semantics(
                  liveRegion: true,
                  child: Text(
                    error!,
                    style: const TextStyle(color: RelayTokens.error),
                  ),
                ),
            ],
          ),
        );
        final cancel = TextButton(
          onPressed: busy ? null : () => Navigator.pop(context),
          child: const Text('Cancel'),
        );
        final actionLabel = Text(busy ? 'Queuing…' : 'Start test');
        if (!phone) {
          return AlertDialog(
            title: const Text('New run'),
            content: SizedBox(
              width: 420,
              child: SingleChildScrollView(child: fields),
            ),
            actions: [
              cancel,
              TextButton(onPressed: busy ? null : submit, child: actionLabel),
            ],
          );
        }
        return PopScope(
          canPop: !busy,
          child: Theme(
            data: mobileSettingsTheme(context),
            child: SafeArea(
              top: false,
              child: Padding(
                padding: EdgeInsets.only(
                  bottom: MediaQuery.viewInsetsOf(context).bottom,
                ),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'New run',
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                          ),
                          cancel,
                        ],
                      ),
                      const SizedBox(height: 12),
                      Flexible(
                        child: SingleChildScrollView(
                          keyboardDismissBehavior:
                              ScrollViewKeyboardDismissBehavior.onDrag,
                          child: fields,
                        ),
                      ),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: busy ? null : submit,
                        child: actionLabel,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
    final run = phone
        ? await showModalBottomSheet<TestRun>(
            context: context,
            isScrollControlled: true,
            isDismissible: false,
            enableDrag: false,
            useSafeArea: true,
            builder: dialog,
          )
        : await showDialog<TestRun>(context: context, builder: dialog);

    if (run != null && mounted) {
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          settings: RouteSettings(name: '/workers/${run.id}'),
          builder: (_) => RunDetailPage(
            sessions: widget.sessions,
            id: run.id,
            liveView: true,
          ),
        ),
      );

      if (mounted) await _load();
    }
  }

  Widget _row(TestRun run) => Card(
    margin: const EdgeInsets.only(bottom: 8),
    child: ListTile(
      onTap: () => _open(run),
      title: Text(
        run.title,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontSize: 13),
      ),
      subtitle: Text(
        '#${run.shortId} · ${DateTime.parse(run.data['createdAt'] as String).toLocal().toString().substring(0, 16)}',
        style: const TextStyle(fontSize: 11, color: RelayTokens.muted),
      ),
      trailing: RunStatusBadge(status: run.status),
    ),
  );

  String? _target(TestRun run) {
    final url = run.data['targetUrl'] as String?;
    final host = url == null ? null : Uri.tryParse(url)?.host;
    return host?.isNotEmpty == true ? host : url;
  }

  Widget _workerRow(TestRun run, {bool queued = false}) {
    final target = _target(run);
    final queuedAt = formatSettingsDate(
      context,
      run.data['queuedAt'] ?? run.data['createdAt'],
    );
    return Column(
      children: [
        InkWell(
          onTap: () => _open(run),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(run.title, maxLines: 3, overflow: TextOverflow.ellipsis),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      RunStatusBadge(status: run.status),
                      if (target != null)
                        Text(
                          target,
                          style: const TextStyle(color: RelayTokens.muted),
                        ),
                      if (queued && queuedAt != null)
                        Text(
                          'Queued $queuedAt',
                          style: const TextStyle(color: RelayTokens.muted),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
        const Divider(height: 1, color: RelayTokens.border),
      ],
    );
  }

  Widget _capacitySummary() {
    final capacity = _capacity;
    final format = MaterialLocalizations.of(context).formatDecimal;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(9),
        color: RelayTokens.content,
      ),
      child: capacity == null
          ? Semantics(
              liveRegion: true,
              child: Text(
                _capacityLoading
                    ? 'Loading worker capacity…'
                    : 'Worker capacity is temporarily unavailable.',
              ),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                LayoutBuilder(
                  builder: (context, constraints) {
                    const gap = 8.0;
                    final columns =
                        (constraints.maxWidth /
                                (MediaQuery.textScalerOf(context).scale(94) +
                                    gap))
                            .floor()
                            .clamp(1, 4);
                    final width =
                        (constraints.maxWidth - (columns - 1) * gap) / columns;
                    return Wrap(
                      spacing: gap,
                      runSpacing: 10,
                      children: [
                        for (final (label, value) in [
                          ('Available slots', capacity.admissionSlots),
                          ('Occupied here', capacity.occupiedSlots),
                          ('Workspace limit', capacity.slotLimit),
                          ('Queued here', capacity.queuedRuns),
                        ])
                          SizedBox(
                            width: width,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  label,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: RelayTokens.muted,
                                  ),
                                ),
                                Text(
                                  format(value),
                                  style: Theme.of(context).textTheme.titleLarge,
                                ),
                              ],
                            ),
                          ),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 8),
                Text(
                  capacity.message,
                  style: const TextStyle(
                    color: RelayTokens.muted,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
    );
  }

  Future<void> _openGeneralTests() async {
    final api = WorkspaceApi(widget.sessions);
    try {
      final workspaces = await api.list('/workspaces');
      final workspace = workspaces.firstWhere(
        (item) => item['id'] == widget.sessions.workspaceId,
      );
      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => Scaffold(
            appBar: AppBar(title: const Text('General tests')),
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: GeneralTesting(
                sessions: widget.sessions,
                workspaceId: widget.sessions.workspaceId!,
                admin: workspace['role'] == 'admin',
              ),
            ),
          ),
        ),
      );
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      api.close();
    }
  }

  Widget _generalTestsAction() => TextButton(
    onPressed: _openGeneralTests,
    child: const Text('General tests and schedules'),
  );

  Widget _newRunAction() => OutlinedButton(
    onPressed: _newRunOpen ? null : _newRun,
    style: _phone && !widget.workers
        ? OutlinedButton.styleFrom(
            minimumSize: const Size(0, 44),
            side: const BorderSide(color: RelayTokens.border),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
          )
        : null,
    child: const Text('New run'),
  );

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (!widget.workers && _phone) ...[
        RelaySearchField(
          controller: _search,
          placeholder: 'Search runs…',
          onChanged: _searchChanged,
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [_generalTestsAction(), _newRunAction()],
        ),
      ] else ...[
        if (!widget.workers) _generalTestsAction(),
        Row(
          children: [
            Expanded(
              child: widget.workers
                  ? Text(
                      'Execution capacity',
                      style: Theme.of(context).textTheme.titleMedium,
                    )
                  : TextField(
                      controller: _search,
                      decoration: const InputDecoration(
                        hintText: 'Search runs',
                        prefixIcon: Icon(LucideIcons.search),
                      ),
                      onChanged: _searchChanged,
                    ),
            ),
            const SizedBox(width: 12),
            if (widget.workers && _phone)
              FilledButton(
                onPressed: _newRunOpen ? null : _newRun,
                style: FilledButton.styleFrom(
                  minimumSize: const Size(0, 44),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  textStyle: Theme.of(context).textTheme.labelLarge,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: const Text('New run'),
              )
            else
              _newRunAction(),
          ],
        ),
      ],
      SizedBox(height: widget.workers || _phone ? 12 : 20),
      if (widget.workers) ...[_capacitySummary(), const SizedBox(height: 16)],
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
              onPressed: widget.workers
                  ? _load
                  : (_runsLoading ? null : refresh),
              child: const Text('Retry'),
            ),
          ],
        ),
      if (widget.workers && _loading)
        const Center(child: CircularProgressIndicator()),
      if (!widget.workers && _runsLoading && _runs.isNotEmpty)
        const LinearProgressIndicator(
          minHeight: 2,
          semanticsLabel: 'Refreshing runs',
        ),
      if (widget.workers) ...[
        const Text(
          'Active sessions',
          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
        ),
        if (!_loading && _error == null && _runs.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Text(
              'No active sessions in this workspace.',
              style: TextStyle(color: RelayTokens.muted),
            ),
          ),
        if (_phone)
          ..._runs.map(_workerRow)
        else
          LayoutBuilder(
            builder: (context, constraints) {
              final columns = constraints.maxWidth > 1000
                  ? 3
                  : constraints.maxWidth > 650
                  ? 2
                  : 1;
              final width =
                  (constraints.maxWidth - (columns - 1) * 16) / columns;

              return Wrap(
                spacing: 16,
                runSpacing: 16,
                children: _runs
                    .map(
                      (run) => SizedBox(
                        width: width,
                        child: Card(
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text('Session #${run.shortId}'),
                                    ),
                                    RunStatusBadge(status: run.status),
                                  ],
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 12,
                                  ),
                                  child: Text(
                                    run.title,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                RunMedia(api: _api, run: run),
                                TextButton(
                                  onPressed: () => _open(run),
                                  child: const Text('Observe session'),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    )
                    .toList(),
              );
            },
          ),
        const SizedBox(height: 18),
        const Text(
          'Queue',
          style: TextStyle(fontWeight: FontWeight.w600, fontSize: 18),
        ),
        const SizedBox(height: 12),
        if (!_loading && _error == null && _queue.isEmpty)
          const Text(
            'No runs in the queue.',
            style: TextStyle(color: RelayTokens.muted),
          ),
        ..._queue.map(
          (run) => _phone ? _workerRow(run, queued: true) : _row(run),
        ),
        if (_queueCursor != null)
          TextButton(
            onPressed: () {
              _queuePages++;
              _load();
            },
            child: const Text('Load more queued tests'),
          ),
      ] else ...[
        if (_runs.isEmpty && _error == null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  liveRegion: true,
                  child: Text(
                    _runsLoading
                        ? 'Loading runs…'
                        : _query.trim().isEmpty
                        ? 'No runs in this workspace.'
                        : 'No matching runs.',
                    style: const TextStyle(color: RelayTokens.muted),
                  ),
                ),
                if (!_runsLoading && _query.trim().isNotEmpty)
                  TextButton(
                    onPressed: () {
                      _search.clear();
                      _searchChanged('');
                    },
                    child: const Text('Clear search'),
                  ),
              ],
            ),
          ),
        for (final run in _runs)
          if (_phone)
            MobileIndexRow(
              key: ValueKey(run.id),
              title: run.title,
              metadata: [
                '#${run.shortId}',
                ?formatSettingsDate(context, run.data['createdAt']),
              ].join(' · '),
              status: RunStatusBadge(status: run.status, compact: true),
              onTap: () => _open(run),
            )
          else
            _row(run),
      ],
      if (!widget.workers && _cursor != null)
        Center(
          child: TextButton(
            onPressed: _runsLoading ? null : () => _load(more: true),
            child: const Text('Load more'),
          ),
        ),
    ],
  );
}
