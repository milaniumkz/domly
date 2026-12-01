import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:domly/ui/admin_booking_calendar.dart';
import 'package:domly/services/backend_api_service.dart';

void main() {
  Map<String, dynamic> week(String from, String to, {bool working = true}) => {
        'from': from,
        'to': to,
        'orders': [],
        'assignments': [],
        'cleaners': [
          {'id': 'worker', 'full_name': 'Тестовая уборщица'}
        ],
        'approvedWeeks': [
          {'cleaner_id': 'worker', 'week_start': '2026-11-30'}
        ],
        'workingDays': working
            ? [
                for (final day in ['2026-12-02', '2026-12-03', '2026-12-06'])
                  {
                    'cleaner_id': 'worker',
                    'service_date': day,
                    'start_time': '08:00',
                    'end_time': '18:00'
                  }
              ]
            : [],
      };
  Future<void> mount(WidgetTester tester,
      Future<Map<String, dynamic>> Function(String, String) load) async {
    tester.view.physicalSize = const Size(1600, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminBookingCalendar(
                initialDay: DateTime(2026, 12, 2),
                load: load,
                onOpenOrder: (_) async {}))));
    await tester.pumpAndSettle();
  }

  testWidgets(
      'server revision refreshes approved shifts without reopening calendar',
      (tester) async {
    var working = false, calls = 0;
    await mount(tester, (from, to) async {
      calls++;
      return week(from, to, working: working);
    });
    expect(find.text('08:00–18:00'), findsNothing);
    working = true;
    BackendApiService.instance.dataRevision.value++;
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect(find.text('08:00–18:00'), findsWidgets);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('next week cannot reuse the previous weeks shifts while loading',
      (tester) async {
    final pending = Completer<Map<String, dynamic>>();
    await mount(
        tester,
        (from, to) => from == '2026-11-30'
            ? Future.value(week(from, to))
            : pending.future);
    expect(find.text('08:00–18:00'), findsWidgets);
    await tester.tap(find.byTooltip('Следующий период'));
    await tester.pump();
    expect(find.text('08:00–18:00'), findsNothing);
    pending.complete(week('2026-12-07', '2026-12-13', working: false));
    await tester.pumpAndSettle();
    expect(find.text('08:00–18:00'), findsNothing);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
