import 'package:domly/utils/admin_date_time.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('admin date input round trips day, month, and year', () {
    final date = DateTime.utc(2026, 12, 7);
    expect(formatAdminDateInput(date), '07.12.2026');
    expect(parseAdminDate('07.12.2026'), date);
    expect(parseAdminDate('29.02.2028'), DateTime.utc(2028, 2, 29));
    expect(parseAdminDate('29.02.2026'), isNull);
    expect(parseAdminDate('31.11.2026'), isNull);
    expect(parseAdminDate('2026-12-07'), isNull);
  });
}
