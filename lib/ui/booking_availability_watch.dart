import 'dart:async';
import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';

/// Watch approved shifts without reloading every day on every poll.
class BookingAvailabilityWatch extends StatefulWidget {
  final DateTime month;
  final bool busy;
  final Future<void> Function() refresh;
  const BookingAvailabilityWatch(
      {super.key,
      required this.month,
      required this.busy,
      required this.refresh});

  @override
  State<BookingAvailabilityWatch> createState() => _WatchState();
}

class _WatchState extends State<BookingAvailabilityWatch>
    with WidgetsBindingObserver {
  Timer? _timer;
  String? _revision;
  bool _checking = false;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _timer = Timer.periodic(const Duration(seconds: 10), (_) => _check());
    WidgetsBinding.instance.addPostFrameCallback((_) => _check());
  }

  @override
  void didUpdateWidget(BookingAvailabilityWatch oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.month != widget.month) {
      _revision = null;
      WidgetsBinding.instance.addPostFrameCallback((_) => _check());
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  Future<void> _check() async {
    if (!mounted ||
        _checking ||
        ModalRoute.of(context)?.isCurrent != true ||
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed)
      return;
    _checking = true;
    final month = widget.month;
    try {
      final data = await BackendApiService.instance.getMap(
          '/scheduling/availability-revision',
          query: {'month': month.toIso8601String().substring(0, 7)});
      if (!mounted || widget.month != month) return;
      final next = data['revision']?.toString();
      if (next == null || next == _revision) return;
      if (_revision != null) {
        if (widget.busy || ModalRoute.of(context)?.isCurrent != true) return;
        await widget.refresh();
      }
      if (mounted && widget.month == month) _revision = next;
    } catch (_) {
      // A failed background check must not discard visible slots.
    } finally {
      _checking = false;
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
