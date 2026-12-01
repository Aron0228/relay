import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/features/dashboard/dashboard_page.dart';
import 'package:relay/features/workspace/workspace_api.dart';
import 'package:relay/session_service.dart';

void main() {
  testWidgets(
    'shows failure and result metrics separately and scopes insight generation',
    (tester) async {
      final sessions = SessionService()..workspaceId = 'foo';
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
      final api = WorkspaceApi(
        sessions,
        client: MockClient((request) async {
          if (request.method == 'POST') {
            generated = jsonDecode(request.body) as Map<String, dynamic>;
            return http.Response('{}', 200);
          }
          final Object data = request.url.path.endsWith('/environments')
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
        }),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: DashboardPage(sessions: sessions, admin: true, api: api),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Technical failure rate'), findsOneWidget);
      expect(find.text('Conclusive results'), findsOneWidget);
      expect(find.text('25.0%'), findsOneWidget);
      expect(find.text('50.0%'), findsOneWidget);
      await tester.tap(find.text('All environments'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('bar').last);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('Generate insight'));
      await tester.tap(find.text('Generate insight'));
      await tester.pumpAndSettle();
      expect(generated, containsPair('environmentId', 'bar'));
      expect(generated, containsPair('days', 7));
      await tester.pumpWidget(const SizedBox());
      api.close();
      sessions.close();
    },
  );
}
