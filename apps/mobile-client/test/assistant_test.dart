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
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
