import 'dart:convert';

import 'package:domly/screens/client/gift_certificates_screen.dart';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  const formatter = GiftRecipientPhoneFormatter();
  const empty = TextEditingValue();

  test('keeps the first digit during manual input', () {
    const typed = TextEditingValue(
      text: '7',
      selection: TextSelection.collapsed(offset: 1),
    );
    expect(formatter.formatEditUpdate(empty, typed), typed);
  });

  test('accepts pasted local and eleven-digit recipient numbers', () {
    for (final number in [
      '700 123 45 67',
      '+7 (700) 123-45-67',
      '8 700 123 45 67',
    ]) {
      final result = formatter.formatEditUpdate(
        empty,
        TextEditingValue(text: number),
      );
      expect(result.text, '7001234567', reason: number);
    }
  });

  test('preserves the field when another country prefix is pasted', () {
    const current = TextEditingValue(text: '700');
    expect(
      formatter.formatEditUpdate(
        current,
        const TextEditingValue(text: '+1 234 567 8901'),
      ),
      current,
    );
  });

  for (final online in [false, true]) {
    testWidgets(
        'gift checkout uses the shared ${online ? 'BCC' : 'Kaspi'} flow',
        (tester) async {
      SharedPreferences.setMockInitialValues({});
      final store = SessionStore();
      await store.saveBackendSession(const BackendSession(
        accessToken: 'gift-test',
        refreshToken: 'fixture',
        userId: 'buyer',
        role: 'customer',
      ));
      Map<String, dynamic>? purchase;
      Map<String, dynamic>? invoice;
      var openedBcc = false;
      var refreshed = false;
      final api = BackendApiService.forTesting(
          sessionStore: store,
          client: MockClient((request) async {
            final path = request.url.path;
            final Map<String, dynamic> data;
            if (path.endsWith('/gifts/config')) {
              data = {'enabled': true, 'minAmount': 1, 'maxAmount': 1000000};
            } else if (path.endsWith('/gifts/my')) {
              data = {
                'sent': [
                  {'id': 'closed', 'amount': 9191, 'status': 'cancelled'},
                  if (purchase != null)
                    {
                      'id': 'gift',
                      'amount': 15000,
                      'recipient_phone': '+77001234567',
                      'status':
                          invoice == null ? 'pending' : 'invoice_requested',
                      'payment_id': 'payment',
                    },
                  {
                    'id': 'paid',
                    'amount': 25000,
                    'status': 'paid',
                    'issued_at': 'now'
                  },
                ],
                'received': [],
                'balance': 0,
              };
            } else if (path.endsWith('/payments/methods')) {
              data = {'online': true};
            } else if (path.endsWith('/kaspi-web/ready')) {
              data = {'active': true, 'ready': true};
            } else if (path.endsWith('/payments/payment/kaspi-invoice')) {
              invoice = jsonDecode(request.body) as Map<String, dynamic>;
              expect(invoice?['kaspiWebMode'], 'remote');
              data = {'alreadyPaid': true};
            } else if (path.endsWith('/payments/payment/bcc-session')) {
              openedBcc = true;
              data = {'alreadyPaid': true};
            } else if (path.endsWith('/gifts/gift/refresh-payment')) {
              refreshed = true;
              data = {'refreshed': true};
            } else {
              expect(path, endsWith('/gifts'));
              expect(request.method, 'POST');
              purchase = jsonDecode(request.body) as Map<String, dynamic>;
              data = {'id': 'gift', 'payment_id': 'payment'};
            }
            return http.Response(jsonEncode({'ok': true, 'data': data}), 200);
          }));
      await tester
          .pumpWidget(MaterialApp(home: GiftCertificatesScreen(api: api)));
      await tester.pumpAndSettle();
      expect(find.text('Как работает сертификат'), findsOneWidget);
      expect(find.text('Баланс можно тратить частями.'), findsOneWidget);
      expect(find.text('+7'), findsOneWidget);
      expect(find.text('+7 XXX XXX XX XX'), findsOneWidget);
      await tester.enterText(
          find.byType(TextField).first, '+7 (700) 123-45-67');
      await tester.enterText(find.byType(TextField).last, '15000');
      await tester.pump();
      expect(find.text('+77001234567'), findsOneWidget);
      expect(find.text('15 000 ₸'), findsOneWidget);
      expect(purchase, isNull);
      final submit = find.widgetWithText(FilledButton, 'Создать сертификат');
      await tester.scrollUntilVisible(submit, 180,
          scrollable: find.byType(Scrollable).first);
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(purchase?['amount'], 15000);
      expect(purchase?['recipientPhone'], '+77001234567');
      expect(find.text('Выберите способ оплаты'), findsOneWidget);
      expect(find.text('Онлайн-платёж'), findsOneWidget);
      expect(invoice, isNull);
      if (online) {
        await tester.tap(find.text('Онлайн-платёж'));
        await tester.pumpAndSettle();
        expect(openedBcc, isTrue);
        expect(invoice, isNull);
      } else {
        await tester.tap(find.text('Kaspi.kz'));
        await tester.pumpAndSettle();
        expect(find.text('Перейти к оплате'), findsOneWidget);
        await tester.tap(find.text('Выставить удалённый счёт'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).last, '+7 701 222 33 44');
        await tester.tap(find.text('Выставить счёт'));
        await tester.pumpAndSettle();
        expect(invoice?['invoicePhone'], '77012223344');
        expect(openedBcc, isFalse);
      }
      expect(refreshed, isTrue);
      final status = find.text('Ожидает оплаты');
      await tester.scrollUntilVisible(status, 180,
          scrollable: find.byType(Scrollable).first);
      expect(status, findsOneWidget);
      expect(find.textContaining('9 191'), findsNothing);
      await tester.scrollUntilVisible(find.text('Поделиться'), 100,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('Скачать PDF для печати'), findsOneWidget);
      await store.clearBackendSession();
      await tester.pump(const Duration(seconds: 3));
    });
  }

  testWidgets('holiday purchase banner opens the gift page at mobile width',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 650));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: GiftEntryButton(
          available: Future.value(
              {'enabled': true, 'minAmount': 5, 'maxAmount': 25000}),
          banner: true,
        ),
      ),
      routes: {
        '/client/gifts': (_) => const Scaffold(body: Text('Покупка подарка')),
      },
    ));
    await tester.pumpAndSettle();
    expect(find.text('От 5 ₸ до 25 000 ₸'), findsOneWidget);
    await tester.tap(find.text('Подарите уборку'));
    await tester.pumpAndSettle();
    expect(find.text('Покупка подарка'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('received gift can be opened again or activated directly',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(320, 650));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    SharedPreferences.setMockInitialValues({});
    final store = SessionStore();
    await store.saveBackendSession(const BackendSession(
      accessToken: 'gift-test',
      refreshToken: 'fixture',
      userId: 'recipient',
      role: 'customer',
    ));
    var activations = 0;
    final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          final path = request.url.path;
          if (path.endsWith('/redeem')) {
            expect(request.method, 'POST');
            activations++;
          }
          final data = path.endsWith('/gifts/my')
              ? {
                  'received': [
                    {
                      'id': 'present',
                      'amount': 10000,
                      'redeemed_at': activations == 0 ? null : '2026-12-16'
                    },
                  ],
                  'sent': [],
                  'balance': activations == 0 ? 0 : 10000
                }
              : {'enabled': false};
          return http.Response(jsonEncode({'ok': true, 'data': data}), 200);
        }));
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: Align(
                alignment: Alignment.topCenter,
                child: ReceivedGiftHomeCard(api: api)))));
    await tester.pumpAndSettle();
    expect(find.text('Вам подарили сертификат'), findsOneWidget);
    expect(find.text('10 000 ₸'), findsOneWidget);
    expect(find.widgetWithText(OutlinedButton, 'Активировать'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'Открыть'));
    await tester.pumpAndSettle();
    expect(find.text('Посмотреть сертификат'), findsOneWidget);
    expect(
        find.descendant(
            of: find.byType(ClipRRect), matching: find.byType(Image)),
        findsOneWidget);
    expect(activations, 0);
    await tester.tap(find.byTooltip('Закрыть'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(OutlinedButton, 'Активировать'));
    await tester.pumpAndSettle();
    expect(activations, 1);
    expect(find.text('Посмотреть сертификат'), findsNothing);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'Активировать'), findsNothing);
    expect(find.widgetWithText(FilledButton, 'Открыть'), findsOneWidget);
    expect(tester.getSize(find.byType(Card)).height, lessThan(200));
  });
  testWidgets('explains the gift before asking for a verified area',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    final store = SessionStore();
    await store.saveBackendSession(const BackendSession(
      accessToken: 'gift-test',
      refreshToken: 'fixture',
      userId: 'recipient',
      role: 'customer',
    ));
    final api = BackendApiService.forTesting(
      sessionStore: store,
      client: MockClient((request) async {
        final path = request.url.path;
        if (path.endsWith('/redeem')) {
          return http.Response(
              jsonEncode({
                'ok': false,
                'code': 'gift_area_required',
                'message': 'Подтвердите площадь'
              }),
              409,
              headers: {'content-type': 'application/json; charset=utf-8'});
        }
        if (path.endsWith('/addresses')) {
          return http.Response(
              jsonEncode({
                'ok': true,
                'data': [
                  {'id': 'test-address'}
                ],
              }),
              200);
        }
        final data = path.endsWith('/gifts/my')
            ? {
                'received': [
                  {'id': 'present', 'amount': 10000}
                ],
                'sent': [],
                'balance': 0,
              }
            : {'enabled': false};
        return http.Response(jsonEncode({'ok': true, 'data': data}), 200);
      }),
    );
    await tester.pumpWidget(MaterialApp(
      home: GiftCertificatesScreen(api: api),
      routes: {
        '/client/area-confirmation': (_) =>
            const Scaffold(body: Text('Адрес уборки')),
      },
    ));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Активировать'));
    await tester.pumpAndSettle();
    expect(find.text('Добро пожаловать в DomLY!'), findsOneWidget);
    expect(find.textContaining('сертификат на 10 000 ₸'), findsOneWidget);
    expect(
        find.textContaining('рассчитывает стоимость уборки'), findsOneWidget);
    expect(find.text('Адрес уборки'), findsNothing);
    await tester.tap(find.text('Указать адрес и площадь'));
    await tester.pumpAndSettle();
    expect(find.text('Адрес уборки'), findsOneWidget);
  });
}
