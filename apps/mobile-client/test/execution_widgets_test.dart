import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:relay/features/execution/activity_timeline.dart';
import 'package:relay/features/execution/execution_api.dart';
import 'package:relay/features/execution/run_status.dart';

void main() {
  testWidgets(
    'renders public messages, observations and tool calls from saved events',
    (tester) async {
      final events = [
        RunEvent({
          'id': 'bmo-1',
          'sequence': '1',
          'type': 'agent.activity',
          'payload': {'kind': 'message', 'text': 'Finn checks the cart.'},
        }),
        RunEvent({
          'id': 'bmo-2',
          'sequence': '2',
          'type': 'agent.activity',
          'payload': {'kind': 'observation', 'text': 'The cart is empty.'},
        }),
        RunEvent({
          'id': 'bmo-3',
          'sequence': '3',
          'type': 'agent.tool_called',
          'payload': {
            'name': 'browserClick',
            'arguments': '{"name":"Add to cart","role":"button"}',
          },
        }),
        RunEvent({
          'id': 'planner-visit',
          'sequence': '4',
          'type': 'planner.surface',
          'payload': {'path': '/catalog'},
        }),
      ];

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: ActivityTimeline(events: events),
            ),
          ),
        ),
      );

      expect(find.text('Finn checks the cart.'), findsOneWidget);
      expect(find.text('The cart is empty.'), findsOneWidget);
      expect(find.text('Click element'), findsOneWidget);
      expect(find.text('Add to cart'), findsOneWidget);
      expect(find.text('Incomplete'), findsOneWidget);
      expect(find.text('Page inspected'), findsOneWidget);
      expect(find.text('/catalog'), findsOneWidget);
      await tester.tap(find.text('Click element'));
      await tester.pumpAndSettle();
      expect(find.text('browserClick'), findsOneWidget);
      expect(find.textContaining('Verdict:'), findsNothing);
    },
  );

  testWidgets(
    'groups out-of-order events and keeps uncorrelated tools separate',
    (tester) async {
      RunEvent tool(int sequence, String state, Map<String, dynamic> payload) =>
          RunEvent({
            'id': '$sequence',
            'sequence': sequence,
            'type': 'agent.tool_$state',
            'createdAt': DateTime.utc(
              2026,
              12,
              1,
              0,
              0,
              0,
              sequence * 100,
            ).toIso8601String(),
            'payload': payload,
          });
      final first = {'callId': 'one', 'name': 'browserPress'};
      final second = {'callId': 'two', 'name': 'browserPress'};
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: ActivityTimeline(
                events: [
                  tool(4, 'failed', {
                    ...second,
                    'output': '{"error":"Element unavailable"}',
                  }),
                  tool(1, 'called', {
                    ...first,
                    'arguments': '{"key":"Escape"}',
                  }),
                  tool(2, 'called', second),
                  tool(3, 'completed', first),
                  tool(5, 'called', {'name': 'customTool'}),
                  tool(6, 'completed', {'name': 'customTool'}),
                ],
              ),
            ),
          ),
        ),
      );

      expect(find.text('Press key'), findsNWidgets(2));
      expect(find.text('Escape'), findsOneWidget);
      expect(find.text('200 ms'), findsNWidgets(2));
      expect(find.text('customTool'), findsNWidgets(2));
      expect(find.text('Incomplete'), findsOneWidget);
      await tester.tap(find.text('Failed tools (1)'));
      await tester.pumpAndSettle();
      expect(find.text('Press key'), findsOneWidget);
      expect(find.text('customTool'), findsNothing);
      await tester.tap(find.text('Press key'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Element unavailable', findRichText: true),
        findsOneWidget,
      );
    },
  );

  testWidgets('distinguishes a completed execution from an AI verdict', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(home: RunStatusBadge(status: 'completed')),
    );

    expect(find.text('Completed'), findsOneWidget);
    expect(find.text('Passed'), findsNothing);
  });
}
