import 'package:domly/utils/calendar_availability.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('December booking includes all of next January', () {
    final end = bookingCalendarEnd(DateTime(2026, 12, 24));
    expect(end, DateTime(2027, 12, 31));
    expect(DateTime(2027, 1, 31).isBefore(end), isTrue);
  });

  test('rolling calendar includes the last day of February', () {
    expect(bookingCalendarEnd(DateTime(2027, 2, 1)), DateTime(2028, 2, 29));
    expect(bookingCalendarEnd(DateTime(2028, 2, 29)), DateTime(2029, 2, 28));
  });
}
