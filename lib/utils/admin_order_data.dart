import 'cleaning_time_range.dart';

bool adminOrderUnpaid(Map<String, dynamic> order) {
  final status = order['orderStatus'] ?? order['status'];
  if (const {'draft','cancelled','canceled','refunded'}.contains(status)) return false;
  final due = num.tryParse('${order['payableAmount'] ?? order['payable_amount']}');
  return order['is_unpaid'] == true || status == 'pending_payment' || (due ?? 0) > 0 ||
      (due == null && const {'pending_invoice','invoice_requested','pending'}.contains(order['paymentStatus']));
}

/// A paid previous invoice does not settle extras added afterwards.
String adminOrderPaymentStatus(Map<String, dynamic> row) {
  final purchase = row['view_kind'] == 'package_purchase' ||
      row['type'] == 'package_purchase';
  final status = (row['status'] ?? row['orderStatus'] ?? '').toString();
  final latest = row['latest_payment_status'] ??
      row['latestPaymentStatus'] ??
      row['payment_status'];
  if (purchase)
    return latest == 'pending'
        ? 'pending_invoice'
        : (latest?.toString() ?? '—');
  if (status == 'cancelled' || status == 'canceled') {
    return latest == 'refunded' ? 'refunded' : 'cancelled';
  }
  if (row['is_unpaid'] == true) return latest == 'invoice_requested' ? 'invoice_requested' : 'pending_invoice';
  final balance = row['payable_amount'] ?? row['payableAmount'];
  final due = balance is num ? balance : num.tryParse('$balance');
  if (due != null && due > 0) {
    return latest == 'invoice_requested'
        ? 'invoice_requested'
        : 'pending_invoice';
  }
  if (status == 'pending_payment') return 'pending_invoice';
  if (due != null && due <= 0) return 'paid';
  return latest?.toString() ?? '—';
}

Map<String, dynamic> mapAdminOrder(Map<String, dynamic> row) {
  num amount(dynamic value) =>
      value is num ? value : num.tryParse('$value') ?? 0;
  final purchase = row['view_kind'] == 'package_purchase' ||
      row['type'] == 'package_purchase';
  final status = (row['status'] ?? row['orderStatus'] ?? '').toString();
  final date = (row['scheduled_date'] ?? row['scheduledFor'] ?? '').toString();
  final start = adminClockTime(row['start_time'] ?? row['startTime']);
  final end = adminClockTime(row['end_time'] ?? row['endTime']);
  final address = [
    row['city'],
    row['settlement'],
    row['street'],
    row['house'],
    if (row['apartment'] != null) 'кв. ${row['apartment']}'
  ]
      .where((part) => part != null && part.toString().trim().isNotEmpty)
      .join(', ');
  final cleanerId = row['cleaner_id'] ?? row['cleanerId'];
  final addons = (row['addons'] ?? row['addonsDetailed'] ?? const []) as List;
  final normalizedAddons = addons
      .whereType<Map>()
      .map((item) => {
            ...item,
            'label': item['label'] ?? item['title_ru'] ?? item['title'],
            'durationMinutes':
                item['durationMinutes'] ?? item['duration_minutes'],
            'paymentStatus': item['paymentStatus'] ?? item['payment_status'],
          })
      .toList();
  return {
    ...row,
    'id': row['id'],
    'orderId': row['id'],
    'orderNumber': row['numeric_id'] ?? row['orderNumber'],
    'type': purchase ? 'package_purchase' : 'cleaning_visit',
    'scopeType': purchase ? 'package_purchase' : 'order',
    'status': status,
    'orderStatus': status,
    'customerId': row['customer_id'] ?? row['customerId'],
    'cleanerId': cleanerId,
    'customerName': row['customer_name'] ?? row['customerName'],
    'customerPhone': row['customer_phone'] ?? row['customerPhone'],
    'cleanerName': row['cleaner_name'] ?? row['cleanerName'],
    'cleanerPhone': row['cleaner_phone'] ?? row['cleanerPhone'],
    'packageId': row['package_id'] ?? row['packageId'],
    'subscriptionId': row['customer_package_id'] ?? row['subscriptionId'],
    'package': row['package_name_ru'] ?? row['package'],
    'packageName': row['package_name_ru'] ?? row['packageName'],
    'scheduledFor': date,
    'date': date,
    'scheduledDateKey': date,
    'startTime': start,
    'endTime': end,
    'time': start.isEmpty
        ? ''
        : cleaningTimeRange(start, end,
            date: date, durationMinutes: row['estimated_duration_minutes']),
    'address': address.isEmpty ? row['address'] ?? '' : address,
    'area': amount(row['area'] ?? row['profile_area']),
    'price': amount(row['total_amount'] ?? row['price']),
    'amount': amount(row['total_amount'] ?? row['amount']),
    'baseAmount': amount(row['base_amount']),
    'addonAmount': amount(row['addon_amount']),
    'payableAmount': amount(row['payable_amount'] ?? row['payableAmount']),
    'bonusAppliedAmount': amount(row['bonus_spent']),
    'is_unpaid': row['is_unpaid'],
    'addon_debt': row['addon_debt'],
    'paymentStatus': adminOrderPaymentStatus(row),
    'addonsDetailed': normalizedAddons,
    'createdAt': row['created_at'] ?? row['createdAt'],
    'updatedAt': row['updated_at'] ?? row['updatedAt'],
    'totalDurationMinutes': amount(row['estimated_duration_minutes']),
    'assignmentStatus': cleanerId == null || cleanerId.toString().isEmpty
        ? 'pending_assignment'
        : 'assigned',
    'totalVisits': row['total_cleanings'] ?? 1,
  };
}

