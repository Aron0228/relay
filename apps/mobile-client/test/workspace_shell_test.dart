import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:relay/session_service.dart';
import 'package:relay/theme.dart';
import 'package:relay/workspace_shell.dart';

void main() {
  testWidgets('Back is only offered when opening the picker from a workspace', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await http.runWithClient(
      () async {
        final sessions = _ReturningSession();
        await tester.pumpWidget(
          MaterialApp(
            theme: RelayTokens.theme,
            home: WorkspaceShell(
              profile: const {'name': 'Finn'},
              sessions: sessions,
              onSignOut: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(sessions.workspaceId, 'candy');
        expect(find.text('Workspaces'), findsOneWidget);
        expect(find.text('Back'), findsNothing);
        expect(find.text('Sign out'), findsOneWidget);

        await tester.tap(find.text('Candy Kingdom'));
        await tester.pumpAndSettle();
        await tester.tap(find.byTooltip('Open menu'));
        await tester.pumpAndSettle();
        await tester.tap(find.byTooltip('Switch workspace'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('All workspaces'));
        await tester.pumpAndSettle();
        expect(find.text('Workspaces'), findsOneWidget);
        expect(find.text('Back'), findsOneWidget);

        await tester.tap(find.text('Back'));
        await tester.pumpAndSettle();
        expect(find.text('Workspaces'), findsNothing);
        expect(find.byTooltip('Open menu'), findsOneWidget);
        expect(sessions.workspaceId, 'candy');
      },
      () => MockClient((request) async {
        final data = request.url.path.endsWith('/workspaces')
            ? [
                {'id': 'candy', 'name': 'Candy Kingdom', 'role': 'admin'},
              ]
            : [];
        return http.Response(jsonEncode(data), 200);
      }),
    );
  });

  Widget shell(VoidCallback onSignOut) => MaterialApp(
    theme: RelayTokens.theme,
    home: WorkspaceShell(
      profile: const {'name': 'Finn the Human', 'email': 'finn@ooo.test'},
      onSignOut: onSignOut,
    ),
  );

  testWidgets('mobile drawer selects a page and exposes account sign-out', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var signedOut = false;
    await tester.pumpWidget(shell(() => signedOut = true));

    await tester.tap(find.byTooltip('Open menu'));
    await tester.pumpAndSettle();
    expect(find.text('Finn the Human'), findsOneWidget);
    await tester.tap(find.text('Runs'));
    await tester.pumpAndSettle();
    expect(find.text('Runs'), findsOneWidget);
    expect(
      find.descendant(of: find.byType(AppBar), matching: find.text('Runs')),
      findsOneWidget,
    );
    expect(find.text('Finn the Human'), findsNothing);

    await tester.tap(find.byTooltip('Open menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Account menu'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sign out'));
    await tester.pumpAndSettle();
    expect(signedOut, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('desktop rail collapses and navigation search filters pages', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(shell(() {}));

    await tester.tap(find.byTooltip('Collapse sidebar'));
    await tester.pumpAndSettle();
    expect(find.text('Finn the Human'), findsNothing);
    expect(find.byTooltip('Expand sidebar'), findsOneWidget);

    await tester.tap(find.byTooltip('Search navigation'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'worker');
    await tester.pumpAndSettle();
    expect(find.text('Workers'), findsOneWidget);
    expect(find.text('Runs'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}

class _ReturningSession extends SessionService {
  @override
  Future<void> restoreWorkspaceSelection() async {
    workspaceId = 'candy';
  }
}
