import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../theme.dart';

typedef Conversation = Map<String, dynamic>;
typedef ConversationListState = ({
  List<Conversation> items,
  bool loading,
  String? error,
});

bool matchesConversation(Conversation item, String query) =>
    (item['title'] as String).toLowerCase().contains(query.toLowerCase());

class ConversationHistoryPage extends StatefulWidget {
  const ConversationHistoryPage({
    super.key,
    required this.conversations,
    required this.selected,
    required this.creating,
    required this.retry,
    required this.manage,
  });

  final ValueListenable<ConversationListState> conversations;
  final String? Function() selected;
  final ValueListenable<bool> creating;
  final VoidCallback retry;
  final Future<void> Function(Conversation, String) manage;

  @override
  State<ConversationHistoryPage> createState() =>
      _ConversationHistoryPageState();
}

class _ConversationHistoryPageState extends State<ConversationHistoryPage> {
  final _query = TextEditingController();

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  List<({String label, List<Conversation> items})> _groups(
    List<Conversation> items,
  ) {
    final dates = [
      for (final item in items)
        if (item['updatedAt'] case final String value)
          DateTime.tryParse(value)?.toLocal()
        else
          null,
    ];
    if (dates.any((date) => date == null)) return [(label: '', items: items)];

    final now = DateTime.now();
    DateTime midnight(int offset) =>
        DateTime(now.year, now.month, now.day - offset);
    final ranges = [
      (label: 'Today', since: midnight(0), items: <Conversation>[]),
      (label: 'Yesterday', since: midnight(1), items: <Conversation>[]),
      (label: 'Previous 7 days', since: midnight(7), items: <Conversation>[]),
      (label: 'Previous 30 days', since: midnight(30), items: <Conversation>[]),
      (label: 'Older', since: null, items: <Conversation>[]),
    ];
    for (var index = 0; index < items.length; index++) {
      ranges
          .firstWhere(
            (range) =>
                range.since == null || !dates[index]!.isBefore(range.since!),
          )
          .items
          .add(items[index]);
    }
    return [
      for (final range in ranges)
        if (range.items.isNotEmpty) (label: range.label, items: range.items),
    ];
  }

  Future<void> _options(Conversation conversation) async {
    final action = await showModalBottomSheet<String>(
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
                conversation['title'] as String,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ),
            ListTile(
              title: const Text('Rename'),
              onTap: () => Navigator.pop(context, 'rename'),
            ),
            ListTile(
              title: const Text(
                'Delete',
                style: TextStyle(color: RelayTokens.error),
              ),
              onTap: () => Navigator.pop(context, 'delete'),
            ),
            ListTile(
              title: const Text('Cancel'),
              onTap: () => Navigator.pop(context),
            ),
          ],
        ),
      ),
    );
    if (mounted && action != null) await widget.manage(conversation, action);
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<bool>(
    valueListenable: widget.creating,
    builder: (context, creating, _) => Scaffold(
      appBar: AppBar(
        title: const Text(
          'Conversations',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        ),
        centerTitle: true,
        backgroundColor: RelayTokens.background,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        shape: const Border(bottom: BorderSide(color: RelayTokens.border)),
        leading: IconButton(
          tooltip: 'Back to Assistant',
          icon: const Icon(LucideIcons.arrowLeft, size: 22),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              child: TextField(
                controller: _query,
                onChanged: (_) => setState(() {}),
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(
                  hintText: 'Search conversations',
                  prefixIcon: const Icon(LucideIcons.search, size: 18),
                  suffixIcon: _query.text.isEmpty
                      ? null
                      : IconButton(
                          tooltip: 'Clear search',
                          icon: const Icon(LucideIcons.x, size: 18),
                          onPressed: () => setState(_query.clear),
                        ),
                  filled: true,
                  fillColor: RelayTokens.surface,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(vertical: 12),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                    borderSide: const BorderSide(color: RelayTokens.border),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                    borderSide: const BorderSide(color: RelayTokens.focus),
                  ),
                ),
              ),
            ),
            Expanded(
              child: ValueListenableBuilder<ConversationListState>(
                valueListenable: widget.conversations,
                builder: (context, state, _) => _results(state, creating),
              ),
            ),
          ],
        ),
      ),
    ),
  );

  Widget _results(ConversationListState state, bool creating) {
    final items = state.items
        .where((item) => matchesConversation(item, _query.text))
        .toList();
    final rows = <Object>[
      if (state.error != null)
        _notice(
          'Could not load conversations. ${state.error}',
          action: TextButton(
            onPressed: widget.retry,
            child: const Text('Retry'),
          ),
        ),
      if (state.loading && state.items.isEmpty)
        const Padding(
          padding: EdgeInsets.all(16),
          child: LinearProgressIndicator(
            semanticsLabel: 'Loading conversations',
          ),
        )
      else if (items.isEmpty && state.error == null)
        _notice(
          _query.text.isEmpty
              ? 'No conversations yet.'
              : 'No matching conversations.',
        )
      else
        for (final group in _groups(items)) ...[
          if (group.label.isNotEmpty) group.label,
          ...group.items,
        ],
    ];
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      itemCount: rows.length,
      itemBuilder: (context, index) {
        final row = rows[index];
        if (row is Widget) return row;
        if (row is String) {
          return Padding(
            padding: const EdgeInsets.fromLTRB(8, 14, 8, 4),
            child: Semantics(
              header: true,
              child: Text(
                row,
                style: const TextStyle(
                  fontSize: 12,
                  color: RelayTokens.muted,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          );
        }
        final item = row as Conversation;
        final selected = widget.selected() == item['id'];
        return Column(
          children: [
            ListTile(
              selected: selected,
              selectedColor: RelayTokens.text,
              selectedTileColor: RelayTokens.surface,
              contentPadding: const EdgeInsets.only(left: 8),
              title: Text(
                item['title'] as String,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                ),
              ),
              onTap: creating
                  ? null
                  : () => Navigator.pop(context, item['id'] as String),
              trailing: IconButton(
                tooltip: 'Conversation options',
                icon: const Icon(
                  LucideIcons.ellipsis,
                  size: 19,
                  color: RelayTokens.muted,
                ),
                onPressed: creating ? null : () => _options(item),
              ),
            ),
            const Divider(height: 1, color: RelayTokens.border),
          ],
        );
      },
    );
  }

  Widget _notice(String message, {Widget? action}) => Padding(
    padding: const EdgeInsets.all(8),
    child: Semantics(
      liveRegion: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(message, style: const TextStyle(color: RelayTokens.muted)),
          ?action,
        ],
      ),
    ),
  );
}
