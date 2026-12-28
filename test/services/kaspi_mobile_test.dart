import 'dart:convert';

import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:domly/screens/common/kaspi_invoice_request_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  for (final active in [false, true]) {
    testWidgets('unready direct cashier (active=$active) cannot fall back to Moon', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final api = BackendApiService.forTesting(
        sessionStore: SessionStore(),
        client: MockClient((request) async {
          expect(request.url.path, endsWith('/kaspi-web/ready'));
          return http.Response(jsonEncode({'ok': true, 'data': {
            'active': active, 'ready': false,
          }}), 200);
        }),
      );
      var completed = false;
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(
        builder: (context) => TextButton(onPressed: () async {
          expect(await showKaspiInvoiceRequestOptionsDialog(context, api: api), isNull);
          completed = true;
        }, child: const Text('Pay')),
      ))));
      await tester.tap(find.text('Pay'));
      await tester.pumpAndSettle();
      expect(completed, isTrue);
      expect(find.byType(TextField), findsNothing);
      expect(find.text('Оплата временно недоступна.'), findsOneWidget);
    });
  }
  for (final mode in ['link', 'remote']) {
    test('native Kaspi $mode issues a direct payment without Moon', () async {
      expect(kIsWeb, isFalse);
      SharedPreferences.setMockInitialValues({});
      final store = SessionStore();
      await store.saveBackendSession(const BackendSession(
        accessToken: 'fixture', refreshToken: 'fixture',
        userId: 'buyer', role: 'customer',
      ));
      final calls = <String>[];
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          calls.add(request.url.path);
          final body = jsonDecode(request.body) as Map;
          final issuing = request.url.path.endsWith('/kaspi-web/direct/issue');
          if (!issuing) {
            expect(request.url.path, endsWith('/payments/payment/kaspi-invoice'));
            expect(body['kaspiWebMode'], mode);
            expect(body['invoicePhone'], mode == 'link' ? null : '77019990001');
          }
          return http.Response(jsonEncode({'ok': true, 'data': issuing
              ? {'bankState': 'pending', 'paymentUrl': 'https://pay.kaspi.kz/pay/fixture'}
              : {'kaspiWebId': 'direct'}}), 200);
        }),
      );
      final result = await api.postMap('/payments/payment/kaspi-invoice', body: {
        'invoicePhone': 'kaspi-web:${mode == 'link' ? 'link' : '77019990001'}',
      });
      expect(calls.length, 2);
      expect(result['kaspiWebId'], 'direct');
      expect(result['webMode'], mode);
      expect(result['bankState'], 'pending');
      expect(result['webUrl'], 'https://pay.kaspi.kz/pay/fixture');
    });
  }
}
