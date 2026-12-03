import 'dart:convert';

import 'package:domly/screens/admin_web/admin_finance_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('finance filters and drills into refunds on a phone',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.binding.setSurfaceSize(const Size(390, 850));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final requests = <Uri>[];
    final client = MockClient((request) async {
      requests.add(request.url);
      final data = request.url.queryParameters.containsKey('metric')
          ? {
              'items': [
                {'title': 'Возврат по платежу', 'numeric_id': 79, 'value': 350}
              ],
              'hasMore': false,
            }
          : {
              'metrics': {'net': 650, 'gross': 1000, 'refunds': 350},
              'series': [],
            };
      return http.Response(jsonEncode({'ok': true, 'data': data}), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });

    await http.runWithClient(() async {
      await tester.pumpWidget(
          const MaterialApp(home: Scaffold(body: AdminFinanceScreen())));
      await tester.pumpAndSettle();
      expect(requests.single.queryParameters.keys, containsAll(['from', 'to']));
      expect(find.text('Финансы'), findsOneWidget);
      await tester.tap(find.text('Всё время'));
      await tester.pumpAndSettle();
      expect(requests.last.queryParameters, isEmpty);

      await tester.drag(find.byType(ListView), const Offset(0, -1200));
      await tester.pumpAndSettle();
      expect(find.text('Возвращено').hitTestable(), findsOneWidget);
      await tester.tap(find.text('Возвращено'));
      await tester.pumpAndSettle();
      expect(
          requests.last.queryParameters, {'metric': 'refunds', 'offset': '0'});
      expect(find.text('Возврат по платежу №79'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => client);
  });
}
