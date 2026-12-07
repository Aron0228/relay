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
import 'conversation_history_page.dart';

class AssistantPage extends StatefulWidget {
  const AssistantPage({
    super.key,
    required this.sessions,
    this.api,
    this.mobile = false,
    this.onCanStartNewChanged,
  });
  final SessionService sessions;
  final WorkspaceApi? api;
  final bool mobile;
  final ValueChanged<bool>? onCanStartNewChanged;
  @override
  AssistantPageState createState() => AssistantPageState();
}

class AssistantPageState extends State<AssistantPage> {
  late final _api = widget.api ?? WorkspaceApi(widget.sessions);
  late final _path =
      '/workspaces/${widget.sessions.workspaceId}/assistant/conversations';
  final _question = TextEditingController(), _search = TextEditingController();
  final _scroll = ScrollController();
  final _focus = FocusNode();
  final _history = ValueNotifier<ConversationListState>((
    items: [],
    loading: true,
    error: null,
  ));
  final creating = ValueNotifier(false);
  List<Conversation> get _conversations => _history.value.items;
  final _drafts = <String, TextEditingValue>{};
  List<Map<String, dynamic>> _messages = [];
  int _listVersion = 0, _selectionVersion = 0;
  bool _historyPushed = false;
  bool get _respondingHere =>
      _pending ||
      (_busy && _selected != null && _selected == _requestConversation);
  bool get _respondingElsewhere => _busy && _selected != _requestConversation;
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
    _focus.addListener(() {
      if (mounted && widget.mobile) setState(() {});
    });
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
    _history.dispose();
    creating.dispose();
    _api.close();
    super.dispose();
  }

  void _setHistory(ConversationListState state) {
    setState(() => _history.value = state);
  }

  Future<void> _loadList() async {
    if (!mounted) return;
    final version = ++_listVersion;
    _setHistory((items: _conversations, loading: true, error: null));
    try {
      final rows = await _api.list(_path);
      if (mounted && version == _listVersion) {
        _setHistory((items: rows, loading: false, error: null));
      }
    } catch (error) {
      if (mounted && version == _listVersion) {
        _setHistory((
          items: _conversations,
          loading: false,
          error: _message(error),
        ));
      }
    }
  }

  String _message(Object error) =>
      error.toString().replaceFirst('Exception: ', '');

  Future<void> showConversationHistory() async {
    if (_historyPushed || !mounted) return;
    _historyPushed = true;
    _focus.unfocus();
    final selected = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => ConversationHistoryPage(
          conversations: _history,
          selected: () => _selected,
          creating: creating,
          retry: _loadList,
          manage: _manage,
        ),
      ),
    );
    if (!mounted) return;
    _historyPushed = false;
    if (selected != null) await _open(selected);
  }

  void _saveDraft() {
    final id = _selected;
    if (id != null) {
      _drafts[id] = _question.value.copyWith(composing: TextRange.empty);
    }
  }

  void _selectConversation(String? id) {
    final wasSelected = _selected != null;
    _selected = id;
    if (wasSelected != (id != null)) {
      widget.onCanStartNewChanged?.call(id != null);
    }
  }

  void startNewConversation() => _new(focus: !widget.mobile);

  void _new({bool focus = true}) {
    if (creating.value || (widget.mobile && _selected == null)) return;
    _saveDraft();
    _selectionVersion++;
    _timer?.cancel();
    _stream?.cancel();
    setState(() {
      _selectConversation(null);
      _messages = [];
      _loading = false;
      _error = null;
      _question.clear();
      _pinned = true;
      if (MediaQuery.sizeOf(context).width < 1000) _historyOpen = false;
    });
    if (focus) _focus.requestFocus();
  }

  Future<void> _open(String id) async {
    if (creating.value) return;
    if (id == _selected) {
      if (MediaQuery.sizeOf(context).width < 1000) {
        setState(() => _historyOpen = false);
      }
      return;
    }
    _saveDraft();
    final version = ++_selectionVersion;
    _timer?.cancel();
    _stream?.cancel();
    setState(() {
      _selectConversation(id);
      _messages = [];
      _question.value = _drafts[id] ?? TextEditingValue.empty;
      _loading = true;
      _error = null;
      _pinned = true;
      if (MediaQuery.sizeOf(context).width < 1000) _historyOpen = false;
    });
    await _reload();
    if (mounted && version == _selectionVersion) {
      setState(() => _loading = false);
    }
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
    final version = _selectionVersion;
    try {
      final detail =
          await _api.request('GET', '$_path/$id') as Map<String, dynamic>;
      if (mounted && version == _selectionVersion) {
        setState(
          () => _messages = (detail['messages'] as List)
              .cast<Map<String, dynamic>>(),
        );
        _bottom();
        if (_pending) _watch(id);
      }
    } catch (error) {
      if (mounted && version == _selectionVersion) {
        setState(() => _error = _message(error));
      }
    }
  }

  void _watch(String id) {
    final version = _selectionVersion;
    _stream?.cancel();
    _stream = _api
        .watch('$_path/$id/activity')
        .listen(
          (message) {
            if (!mounted || version != _selectionVersion) return;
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
            if (mounted && version == _selectionVersion) {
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
    if (question.isEmpty || _busy || _pending || _loading) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    var id = _selected;
    try {
      if (id == null) {
        creating.value = true;
        final conversation =
            await _api.request('POST', _path, {}) as Map<String, dynamic>;
        if (!mounted) return;
        id = conversation['id'] as String;
        _selectionVersion++;
        _listVersion++;
        _selectConversation(id);
        _setHistory((
          items: [conversation, ..._conversations],
          loading: false,
          error: null,
        ));
        creating.value = false;
      }
      if (_requestId == null ||
          _requestQuestion != question ||
          _requestConversation != id) {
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
        _drafts.remove(id);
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
        if (_selected == id) await _reload();
        await _loadList();
      }
    } catch (error) {
      if (mounted && _selected == id) setState(() => _error = _message(error));
    } finally {
      if (mounted) {
        creating.value = false;
        setState(() => _busy = false);
        if (_selected == id && !_pending) _stream?.cancel();
      }
    }
  }

  Future<void> _stop() async {
    final id = _selected;
    if (id == null || _stopping || !_respondingHere) return;
    setState(() => _stopping = true);
    try {
      await _api.request('POST', '$_path/$id/stop', {});
      if (mounted && _selected == id) await _reload();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _stopping = false);
    }
  }

  Future<void> _manage(Map<String, dynamic> conversation, String action) async {
    final initialTitle = conversation['title'] as String;
    var title = initialTitle;
    final approved = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(
          action == 'rename' ? 'Rename conversation' : 'Delete conversation?',
        ),
        content: action == 'rename'
            ? TextFormField(
                initialValue: initialTitle,
                onChanged: (value) => title = value,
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
            child: Text(
              action == 'rename' ? 'Save' : 'Delete',
              style: action == 'delete'
                  ? const TextStyle(color: RelayTokens.error)
                  : null,
            ),
          ),
        ],
      ),
    );
    final value = title.trim();
    if (!mounted || approved != true || (action == 'rename' && value.isEmpty)) {
      return;
    }
    try {
      await _api.request(
        action == 'rename' ? 'PATCH' : 'DELETE',
        '$_path/${conversation['id']}',
        action == 'rename' ? {'title': value} : null,
      );
      if (!mounted) return;
      if (action == 'delete') {
        if (_selected == conversation['id']) _new(focus: !_historyPushed);
        _drafts.remove(conversation['id']);
      }
      await _loadList();
    } catch (error) {
      if (!mounted) return;
      if (_historyPushed) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(_message(error))));
      } else {
        setState(() => _error = _message(error));
      }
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

  Widget _sidebar() => Material(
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
              if (_history.value.error != null)
                TextButton(
                  onPressed: _loadList,
                  child: const Text('Retry conversation history'),
                ),
              for (final item in _conversations.where(
                (item) => matchesConversation(item, _search.text),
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
      if (!widget.mobile)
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
                    padding: EdgeInsets.all(widget.mobile ? 16 : 28),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          LucideIcons.sparkle,
                          size: 26,
                          color: RelayTokens.primary,
                        ),
                        SizedBox(height: widget.mobile ? 10 : 20),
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
                        SizedBox(height: widget.mobile ? 16 : 24),
                        for (final suggestion in [
                          'Review recent failed runs',
                          'Compare recent results',
                          'Explore environment knowledge',
                        ])
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: OutlinedButton(
                              style: widget.mobile
                                  ? OutlinedButton.styleFrom(
                                      foregroundColor: RelayTokens.text,
                                      backgroundColor: RelayTokens.surface,
                                      minimumSize: const Size(0, 44),
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 12,
                                        vertical: 8,
                                      ),
                                      side: const BorderSide(
                                        color: RelayTokens.border,
                                      ),
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                    )
                                  : null,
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
                padding: EdgeInsets.symmetric(
                  horizontal: widget.mobile ? 16 : 24,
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
          padding: widget.mobile
              ? const EdgeInsets.fromLTRB(12, 6, 12, 10)
              : const EdgeInsets.fromLTRB(16, 12, 16, 12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 740),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_respondingElsewhere && !creating.value)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 6),
                    child: Text(
                      'An answer is running in another conversation.',
                      style: TextStyle(color: RelayTokens.muted, fontSize: 12),
                    ),
                  ),
                Container(
                  padding: widget.mobile
                      ? const EdgeInsets.fromLTRB(12, 4, 6, 4)
                      : const EdgeInsets.fromLTRB(16, 8, 8, 8),
                  decoration: BoxDecoration(
                    color: RelayTokens.surface,
                    border: Border.all(
                      color: widget.mobile && _focus.hasFocus
                          ? RelayTokens.focus
                          : RelayTokens.border,
                    ),
                    borderRadius: BorderRadius.circular(
                      widget.mobile ? 12 : 16,
                    ),
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Focus(
                        onKeyEvent: (_, event) {
                          if (event is KeyDownEvent &&
                              event.logicalKey == LogicalKeyboardKey.enter &&
                              !HardwareKeyboard.instance.isShiftPressed &&
                              (!widget.mobile ||
                                  HardwareKeyboard.instance.isControlPressed ||
                                  HardwareKeyboard.instance.isMetaPressed) &&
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
                          readOnly: _dictating || _loading || creating.value,
                          controller: _question,
                          focusNode: _focus,
                          textInputAction: TextInputAction.newline,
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
                            tooltip: _respondingHere
                                ? 'Stop response'
                                : 'Send message',
                            onPressed: _stopping
                                ? null
                                : _respondingHere
                                ? _stop
                                : _busy ||
                                      _loading ||
                                      _dictating ||
                                      _question.text.trim().isEmpty
                                ? null
                                : () => _send(),
                            icon: Icon(
                              _respondingHere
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
        child: Stack(
          children: [
            Positioned.fill(
              left: !widget.mobile && wide && _historyOpen! ? 228 : 0,
              child: ExcludeFocus(
                excluding: !widget.mobile && !wide && _historyOpen!,
                child: _chat(),
              ),
            ),
            if (!widget.mobile && !wide && _historyOpen!)
              Positioned.fill(
                child: ModalBarrier(
                  color: Colors.black45,
                  onDismiss: () => setState(() => _historyOpen = false),
                ),
              ),
            if (!widget.mobile && _historyOpen!)
              Positioned(
                key: const ValueKey('conversation-history'),
                left: 0,
                top: 0,
                bottom: 0,
                width: wide ? 228 : 260,
                child: _sidebar(),
              ),
          ],
        ),
      );
    },
  );
}
