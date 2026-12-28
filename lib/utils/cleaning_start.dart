String cleaningStartStatus(Map<String, dynamic> order) =>
    (order['orderStatus'] ?? order['status'] ?? '')
        .toString()
        .trim()
        .toLowerCase();

bool awaitingCustomerCleaningStart(Map<String, dynamic> order) =>
    cleaningStartStatus(order) == 'start_pending' &&
    order['cleaningStartConfirmed'] != true;

bool cleaningHasStarted(Map<String, dynamic> order) => const {
      'in_progress',
      'started',
      'cleaning'
    }.contains(cleaningStartStatus(order));

String cleanerStartActionLabel(Map<String, dynamic> order) {
  if (awaitingCustomerCleaningStart(order)) return 'Ждём подтверждения клиента';
  return cleaningHasStarted(order) ? 'Передать на проверку' : 'Начать уборку';
}
