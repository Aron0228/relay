import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'features/workspace/workspace_api.dart';
import 'features/workspace/workspace_avatar.dart';
import 'features/workspace/workspace_settings.dart';
import 'features/workspace/workspace_selection.dart';
import 'features/workspace/workspace_create.dart';
import 'theme.dart';
import 'session_service.dart';
import 'features/execution/execution_page.dart';
import 'features/issues/issues_page.dart';
import 'features/assistant/assistant_page.dart';
import 'features/dashboard/dashboard_page.dart';

const _navigation = [
  (
    group: 'Workspace',
    items: [
      (name: 'Overview', icon: LucideIcons.textAlignStart),
      (name: 'Assistant', icon: LucideIcons.sparkle),
      (name: 'Workspace Settings', icon: LucideIcons.settings),
    ],
  ),
  (
    group: 'Testing',
    items: [
      (name: 'Workers', icon: LucideIcons.bot),
      (name: 'Runs', icon: LucideIcons.play),
      (name: 'Issues', icon: LucideIcons.circleDot),
      (name: 'Pull Requests', icon: LucideIcons.gitPullRequest),
    ],
  ),
];

class WorkspaceShell extends StatefulWidget {
  const WorkspaceShell({
    super.key,
    required this.profile,
    this.sessions,
    required this.onSignOut,
    this.busy = false,
    this.error,
  });

  final Map<String, dynamic> profile;
  final SessionService? sessions;
  final VoidCallback onSignOut;
  final bool busy;
  final String? error;

  @override
  State<WorkspaceShell> createState() => _WorkspaceShellState();
}

enum _WorkspacePicker { selectionRequired, switching, hidden }

class _WorkspaceShellState extends State<WorkspaceShell> {
  var _assistantKey = GlobalKey<AssistantPageState>();
  var _dashboardKey = GlobalKey<DashboardPageState>();
  final _issuesKey = GlobalKey<IssuesPageState>();
  final _pullRequestsKey = GlobalKey<IssuesPageState>();
  final _runsKey = GlobalKey<ExecutionPageState>();
  final _scaffoldKey = GlobalKey<ScaffoldState>();
  final _searchController = TextEditingController();
  String _selected = 'Overview';
  bool _assistantCanStartNew = false;
  WorkspaceApi? _workspaceApi;
  List<Map<String, dynamic>> _workspaces = [];
  bool _workspaceReady = false;
  bool _workspaceMenuOpen = false;
  _WorkspacePicker _workspacePicker = _WorkspacePicker.selectionRequired;
  String? _workspaceError;
  Map<String, dynamic>? get _workspace => _workspaces
      .where((item) => item['id'] == widget.sessions?.workspaceId)
      .firstOrNull;

  @override
  void initState() {
    super.initState();

    if (widget.sessions != null) {
      _workspaceApi = WorkspaceApi(widget.sessions!);
      _initializeWorkspaces();
    }
  }

  Future<void> _initializeWorkspaces() async {
    await widget.sessions!.restoreWorkspaceSelection();
    await _loadWorkspaces();
  }

  Future<void> _chooseWorkspace(String id) async {
    final previous = widget.sessions!.workspaceId;
    await widget.sessions!.selectWorkspace(id);

    if (mounted) {
      setState(() {
        if (previous != id) {
          _dashboardKey = GlobalKey<DashboardPageState>();
          _assistantKey = GlobalKey<AssistantPageState>();
        }
        _workspacePicker = _WorkspacePicker.hidden;
        _selected = 'Overview';
        _assistantCanStartNew = false;
      });
    }
  }

