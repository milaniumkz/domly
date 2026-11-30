import 'package:flutter_test/flutter_test.dart';
import 'package:domly/utils/admin_calendar_data.dart';

void main() {
  test('approved sparse week keeps December working days and actual hours', () {
    final data = AdminCalendarSnapshot({
      'from': '2026-11-30',
      'to': '2026-12-06',
      'workingDays': [
        for (final day in ['2026-12-02', '2026-12-03', '2026-12-06'])
          {
            'cleaner_id': 'worker',
            'service_date': day,
            'start_time': '08:00',
            'end_time': '18:00'
          }
      ],
      'approvedWeeks': [
        {'cleaner_id': 'worker', 'week_start': '2026-11-30'}
      ],
    });
    for (final day in ['2026-12-02', '2026-12-03', '2026-12-06']) {
      expect(data.workingDay('worker', day)?['start_time'], '08:00');
      expect(data.approvedWeek('worker', day), isTrue);
    }
    expect(data.workingDay('worker', '2026-12-01'), isNull);
    expect(data.workingDay('worker', '2026-12-04'), isNull);
    expect(data.workingDay('worker', '2026-12-09'), isNull);
  });
  test('serialized work dates keep the same civil day', () {
    final data = AdminCalendarSnapshot({
      'workingDays': [
        {
          'cleaner_id': 'worker',
          'work_date': '2026-12-02T00:00:00.000Z',
          'start_time': '08:00'
        }
      ]
    });
    expect(data.workingDay('worker', '2026-12-02'), isNotNull);
    expect(data.workingDay('worker', '2026-12-01'), isNull);
  });
}
