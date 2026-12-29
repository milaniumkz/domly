import 'package:domly/ui/visit_cancellation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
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
          .tap(find.text(accept ? 'Согласен на списание и отмену' : 'Нет'));
      await tester.pumpAndSettle();
      expect(answer, accept);
    }
  });
}