/// Preserve every order ID, including separate visits at the same address/time.
Future<List<Map<String, dynamic>>> loadAdminOrders(
  Future<List<Map<String, dynamic>>> Function(int offset, int limit) fetch,
) async {
  const limit = 200;
  final orders = <String, Map<String, dynamic>>{};
  for (var offset = 0;; offset += limit) {
    final page = await fetch(offset, limit);
    for (final row in page) {
      final id = (row['id'] ?? '').toString();
      if (id.isNotEmpty) orders[id] = mapAdminOrder(row);
    }
    if (page.length < limit) break;
  }
  return orders.values.toList();
}

/// Assignment is independent of payment: an unpaid scheduled visit still needs staff.
bool adminOrderNeedsAssignment(Map<String, dynamic> order) {
  if (order['type'] == 'package_purchase' || order['view_kind'] == 'package_purchase') return false;
  final status = '${order['orderStatus'] ?? order['status'] ?? ''}'.trim().toLowerCase();
  if ({'draft', 'completed', 'cancelled', 'canceled', 'refunded'}.contains(status)) return false;
  final required = num.tryParse('${order['required_cleaners'] ?? order['requiredCleaners'] ?? 1}') ?? 1;
  final members = order['team_members'] ?? order['teamMembers'];
  if (required > 1) {
    final rows = members is List ? members : const [];
    final assigned = rows.whereType<Map>().where((member) =>
      '${member['cleaner_id'] ?? member['cleanerId'] ?? ''}'.trim().isNotEmpty &&
      {'accepted', 'in_progress', 'completed'}.contains('${member['status']}'))
      .map((member) => '${member['cleaner_id'] ?? member['cleanerId']}').toSet().length;
    return assigned < required;
  }
  return '${order['cleanerId'] ?? order['cleaner_id'] ?? ''}'.trim().isEmpty;
}

bool canAdminAssignOrder(Map<String, dynamic> order) =>
    order['manual_dispatch'] != true &&
    order['type'] != 'package_purchase' &&
    {'pending_assignment', 'waiting_cleaner', 'assigned'}
        .contains(order['orderStatus'] ?? order['status']) &&
    (num.tryParse(
                '${order['payableAmount'] ?? order['payable_amount'] ?? 0}') ??
            0) <=
        0;

bool canAdminKeepVisit(Map<String, dynamic> order) =>
    canAdminCancelOrder(order) &&
    (order['subscriptionId'] ?? order['customer_package_id'] ?? '').toString().isNotEmpty &&
    order['started_at'] == null && order['completed_at'] == null &&
    const {'assigned', 'confirmed', 'waiting_cleaner', 'pending_assignment', 'pending_payment'}
        .contains(order['orderStatus'] ?? order['status']);

bool canAdminCancelOrder(Map<String, dynamic> order) =>
    order['type'] != 'package_purchase' &&
    !{'completed', 'cancelled', 'canceled'}
        .contains(order['orderStatus'] ?? order['status']);

String adminClockTime(dynamic value) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$')
      .firstMatch('$value'.trim());
  if (match == null) return '';
  final hour = int.parse(match[1]!);
  final minute = int.parse(match[2]!);
  if (hour > 23 || minute > 59) return '';
  return '${hour.toString().padLeft(2, '0')}:${match[2]}';
}

String adminOrderTimeText(Map<String, dynamic> order) {
  final start = adminClockTime(order['startTime'] ?? order['start_time']);
  final end = adminClockTime(order['endTime'] ?? order['end_time']);
  final date =
      order['scheduledDateKey'] ?? order['scheduled_date'] ?? order['date'];
  final duration =
      order['estimated_duration_minutes'] ?? order['durationMinutes'];
  if (start.isNotEmpty)
    return cleaningTimeRange(start, end, date: date, durationMinutes: duration);
  final raw = (order['time'] ??
          order['scheduledTime'] ??
          order['orderTime'] ??
          order['timeRange'] ??
          '')
      .toString()
      .trim();
  if (raw.isEmpty || raw == '—') return '—';
  final matches = RegExp(r'(?:^|[^\d:])(\d{1,2}):(\d{2})(?::\d{2})?')
      .allMatches(raw)
      .toList();
  final clocks = matches
      .map((m) => adminClockTime('${m[1]}:${m[2]}'))
      .where((v) => v.isNotEmpty)
      .toList();
  if (clocks.length >= 2)
    return cleaningTimeRange(clocks[0], clocks[1],
        date: date, durationMinutes: duration);
  return clocks.isEmpty ? raw : clocks.first;
}

/// Expand a customer order only for staff schedule views. Orders, prices and
/// package counters remain a single customer-facing record.
List<Map<String, dynamic>> expandAdminTeamAssignments(
    List<Map<String, dynamic>> orders) {
  return orders.expand((order) {
    final crew =
        (order['team_members'] as List? ?? const []).whereType<Map>().toList();
    if (crew.isEmpty) return [order];
    return crew
        .where((member) => member['cleaner_id'] != null)
        .map((member) => <String, dynamic>{
              ...order,
              'cleanerId': member['cleaner_id'],
              'cleanerName': member['name'],
              'cleanerPhone': member['phone'],
              'area': num.tryParse('${member['area']}') ?? 0,
              'teamReservation': true,
            });
  }).toList();
}
