import 'dart:convert';

import 'package:domly/app/launch_config.dart';
import 'package:domly/screens/client/package_calendar_screen.dart';
import 'package:domly/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets(
      'quarterly calendar offers eight dates after four completed visits',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.binding.setSurfaceSize(const Size(450, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final bookingDay = LaunchConfig.bookingFloor(DateTime.now());
    final queriedBalances = <String?>[];
    final client = MockClient((request) async {
      final Object data;
      if (request.url.path.endsWith('/packages/my')) {
        queriedBalances.add(request.url.queryParameters['balance']);
        data = [
          {
            'id': 'quarterly-fixture',
            'name_ru': 'Квартальный пакет',
            'status': 'active',
            'months': 3,
            'billing_months': 3,
            'total_cleanings': 12,
            'available_cleanings': 8,
            'completed_visits': 4,
            'scheduled_visits': 0,
            'period_end':
                bookingDay.add(const Duration(days: 60)).toIso8601String(),
          },
        ];
      } else if (request.url.path.endsWith('/scheduling/available-slots')) {
        data = [
          {'startTime': '10:00', 'endTime': '12:00', 'cleanersCount': 1},
        ];
      } else if (request.url.path.endsWith('/booking-cutoff')) {
        data = {'through': bookingDay.subtract(const Duration(days: 1)).toIso8601String().split('T').first};
      } else if (request.url.path.endsWith('/app/bootstrap')) {
        data = <String, dynamic>{};
      } else {
        data = [];
      }
      return http.Response(jsonEncode({'ok': true, 'data': data}), 200,
          headers: {'content-type': 'application/json'});
    });

    await http.runWithClient(() async {
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme,
        home: const PackageCalendarScreen(subscriptionId: 'quarterly-fixture'),
      ));
      await tester.pumpAndSettle();

      expect(queriedBalances, isNotEmpty);
      expect(queriedBalances, everyElement('full'));
      expect(find.text('Все уборки уже выбраны'), findsNothing);
      for (final metric in {
        'Всего': '12',
        'Использовано': '4',
        'Выбрано': '0',
        'Доступно': '8'
      }.entries) {
        final chip = find
            .ancestor(
              of: find.text(metric.key),
              matching: find.byType(Column),
            )
            .first;
        expect(find.descendant(of: chip, matching: find.text(metric.value)),
            findsOneWidget);
      }

      final calendar =
          tester.widget<CalendarDatePicker>(find.byType(CalendarDatePicker));
      expect(calendar.selectableDayPredicate!(bookingDay), isTrue);
      calendar.onDateChanged(bookingDay);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('Достигнут лимит'), findsNothing);
      await tester.pump(const Duration(milliseconds: 450));
      await tester.ensureVisible(find.text('Без допов'));
      await tester.pump(const Duration(milliseconds: 450));
      await tester.tap(find.text('Без допов'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('Выберите время'), findsOneWidget);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
    }, () => client);
  });
}
