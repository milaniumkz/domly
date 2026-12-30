import 'package:domly/ui/visit_stars.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
      'team averages and personal scores are distinct and private fields stay hidden',
      (t) async {
    const order = <String, dynamic>{
      'customer_stars': '4.50',
      'received_stars': 5,
      'team_members': [
        {'cleaner_id': 'a', 'name': 'Алия', 'stars': 4.75},
        {'cleaner_id': 'b', 'name': 'Дана'}
      ],
      'visit_stars': [
        {'name': 'Алия', 'stars': 4, 'comment': 'скрыто'},
        {'name': 'Дана', 'stars': 5}
      ]
    };
    for (final pro in [false, true]) {
      await t.pumpWidget(MaterialApp(
          home: Scaffold(
              body: SizedBox(width: 240, child: VisitStars(order, pro: pro)))));
      expect(find.textContaining('скрыто'), findsNothing);
      expect(find.textContaining('Алия · 4,75'),
          pro ? findsNothing : findsOneWidget);
      expect(
          find.textContaining('Дана · —'), pro ? findsNothing : findsOneWidget);
      expect(
          find.textContaining('Дана · 5'), pro ? findsNothing : findsOneWidget);
      expect(find.textContaining('Рейтинг клиента · 4,5'),
          pro ? findsOneWidget : findsNothing);
      expect(t.takeException(), isNull);
    }
  });
}
