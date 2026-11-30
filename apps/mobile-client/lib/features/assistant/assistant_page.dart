import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import '../../session_service.dart';
import '../../theme.dart';
import '../../widgets/speech_input_button.dart';
import '../workspace/workspace_api.dart';
import 'assistant_message.dart';

class AssistantPage extends StatefulWidget {
  const AssistantPage({super.key, required this.sessions, this.api});
  final SessionService sessions;
  final WorkspaceApi? api;
  @override
  State<AssistantPage> createState() => _AssistantPageState();
}

class _AssistantPageState extends State<AssistantPage> {
  late final _api = widget.api ?? WorkspaceApi(widget.sessions);
  late final _path =
      '/workspaces/${widget.sessions.workspaceId}/assistant/conversations';
  final _question = TextEditingController(), _search = TextEditingController();
  final _scroll = ScrollController();
  final _focus = FocusNode();
  List<Map<String, dynamic>> _conversations = [], _messages = [];
  String? _selected, _error;
  bool _busy = false, _loading = false, _stopping = false, _pinned = true;
  bool? _historyOpen;
  bool _dictating = false;
  Timer? _timer;
  StreamSubscription<Map<String, dynamic>>? _stream;
  String? _requestId, _requestQuestion, _requestConversation;
  bool get _pending =>
      _messages.any((message) => message['status'] == 'pending');
  @override
  void initState() {
    super.initState();
    _loadList();
    _scroll.addListener(() {
      if (_scroll.hasClients) {
        _pinned = _scroll.position.maxScrollExtent - _scroll.offset < 100;
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _stream?.cancel();
    _question.dispose();
    _search.dispose();
    _scroll.dispose();
    _focus.dispose();
    _api.close();
    super.dispose();
  }

  Future<void> _loadList() async {
    try {
      final rows = await _api.list(_path);
      if (mounted) setState(() => _conversations = rows);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  void _new() {
    _timer?.cancel();
    _stream?.cancel();
    setState(() {
      _selected = null;
      _messages = [];
      _error = null;
      _question.clear();
      _pinned = true;
      if (MediaQuery.sizeOf(context).width < 1000) _historyOpen = false;
    });
    _focus.requestFocus();
  }

  Future<void> _open(String id) async {
    _timer?.cancel();
    _stream?.cancel();
    setState(() {
      _selected = id;
      _messages = [];
      _loading = true;
      _error = null;
      _pinned = true;
      if (MediaQuery.sizeOf(context).width < 1000) _historyOpen = false;
    });
    await _reload();
    if (mounted) setState(() => _loading = false);
  }

  void _bottom() {
    if (!_pinned) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scroll.hasClients) {
        _scroll.jumpTo(_scroll.position.maxScrollExtent);
      }
    });
  }

  Future<void> _reload() async {
    _timer?.cancel();
    final id = _selected;
    if (id == null || !mounted) return;
    try {
      final detail =
          await _api.request('GET', '$_path/$id') as Map<String, dynamic>;
      if (mounted && _selected == id) {
        setState(
          () => _messages = (detail['messages'] as List)
              .cast<Map<String, dynamic>>(),
        );
        _bottom();
        if (_pending) _watch(id);
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  void _watch(String id) {
    _stream?.cancel();
    _stream = _api
        .watch('$_path/$id/activity')
        .listen(
          (message) {
            if (!mounted || _selected != id) return;
            setState(() {
              final index = _messages.indexWhere(
                (item) =>
                    item['id'] == message['id'] ||
                    ((item['id'] as String).startsWith('local-') &&
                        item['requestId'] == message['requestId'] &&
                        item['role'] == message['role']),
              );
              if (index < 0) {
                _messages.add(message);
              } else {
                _messages[index] = message;
              }
            });
            _bottom();
          },
          onError: (Object error) {
            if (mounted && _selected == id) {
              setState(
                () => _error = 'Live connection interrupted. Reconnecting…',
              );
              _timer = Timer(const Duration(seconds: 2), _reload);
            }
          },
        );
  }

  Future<void> _send([String? retry]) async {
    final question = (retry ?? _question.text).trim();
    if (question.isEmpty || _busy || _pending) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      var id = _selected;
      if (id == null) {
        final conversation =
            await _api.request('POST', _path, {}) as Map<String, dynamic>;
        if (!mounted) return;
        id = conversation['id'] as String;
        setState(() {
          _conversations = [conversation, ..._conversations];
          _selected = id;
        });
      }
      if (_requestQuestion != question || _requestConversation != id) {
        final random = Random.secure();
        _requestId = List.generate(
          16,
          (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
        ).join();
        _requestQuestion = question;
        _requestConversation = id;
      }
      setState(() {
        _question.clear();
        _pinned = true;
        _messages.addAll([
          {
            'id': 'local-user-$_requestId',
            'requestId': _requestId,
            'role': 'user',
            'status': 'completed',
            'content': question,
          },
          {
            'id': 'local-assistant-$_requestId',
            'requestId': _requestId,
            'role': 'assistant',
            'status': 'pending',
            'content': '',
          },
        ]);
      });
      _bottom();
      _watch(id);
      await _api.request('POST', '$_path/$id/messages', {
        'content': question,
        'requestId': _requestId!,
      });
      _requestId = null;
      _requestQuestion = null;
      if (mounted) {
        await _reload();
        await _loadList();
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        if (!_pending) _stream?.cancel();
      }
    }
  }

  Future<void> _stop() async {
    final id = _busy ? (_requestConversation ?? _selected) : _selected;
    if (id == null || _stopping) return;
    setState(() => _stopping = true);
    try {
      await _api.request('POST', '$_path/$id/stop', {});
      await _reload();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _stopping = false);
    }
  }

  Future<void> _manage(Map<String, dynamic> conversation, String action) async {
    final title = TextEditingController(text: conversation['title'] as String);
    final approved = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(
          action == 'rename' ? 'Rename conversation' : 'Delete conversation?',
        ),
        content: action == 'rename'
            ? TextField(
                controller: title,
                autofocus: true,
                maxLength: 160,
                decoration: const InputDecoration(labelText: 'Title'),
              )
            : const Text(
                'This conversation will be removed from your history. Any active response will be stopped.',
              ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(action == 'rename' ? 'Save' : 'Delete'),
          ),
        ],
      ),
    );
    final value = title.text.trim();
    title.dispose();
    if (approved != true || (action == 'rename' && value.isEmpty)) return;
    try {
      await _api.request(
        action == 'rename' ? 'PATCH' : 'DELETE',
        '$_path/${conversation['id']}',
        action == 'rename' ? {'title': value} : null,
      );
      if (action == 'delete' && _selected == conversation['id']) _new();
      await _loadList();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    }
  }

  void _retry(Map<String, dynamic> message) {
    final index = _messages.indexOf(message);
    final previous = _messages
        .take(index)
        .where((item) => item['role'] == 'user')
        .lastOrNull;
    if (previous != null) _send(previous['content'] as String);
  }

  Widget _sidebar() => ColoredBox(
    color: RelayTokens.background,
    child: Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 12, 8, 8),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'Conversations',
                  style: TextStyle(
                    fontSize: 12,
                    color: RelayTokens.muted,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: OutlinedButton.icon(
            onPressed: _new,
            icon: const Icon(LucideIcons.plus, size: 15),
            label: const Text('New conversation'),
          ),
        ),
        if (_conversations.length > 5)
          Padding(
            padding: const EdgeInsets.all(12),
            child: TextField(
              controller: _search,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'Find a conversation',
                prefixIcon: Icon(LucideIcons.search, size: 15),
              ),
            ),
          ),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
            children: [
              for (final item in _conversations.where(
                (item) => (item['title'] as String).toLowerCase().contains(
                  _search.text.toLowerCase(),
                ),
              ))
                ListTile(
                  dense: true,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                  selected: _selected == item['id'],
                  selectedTileColor: RelayTokens.surface,
                  title: Text(
                    item['title'] as String,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12),
                  ),
                  onTap: () => _open(item['id'] as String),
                  trailing: PopupMenuButton<String>(
                    tooltip: 'Conversation options',
                    icon: const Icon(LucideIcons.ellipsis, size: 15),
                    onSelected: (value) => _manage(item, value),
                    itemBuilder: (_) => const [
                      PopupMenuItem(value: 'rename', child: Text('Rename')),
                      PopupMenuItem(value: 'delete', child: Text('Delete')),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    ),
  );
  Widget _chat() => Column(
    children: [
      SizedBox(
        height: 56,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(
            children: [
              IconButton(
                tooltip: 'Toggle conversation history',
                onPressed: () =>
                    setState(() => _historyOpen = !(_historyOpen ?? false)),
                icon: const Icon(LucideIcons.panelLeft, size: 18),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  _conversations
                              .where((item) => item['id'] == _selected)
                              .firstOrNull?['title']
                          as String? ??
                      'Assistant',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
      if (_error != null)
        MaterialBanner(
          content: Text(_error!, style: const TextStyle(fontSize: 12)),
          actions: [
            IconButton(
              tooltip: 'Dismiss error',
              onPressed: () => setState(() => _error = null),
              icon: const Icon(LucideIcons.x, size: 15),
            ),
          ],
        ),
      Expanded(
        child: _loading
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2))
            : _messages.isEmpty
            ? Center(
                child: SingleChildScrollView(
                  child: Padding(
                    padding: const EdgeInsets.all(28),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          LucideIcons.sparkle,
                          size: 26,
                          color: RelayTokens.primary,
                        ),
                        const SizedBox(height: 20),
                        const Text(
                          'What would you like to check?',
                          style: TextStyle(
                            fontSize: 24,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        const SizedBox(height: 10),
                        const Text(
                          'Explore your runs, results, and environment knowledge.',
                          style: TextStyle(
                            color: RelayTokens.muted,
                            fontSize: 13,
                          ),
                        ),
                        const SizedBox(height: 24),
                        for (final suggestion in [
                          'Review recent failed runs',
                          'Compare recent results',
                          'Explore environment knowledge',
                        ])
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: OutlinedButton(
                              onPressed: () {
                                _question.text = suggestion;
                                _focus.requestFocus();
                                setState(() {});
                              },
                              child: Text(
                                suggestion,
                                style: const TextStyle(fontSize: 12),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              )
            : ListView.separated(
                controller: _scroll,
                padding: const EdgeInsets.symmetric(
                  horizontal: 24,
                  vertical: 16,
                ),
                itemCount: _messages.length,
                separatorBuilder: (_, _) => const SizedBox(height: 28),
                itemBuilder: (_, index) => Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 740),
                    child: AssistantMessageCard(
                      message: _messages[index],
                      sessions: widget.sessions,
                      onRetry:
                          index == _messages.length - 1 && !_busy && !_pending
                          ? () => _retry(_messages[index])
                          : null,
                    ),
                  ),
                ),
              ),
      ),
      SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 740),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
                  decoration: BoxDecoration(
                    color: RelayTokens.surface,
                    border: Border.all(color: RelayTokens.border),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Focus(
                        onKeyEvent: (_, event) {
                          if (event is KeyDownEvent &&
                              event.logicalKey == LogicalKeyboardKey.enter &&
                              !HardwareKeyboard.instance.isShiftPressed &&
                              !_dictating &&
                              !_busy &&
                              !_pending &&
                              _question.value.composing.isCollapsed) {
                            _send();
                            return KeyEventResult.handled;
                          }
                          return KeyEventResult.ignored;
                        },
                        child: TextField(
                          readOnly: _dictating,
                          controller: _question,
                          focusNode: _focus,
                          minLines: 1,
                          maxLines: MediaQuery.viewInsetsOf(context).bottom > 0
                              ? 3
                              : 6,
                          maxLength: 4000,
                          onChanged: (_) => setState(() {}),
                          decoration: const InputDecoration(
                            hintText: 'Ask about your workspace…',
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            counterText: '',
                            isDense: true,
                          ),
                        ),
                      ),
                      Row(
                        children: [
                          const Spacer(),
                          SpeechInputButton(
                            controller: _question,
                            onActive: (active) =>
                                setState(() => _dictating = active),
                            onChanged: () => setState(() {}),
                          ),
                          IconButton.filled(
                            tooltip: _busy || _pending
                                ? 'Stop response'
                                : 'Send message',
                            onPressed: _stopping
                                ? null
                                : _busy || _pending
                                ? _stop
                                : _dictating || _question.text.trim().isEmpty
                                ? null
                                : () => _send(),
                            icon: Icon(
                              _busy || _pending
                                  ? LucideIcons.square
                                  : LucideIcons.arrowUp,
                              size: 17,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ],
  );
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final wide = constraints.maxWidth >= 900;
      _historyOpen ??= wide;
      return CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.escape): () =>
              setState(() => _historyOpen = false),
          const SingleActivator(LogicalKeyboardKey.keyK, control: true): _new,
          const SingleActivator(LogicalKeyboardKey.keyK, meta: true): _new,
        },
        child: wide
            ? Row(
                children: [
                  if (_historyOpen!) SizedBox(width: 228, child: _sidebar()),
                  Expanded(child: _chat()),
                ],
              )
            : Stack(
                children: [
                  Positioned.fill(
                    child: ExcludeFocus(
                      excluding: _historyOpen!,
                      child: _chat(),
                    ),
                  ),
                  if (_historyOpen!) ...[
                    Positioned.fill(
                      child: ModalBarrier(
                        color: Colors.black45,
                        onDismiss: () => setState(() => _historyOpen = false),
                      ),
                    ),
                    Positioned(
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: 260,
                      child: _sidebar(),
                    ),
                  ],
                ],
              ),
      );
    },
  );
}
