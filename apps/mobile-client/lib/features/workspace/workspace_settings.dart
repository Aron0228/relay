import '../general_testing/general_testing.dart';
import '../../widgets/app_dropdown.dart';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import 'workspace_api.dart';
import 'environment_knowledge.dart';
import 'workspace_environment_form.dart';
import 'workspace_github_settings.dart';
import 'workspace_side_panel.dart';
import 'workspace_image_field.dart';
import 'workspace_avatar.dart';
import '../../theme.dart';
import 'mobile_settings_layout.dart';

class WorkspaceSettings extends StatefulWidget {
  const WorkspaceSettings({
    super.key,
    required this.sessions,
    required this.workspace,
    required this.onChanged,
    this.api,
    this.mobile = false,
    this.currentWorkspace,
    this.profileAvatarUrl,
  });
  final WorkspaceApi? api;
  final bool mobile;
  final Map<String, dynamic>? Function()? currentWorkspace;
  final SessionService sessions;
  final String? profileAvatarUrl;
  final Map<String, dynamic>? workspace;
  final Future<void> Function() onChanged;

  @override
  State<WorkspaceSettings> createState() => _WorkspaceSettingsState();
}

class _WorkspaceSettingsState extends State<WorkspaceSettings> {
  late final _name = TextEditingController(
    text: _workspace?['name'] as String? ?? '',
  );
  final _detailsForm = GlobalKey<FormState>();
  late final _api = widget.api ?? WorkspaceApi(widget.sessions);
  List<Map<String, dynamic>> _members = [], _sent = [], _environments = [];
  bool _busy = false;
  int _tab = 0;
  final _revision = ValueNotifier(0);
  bool _mobileRouteOpen = false;
  Map<String, dynamic>? get _workspace => widget.currentWorkspace == null
      ? widget.workspace
      : widget.currentWorkspace!();

  void _update(VoidCallback fn) {
    setState(fn);
    if (_mobileRouteOpen) _revision.value++;
  }

  String? _error;
  bool get _owner => _workspace?['isOwner'] == true;
  bool get _admin => _workspace?['role'] == 'admin';
  String get _path => '/workspaces/${_workspace!['id']}';

  @override
  void initState() {
    super.initState();
    _perform(_load);
  }

  @override
  void dispose() {
    _name.dispose();
    _api.close();
    _revision.dispose();
    super.dispose();
  }

  Future<void> _refreshWorkspace() async {
    await widget.onChanged();
    if (mounted && _mobileRouteOpen) _revision.value++;
  }

