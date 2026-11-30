import 'package:flutter/material.dart';
import 'admin_dispatch_planner.dart';

typedef AdminCalendarLoader =
    Future<Map<String, dynamic>> Function(String from, String to);

class AdminBookingCalendar extends StatelessWidget {
  const AdminBookingCalendar({
    super.key,
    required this.onOpenOrder,
    this.load,
    this.initialDay,
    this.onShowInOrders,
  });
  final Future<void> Function(Map<String, dynamic>) onOpenOrder;
  final AdminCalendarLoader? load;
  final DateTime? initialDay;
  final void Function(Map<String, dynamic>)? onShowInOrders;
  @override
  Widget build(BuildContext context) => AdminDispatchPlanner(
    onOpenOrder: onOpenOrder,
    load: load,
    initialDay: initialDay,
    onShowInOrders: onShowInOrders,
  );
}
