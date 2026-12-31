import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../lib/ui/admin_schedule.dart';

void main() {
  test('Astana date crosses UTC midnight', () {
    expect(astanaStamp('2026-12-31T19:15:00Z'), '01.01.2027 00:15');
  });
  testWidgets('picker round trips Astana time and clears schedule',
      (tester) async {
    final original = DateTime.utc(2035, 2, 2, 20, 15);
    DateTime? result;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminSchedule('Начало', original, (x) => result = x))));
    await tester.tap(find.text('Начало · 03.02.2035 01:15'));
    await tester.pumpAndSettle();
    for (var i = 0; i < 2; i++) {
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();
    }
    expect(result, original);
    await tester.tap(find.byIcon(Icons.close));
    expect(result, isNull);
  });
}
