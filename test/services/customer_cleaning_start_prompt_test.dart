import 'dart:async';
import 'package:domly/ui/customer_cleaning_start_prompt.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> showPrompt(
    WidgetTester tester, Future<void> Function(bool) answer) async {
  await tester.pumpWidget(MaterialApp(
      home: Scaffold(
          body: SingleChildScrollView(
              child: CustomerCleaningStartPrompt(
                  orderLabel: 'Заказ №7',
                  address: 'Тестовая, 1, кв. 2',
                  schedule: '30.11.2026 · 10:00',
                  onAnswer: answer)))));
}

void main() {
  testWidgets(
      'phone identifies the order and sends one answer after an explicit tap',
      (tester) async {
    tester.view.physicalSize = const Size(320, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final pending = Completer<void>();
    final answers = <bool>[];
    await showPrompt(tester, (answer) {
      answers.add(answer);
      return pending.future;
    });
    expect(answers, isEmpty);
    expect(find.text('Заказ №7'), findsOneWidget);
    expect(find.text('Тестовая, 1, кв. 2'), findsOneWidget);
    await tester.tap(find.text('Да, уборка началась'));
    await tester.pump();
    await tester.tap(find.text('Нет, ещё не началась'));
    expect(answers, [true]);
    pending.complete();
    await tester.pumpAndSettle();
    expect(find.text('Ответ отправлен'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('failed request can be retried and a decline sends false',
      (tester) async {
    final answers = <bool>[];
    await showPrompt(tester, (answer) async {
      answers.add(answer);
      if (answers.length == 1) throw StateError('network error');
    });
    await tester.tap(find.text('Да, уборка началась'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('start-answer-error')), findsOneWidget);
    await tester.tap(find.text('Нет, ещё не началась'));
    await tester.pumpAndSettle();
    expect(answers, [true, false]);
    expect(find.text('Ответ отправлен'), findsOneWidget);
  });
}