  Future<void> _perform(Future<void> Function() action) async {
    _update(() {
      _busy = true;
      _error = null;
    });

    try {
      await action();
    } catch (error) {
      if (mounted) {
        _update(
          () => _error = error.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      if (mounted) _update(() => _busy = false);
    }
  }

  Future<void> _load() async {
    final members = _workspace == null
        ? <Map<String, dynamic>>[]
        : await _api.list('$_path/members');
    final environments = _workspace == null
        ? <Map<String, dynamic>>[]
        : await _api.list('$_path/environments');
    final sent = _admin
        ? await _api.list('$_path/invitations')
        : <Map<String, dynamic>>[];

    if (mounted) {
      _update(() {
        _members = members;
        _environments = environments;
        _sent = sent;
      });
    }
  }

  Future<Map<String, String>?> _form(String title, Map<String, String> fields) {
    final values = Map<String, String>.of(fields);
    final formKey = GlobalKey<FormState>();
    return showWorkspaceSidePanel<Map<String, String>>(
      context: context,
      title: title,
      builder: (context) => Form(
        key: formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final field in fields.entries)
              Padding(
                padding: const EdgeInsets.only(bottom: 24),
                child: TextFormField(
                  initialValue: field.value,
                  onSaved: (value) => values[field.key] = value!.trim(),
                  decoration: InputDecoration(
                    labelText: field.key,
                    suffixIcon: field.key == 'E-mail'
                        ? const Tooltip(
                            message:
                                'Use an email address verified on your GitHub account.',
                            child: Icon(LucideIcons.info, size: 18),
                          )
                        : null,
                  ),
                  validator: (value) =>
                      value?.trim().isNotEmpty == true ? null : 'Required',
                ),
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                FilledButton(
                  onPressed: () {
                    final form = formKey.currentState!;
                    if (form.validate()) {
                      form.save();
                      Navigator.pop(context, values);
                    }
                  },
                  child: const Text('Save'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Future<bool> _confirm(String title) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Confirm'),
            ),
          ],
        ),
      ) ??
      false;

  Future<void> _edit() async {
    if (!_detailsForm.currentState!.validate()) return;

    await _perform(() async {
      await _api.request('PATCH', _path, {'name': _name.text.trim()});
      await _refreshWorkspace();
    });
  }

  Future<void> _environment([Map<String, dynamic>? environment]) async {
    List<Map<String, dynamic>>? repositories;

    await _perform(() async {
      final connection =
          await _api.request('GET', '$_path/github') as Map<String, dynamic>;
      repositories = (connection['repositories'] as List)
          .cast<Map<String, dynamic>>();
    });

    if (!mounted || repositories == null) return;

    final saved = await showWorkspaceSidePanel<bool>(
      context: context,
      title: environment == null ? 'New environment' : 'Edit environment',
      builder: (_) => WorkspaceEnvironmentForm(
        api: _api,
        workspacePath: _path,
        repositories: repositories!,
        environment: environment,
      ),
    );

    if (saved == true && mounted) await _perform(_load);
  }

  Future<void> _invite() async {
    final data = await _form('Invite member', {'E-mail': ''});

    if (data == null || !mounted) return;

    await _perform(() async {
      await _api.request('POST', '$_path/invitations', {
        'email': data['E-mail'],
      });
      await _load();
    });
  }

  Future<void> _editMember(Map<String, dynamic> member) async {
    var role = member['role'] as String;
    final action = await showWorkspaceSidePanel<String>(
      context: context,
      title: member['username'] as String,
      builder: (context) => StatefulBuilder(
        builder: (context, update) => Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AppDropdown<String>(
              initialValue: role,
              decoration: const InputDecoration(labelText: 'Role'),
              items: const [
                DropdownMenuItem(value: 'member', child: Text('Member')),
                DropdownMenuItem(value: 'admin', child: Text('Admin')),
              ],
              onChanged: (value) => update(() => role = value!),
            ),
            const SizedBox(height: 24),
            FilledButton(
              onPressed: () => Navigator.pop(context, 'save'),
              child: const Text('Save changes'),
            ),
            const SizedBox(height: 40),
            const Divider(),
            const SizedBox(height: 24),
            const Text('Remove their access to this workspace.'),
            const SizedBox(height: 16),
            OutlinedButton(
              onPressed: () => Navigator.pop(context, 'remove'),
              child: const Text(
                'Remove member',
                style: TextStyle(color: RelayTokens.error),
              ),
            ),
          ],
        ),
      ),
    );

    if (action == null || !mounted) return;

    if (action == 'remove') {
      await _remove(
        '$_path/members/${member['userId']}',
        'Remove this member?',
        refreshWorkspace: true,
      );
    } else {
      await _perform(() async {
        await _api.request('PATCH', '$_path/members/${member['userId']}', {
          'role': role,
        });
        await _refreshWorkspace();
        if (mounted) await _load();
      });
    }
  }

  Future<void> _remove(
    String path,
    String question, {
    bool refreshWorkspace = false,
  }) async {
    if (!await _confirm(question) || !mounted) return;

    await _perform(() async {
      await _api.request('DELETE', path);
      if (refreshWorkspace) {
        final leavesWorkspace =
            path == _path || path == '$_path/members/${widget.sessions.userId}';
        if (mounted && _mobileRouteOpen && leavesWorkspace) {
          Navigator.of(context).pop();
        }
        if (!leavesWorkspace && mounted) await _load();
        await _refreshWorkspace();
      } else {
        await _load();
      }
    });
  }

  Widget _heading(String text) => Padding(
    padding: EdgeInsets.only(
      top: widget.mobile ? 14 : 24,
      bottom: widget.mobile ? 8 : 12,
    ),
    child: Text(text, style: Theme.of(context).textTheme.titleMedium),
  );

  Widget _settingRow(String title, Widget control) => Padding(
    padding: EdgeInsets.symmetric(vertical: widget.mobile ? 10 : 20),
    child: LayoutBuilder(
      builder: (context, constraints) {
        final label = Text(
          title,
          style: Theme.of(context).textTheme.titleSmall,
        );

        if (constraints.maxWidth < 650) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [label, const SizedBox(height: 16), control],
          );
        }

        return Row(
          children: [
            Expanded(child: label),
            const SizedBox(width: 24),
            SizedBox(width: 400, child: control),
          ],
        );
      },
    ),
  );

  Widget _generalTab() => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (!widget.mobile) ...[
        _heading('Workspace details'),
        const Text(
          'Manage your workspace’s name and image.',
          style: TextStyle(color: RelayTokens.muted, fontSize: 13),
        ),
        const SizedBox(height: 12),
      ],
      if (!_admin) ...[
        Row(
          children: [
            WorkspaceAvatar(
              name: _workspace!['name'] as String,
              url: _workspace!['avatarUrl'] as String?,
              sessions: widget.sessions,
              size: 48,
            ),
            const SizedBox(width: 16),
            Expanded(child: Text(_workspace!['name'] as String)),
          ],
        ),
        const SizedBox(height: 16),
        const Text('Workspace details can be changed by an admin.'),
      ],
      if (_admin) ...[
        _settingRow(
          'Workspace image',
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              WorkspaceImageField(
                key: ValueKey(_workspace!['avatarUrl']),
                sessions: widget.sessions,
                name: _workspace!['name'] as String,
                url: _workspace!['avatarUrl'] as String?,
                previewSize: widget.mobile ? 52 : 88,
                onChanged: (image) {
                  if (image == null) return;

                  _perform(() async {
                    await _api.uploadAvatar(
                      _workspace!['id'] as String,
                      image.bytes,
                      image.contentType,
                    );
                    await _refreshWorkspace();
                  });
                },
              ),
              if (_workspace!['avatarUrl'] != null)
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => _perform(() async {
                          await _api.request('DELETE', '$_path/avatar');
                          await _refreshWorkspace();
                        }),
                  child: const Text('Remove image'),
                ),
            ],
          ),
        ),
        Divider(height: 1, color: widget.mobile ? RelayTokens.border : null),
        Form(
          key: _detailsForm,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _settingRow(
                'Workspace name',
                TextFormField(
                  controller: _name,
                  maxLength: 100,
                  decoration: const InputDecoration(
                    counterText: '',
                    hintText: 'Workspace name',
                  ),
                  validator: (value) =>
                      value?.trim().isNotEmpty == true ? null : 'Required',
                ),
              ),
              Divider(
                height: 1,
                color: widget.mobile ? RelayTokens.border : null,
              ),
              const SizedBox(height: 16),
              Align(
                alignment: Alignment.centerRight,
                child: FilledButton(
                  onPressed: _busy ? null : _edit,
                  child: const Text('Save changes'),
                ),
              ),
            ],
          ),
        ),
        SizedBox(height: widget.mobile ? 24 : 40),
        const Divider(),
        _heading(widget.mobile ? 'Danger zone' : 'Delete workspace'),
        const Text(
          'Remove access to this workspace. Previous runs are retained.',
          style: TextStyle(color: RelayTokens.muted, fontSize: 13),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: _busy
              ? null
              : () => _remove(
                  _path,
                  'Delete workspace? Existing history will be retained.',
                  refreshWorkspace: true,
                ),
          child: const Text(
            'Delete workspace',
            style: TextStyle(color: RelayTokens.error),
          ),
        ),
      ],
    ],
  );

  Widget _membersTab() => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (widget.mobile)
        _mobileAction('Invite member', _admin ? _invite : null)
      else
        Row(
          children: [
            Expanded(child: _heading('Members')),
            if (_admin)
              FilledButton(
                onPressed: _busy ? null : _invite,
                child: const Text('Invite member'),
              ),
          ],
        ),
      if (widget.mobile)
        _memberRows()
      else
        Container(
          decoration: BoxDecoration(
            border: Border.all(color: RelayTokens.border),
            borderRadius: BorderRadius.circular(10),
          ),
          child: _memberRows(),
        ),
      if (_admin) ...[
        if (_sent.isNotEmpty) _heading('Pending invitations'),
        for (final invitation in _sent)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(invitation['email'] as String),
            trailing: TextButton(
              onPressed: _busy
                  ? null
                  : () => _remove(
                      '$_path/invitations/${invitation['id']}',
                      'Revoke invitation?',
                    ),
              child: const Text('Revoke'),
            ),
          ),
      ],
      const SizedBox(height: 24),
      if (!_owner)
        OutlinedButton(
          onPressed: _busy
              ? null
              : () => _remove(
                  '$_path/members/${widget.sessions.userId}',
                  'Leave this workspace?',
                  refreshWorkspace: true,
                ),
          child: const Text('Leave workspace'),
        ),
    ],
  );

  Widget _mobileAction(String title, VoidCallback? action) => action == null
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Align(
            alignment: AlignmentDirectional.centerEnd,
            child: FilledButton(
              onPressed: _busy ? null : action,
              child: Text(title),
            ),
          ),
        );

  Widget _memberRows() => Column(
    children: [
      if (widget.mobile && !_busy && _members.isEmpty)
        const Text('No members to display.'),
      for (final member in _members) ...[
        _memberRow(member),
        if (widget.mobile) const Divider(height: 1, color: RelayTokens.border),
      ],
    ],
  );

  Widget _memberRow(Map<String, dynamic> member) {
    final storedUrl = member['avatarUrl'] as String?;
    final url = storedUrl?.isNotEmpty == true
        ? storedUrl
        : member['userId'] == widget.sessions.userId
        ? widget.profileAvatarUrl
        : null;
    final image = url == null || url.isEmpty ? null : NetworkImage(url);
    return ListTile(
      contentPadding: widget.mobile ? EdgeInsets.zero : null,
      leading: CircleAvatar(
        backgroundColor: widget.mobile
            ? RelayTokens.selected
            : RelayTokens.primaryHover,
        foregroundImage: image,
        onForegroundImageError: image == null ? null : (_, _) {},
        child: Text(
          (member['username'] as String).characters.firstOrNull
                  ?.toUpperCase() ??
              '?',
        ),
      ),
      title: Text(member['username'] as String),
      subtitle: Text(
        member['isOwner'] == true
            ? 'Owner'
            : member['role'] == 'admin'
            ? 'Admin'
            : 'Member',
      ),
      trailing: _admin && member['isOwner'] != true
          ? OutlinedButton(
              onPressed: _busy ? null : () => _editMember(member),
              child: const Text('Edit'),
            )
          : null,
    );
  }

  Widget _environmentsTab() => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      if (widget.mobile)
        _mobileAction('New environment', _admin ? () => _environment() : null)
      else
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _heading('Environments'),
                  const Text(
                    'Configure the sites that can be tested in this workspace.',
                    style: TextStyle(color: RelayTokens.muted, fontSize: 13),
                  ),
                ],
              ),
            ),
            if (_admin)
              Padding(
                padding: const EdgeInsets.only(top: 20, left: 12),
                child: FilledButton(
                  onPressed: _busy ? null : () => _environment(),
                  child: const Text('New environment'),
                ),
              ),
          ],
        ),
      if (!widget.mobile) const SizedBox(height: 20),
      if (!_busy && _environments.isEmpty)
        const Text('No environments configured.'),
      for (final environment in _environments) ...[
        ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(
            '${environment['name']}${!widget.mobile && environment['isDefault'] == true ? ' · Default test environment' : ''}',
          ),
          subtitle: widget.mobile
              ? Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (environment['isDefault'] == true ||
                        environment['baseUrl'] == null)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: SettingsBadge(
                          environment['isDefault'] == true
                              ? 'Default test environment'
                              : 'PR preview',
                        ),
                      ),
                    if (environment['repositoryName']
                        case final String repository)
                      Text(repository, softWrap: true),
                    if (environment['baseUrl'] case final String url)
                      Tooltip(
                        message: url,
                        excludeFromSemantics: true,
                        child: Text(
                          url,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                        ),
                      )
                    else
                      const Text('URL supplied in the command'),
                  ],
                )
              : Text(
                  [
                    if (environment['repositoryName'] != null)
                      environment['repositoryName'],
                    environment['baseUrl'] ??
                        'PR preview · URL supplied in the command',
                    ...(environment['allowedOrigins'] as List? ?? []),
                  ].join('\n'),
                ),
          trailing: _admin
              ? PopupMenuButton<String>(
                  enabled: !_busy,
                  onSelected: (value) {
                    if (value == 'edit') {
                      _environment(environment);
                    } else {
                      _remove(
                        '$_path/environments/${environment['id']}',
                        'Delete environment? Previous runs will be retained.',
                      );
                    }
                  },
                  itemBuilder: (_) => const [
                    PopupMenuItem(value: 'edit', child: Text('Edit')),
                    PopupMenuItem(value: 'delete', child: Text('Delete')),
                  ],
                )
              : null,
        ),
        if (widget.mobile &&
            (environment['allowedOrigins'] as List? ?? []).isNotEmpty)
          ExpansionTile(
            title: const Text(
              'Allowed websites',
              style: TextStyle(fontSize: 13, color: RelayTokens.muted),
            ),
            dense: true,
            tilePadding: EdgeInsets.zero,
            expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final origin in environment['allowedOrigins'] as List)
                SelectableText('$origin', style: const TextStyle(fontSize: 13)),
            ],
          ),
        if (widget.mobile) const Divider(height: 1, color: RelayTokens.border),
      ],
    ],
  );

  static const _destinations = [
    (label: 'General', icon: LucideIcons.settings),
    (label: 'Members', icon: LucideIcons.users),
    (label: 'Environments', icon: LucideIcons.globe),
    (label: 'GitHub', icon: LucideIcons.gitFork),
    (label: 'Knowledge', icon: LucideIcons.bookOpen),
    (label: 'Testing', icon: LucideIcons.flaskConical),
  ];

  Future<void> _openSection(int index) async {
    if (_mobileRouteOpen || _workspace == null) return;
    _mobileRouteOpen = true;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => Theme(
          data: mobileSettingsTheme(context),
          child: MobileSettingsLayout(
            title: _destinations[index].label,
            child: ValueListenableBuilder<int>(
              valueListenable: _revision,
              builder: (context, _, _) {
                final workspace = _workspace;
                if (workspace == null) return const SizedBox.shrink();
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_busy) const LinearProgressIndicator(),
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Text(
                          _error!,
                          style: const TextStyle(color: RelayTokens.error),
                        ),
                      ),
                    switch (index) {
                      0 => _generalTab(),
                      1 => _membersTab(),
                      2 => _environmentsTab(),
                      3 => WorkspaceGithubSettings(
                        sessions: widget.sessions,
                        workspaceId: workspace['id'] as String,
                        admin: _admin,
                        mobile: true,
                      ),
                      4 => EnvironmentKnowledge(
                        sessions: widget.sessions,
                        workspaceId: workspace['id'] as String,
                        environments: _environments,
                        admin: _admin,
                        mobile: true,
                      ),
                      _ => GeneralTesting(
                        sessions: widget.sessions,
                        workspaceId: workspace['id'] as String,
                        admin: _admin,
                        mobile: true,
                      ),
                    },
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
    _mobileRouteOpen = false;
  }

  Widget _landing() {
    final workspace = _workspace;
    if (workspace == null) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            WorkspaceAvatar(
              name: workspace['name'] as String,
              url: workspace['avatarUrl'] as String?,
              sessions: widget.sessions,
              size: 44,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                workspace['name'] as String,
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
          ],
        ),
        for (final (label, start) in [
          ('Workspace', 0),
          ('Configuration', 2),
          ('Intelligence', 4),
        ]) ...[
          Padding(
            padding: const EdgeInsets.only(top: 18, bottom: 4),
            child: Semantics(
              header: true,
              child: Text(
                label,
                style: const TextStyle(
                  color: RelayTokens.muted,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
          for (final index in [start, start + 1]) ...[
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(
                _destinations[index].icon,
                size: 20,
                color: RelayTokens.muted,
              ),
              title: Text(_destinations[index].label),
              trailing: const Icon(
                LucideIcons.chevronRight,
                size: 18,
                color: RelayTokens.muted,
              ),
              onTap: () => _openSection(index),
            ),
            const Divider(height: 1, color: RelayTokens.border),
          ],
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) => widget.mobile
      ? _landing()
      : DefaultTabController(
          length: 6,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Text(
                    _error!,
                    style: const TextStyle(color: RelayTokens.error),
                  ),
                ),
              TabBar(
                isScrollable: true,
                tabAlignment: TabAlignment.start,
                labelColor: RelayTokens.text,
                unselectedLabelColor: RelayTokens.muted,
                indicatorColor: RelayTokens.primary,
                indicatorSize: TabBarIndicatorSize.tab,
                indicator: BoxDecoration(
                  color: RelayTokens.surface,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: RelayTokens.border),
                ),
                dividerColor: Colors.transparent,
                onTap: (index) => _update(() => _tab = index),
                tabs: const [
                  Tab(text: 'General'),
                  Tab(text: 'Members'),
                  Tab(text: 'Environments'),
                  Tab(text: 'GitHub'),
                  Tab(text: 'Knowledge'),
                  Tab(text: 'Testing'),
                ],
              ),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                decoration: BoxDecoration(
                  color: RelayTokens.surface,
                  border: Border.all(color: RelayTokens.border),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_busy) const LinearProgressIndicator(),
                    if (_workspace != null) ...[
                      Offstage(offstage: _tab != 0, child: _generalTab()),
                      Offstage(offstage: _tab != 1, child: _membersTab()),
                      Offstage(offstage: _tab != 2, child: _environmentsTab()),
                      if (_tab == 5)
                        GeneralTesting(
                          sessions: widget.sessions,
                          workspaceId: _workspace!['id'] as String,
                          admin: _admin,
                        ),
                      if (_tab == 4)
                        EnvironmentKnowledge(
                          sessions: widget.sessions,
                          workspaceId: _workspace!['id'] as String,
                          environments: _environments,
                          admin: _admin,
                        ),
                      if (_tab == 3)
                        WorkspaceGithubSettings(
                          sessions: widget.sessions,
                          workspaceId: _workspace!['id'] as String,
                          admin: _admin,
                        ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        );
}
