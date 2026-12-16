import 'dart:convert';

import 'package:domly/screens/admin_web/admin_certificates_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('admin can search, filter and inspect a certificate on a phone',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.binding.setSurfaceSize(const Size(390, 850));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final requests = <Uri>[];
    final client = MockClient((request) async {
      requests.add(request.url);
      return http.Response(
        jsonEncode({
          'ok': true,
          'data': {
            'items': [
              {
                'id': 'test-certificate',
                'amount': 12500,
                'payment_number': 81,
                'payment_status': 'paid',
                'provider': 'kaspi',
                'purchaser_name': 'Дарья',
                'purchaser_phone': '+77012345678',
                'recipient_name': 'Анна',
                'recipient_phone': '+77023456789',
                'recipient_id': 'test-recipient',
                'redeemed_at': '2026-12-16T09:00:00Z',
              },
            ],
            'hasMore': false,
          },
        }),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });

    await http.runWithClient(() async {
      await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: AdminCertificatesScreen()),
      ));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Анна');
      await tester.tap(find.byTooltip('Найти'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Активированные'));
      await tester.pumpAndSettle();
      expect(requests.last.queryParameters,
          {'q': 'Анна', 'status': 'activated', 'offset': '0'});
      expect(find.textContaining('Дарья'), findsOneWidget);
      expect(find.textContaining('Анна · +77023456789'), findsOneWidget);
      await tester.tap(find.textContaining('Оплачено · Активирован'));
      await tester.pumpAndSettle();
      expect(find.text('Платёж: №81'), findsOneWidget);
      expect(find.text('Способ оплаты: Kaspi'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => client);
  });
}
