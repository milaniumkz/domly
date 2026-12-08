import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'backend_api_service.dart';
import 'session_store.dart';

class CleanerOrderHistory with WidgetsBindingObserver {
  static final instance = CleanerOrderHistory._();

  CleanerOrderHistory._();

  final _session = SessionStore(surface: SessionSurface.pro);
  final _connectivity = Connectivity();
  final _random = Random.secure();
  Future<void> _pending = Future.value();
  bool _sending = false;
  bool _started = false;

  void start() {
    if (_started) return;
    _started = true;
    WidgetsBinding.instance.addObserver(this);
    _connectivity.onConnectivityChanged.listen(_networkChanged);
    Timer.periodic(const Duration(seconds: 30), (_) => _syncNetwork());
    _syncNetwork();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _syncNetwork();
  }

  void _syncNetwork() {
    unawaited(_connectivity
        .checkConnectivity()
        .then(_networkChanged)
        .catchError((Object _) {}));
  }

  void push(Map<String, dynamic> data, {required bool opened}) {
    if (!_started || !['order_offer', 'order'].contains(data['targetType'])) {
      return;
    }
    final notificationId = data['notificationId']?.toString();
    if (notificationId == null || notificationId.isEmpty) return;
    _record(opened ? 'push_opened' : 'push_received',
        notificationId: notificationId,
        orderId: data['targetType'] == 'order_offer'
            ? data['targetId']?.toString()
            : null,
        offerExpiresAt:
            DateTime.tryParse(data['offerExpiresAt']?.toString() ?? ''));
  }

  void accepted(String orderId) {
    if (_started) _record('accepted', orderId: orderId);
  }

  void _record(String action,
      {String? notificationId, String? orderId, DateTime? offerExpiresAt}) {
    final now = DateTime.now().toUtc();
    final time = now.toIso8601String();
    _serialize((prefs, key) async {
      final expiresAt = action == 'accepted'
          ? now.add(const Duration(days: 1))
          : offerExpiresAt ?? now.add(const Duration(minutes: 2));
      final lastOrder = jsonDecode(prefs.getString('$key.order') ?? 'null');
      final alreadyAccepted = lastOrder is Map &&
          lastOrder['id'] == orderId &&
          lastOrder['accepted'] == true;
      if (orderId != null &&
          expiresAt.isAfter(now) &&
          (action == 'accepted' || !alreadyAccepted)) {
        await prefs.setString(
            '$key.order',
            jsonEncode({
              'id': orderId,
              'expiresAt': expiresAt.toIso8601String(),
              'accepted': action == 'accepted',
              if (action != 'accepted') 'offerNotificationId': notificationId,
            }));
      }
      await _append(prefs, key, action, time,
          notificationId: notificationId, orderId: orderId);
    });
  }

  void _networkChanged(List<ConnectivityResult> results) {
    final available = results.any((item) => item != ConnectivityResult.none);
    final now = DateTime.now().toUtc();
    _serialize((prefs, key) async {
      final previous = prefs.getBool('$key.network');
      if (previous == available) return;
      await prefs.setBool('$key.network', available);
      if (previous == null && available) return;
      final saved = jsonDecode(prefs.getString('$key.order') ?? 'null');
      final expiresAt = saved is Map
          ? DateTime.tryParse(saved['expiresAt']?.toString() ?? '')
          : null;
      final orderId = expiresAt != null && expiresAt.isAfter(now)
          ? saved['id']?.toString()
          : null;
      await _append(prefs, key, available ? 'network_restored' : 'network_lost',
          now.toIso8601String(),
          orderId: orderId,
          offerNotificationId: !available && orderId != null
              ? saved['offerNotificationId']?.toString()
              : null);
    });
  }

  void _serialize(Future<void> Function(SharedPreferences, String) write) {
    _pending = _pending.then((_) async {
      final account = await _session.backendSession();
      if (account == null) return;
      final prefs = await SharedPreferences.getInstance();
      await write(prefs, _key(account.userId));
      unawaited(_flush(prefs, account.userId));
    }).catchError((Object _) {});
  }

  String _key(String userId) => 'domly_cleaner_order_history.$userId';

  String _eventId() => [4, 2, 2, 2, 6]
      .map((length) => List.generate(length,
          (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join())
      .join('-');

  Future<void> _append(
      SharedPreferences prefs, String key, String action, String time,
      {String? notificationId,
      String? orderId,
      String? offerNotificationId}) async {
    final queue = prefs.getStringList(key) ?? [];
    queue.add(jsonEncode({
      'id': _eventId(),
      'action': action,
      'time': time,
      if (notificationId != null) 'notificationId': notificationId,
      if (orderId != null) 'orderId': orderId,
      if (offerNotificationId != null)
        'offerNotificationId': offerNotificationId,
    }));
    await prefs.setStringList(
        key, queue.skip(queue.length > 200 ? queue.length - 200 : 0).toList());
  }

  Future<void> _flush(SharedPreferences prefs, String userId) async {
    if (_sending || prefs.getBool('${_key(userId)}.network') == false) return;
    final key = _key(userId);
    _sending = true;
    try {
      while ((await _session.backendSession())?.userId == userId &&
          prefs.getBool('$key.network') != false) {
        final batch = (prefs.getStringList(key) ?? []).take(20).toList();
        if (batch.isEmpty) return;
        await BackendApiService.instance
            .postMap('/telemetry/cleaner-order-events', body: {
          'actorId': userId,
          'events': batch.map(jsonDecode).toList()
        });
        _pending = _pending.then((_) async {
          final remaining = prefs.getStringList(key) ?? [];
          await prefs.setStringList(
              key, remaining.where((event) => !batch.contains(event)).toList());
        });
        await _pending;
      }
    } catch (_) {
      // Keep the batch on disk for the next connectivity check.
    } finally {
      _sending = false;
    }
  }
}
