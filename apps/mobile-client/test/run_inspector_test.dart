import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/features/execution/run_detail.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';

const _runId = 'bd50b63b-a9e1-4a32-aba3-3daf29f77bcf';
final _longMessage = List.filled(
  12,
  'Inspecting the navigation before checking the cart.',
).join('\n');
const _title = 'Homepage load and navigation';
const _summary =
    'The homepage loaded and the cart link was available for a signed-in shopper with a saved address. The final navigation '
    'check could not be completed because the target element was no longer '
    'visible after dismissing the modal. The outcome remains inconclusive.';

Map<String, dynamic> _event(
  int sequence,
  String type,
  Map<String, dynamic> payload,
) => {
  'id': 'event-$sequence',
  'sequence': sequence,
  'type': type,
  'payload': payload,
  'createdAt': DateTime.utc(2026, 12, 1, 15, 22, sequence).toIso8601String(),
};

Map<String, dynamic> _tool(
  int sequence,
  String state,
  String callId,
  String name,
  Map<String, dynamic> fields,
) => _event(sequence, 'agent.tool_$state', {
  'callId': callId,
  'name': name,
  ...fields,
});

http.Response _fixture(http.Request request, {bool failed = false}) {
  final path = request.url.path;
  if (path.endsWith('/$_runId')) {
    return http.Response(
      jsonEncode({
        'id': _runId,
        'title': 'general discovery: $_title',
        'stage': 'general_discovery',
        if (failed) 'error': 'The operation was aborted due to timeout',
        'taskId': 'task',
        'workspaceId': 'workspace',
        'environmentId': 'environment',
        'status': failed ? 'failed' : 'completed',
        'targetUrl': 'https://academybugs.example/shop/home',
        'createdAt': '2026-12-01T15:22:05.000Z',
        'startedAt': '2026-12-01T15:22:06.000Z',
        'endedAt': '2026-12-01T15:24:26.000Z',
      }),
      200,
    );
  }
  if (path.endsWith('/result')) {
    if (failed) return http.Response('null', 200);
    return http.Response(
      jsonEncode({
        'result': {
          'verdict': 'inconclusive',
          'summary': _summary,
          'steps': ['Opened the homepage'],
          'observations': ['The cart link was visible.'],
        },
      }),
      200,
    );
  }
  if (path.endsWith('/knowledge')) return http.Response('[]', 200);
  if (path.endsWith('/knowledge-patches')) {
    return http.Response(
      jsonEncode({
        'patches': [
          for (final (id, title) in [
            ('one', 'Locate the cart link'),
            ('two', 'Confirm modal behavior'),
          ])
            {
              'id': id,
              'snapshot': {
                'id': id,
                'scopePath': '/shop',
                'proposal': {
                  'title': title,
                  'content': 'Use the accessible navigation landmark.',
                },
              },
            },
        ],
        'verifications': [],
      }),
      200,
    );
  }
  if (path.endsWith('/activity')) {
    final events = [
      _event(1, 'agent.activity', {
        'kind': 'message',
        'text': 'I’ll open the homepage and check the main navigation.',
      }),
      _event(2, 'agent.activity', {'kind': 'message', 'text': _longMessage}),
      _tool(3, 'called', 'click', 'browserClick', {
        'arguments': '{"role":"button","name":"Accept cookies"}',
      }),
      _tool(4, 'completed', 'click', 'browserClick', {'output': '{}'}),
      _tool(5, 'called', 'read', 'browserText', {
        'arguments': '{"role":"navigation","name":"Main navigation"}',
      }),
      _tool(6, 'failed', 'read', 'browserText', {
        'output': jsonEncode({
          'error': 'Target element no longer visible',
          'details': List.filled(200, 'example').join(),
        }),
      }),
      for (var i = 7; i < 37; i++)
        _tool(i, 'completed', 'snapshot-$i', 'browserSnapshot', {
          'output': '{}',
        }),
      _event(37, 'run.completed', {}),
    ];
    return http.Response(
      events.map((event) => 'data: ${jsonEncode(event)}\n\n').join(),
      200,
      headers: {'content-type': 'text/event-stream; charset=utf-8'},
    );
  }
  return http.Response('Unexpected fixture request', 404);
}

