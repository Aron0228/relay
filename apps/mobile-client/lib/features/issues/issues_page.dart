import 'dart:async';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/mobile_index_row.dart';
import '../../widgets/relay_search_field.dart';
import '../workspace/workspace_api.dart';
import 'issue_detail.dart';
import 'issue_status.dart';

class IssuesPage extends StatefulWidget {
  const IssuesPage({
    super.key,
    required this.sessions,
    this.pullRequests = false,
  });
  final SessionService sessions;
  final bool pullRequests;

  @override
  State<IssuesPage> createState() => IssuesPageState();
}

class IssuesPageState extends State<IssuesPage> {
  late final _api = WorkspaceApi(widget.sessions);
  final _search = TextEditingController();
  List<Map<String, dynamic>> _items = [];
  String? _cursor;
  String? _error;
  bool _loading = true;
  Timer? _timer;
  Timer? _debounce;
  int _revision = 0;
  int _pages = 1;
  bool _detailsOpen = false;
  String _query = '';
  String get _label => widget.pullRequests ? 'pull requests' : 'issues';
  String get _placeholder => 'Search $_label…';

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
    if (!_loading) await _load();
  }

  void _searchChanged(String value) {
    final query = value.trim();
    if (query == _query) return;
    _timer?.cancel();
    _debounce?.cancel();
    _revision++;
    setState(() {
      _query = query;
      _cursor = null;
      _pages = 1;
      _items = [];
      _error = null;
      _loading = true;
    });
    _debounce = Timer(const Duration(milliseconds: 250), _load);
  }

  Future<void> _load({bool more = false}) async {
    if (more && _loading) return;
    final revision = ++_revision;
    _timer?.cancel();
    final search = _query;
    final workspace = widget.sessions.workspaceId!;
    if (mounted) setState(() => _loading = true);

    try {
      var cursor = more ? _cursor : null;
      final results = <Map<String, dynamic>>[if (more) ..._items];
      final ids = results.map((item) => item['id']).toSet();
      final pages = more ? 1 : _pages;
      var loaded = 0;
      do {
        final query = Uri(
          queryParameters: {
            'workspaceId': workspace,
            if (search.isNotEmpty) 'search': search,
            'before': ?cursor,
          },
        ).query;
        final page =
            await _api.request(
                  'GET',
                  '/${widget.pullRequests ? 'pull-requests' : 'issues'}?$query',
                )
                as Map<String, dynamic>;
        if (!mounted ||
            revision != _revision ||
            workspace != widget.sessions.workspaceId) {
          return;
        }
        results.addAll(
          (page['items'] as List).cast<Map<String, dynamic>>().where(
            (item) => ids.add(item['id']),
          ),
        );
        cursor = page['nextCursor'] as String?;
        loaded++;
      } while (cursor != null && loaded < pages);
      setState(() {
        _items = results;
        _cursor = cursor;
        _pages = more ? _pages + loaded : loaded;
        _error = null;
      });
    } catch (_) {
      if (mounted && revision == _revision) {
        setState(() => _error = 'Could not load $_label. Please try again.');
      }
    } finally {
      if (mounted && revision == _revision) {
        setState(() => _loading = false);
        if (_pages == 1 && !_detailsOpen) {
          _timer = Timer(const Duration(seconds: 5), _load);
        }
      }
    }
  }

  Future<void> _open(String id) async {
    _detailsOpen = true;
    _timer?.cancel();
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => IssueDetailPage(
          sessions: widget.sessions,
          id: id,
          pullRequests: widget.pullRequests,
        ),
      ),
    );
    _detailsOpen = false;
    if (mounted) await refresh();
  }

  Widget _status(Map<String, dynamic> item, {bool compact = false}) =>
      IssueStatusBadge(
        status: item['status'] as String,
        outcome: item['outcome'] as String?,
        compact: compact,
      );

  Widget _desktopRow(Map<String, dynamic> item) => ListTile(
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
    title: Text(
      '#${item['number']}  ${item['title']}',
      style: const TextStyle(fontSize: 14),
    ),
    subtitle: Text(
      item['repository'] as String,
      style: const TextStyle(color: RelayTokens.muted, fontSize: 12),
    ),
    trailing: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        _status(item),
        const SizedBox(width: 6),
        const Icon(LucideIcons.chevronRight, size: 16),
      ],
    ),
    onTap: () => _open(item['id'] as String),
  );

  @override
  Widget build(BuildContext context) {
    final mobile =
        MediaQuery.sizeOf(context).width <= RelayTokens.mobileBreakpoint;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (mobile)
          RelaySearchField(
            controller: _search,
            placeholder: _placeholder,
            onChanged: _searchChanged,
          )
        else
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _search,
                  decoration: InputDecoration(
                    hintText: _placeholder,
                    prefixIcon: const Icon(LucideIcons.search, size: 18),
                  ),
                  onChanged: _searchChanged,
                ),
              ),
              IconButton(
                tooltip: 'Refresh',
                onPressed: _loading ? null : refresh,
                icon: const Icon(LucideIcons.refreshCw, size: 18),
              ),
            ],
          ),
        const SizedBox(height: 12),
        if (_loading && _items.isNotEmpty)
          const LinearProgressIndicator(
            minHeight: 2,
            semanticsLabel: 'Refreshing results',
          ),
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
                onPressed: _loading ? null : refresh,
                child: const Text('Retry'),
              ),
            ],
          ),
        if (_items.isEmpty && _error == null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  liveRegion: true,
                  child: Text(
                    _loading
                        ? 'Loading $_label…'
                        : _query.isEmpty
                        ? 'No $_label in this workspace.'
                        : 'No matching $_label.',
                    style: const TextStyle(color: RelayTokens.muted),
                  ),
                ),
                if (!_loading && _query.isNotEmpty)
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
        if (mobile)
          for (final item in _items)
            MobileIndexRow(
              key: ValueKey(item['id']),
              title: item['title'] as String,
              metadata: '#${item['number']} · ${item['repository']}',
              status: _status(item, compact: true),
              onTap: () => _open(item['id'] as String),
            )
        else if (_items.isNotEmpty)
          Material(
            color: RelayTokens.content,
            clipBehavior: Clip.antiAlias,
            shape: RoundedRectangleBorder(
              side: const BorderSide(color: RelayTokens.border),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(children: _items.map(_desktopRow).toList()),
          ),
        if (_cursor != null && mobile)
          Center(
            child: TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: _loading ? null : () => _load(more: true),
              child: const Text('Load more'),
            ),
          )
        else if (_cursor != null)
          Padding(
            padding: const EdgeInsets.only(top: 16),
            child: OutlinedButton(
              onPressed: _loading ? null : () => _load(more: true),
              child: const Text('Load more'),
            ),
          ),
      ],
    );
  }
}
