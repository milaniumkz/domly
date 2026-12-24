import 'package:domly/utils/calendar_availability.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('calendar accepts future server dates across multiple New Years', () {
    for (final year in [2027, 2028, 2035, 2100]) {
      expect(DateTime(year, 1, 31).isBefore(bookingCalendarEnd), isTrue);
    }
  });
}
