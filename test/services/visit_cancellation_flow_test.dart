import 'package:domly/ui/visit_cancellation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> policy({bool late = false, bool oneOff = false}) => {
      'late': late,
      'oneOff': oneOff,
      'reserved': true,
      'day': '2027-01-03',
      'time': '15:30',
      'deadline': '02.01.2027',
    };

void main() {
  for (final late in [false, true]) {
    for (final oneOff in [false, true]) {
      testWidgets('cutoff and red consequences: late=$late, oneOff=$oneOff',
          (tester) async {
        await tester.binding.setSurfaceSize(const Size(360, 740));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(MaterialApp(
            home: Builder(
                builder: (context) => Scaffold(
                      body: TextButton(
                          onPressed: () => showVisitConfirmation(
                              context, policy(late: late, oneOff: oneOff)),
                          child: const Text('Open')),
                    ))));
        await tester.tap(find.text('Open'));
        await tester.pumpAndSettle();
        expect(find.text('03.01.2027 · 15:30'), findsOneWidget);
        expect(find.text('После 17:00 02.01.2027:'), findsOneWidget);
        final warning = late
            ? find.text(lateVisitWarning)
            : find.text(
                'При отмене уборки после этого срока услуга сгорает. Оплаченная сумма не возвращается и не переносится на другую дату.');
        expect(warning, findsOneWidget);
        final text = tester.widget<Text>(warning);
        expect(text.style?.color,
            Theme.of(tester.element(warning)).colorScheme.error);
        expect(text.style?.fontWeight, FontWeight.bold);
        if (oneOff) {
          expect(find.textContaining('вернётся в пакет'), findsNothing);
          expect(
              find.text(
                  'Перенос разовой уборки требует повторной оплаты нового заказа.'),
              findsOneWidget);
        }
        if (!late) expect(find.text(lateVisitWarning), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }
    testWidgets('two confirmations are required: late=$late', (tester) async {
      var cancellations = 0;
      await tester.pumpWidget(MaterialApp(
          home: Builder(
              builder: (context) => Scaffold(
                    body: TextButton(
                        onPressed: () async {
                          if (await confirmVisitCancellationPolicy(
                              context, policy(late: late, oneOff: true)))
                            cancellations++;
                        },
                        child: const Text('Open')),
                  ))));
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Нет'));
      await tester.pumpAndSettle();
      expect(cancellations, 0);
      expect(find.text('Вы точно хотите отменить?'), findsNothing);
      for (final accept in [false, true]) {
        await tester.tap(find.text('Open'));
        await tester.pumpAndSettle();
        await tester.tap(
            find.text(late ? 'Отменить без возврата оплаты' : 'Да, отменить'));
        await tester.pumpAndSettle();
        expect(find.text('Вы точно хотите отменить?'), findsOneWidget);
        expect(cancellations, 0);
        await tester
            .tap(find.text(accept ? 'Да, отменить' : 'Нет, оставить уборку'));
        await tester.pumpAndSettle();
        expect(cancellations, accept ? 1 : 0);
      }
    });
  }
}
