import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/features/assistant/assistant_page.dart';
import 'package:relay/features/workspace/workspace_api.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';
import 'package:relay/workspace_shell.dart';

void main() {
  testWidgets(
    'keeps a new conversation selectable while waiting and shows uncertainty without loading generated images',
    (tester) async {
      final sessions = SessionService()..workspaceId = 'foo';
      final responseReady = Completer<void>();
      var created = false;
      final api = WorkspaceApi(
        sessions,
        client: MockClient((request) async {
          if (request.method == 'POST' &&
              request.url.path.endsWith('/messages')) {
            expect(jsonDecode(request.body)['content'], 'foo');
            await responseReady.future;
            return http.Response(jsonEncode({'status': 'completed'}), 200);
          }
          if (request.method == 'POST') {
            created = true;
            return http.Response(
              jsonEncode({'id': 'foo', 'title': 'New conversation'}),
              200,
            );
          }
          if (request.url.path.endsWith('/conversations')) {
            return http.Response(
              jsonEncode([
                if (created) {'id': 'foo', 'title': 'foo'},
                {'id': 'bar', 'title': 'bar'},
              ]),
              200,
            );
          }
          return http.Response(
            jsonEncode({
              'messages': [
                {
                  'id': 'question',
                  'role': 'user',
                  'status': 'completed',
                  'content': 'foo',
                },
                {
                  'id': 'answer',
                  'role': 'assistant',
                  'status': 'completed',
                  'content': 'bar ![foo](https://example.com/foo.png)',
                  'certainty': 'tentative',
                  'uncertainties': ['No causal test was performed.'],
                  'sources': [],
                  'toolCalls': [],
                },
              ],
            }),
            200,
          );
        }),
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: RelayTokens.theme,
          home: Scaffold(
            body: AssistantPage(sessions: sessions, api: api),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'foo');
      await tester.pump();
      final composer = find.byType(EditableText);
      final composerState = tester.state<EditableTextState>(composer);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      for (final width in [1100.0, 800.0]) {
        await tester.binding.setSurfaceSize(Size(width, 600));
        await tester.pump();
        expect(tester.state<EditableTextState>(composer), same(composerState));
        expect(composerState.widget.focusNode.hasFocus, isTrue);
        expect(composerState.widget.controller.text, 'foo');
        expect(tester.takeException(), isNull);
      }
      await tester.tap(find.byTooltip('Send message'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(tester.takeException(), isNull);
      expect(find.byTooltip('Stop response'), findsOneWidget);
      responseReady.complete();
      await tester.pumpAndSettle();
      expect(
        find.text('A possible explanation, not a confirmed cause'),
        findsOneWidget,
      );
      await tester.tap(
        find.text('A possible explanation, not a confirmed cause'),
      );
      await tester.pumpAndSettle();
      expect(find.text('No causal test was performed.'), findsOneWidget);
      expect(find.byType(Image), findsNothing);
      expect(tester.takeException(), isNull);

      final options = find.byTooltip('Conversation options');
      if (options.evaluate().isEmpty) {
        await tester.tap(find.byTooltip('Toggle conversation history'));
        await tester.pumpAndSettle();
      }
      await tester.tap(options.first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Rename'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byType(TextFormField),
        'Renamed conversation',
      );
      await tester.tap(find.text('Cancel'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(tester.takeException(), isNull);
      await tester.pumpAndSettle();
      expect(find.text('Rename conversation'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('phone history preserves drafts and the active response', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const longTitle =
        'Investigate the unexpected checkout confirmation after submitting an order';
    final sessions = SessionService();
    final pending = Completer<http.Response>();
    var messageRequests = 0;
    var unexpectedWrites = 0;
    final now = DateTime.now();
    http.Response json(Object data, [int status = 200]) =>
        http.Response(jsonEncode(data), status);
    final client = MockClient((request) async {
      final path = request.url.path;
      if (path.endsWith('/workspaces')) {
        return json([
          {'id': 'qa', 'name': 'Assistant QA', 'role': 'admin'},
        ]);
      }
      if (path.endsWith('/messages')) {
        messageRequests++;
        return pending.future;
      }
      if (request.method != 'GET') unexpectedWrites++;
      if (path.endsWith('/conversations')) {
        return json([
          {
            'id': 'today',
            'title': longTitle,
            'updatedAt': now.toIso8601String(),
          },
          {
            'id': 'older',
            'title': 'Saved run summaries',
            'updatedAt': now
                .subtract(const Duration(days: 42))
                .toIso8601String(),
          },
        ]);
      }
      if (path.endsWith('/activity')) {
        return http.Response(
          '',
          200,
          headers: {'content-type': 'text/event-stream'},
        );
      }
      if (path.endsWith('/older')) {
        return json({
          'messages': [
            {
              'id': 'older-message',
              'role': 'user',
              'status': 'completed',
              'content': 'Older saved question',
            },
          ],
        });
      }
      return json({'messages': []});
    });
    final composer = find.widgetWithText(
      TextField,
      'Ask about your workspace…',
    );
    Future<void> tapTooltip(String label) async {
      await tester.tap(find.byTooltip(label));
      await tester.pump();
      if (messageRequests > 0 && !pending.isCompleted) {
        await tester.pump(const Duration(milliseconds: 400));
        await tester.pump(const Duration(milliseconds: 100));
      } else {
        await tester.pumpAndSettle();
      }
    }

    await http.runWithClient(() async {
      await tester.pumpWidget(
        MaterialApp(
          theme: RelayTokens.theme,
          home: WorkspaceShell(
            sessions: sessions,
            profile: const {'name': 'QA'},
            onSignOut: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Assistant QA'));
      await tester.pumpAndSettle();
      await tapTooltip('Open menu');
      await tester.tap(find.text('Assistant'));
      await tester.pumpAndSettle();
      expect(find.text('Assistant'), findsOneWidget);
      expect(find.byTooltip('Toggle conversation history'), findsNothing);
      final newConversation = find.ancestor(
        of: find.byTooltip('New conversation'),
        matching: find.byType(IconButton),
      );
      expect(tester.widget<IconButton>(newConversation).onPressed, isNull);
      await tester.enterText(composer, 'Unsent question');
      await tapTooltip('Conversation history');
      expect(find.text('Conversations'), findsOneWidget);
      expect(find.byTooltip('New conversation'), findsNothing);
      expect(find.text('Today'), findsOneWidget);
      expect(find.text('Older'), findsOneWidget);
      expect(tester.widget<Text>(find.text(longTitle)).maxLines, 2);
      await tester.enterText(
        find.widgetWithText(TextField, 'Search conversations'),
        'no such conversation',
      );
      await tester.pumpAndSettle();
      expect(find.text('No matching conversations.'), findsOneWidget);
      await tapTooltip('Clear search');
      await tester.tap(find.byTooltip('Conversation options').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Delete'));
      await tester.pumpAndSettle();
      expect(find.text('Delete conversation?'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      await tapTooltip('Back to Assistant');
      expect(
        tester.widget<TextField>(composer).controller!.text,
        'Unsent question',
      );

      await tapTooltip('Conversation history');
      await tester.tap(find.text(longTitle));
      await tester.pumpAndSettle();
      await tester.enterText(composer, 'Check this run');
      await tester.pump();
      await tapTooltip('Send message');
      expect(find.byTooltip('Stop response'), findsOneWidget);
      await tapTooltip('Conversation history');
      expect(messageRequests, 1);
      await tapTooltip('Back to Assistant');
      expect(find.byTooltip('Stop response'), findsOneWidget);
      await tapTooltip('Conversation history');
      await tester.tap(find.text('Saved run summaries'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('Older saved question'), findsOneWidget);
      expect(find.byTooltip('Stop response'), findsNothing);
      pending.complete(json({'status': 'completed'}));
      await tester.pumpAndSettle();
      expect(find.text('Older saved question'), findsOneWidget);
      expect(tester.widget<IconButton>(newConversation).onPressed, isNotNull);
      await tapTooltip('New conversation');
      expect(find.text('What would you like to check?'), findsOneWidget);
      expect(tester.widget<IconButton>(newConversation).onPressed, isNull);
      expect(unexpectedWrites, 0);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    }, () => client);
    sessions.close();
  });
}
