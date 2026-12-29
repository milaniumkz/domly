import 'package:flutter/material.dart';
import 'admin_dispatch_planner.dart';

class AdminReferencePlanner extends StatelessWidget {
  const AdminReferencePlanner(
      {super.key,
      required this.onOpenOrder,
      required this.onNavigate,
      required this.onMenu,
      this.onInbox,
      this.drawerOpen = false});
  final Future<void> Function(Map<String, dynamic>) onOpenOrder;
  final ValueChanged<String> onNavigate;
  final VoidCallback onMenu;
  final Future<void> Function()? onInbox;
  final bool drawerOpen;
  @override
  Widget build(BuildContext context) =>
      AdminDispatchPlanner(onOpenOrder: onOpenOrder);
}
