import 'package:domly/ui/quarterly_visits_dialog.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('quarterly gift matches the monthly frequency', () {
    final package = {
      'gift_offers': [
        {'matchingMonthly': true, 'months': 1, 'cleanings': 0},
      ],
    };
    expect(packageGiftLabel(package, 2), '2 уборки в подарок');
    expect(packageGiftLabel(package, 4), '4 уборки в подарок');
    expect(packageGiftLabel(package, 8), '8 уборок в подарок');
    expect(packageGiftLabel({'gift_offers': []}, 8), isNull);
    expect(packageGiftLabel({}, 8), isNull);
  });
}
