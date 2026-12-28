import 'package:domly/utils/cleaning_start.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('client answers only after a cleaner requests start', () {
    for (final status in [
      'assigned',
      'in_progress',
      'completed',
      'cancelled'
    ]) {
      expect(awaitingCustomerCleaningStart({'status': status}), isFalse);
    }
    expect(awaitingCustomerCleaningStart({'status': 'start_pending'}), isTrue);
    expect(
        awaitingCustomerCleaningStart(
            {'orderStatus': 'start_pending', 'cleaningStartConfirmed': true}),
        isFalse);
  });
  test('cleaner has an explicit start action and waits before photo report',
      () {
    expect(cleanerStartActionLabel({'status': 'assigned'}), 'Начать уборку');
    expect(cleanerStartActionLabel({'status': 'confirmed'}), 'Начать уборку');
    expect(cleanerStartActionLabel({'status': 'start_pending'}),
        'Ждём подтверждения клиента');
    expect(cleaningHasStarted({'status': 'start_pending'}), isFalse);
    expect(cleaningHasStarted({'orderStatus': 'IN_PROGRESS'}), isTrue);
    expect(cleanerStartActionLabel({'status': 'in_progress'}), 'Передать на проверку');
  });
}
