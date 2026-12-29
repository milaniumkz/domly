import 'package:domly/ui/visit_cancellation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  for (final oneOff in [false, true]) {
    testWidgets('late booking needs a second confirmation, oneOff=$oneOff',
        (tester) async {
      bool? answer;
      await tester.pumpWidget(MaterialApp(
          home: Builder(
              builder: (context) => Scaffold(
                  body: TextButton(
                      onPressed: () async {
                        answer = await confirmLateBooking(context, '2031-01-02',
                            oneOff: oneOff);
                      },
                      child: const Text('Open'))))));
      Future<void> tap(String label) async {
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
      }

      await tap('Open');
      expect(
          find.textContaining(
              oneOff ? 'повторная оплата' : 'не возвращается в пакет'),
          findsOneWidget);
      await tap('Выбрать другую дату');
      expect(answer, false);
      answer = null;
      await tap('Open');
      await tap('Продолжить оформление');
      expect(answer, isNull);
      expect(find.textContaining('02.01.2031'), findsOneWidget);
      await tap('Назад');
      expect(answer, isNull);
      await tap('Продолжить оформление');
      await tap('Да, продолжить');
      expect(answer, true);
    });
  }
  testWidgets('late cancellation requires a separate explicit choice',
      (tester) async {
    bool? answer;
    await tester.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => Scaffold(
                body: TextButton(
                    onPressed: () async {
                      answer = await showVisitConfirmation(context, {
                        'late': true,
                        'day': '2031-01-02',
                        'time': '10:00',
                        'deadline': '01.01.2031',
                        'reserved': true
                      });
                    },
                    child: const Text('Open'))))));
    for (final accept in [false, true]) {
      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();
      expect(find.text(lateVisitWarning), findsOneWidget);
      expect(find.text('02.01.2031 · 10:00'), findsOneWidget);
      await tester
          .tap(find.text(accept ? 'Отменить без возврата оплаты' : 'Нет'));
      await tester.pumpAndSettle();
      expect(answer, accept);
    }
  });
}