  Future<void> _createWorkspace() async {
    final id = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => WorkspaceCreate(sessions: widget.sessions!),
      ),
    );

    if (id == null || !mounted) return;

    await _loadWorkspaces();
    await _chooseWorkspace(id);
  }

  Future<void> _loadWorkspaces() async {
    try {
      final workspaces = await _workspaceApi!.list('/workspaces');

      final validSelection = workspaces.any(
        (item) => item['id'] == widget.sessions!.workspaceId,
      );

      if (!validSelection) await widget.sessions!.selectWorkspace(null);
      if (!mounted) return;

      setState(() {
        _workspaces = workspaces;
        if (!validSelection) {
          _workspacePicker = _WorkspacePicker.selectionRequired;
        }
        _workspaceReady = true;
        _workspaceError = null;
      });
    } catch (_) {
      if (mounted) {
        setState(
          () =>
              _workspaceError = 'Could not load workspaces. Please try again.',
        );
      }
    }
  }

  String _query = '';
  bool _collapsed = false;
  bool _searching = false;

  String get _name => (widget.profile['name'] ?? 'GitHub account').toString();
  String get _email =>
      (widget.profile['email'] ?? 'Signed in with GitHub').toString();

  @override
  void dispose() {
    _searchController.dispose();
    _workspaceApi?.close();

    super.dispose();
  }

  void _select(String name, bool mobile) {
    setState(() {
      if (_selected != name) _assistantCanStartNew = false;
      _selected = name;
    });

    if (mobile) Navigator.of(context).pop();
  }

  void _search() {
    setState(() {
      _collapsed = false;
      _searching = !_searching;
      _query = '';
      _searchController.clear();
    });
  }

  Widget _sidebar(bool mobile) {
    final collapsed = _collapsed && !mobile;
    final items = _navigation.expand((group) => group.items);
    final hasResults = items.any(
      (item) => item.name.toLowerCase().contains(_query.toLowerCase()),
    );

    return SizedBox(
      width: collapsed
          ? RelayTokens.sidebarCollapsedWidth
          : RelayTokens.sidebarWidth,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16),
        child: Column(
          children: [
            if (collapsed)
              Column(
                children: [
                  IconButton(
                    tooltip: 'Expand sidebar',
                    onPressed: () => setState(() => _collapsed = false),
                    icon: const Icon(LucideIcons.panelLeft),
                  ),
                  IconButton(
                    tooltip: 'Search navigation',
                    onPressed: _search,
                    icon: const Icon(LucideIcons.search),
                  ),
                ],
              )
            else
              Row(
                children: [
                  SvgPicture.asset(
                    'assets/relay-icon.svg',
                    width: 32,
                    height: 32,
                    semanticsLabel: 'Relay',
                  ),
                  const Spacer(),
                  IconButton(
                    tooltip: 'Search navigation',
                    onPressed: _search,
                    icon: const Icon(LucideIcons.search),
                  ),
                  IconButton(
                    tooltip: mobile ? 'Close menu' : 'Collapse sidebar',
                    onPressed: () {
                      if (mobile) {
                        Navigator.of(context).pop();
                      } else {
                        setState(() => _collapsed = true);
                      }
                    },
                    icon: Icon(mobile ? LucideIcons.x : LucideIcons.panelLeft),
                  ),
                ],
              ),
            if (widget.sessions != null) ...[
              const SizedBox(height: 12),
              PopupMenuButton<String>(
                tooltip: 'Switch workspace',
                onOpened: () => setState(() => _workspaceMenuOpen = true),
                onCanceled: () => setState(() => _workspaceMenuOpen = false),
                onSelected: (id) {
                  setState(() => _workspaceMenuOpen = false);
                  if (mobile) Navigator.pop(context);

                  if (id == '_all') {
                    setState(
                      () => _workspacePicker = _WorkspacePicker.switching,
                    );
                  } else if (id == '_create') {
                    _createWorkspace();
                  } else {
                    _chooseWorkspace(id);
                  }
                },
                itemBuilder: (_) => [
                  for (final workspace in _workspaces)
                    PopupMenuItem(
                      value: workspace['id'] as String,
                      child: Row(
                        children: [
                          WorkspaceAvatar(
                            name: workspace['name'] as String,
                            url: workspace['avatarUrl'] as String?,
                            sessions: widget.sessions,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(workspace['name'] as String),
                                Text(
                                  '${workspace['memberCount'] ?? 1} members · ${workspace['isOwner'] == true ? 'Owner' : workspace['role']}',
                                  style: const TextStyle(fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          if (workspace['id'] == widget.sessions!.workspaceId)
                            const Icon(LucideIcons.check, size: 16),
                        ],
                      ),
                    ),
                  const PopupMenuDivider(),
                  const PopupMenuItem(
                    value: '_all',
                    child: Text('All workspaces'),
                  ),
                  const PopupMenuItem(
                    value: '_create',
                    child: Text('Create workspace'),
                  ),
                ],
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Row(
                    children: [
                      if (_workspace != null)
                        WorkspaceAvatar(
                          name: _workspace!['name'] as String,
                          url: _workspace!['avatarUrl'] as String?,
                          sessions: widget.sessions,
                        ),
                      if (!collapsed) ...[
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                _workspace?['name'] as String? ?? 'Workspaces',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                _workspace?['isOwner'] == true
                                    ? 'Owner'
                                    : _workspace?['role'] as String? ?? '',
                                style: const TextStyle(fontSize: 11),
                              ),
                            ],
                          ),
                        ),
                        Icon(
                          _workspaceMenuOpen
                              ? LucideIcons.chevronUp
                              : LucideIcons.chevronDown,
                          size: 16,
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ],
            const SizedBox(height: RelayTokens.medium),
            if (_searching && !collapsed)
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: TextField(
                  controller: _searchController,
                  autofocus: true,
                  decoration: const InputDecoration(
                    labelText: 'Search navigation',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                  onChanged: (value) => setState(() => _query = value),
                ),
              ),
            Expanded(
              child: ListView(
                children: [
                  for (final group in _navigation) ...[
                    if (!collapsed)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
                        child: Text(
                          group.group,
                          style: const TextStyle(
                            color: RelayTokens.muted,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    for (final item in group.items)
                      if (item.name.toLowerCase().contains(
                        _query.toLowerCase(),
                      ))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: Semantics(
                            selected: _selected == item.name,
                            child: Tooltip(
                              message: item.name,
                              child: Material(
                                color: _selected == item.name
                                    ? RelayTokens.primaryHover
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(8),
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(8),
                                  onTap: () => _select(item.name, mobile),
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 12,
                                    ),
                                    child: Row(
                                      mainAxisAlignment: collapsed
                                          ? MainAxisAlignment.center
                                          : MainAxisAlignment.start,
                                      children: [
                                        Icon(
                                          item.icon,
                                          color: _selected == item.name
                                              ? RelayTokens.onPrimary
                                              : RelayTokens.text,
                                          size: 22,
                                          semanticLabel: collapsed
                                              ? item.name
                                              : null,
                                        ),
                                        if (!collapsed) ...[
                                          const SizedBox(width: 12),
                                          Expanded(
                                            child: Text(
                                              item.name,
                                              style: TextStyle(
                                                color: _selected == item.name
                                                    ? RelayTokens.onPrimary
                                                    : RelayTokens.text,
                                                fontSize: 14,
                                                fontWeight: FontWeight.w500,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                    const SizedBox(height: 20),
                  ],
                  if (!hasResults)
                    const Text(
                      'No pages found.',
                      style: TextStyle(color: RelayTokens.muted),
                    ),
                ],
              ),
            ),
            PopupMenuButton<String>(
              tooltip: 'Account menu',
              enabled: !widget.busy,
              onSelected: (_) => widget.onSignOut(),
              itemBuilder: (_) => [
                const PopupMenuItem(value: 'sign-out', child: Text('Sign out')),
              ],
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  mainAxisAlignment: collapsed
                      ? MainAxisAlignment.center
                      : MainAxisAlignment.start,
                  children: [
                    CircleAvatar(
                      radius: 18,
                      foregroundImage: widget.profile['avatarUrl'] != null
                          ? NetworkImage(widget.profile['avatarUrl'] as String)
                          : null,
                      onForegroundImageError:
                          widget.profile['avatarUrl'] != null
                          ? (error, stackTrace) {}
                          : null,
                      backgroundColor: RelayTokens.text,
                      foregroundColor: RelayTokens.buttonText,
                      child: Text(_name.isEmpty ? 'G' : _name[0].toUpperCase()),
                    ),
                    if (!collapsed) ...[
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              _name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            const SizedBox(height: 5),
                            Text(
                              _email,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: RelayTokens.muted,
                                fontSize: 12,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _content(bool mobile) {
    final assistant = _selected == 'Assistant' && _workspace != null;
    final overview = _selected == 'Overview' && _workspace != null;
    final refreshIndex =
        mobile &&
        _workspace != null &&
        ['Issues', 'Pull Requests', 'Runs'].contains(_selected);
    final sectionSpacing = EdgeInsets.only(top: mobile ? 0 : 24);
    Widget content = assistant
        ? AssistantPage(
            key: _assistantKey,
            mobile: mobile,
            sessions: widget.sessions!,
            onCanStartNewChanged: (enabled) {
              setState(() => _assistantCanStartNew = enabled);
            },
          )
        : SingleChildScrollView(
            physics: (mobile && overview) || refreshIndex
                ? const AlwaysScrollableScrollPhysics()
                : null,
            padding: mobile ? const EdgeInsets.all(16) : EdgeInsets.zero,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (!mobile)
                  Text(
                    _selected,
                    style: const TextStyle(
                      fontSize: 32,
                      fontWeight: FontWeight.w600,
                      letterSpacing: -1,
                    ),
                  ),
                if (widget.sessions != null && _workspaceError != null)
                  TextButton(
                    onPressed: _loadWorkspaces,
                    child: Text(_workspaceError!),
                  ),
                if (widget.sessions != null &&
                    _workspaceReady &&
                    (_workspace == null || _selected == 'Workspace Settings'))
                  Padding(
                    padding: sectionSpacing,
                    child: WorkspaceSettings(
                      key: ValueKey(
                        '${_workspace?['id']}-${_workspace?['role']}',
                      ),
                      sessions: widget.sessions!,
                      workspace: _workspace,
                      profileAvatarUrl: widget.profile['avatarUrl'] as String?,
                      mobile: mobile,
                      currentWorkspace: () => _workspace,
                      onChanged: _loadWorkspaces,
                    ),
                  ),
                if (overview)
                  Padding(
                    padding: sectionSpacing,
                    child: DashboardPage(
                      key: _dashboardKey,
                      sessions: widget.sessions!,
                      admin:
                          _workspace?['role'] == 'admin' ||
                          _workspace?['isOwner'] == true,
                      showRefresh: !mobile,
                    ),
                  ),
                if (_workspace != null &&
                    (_selected == 'Workers' || _selected == 'Runs'))
                  Padding(
                    padding: sectionSpacing,
                    child: ExecutionPage(
                      key: _selected == 'Runs'
                          ? _runsKey
                          : ValueKey('${widget.sessions!.workspaceId}-Workers'),
                      sessions: widget.sessions!,
                      workers: _selected == 'Workers',
                    ),
                  ),
                if (_workspace != null &&
                    (_selected == 'Issues' || _selected == 'Pull Requests'))
                  Padding(
                    padding: sectionSpacing,
                    child: IssuesPage(
                      key: _selected == 'Issues'
                          ? _issuesKey
                          : _pullRequestsKey,
                      sessions: widget.sessions!,
                      pullRequests: _selected == 'Pull Requests',
                    ),
                  ),
                if (widget.error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: RelayTokens.medium),
                    child: Semantics(
                      liveRegion: true,
                      child: Text(
                        widget.error!,
                        style: const TextStyle(color: RelayTokens.error),
                      ),
                    ),
                  ),
              ],
            ),
          );

    if (mobile && overview) {
      content = RefreshIndicator(onRefresh: _refreshOverview, child: content);
    } else if (refreshIndex) {
      content = RefreshIndicator(onRefresh: _refreshIndex, child: content);
    }

    if (mobile) return SizedBox.expand(child: content);

    return Container(
      margin: const EdgeInsets.fromLTRB(0, 8, 8, 8),
      padding: EdgeInsets.all(assistant ? 0 : RelayTokens.large),
      decoration: BoxDecoration(
        color: RelayTokens.content,
        border: Border.all(color: RelayTokens.border),
        borderRadius: BorderRadius.circular(RelayTokens.radius),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: SizedBox.expand(child: content),
      ),
    );
  }

  Future<void> _refreshOverview() async {
    await _dashboardKey.currentState?.refresh();
  }

  Future<void> _refreshIndex() async {
    await switch (_selected) {
      'Issues' => _issuesKey.currentState?.refresh(),
      'Pull Requests' => _pullRequestsKey.currentState?.refresh(),
      'Runs' => _runsKey.currentState?.refresh(),
      _ => null,
    };
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final mobile = constraints.maxWidth <= RelayTokens.mobileBreakpoint;

      if (widget.sessions != null && !_workspaceReady) {
        return Scaffold(
          appBar: AppBar(title: const Text('Workspaces')),
          body: Center(
            child: _workspaceError == null
                ? const CircularProgressIndicator()
                : TextButton(
                    onPressed: _loadWorkspaces,
                    child: Text(_workspaceError!),
                  ),
          ),
        );
      }

      if (widget.sessions != null &&
          (_workspacePicker != _WorkspacePicker.hidden || _workspace == null)) {
        final currentId = _workspace?['id'] as String?;
        return WorkspaceSelection(
          sessions: widget.sessions!,
          workspaces: _workspaces,
          onSelect: _chooseWorkspace,
          onCreate: _createWorkspace,
          onRefresh: _loadWorkspaces,
          onSignOut: widget.onSignOut,
          onBack:
              _workspacePicker == _WorkspacePicker.switching &&
                  currentId != null
              ? () => _chooseWorkspace(currentId)
              : null,
          name: _name,
        );
      }

      return Scaffold(
        key: _scaffoldKey,
        appBar: mobile
            ? AppBar(
                title: Text(
                  _selected,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                centerTitle: true,
                backgroundColor: RelayTokens.background,
                surfaceTintColor: Colors.transparent,
                scrolledUnderElevation: 0,
                shape: const Border(
                  bottom: BorderSide(color: RelayTokens.border),
                ),
                actions: [
                  if (_selected == 'Assistant' && _workspace != null) ...[
                    IconButton(
                      tooltip: 'Conversation history',
                      onPressed: () =>
                          _assistantKey.currentState?.showConversationHistory(),
                      icon: const Icon(LucideIcons.history, size: 20),
                    ),
                    IconButton(
                      tooltip: 'New conversation',
                      onPressed: _assistantCanStartNew
                          ? () => _assistantKey.currentState
                                ?.startNewConversation()
                          : null,
                      icon: const Icon(LucideIcons.plus, size: 21),
                    ),
                  ],
                  if (_selected == 'Overview' && _workspace != null)
                    IconButton(
                      tooltip: 'Refresh dashboard',
                      onPressed: _refreshOverview,
                      icon: const Icon(LucideIcons.refreshCw, size: 18),
                    ),
                  if (_workspace != null &&
                      ['Issues', 'Pull Requests', 'Runs'].contains(_selected))
                    IconButton(
                      tooltip: 'Refresh ${_selected.toLowerCase()}',
                      onPressed: _refreshIndex,
                      icon: const Icon(LucideIcons.refreshCw, size: 18),
                    ),
                ],
                leading: IconButton(
                  tooltip: 'Open menu',
                  icon: const Icon(LucideIcons.menu),
                  onPressed: () => _scaffoldKey.currentState?.openDrawer(),
                ),
              )
            : null,
        drawer: mobile
            ? Drawer(
                width: RelayTokens.sidebarWidth,
                backgroundColor: RelayTokens.background,
                child: SafeArea(child: _sidebar(true)),
              )
            : null,
        body: SafeArea(
          child: Row(
            children: [
              if (!mobile) _sidebar(false),
              Expanded(child: _content(mobile)),
            ],
          ),
        ),
      );
    },
  );
}
