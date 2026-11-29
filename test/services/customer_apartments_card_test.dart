import 'package:domly/ui/customer_apartments_card.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
      'phone shows both apartments and routes each action to its own apartment',
      (tester) async {
    tester.view.physicalSize = const Size(320, 1000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final addresses = <Map<String, dynamic>>[
      {
        'addressId': 'a',
        'address': 'Тауелсіздік, 43',
        'apartment': '103',
        'area': 67,
        'areaVerified': true
      },
      {
        'addressId': 'b',
        'address': 'Тауелсіздік, 43',
        'apartment': '104',
        'area': 89,
        'areaVerified': false
      },
    ];
    String? selected, edited, verified;
    var added = 0;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: MediaQuery(
      data: const MediaQueryData(textScaler: TextScaler.linear(1.4)),
      child: SingleChildScrollView(
          child: CustomerApartmentsCard(
        addresses: addresses,
        selectedId: 'a',
        onSelect: (a) => selected = a['addressId'],
        onEdit: (a) => edited = a['addressId'],
        onVerify: (a) => verified = a['addressId'],
        onAdd: () => added++,
      )),
    ))));
    expect(find.byIcon(Icons.radio_button_checked), findsOneWidget);
    expect(find.textContaining('Площадь подтверждена'), findsOneWidget);
    await tester.tap(find.text('Тауелсіздік, 43, кв. 104'));
    expect(selected, 'b');
    await tester.tap(find.text('Изменить').last);
    expect(edited, 'b');
    await tester.tap(find.text('Подтвердить площадь').first);
    expect(verified, 'a');
    await tester.ensureVisible(find.text('Добавить квартиру'));
    await tester.tap(find.text('Добавить квартиру'));
    expect(added, 1);
    expect(tester.takeException(), isNull);
  });
}
