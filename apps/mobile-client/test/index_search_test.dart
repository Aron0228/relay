import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';
import 'package:relay/workspace_shell.dart';

const _title =
    'Checkout confirmation is hidden when a returning customer updates the saved address';
const _repository =
    'relay-quality/checkout-application-international-payment-tests-and-fixtures';

void main() {
  testWidgets(
    'phone indexes keep search, refresh, and pagination independent',
    (tester) async {
      tester.view.physicalSize = const Size(320, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final requests = <({String path, String query, String? cursor})>[];
      final scale = ValueNotifier(1.0);
      addTearDown(scale.dispose);
      Completer<void>? holdRequest;
      final sessions = SessionService();
      final mock = MockClient((request) async {
        final path = request.url.path;
        final query = request.url.queryParameters['search'] ?? '';
        final cursor = request.url.queryParameters['before'];

        Object data = [];
        if (path.endsWith('/workspaces')) {
          data = [
            {'id': 'qa', 'name': 'Checkout QA', 'role': 'admin'},
          ];
        }
        if (['/issues', '/pull-requests', '/runs'].any(path.endsWith)) {
          requests.add((path: path, query: query, cursor: cursor));
          await holdRequest?.future;
          if (query == 'error') return http.Response('{}', 503);
          data = {
            'items': query == 'missing'
                ? []
                : [
                    {
                      'id': cursor == null ? 'first-run' : 'older-run',
                      'title': cursor == null
                          ? _title
                          : 'Older checkout result',
                      'repository': _repository,
                      'number': 987654,
                      'status': 'completed',
                      'outcome': path.endsWith('/pull-requests')
                          ? 'not_fixed'
                          : 'reproduced',
                      'createdAt': '2026-12-01T10:00:00Z',
                    },
                  ],
            'nextCursor': cursor == null && query != 'missing' ? 'older' : null,
          };
        }
        return http.Response(
          jsonEncode(data),
          200,
          headers: {'content-type': 'application/json'},
        );
      });

      Future<void> tap(Finder finder) async {
        await tester.ensureVisible(finder);
        await tester.pumpAndSettle();
        await tester.tap(finder);
        await tester.pumpAndSettle();
      }

      await http.runWithClient(() async {
        await tester.pumpWidget(
          MaterialApp(
            theme: RelayTokens.theme,
            builder: (context, child) => ValueListenableBuilder<double>(
              valueListenable: scale,
              builder: (context, value, _) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(value)),
                child: child!,
              ),
            ),
            home: WorkspaceShell(
              profile: const {'name': 'Fixture account'},
              sessions: sessions,
              onSignOut: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tap(find.text('Checkout QA'));

        for (final (label, status) in [
          ('Issues', 'Reproduced'),
          ('Pull Requests', 'Not fixed'),
          ('Runs', 'Completed'),
        ]) {
          await tap(find.byTooltip('Open menu'));
          await tap(find.text(label));
          scale.value = 1.3;
          await tester.pumpAndSettle();
          expect(find.text(_title), findsOneWidget);
          expect(find.text(status), findsOneWidget);
          final field = find.byType(TextField);
          expect(field, findsOneWidget);
          final refresh = find.byTooltip('Refresh ${label.toLowerCase()}');
          expect(
            find.descendant(of: find.byType(AppBar), matching: refresh),
            findsOneWidget,
          );

          await tester.enterText(field, 'checkout');
          await tester.pump(const Duration(milliseconds: 250));
          await tester.pumpAndSettle();
          expect(requests.last.query, 'checkout');
          await tap(find.text('Load more'));
          expect(requests.last.cursor, 'older');
          expect(find.text('Older checkout result'), findsOneWidget);

          if (label == 'Issues') {
            final scroll = tester.state<ScrollableState>(
              find.descendant(
                of: find.byType(SingleChildScrollView),
                matching: find.byType(Scrollable),
              ).first,
            );
            scroll.position.jumpTo(0);
            await tester.pumpAndSettle();
            final beforePull = requests.length;
            await tester.fling(find.text(_title), const Offset(0, 480), 1000);
            await tester.pumpAndSettle();
            expect(requests.length, beforePull + 2);
            expect(requests.last.query, 'checkout');
          }

          final beforeRefresh = requests.length;
          holdRequest = Completer<void>();
          await tester.tap(refresh);
          await tester.pump();
          await tester.tap(refresh);
          await tester.pump();
          expect(requests.length, beforeRefresh + 1);
          expect(find.text('Older checkout result'), findsOneWidget);
          final request = holdRequest!;
          holdRequest = null;
          request.complete();
          await tester.pumpAndSettle();
          expect(requests.length, beforeRefresh + 2);
          expect(requests.last.query, 'checkout');
          expect(requests.last.cursor, 'older');
          expect(find.text('Older checkout result'), findsOneWidget);

          await tester.enterText(field, 'missing');
          await tester.pump(const Duration(milliseconds: 250));
          await tester.pumpAndSettle();
          expect(
            find.text('No matching ${label.toLowerCase()}.'),
            findsOneWidget,
          );
          await tap(find.byTooltip('Clear search'));
          await tester.pump(const Duration(milliseconds: 250));
          await tester.pumpAndSettle();
          expect(requests.last.query, '');
          expect(find.text(_title), findsOneWidget);
          expect(tester.takeException(), isNull);
        }
      }, () => mock);
    },
  );
}
