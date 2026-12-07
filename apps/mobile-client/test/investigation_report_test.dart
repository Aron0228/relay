import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/features/issues/issue_detail.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';

const _title = 'Verify checkout behavior after updating the order form';
const _date = '2026-12-01T10:00:00Z';

http.Response _fixture(http.Request request) {
  final prior = request.url.queryParameters['taskId'] == 'prior';
  final task = {
    'id': prior ? 'prior' : 'active',
    'status': 'completed',
    'outcome': prior ? 'fixed' : 'inconclusive',
    'createdAt': _date,
    'endedAt': _date,
    'result': {
      'summary': 'The expected behavior was unspecified.',
      'actualBehavior': 'Checkout displayed an alert.',
    },
  };
  final run = {
    'id': 'run-01234567',
    'title': 'Fix verification · attempt 1',
    'stage': 'fix_verification',
    'attempt': 1,
    'status': 'completed',
    'createdAt': _date,
    'result': {'verdict': 'inconclusive'},
  };
  return http.Response(
    jsonEncode({
      'number': 42,
      'title': _title,
      'repository': 'relay/checkout-application',
      'description': 'The pull request updates checkout.',
      'url': 'https://github.com/relay/checkout-application/pull/42',
      'task': task,
      'runs': [run],
      'runGroups': [
        {
          'investigation': {...task, 'id': 'active'},
          'runs': [run],
        },
        {
          'investigation': {...task, 'id': 'prior', 'outcome': 'fixed'},
          'runs': [],
        },
      ],
      'context': {
        'status': 'completed',
        'sources': [
          {
            'id': 'diff-1',
            'kind': 'diff',
            'url': 'https://github.com/relay/checkout-application/pull/42',
            'content': 'Sample captured source',
          },
        ],
      },
    }),
    200,
    headers: {'content-type': 'application/json'},
  );
}

void main() {
  testWidgets(
    'PR report preserves findings, captured sources and run history',
    (tester) async {
      await http.runWithClient(() async {
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.view.resetPhysicalSize);
        for (final width in [320.0, 375.0, 390.0, 430.0, 820.0, 1200.0]) {
          tester.view.physicalSize = Size(width, 844);
          await tester.pumpWidget(
            MaterialApp(
              key: ValueKey(width),
              theme: RelayTokens.theme,
              home: IssueDetailPage(
                sessions: SessionService(),
                id: 'report',
                pullRequests: true,
              ),
            ),
          );
          await tester.pumpAndSettle();
          expect(find.text(_title), findsOneWidget);
          expect(find.text('Uncertain'), findsOneWidget);
          expect(
            find.text('No expected behavior was reported.'),
            findsOneWidget,
          );
          expect(find.text('Checkout displayed an alert.'), findsOneWidget);

          await tester.ensureVisible(find.text('Context'));
          await tester.tap(find.text('Context'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('diff · diff-1'));
          await tester.pumpAndSettle();
          expect(find.text('Sample captured source'), findsOneWidget);

          await tester.tap(find.text('Runs'));
          await tester.pumpAndSettle();
          expect(find.text('Fix verification'), findsOneWidget);
          expect(find.text('Completed'), findsOneWidget);
          expect(find.text('Inconclusive'), findsOneWidget);

          expect(find.text('Verification history'), findsOneWidget);
          expect(find.text('No stage runs recorded'), findsOneWidget);
          await tester.tap(find.byTooltip(RegExp('^Hide stages')));
          await tester.pumpAndSettle();
          expect(find.text('Fix verification'), findsNothing);
          await tester.tap(find.byTooltip(RegExp('^Show stages')));
          await tester.pumpAndSettle();
          expect(find.text('Attempt 1'), findsOneWidget);

          final previous = find.text('View result').last;
          await tester.ensureVisible(previous);
          await tester.tap(previous);
          await tester.pumpAndSettle();
          expect(find.text('Fixed'), findsOneWidget);
          expect(tester.takeException(), isNull);
        }
        await tester.pumpWidget(const SizedBox());
      }, () => MockClient((request) async => _fixture(request)));
    },
  );
}
