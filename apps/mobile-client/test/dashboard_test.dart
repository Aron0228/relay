import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';
import 'package:relay/workspace_shell.dart';

void main() {
  testWidgets(
    'shows failure and result metrics separately and scopes insight generation',
    (tester) async {
      final sessions = SessionService();
      final totals = {
        'runs': 4,
        'completed': 3,
        'failed': 1,
        'cancelled': 0,
        'conclusive': 2,
        'inconclusive': 2,
        'findings': 1,
        'withoutResult': 0,
        'inputTokens': 100,
        'outputTokens': 20,
        'unreportedRequests': 0,
        'failedToolCalls': 1,
        'durationSeconds': 40,
        'timedRuns': 4,
      };
      Map<String, dynamic>? generated;
      http.Response handleRequest(http.Request request) {
        if (request.method == 'POST') {
          generated = jsonDecode(request.body) as Map<String, dynamic>;
          return http.Response('{}', 200);
        }
        final Object data = request.url.path.endsWith('/workspaces')
            ? [
                {'id': 'foo', 'name': 'Test workspace', 'role': 'admin'},
              ]
            : request.url.path.endsWith('/workspace-invitations')
            ? []
            : request.url.path.endsWith('/environments')
            ? [
                {'id': 'bar', 'name': 'bar'},
              ]
            : request.url.path.endsWith('/insights')
            ? []
            : {
                'since': '2026-11-23',
                'until': '2026-11-30',
                'generatedAt': '2026-11-30T00:00:00Z',
                'stale': false,
                'days': [
                  {...totals, 'day': '2026-11-29'},
                ],
                'totals': totals,
                'previous': totals,
                'note': 'Completion does not measure accuracy.',
              };
        return http.Response(jsonEncode(data), 200);
      }

      await http.runWithClient(() async {
        await tester.pumpWidget(
          MaterialApp(
            theme: RelayTokens.theme,
            home: WorkspaceShell(
              profile: const {'name': 'Tester'},
              sessions: sessions,
              onSignOut: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Test workspace'));
        await tester.pumpAndSettle();
        expect(find.text('Technical failure rate'), findsOneWidget);
        expect(find.text('Conclusive results'), findsOneWidget);
        expect(find.text('25.0%'), findsOneWidget);
        expect(find.text('50.0%'), findsOneWidget);
        await tester.tap(find.text('All environments'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('bar').last);
        await tester.pumpAndSettle();
        await tester.tap(find.text('Last full day'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Last 7 complete days').last);
        await tester.pumpAndSettle();
        final calculation = find.text('How these values are calculated');
        await tester.ensureVisible(calculation);
        await tester.tap(calculation);
        await tester.pumpAndSettle();
        expect(
          find.text('Completion does not measure accuracy.'),
          findsOneWidget,
        );
        await tester.ensureVisible(find.text('Generate insight'));
        await tester.tap(find.text('Generate insight'));
        await tester.pumpAndSettle();
        expect(generated, containsPair('environmentId', 'bar'));
        expect(generated, containsPair('days', 7));
        await tester.pumpWidget(const SizedBox());
        expect(tester.takeException(), isNull);
      }, () => MockClient((request) async => handleRequest(request)));
      sessions.close();
    },
  );
}