void main() {
  testWidgets('execution details keep copyable metadata safe across layouts', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(390, 844);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);

    await http.runWithClient(() async {
      await tester.pumpWidget(
        MaterialApp(
          theme: RelayTokens.theme,
          home: RunDetailPage(
            sessions: SessionService(),
            id: _runId,
            liveView: true,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final details = find.text('Execution details');
      final runId = find.widgetWithText(SelectableText, _runId);
      expect(runId, findsNothing);
      await tester.ensureVisible(details);
      await tester.tap(details);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(runId, findsOneWidget);

      tester.view.physicalSize = const Size(1000, 844);
      await tester.pumpAndSettle();
      expect(runId, findsOneWidget);
      await tester.ensureVisible(details);
      await tester.tap(details);
      await tester.pumpAndSettle();
      expect(runId, findsNothing);

      tester.view.physicalSize = const Size(390, 844);
      await tester.pumpAndSettle();
      expect(runId, findsNothing);
      expect(tester.takeException(), isNull);
    }, () => MockClient((request) async => _fixture(request)));
  });

  testWidgets(
    'prioritizes the original timeout when there is no stage result',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(320, 740);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      await http.runWithClient(() async {
        await tester.pumpWidget(
          MaterialApp(
            theme: RelayTokens.theme,
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: TextScaler.linear(1.3)),
              child: child!,
            ),
            home: RunDetailPage(
              sessions: SessionService(),
              id: _runId,
              liveView: false,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('Failed'), findsOneWidget);
        expect(find.text('Execution error'), findsOneWidget);
        expect(
          find.text('The operation was aborted due to timeout'),
          findsOneWidget,
        );
        expect(find.text('Unavailable'), findsNothing);
        expect(find.text('Activity').hitTestable(), findsOneWidget);
        final details = find.text('Execution details');
        await tester.scrollUntilVisible(
          details,
          140,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        await tester.tap(details);
        await tester.pumpAndSettle();
        expect(find.text('Stage result'), findsOneWidget);
        expect(find.text('Not reported'), findsWidgets);
        expect(tester.takeException(), isNull);
      }, () => MockClient((request) async => _fixture(request, failed: true)));
    },
  );

  testWidgets('keeps outcome and evidence navigable at phone widths', (
    tester,
  ) async {
    await http.runWithClient(() async {
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);

      for (final width in [320.0, 375.0, 390.0, 430.0]) {
        tester.view.physicalSize = Size(width, 844);
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey(width),
            theme: RelayTokens.theme,
            home: RunDetailPage(
              sessions: SessionService(),
              id: _runId,
              liveView: false,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text(_title), findsOneWidget);
        expect(find.text('Completed'), findsOneWidget);
        expect(find.text('Run details'), findsOneWidget);
        expect(find.text('Stage result: Inconclusive'), findsOneWidget);
        expect(find.text(_summary), findsOneWidget);
        final fullSummary = find.text('Show full summary');
        await tester.tap(fullSummary);
        await tester.pumpAndSettle();
        expect(find.widgetWithText(SelectableText, _summary), findsOneWidget);
        await tester.ensureVisible(find.text('Show less'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Show less'));
        await tester.pumpAndSettle();
        expect(find.text('2m 20s'), findsOneWidget);
        final details = find.text('Execution details');
        await tester.ensureVisible(details);
        await tester.tap(details);
        await tester.pumpAndSettle();
        expect(find.widgetWithText(SelectableText, _runId), findsOneWidget);
        await tester.ensureVisible(details);
        await tester.tap(details);
        await tester.pumpAndSettle();
        final scroll = find.byType(Scrollable).first;
        await tester.scrollUntilVisible(
          find.text('No recording available'),
          160,
          scrollable: scroll,
        );
        expect(find.text('No recording available'), findsOneWidget);
        expect(find.text('Read element text'), findsNothing);

        await tester.ensureVisible(find.text('Activity'));
        await tester.tap(find.text('Activity'));
        await tester.pumpAndSettle();
        expect(find.text('No recording available'), findsNothing);
        await tester.scrollUntilVisible(
          find.text('Read element text'),
          120,
          scrollable: scroll,
        );
        expect(find.text('Read element text'), findsOneWidget);
        final fullMessage = find.text('Show full message');
        await tester.ensureVisible(fullMessage);
        await tester.pumpAndSettle();
        await tester.tap(fullMessage);
        await tester.pumpAndSettle();
        expect(
          find.widgetWithText(SelectableText, _longMessage),
          findsOneWidget,
        );
        await tester.ensureVisible(find.text('Replay'));
        await tester.tap(find.text('Replay'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Activity'));
        await tester.pumpAndSettle();
        final collapse = find.text('Collapse message');
        expect(collapse, findsOneWidget);
        await tester.ensureVisible(collapse);
        await tester.pumpAndSettle();
        await tester.tap(collapse);
        await tester.pumpAndSettle();
        expect(find.widgetWithText(SelectableText, _longMessage), findsNothing);

        await tester.fling(
          find.byType(CustomScrollView),
          const Offset(0, -900),
          3000,
        );
        await tester.pumpAndSettle();
        expect(find.text('Context').hitTestable(), findsOneWidget);
        await tester.tap(find.text('Context'));
        await tester.pumpAndSettle();

        await tester.scrollUntilVisible(
          find.text('Knowledge supplied (0)'),
          120,
          scrollable: scroll,
        );
        expect(find.text('No stored knowledge was supplied.'), findsOneWidget);
        expect(find.text('Locate the cart link'), findsOneWidget);
        expect(find.text('Confirm modal behavior'), findsOneWidget);
        expect(find.text('No patch checks were reported.'), findsOneWidget);
        expect(tester.takeException(), isNull);
      }
    }, () => MockClient((request) async => _fixture(request)));
  });
}
