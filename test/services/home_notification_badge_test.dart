import 'package:domly/ui/customer_home_reference.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('home notification badge updates, clears and keeps its destination',
      (tester) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    String? destination;
    Future<void> showCount(int count) => tester.pumpWidget(MaterialApp(
          home: Scaffold(
            bottomNavigationBar: HomeReferenceNavigation(
              unreadCount: count,
              onNavigate: (route) => destination = route,
            ),
          ),
        ));

    await showCount(5);
    expect(find.text('5'), findsOneWidget);
    expect(find.text('Главная'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.notifications_none));
    expect(destination, '/notifications');
    await showCount(2);
    expect(find.text('5'), findsNothing);
    expect(find.text('2'), findsOneWidget);
    await showCount(120);
    expect(find.text('99+'), findsOneWidget);
    await showCount(0);
    expect(find.text('99+'), findsNothing);
    expect(find.text('0'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
