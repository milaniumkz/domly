import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:domly/ui/admin_booking_calendar.dart';
import '../fixtures/admin_calendar_fixture.dart';

void main() {
  Future<void> mount(WidgetTester tester,
      {double width = 1100,
      Future<Map<String, dynamic>> Function(String, String)? load,
      void Function(Map<String, dynamic>)? show}) async {
    tester.view.physicalSize = Size(width, 1100);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminBookingCalendar(
                initialDay: DateTime(2026, 11, 28),
                load: load ?? (_, __) async => adminCalendarFixture(),
                onShowInOrders: show,
                onOpenOrder: (_) async {}))));
    await tester.pumpAndSettle();
  }

  for (final unpaid in [true, false]) {
    testWidgets('separate extras keeps payment priority unpaid=$unpaid', (tester) async {
      final data = adminCalendarFixture();
      data['orders'][0]['separate_addons'] = ['Химчистка матрасов', 'Мойка дивана'];
      data['orders'][0]['is_unpaid'] = unpaid;
      await mount(tester, load: (_, __) async => data);
      final card = find.byKey(const ValueKey('calendar-order-team-a'));
      expect(find.descendant(of: card, matching: find.text('Отдельная оплата · Химчистка матрасов · Мойка дивана')), findsOneWidget);
      final box = tester.widget<Container>(find.descendant(of: card, matching: find.byType(Container)).first);
      expect((box.decoration as BoxDecoration).color,
          unpaid ? const Color(0xFFFFE4E4) : const Color(0xFFFFF3B0));
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
      'week includes off-duty staff and order opens exact record through details',
      (tester) async {
    final opened = <String>[];
    await mount(tester, show: (o) => opened.add('${o['id']}'));
    expect(find.text('День'), findsOneWidget);
    expect(find.text('Неделя'), findsOneWidget);
    expect(find.text('Месяц'), findsOneWidget);
    expect(find.text('Без графика'), findsOneWidget);
    final job = find.byKey(const ValueKey('calendar-order-team-a'));
    await tester.scrollUntilVisible(job, 200,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(job);
    await tester.pumpAndSettle();
    expect(find.text('Заказ №101'), findsOneWidget);
    await tester.tap(find.text('Открыть заказ — все действия'));
    await tester.pumpAndSettle();
    expect(opened, ['team']);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  for (final width in [320.0, 375.0, 430.0, 768.0, 1600.0]) {
    testWidgets(
        'all periods fit width $width and optional filters start closed',
        (tester) async {
      await mount(tester, width: width);
      expect(find.byType(TextField), findsNothing);
      for (final label in ['День', 'Месяц', 'Неделя']) {
        await tester.drag(find.byType(ListView).first, const Offset(0, 4000));
        await tester.pumpAndSettle();
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }
      await tester.tap(find.text('Фильтры'));
      await tester.pumpAndSettle();
      expect(find.byType(TextField), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Айнура');
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets('late responses cannot overwrite selected period',
      (tester) async {
    final pending = <String, Completer<Map<String, dynamic>>>{};
    await mount(tester,
        load: (from, to) => from.startsWith('2026-11')
            ? Future.value(adminCalendarFixture())
            : (pending[from] = Completer<Map<String, dynamic>>()).future);
    await tester.tap(find.text('Месяц'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Следующий период'));
    await tester.pump();
    await tester.tap(find.byTooltip('Следующий период'));
    await tester.pump();
    pending['2027-01-01']!
        .complete({...adminCalendarFixture(), 'orders': [], 'assignments': []});
    await tester.pumpAndSettle();
    pending['2026-12-01']!.complete(adminCalendarFixture());
    await tester.pumpAndSettle();
    expect(find.text('1.2027'), findsOneWidget);
    expect(find.text('12.2026'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
