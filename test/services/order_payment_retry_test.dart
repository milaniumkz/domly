import 'dart:convert';

import 'package:domly/screens/common/kaspi_invoice_request_dialog.dart';
import 'package:domly/screens/common/order_payment_retry.dart';
import 'package:domly/services/firestore_data_service.dart';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  BackendApiService directApi() => BackendApiService.forTesting(
    sessionStore: SessionStore(),
    client: MockClient((request) async => http.Response(jsonEncode({
      'ok': true, 'data': {'active': true, 'ready': true},
    }), 200)),
  );
  testWidgets('pending gift opens the selected apartment without invoicing',
      (tester) async {
    DomlyPaymentSelection? result;
    SharedPreferences.setMockInitialValues({});
    final store=SessionStore();
    await store.saveBackendSession(const BackendSession(
      accessToken:'checkout-test',refreshToken:'fixture',userId:'buyer',role:'customer',
    ));
    final api=BackendApiService.forTesting(sessionStore:store,client:MockClient((request) async {
      final balance=request.url.path.endsWith('/gifts/checkout-balance');
      if (balance) expect(request.method,'POST');
      else expect(request.url.path,endsWith('/payments/methods'));
      return http.Response(jsonEncode({'ok':true,'data':balance?{'balance':0,'pendingAreaAmount':3000,'pendingAreaCount':1}:{'online':true}}),200);
    }));
    await tester.pumpWidget(MaterialApp(routes: {
      '/client/area-confirmation': (ctx) {
        expect(ModalRoute.of(ctx)!.settings.arguments,{'fromGift':true,'addressId':'chosen'});
        return const Scaffold(body:Text('Area check'));
      }
    },home: Scaffold(body: Builder(
      builder: (context) => TextButton(
        onPressed: () async {
          result = await showPaymentMethodOptionsDialog(
            context, paymentAmount: 11000, giftPackageId: "single", giftAddressId: "chosen", giftBalance: 0, api: api,
          );
        },
        child: const Text('Open'),
      ),
    ))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();

    expect(find.text('Ваш сертификат — 3 000 ₸'), findsOneWidget);
    expect(find.text('Сумма нового счёта: 11000 ₸'), findsOneWidget);
    expect(find.text('Бонусов на балансе: 0 ₸'), findsNothing);
    expect(find.text('Оплатить сертификатом'), findsNothing);
    await tester.tap(find.text('Подтвердить площадь'));
    await tester.pumpAndSettle();
    expect(find.text('Area check'), findsOneWidget);
    Navigator.pop(tester.element(find.text('Area check')));
    await tester.pumpAndSettle();
    expect(result, isNull);
  });

  testWidgets('gift balance shows the exact balance due and can be deselected',
      (tester) async {
    DomlyPaymentSelection? result;
    SharedPreferences.setMockInitialValues({});
    final store=SessionStore();
    await store.saveBackendSession(const BackendSession(
      accessToken:'checkout-test',refreshToken:'fixture',userId:'buyer',role:'customer',
    ));
    final api=BackendApiService.forTesting(sessionStore:store,client:MockClient((request) async {
      final balance=request.url.path.endsWith('/gifts/checkout-balance');
      if (balance) expect(request.method,'POST');
      else expect(request.url.path,endsWith('/payments/methods'));
      return http.Response(jsonEncode({'ok':true,'data':balance?{'balance':5000}:{'online':true}}),200);
    }));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(
      builder: (context) => TextButton(
        onPressed: () async {
          result = await showPaymentMethodOptionsDialog(
            context, paymentAmount: 6000, giftBalance: 0, api: api,
          );
        },
        child: const Text('Open'),
      ),
    ))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(find.text('Оплатить сертификатом'), findsOneWidget);
    expect(tester.widget<CheckboxListTile>(find.byType(CheckboxListTile)).value, isTrue);
    expect(find.text('С сертификата: 5000 ₸'), findsOneWidget);
    expect(find.text('Сумма нового счёта: 1000 ₸'), findsOneWidget);
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pumpAndSettle();
    expect(find.text('Сумма нового счёта: 6000 ₸'), findsOneWidget);
    expect(find.text('С сертификата: 0 ₸'), findsOneWidget);
    await tester.tap(find.text('Kaspi.kz'));
    await tester.pumpAndSettle();
    expect(result?.useGiftCertificate, isFalse);
    await store.clearBackendSession();
    await tester.pump(const Duration(seconds: 3));
  });

  testWidgets('Kaspi preview shows zero after full bonus spend and restores balance on uncheck', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (context) => TextButton(
      onPressed: () => showKaspiInvoiceRequestOptionsDialog(context,
        bonusBalance: 65500, maxBonusToSpend: 65500, paymentAmount: 65500, initialUseBonus: true,
        remoteOnly: true, api: directApi()),
      child: const Text('Open'),
    )))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(find.text('Бонусов на балансе: 65500 ₸'), findsOneWidget);
    expect(find.text('Бонусов останется после оплаты: 0 ₸'), findsOneWidget);
    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(find.text('Бонусов останется после оплаты: 65500 ₸'), findsOneWidget);
  });
  testWidgets('saved unpaid order without a created invoice can retry payment', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: OrderPaymentRetry(
      data: FirestoreDataService.instance,
      loadBonusOptions: () async => {'balance': 4000, 'limit': 4000},
      order: {'id': 'order', 'orderStatus': 'pending_payment', 'payableAmount': 4000},
    ))));
    expect(find.text('Попробовать снова'), findsOneWidget);
    expect(find.text('Оплата не завершена. Выберите способ оплаты.'), findsOneWidget);
    await tester.tap(find.text('Попробовать снова'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Оплатить бонусами'), findsOneWidget);
    expect(find.text('Kaspi.kz'), findsOneWidget);
    expect(find.text('Онлайн-платёж'), findsOneWidget);
  });
  testWidgets('cancelled invoice offers online payment or a new Kaspi number',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: OrderPaymentRetry(
      data: FirestoreDataService.instance,
      loadBonusOptions: () async => {'balance': 0, 'limit': 0},
      api: directApi(),
      order: {
        'id': 'order',
        'orderStatus': 'pending_payment',
        'latestPaymentStatus': 'cancelled',
        'payableAmount': 43
      },
    ))));
    expect(find.text('Попробовать снова'), findsOneWidget);
    await tester.tap(find.text('Попробовать снова'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Онлайн-платёж'), findsOneWidget);
    expect(find.text('Kaspi.kz'), findsOneWidget);
    await tester.tap(find.text('Kaspi.kz'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Перейти к оплате'), findsOneWidget);
    await tester.tap(find.text('Выставить удалённый счёт'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byType(TextField), findsOneWidget);
  });
  testWidgets('retry exposes full bonus payment when saved policy permits 100 percent', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: OrderPaymentRetry(
      data: FirestoreDataService.instance,
      loadBonusOptions: () async => {'balance': 10000, 'limit': 4000},
      order: {'id': 'order', 'orderStatus': 'pending_payment', 'latestPaymentStatus': 'pending', 'payableAmount': 4000},
    ))));
    await tester.tap(find.text('Попробовать снова'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Оплатить бонусами: доступно 4000 ₸'), findsOneWidget);
    expect(find.text('Бонусов останется после оплаты: 10000 ₸'), findsOneWidget);
    expect(find.text('Оплатить бонусами'), findsOneWidget);
    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    expect(find.text('Бонусов на балансе: 10000 ₸'), findsOneWidget);
    expect(find.text('Бонусов останется после оплаты: 6000 ₸'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('retry shows retained bonuses and the exact new invoice amount', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: OrderPaymentRetry(
      data: FirestoreDataService.instance,
      loadBonusOptions: () async => {'balance': 1000, 'limit': 1000},
      order: {'id': 'order', 'orderStatus': 'pending_payment',
        'latestPaymentStatus': 'cancelled', 'payableAmount': 4000, 'bonusSpent': 2000},
    ))));
    await tester.tap(find.text('Попробовать снова'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Уже оплачено бонусами: 2000 ₸'), findsOneWidget);
    expect(find.text('Сумма нового счёта: 4000 ₸'), findsOneWidget);
    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(find.text('Сумма нового счёта: 3000 ₸'), findsOneWidget);
    expect(find.text('Уже оплачено бонусами: 2000 ₸'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('active invoice and paid order do not offer duplicate payment',
      (tester) async {
    for (final status in ['invoice_requested', 'paid']) {
      await tester.pumpWidget(MaterialApp(
          home: Scaffold(
              body: OrderPaymentRetry(
        data: FirestoreDataService.instance,
      loadBonusOptions: () async => {'balance': 0, 'limit': 0},
        order: {
          'id': 'order',
          'orderStatus': 'pending_payment',
          'latestPaymentStatus': status
        },
      ))));
      expect(find.text('Попробовать снова'), findsNothing);
    }
  });
}
