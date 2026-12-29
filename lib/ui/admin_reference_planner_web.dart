// ignore_for_file: avoid_web_libraries_in_flutter, deprecated_member_use
import 'dart:async';
import 'dart:convert';
import 'dart:html' as html;
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:ui_web' as ui_web;
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../services/backend_api_service.dart';
import '../services/firestore_data_service.dart';
import '../utils/admin_calendar_data.dart';
import '../utils/user_error_message.dart';
import 'admin_calendar_assignment_dialog.dart';

@JS('Object.is')
external JSBoolean _sameWindow(JSAny? first, JSAny? second);

/// The approved HTML/CSS reference, connected to the existing authenticated API.
/// Session tokens never enter the document or postMessage payloads.
class AdminReferencePlanner extends StatefulWidget {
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
  State<AdminReferencePlanner> createState() => _AdminReferencePlannerState();
}

class _AdminReferencePlannerState extends State<AdminReferencePlanner> {
  late final String _id, _view;
  late final html.IFrameElement _frame;
  StreamSubscription<html.MessageEvent>? _messages;
  bool _orderDetailsOpen = false;
  StreamSubscription<int>? _inbox;
  int _unread = 0;
  static const _sections = {
    'logout',
    'orders',
    'dashboard',
    'admin_notifications',
    'work_schedules',
    'cleaners',
    'payments',
    'quality_control',
    'area',
    'customers',
    'verifications',
    'cleaner_photos'
  };
  @override
  void initState() {
    super.initState();
    _id = 'planner-${DateTime.now().microsecondsSinceEpoch}';
    _view = 'domly-reference-$_id';
    _frame = html.IFrameElement()
      ..src = 'assets/assets/admin_planner/index.html?frame=$_id'
      ..title = 'План работы — календарь и графики'
      ..style.border = '0'
      ..style.width = '100%'
      ..style.height = '100%';
    ui_web.platformViewRegistry.registerViewFactory(_view, (_) => _frame);
    _messages = html.window.onMessage.listen(_receive);
    BackendApiService.instance.dataRevision.addListener(_refresh);
  }

  void _refresh() => _send({'action': 'refresh'});

  void _send(Map<String, dynamic> message) {
    _frame.contentWindow?.postMessage(
        jsonEncode({'channel': 'domly-planner', 'frame': _id, ...message}),
        html.window.location.origin);
  }

  Future<void> _receive(html.MessageEvent event) async {
    if (event.origin != html.window.location.origin ||
        !_sameWindow(
          (event as JSObject).getProperty<JSAny?>('source'.toJS),
          (_frame as JSObject).getProperty<JSAny?>('contentWindow'.toJS),
        ).toDart ||
        event.data is! String) return;
    dynamic decoded;
    try {
      decoded = jsonDecode(event.data as String);
    } catch (_) {
      return;
    }
    if (decoded is! Map ||
        decoded['channel'] != 'domly-planner' ||
        decoded['frame'] != _id ||
        !mounted) return;
    final data = Map<String, dynamic>.from(decoded);
    switch (data['action']) {
      case 'ready':
        _send({'action': 'init'});
        _send({'action': 'unread', 'count': _unread});
        _inbox ??= FirestoreDataService.instance.userUnreadNotificationCountStream().listen((count) {
          _unread = count;
          if (mounted) _send({'action': 'unread', 'count': count});
        }, onError: (Object _) {});
        break;
      case 'inbox':
        if (_orderDetailsOpen || widget.onInbox == null) break;
        _orderDetailsOpen = true;
        _frame.style..visibility = 'hidden'..pointerEvents = 'none';
        try {
          await widget.onInbox!();
        } finally {
          _orderDetailsOpen = false;
          if (mounted) {
            _frame.style..visibility = 'visible'..pointerEvents = widget.drawerOpen ? 'none' : 'auto';
          }
        }
        break;
      case 'menu':
        _frame.style.pointerEvents = 'none';
        widget.onMenu();
        break;
      case 'navigate':
        final section = '${data['section']}';
        if (_sections.contains(section)) widget.onNavigate(section);
        break;
      case 'order':
        if (data['order'] is Map && !_orderDetailsOpen) {
          _orderDetailsOpen = true;
          _frame.style
            ..visibility = 'hidden'
            ..pointerEvents = 'none';
          try {
            await widget.onOpenOrder(Map<String, dynamic>.from(data['order']));
          } finally {
            _orderDetailsOpen = false;
            if (mounted) {
              _frame.style
                ..visibility = 'visible'
                ..pointerEvents = widget.drawerOpen ? 'none' : 'auto';
              _refresh();
            }
          }
        }
        break;
      case 'swap':
        if (data['order'] is Map && data['assignment'] is Map) {
          final changed = await showDialog<bool>(
              context: context,
              builder: (_) => AdminCalendarAssignmentDialog(
                  visit: AdminCalendarVisit(
                      Map<String, dynamic>.from(data['order']),
                      Map<String, dynamic>.from(data['assignment'])),
                  swap: true));
          if (changed == true && mounted) _send({'action': 'init'});
        }
        break;
      case 'api':
        await _api(data);
        break;
    }
  }

  Future<void> _api(Map<String, dynamic> data) async {
    final method = '${data['method']}', path = '${data['path']}';
    final allowedGet = method == 'GET' &&
        {'/admin/calendar', '/admin/work-schedules'}.contains(path);
    final allowedPost = method == 'POST' &&
        (path == '/admin/calendar/swap' ||
            RegExp(r'^/admin/calendar/orders/[0-9a-f-]{36}/dispatch$')
                .hasMatch(path) ||
            RegExp(r'^/admin/calendar/cleaners/[0-9a-f-]{36}/week$')
                .hasMatch(path) ||
            RegExp(r'^/admin/calendar/work-schedules/[0-9a-f-]{36}/review$')
                .hasMatch(path) ||
            RegExp(r'^/admin/work-schedules/[0-9a-f-]{36}/review$')
                .hasMatch(path));
    if (!allowedGet && !allowedPost) {
      _send({
        'action': 'response',
        'requestId': data['requestId'],
        'error': 'Действие недоступно.'
      });
      return;
    }
    try {
      dynamic result;
      if (allowedPost) {
        final body = Map<String, dynamic>.from(data['body'] as Map? ?? {});
        if (path.endsWith('/week') &&
            (body['preview'] == true || body['idempotencyKey'] is String)) {
          result = await _saveWeekWithRetry(path, body);
        } else {
          result = await BackendApiService.instance.postMap(path, body: body);
        }
        BackendApiService.instance.dataRevision.value++;
      } else {
        final query =
            (data['query'] as Map? ?? {}).map((k, v) => MapEntry('$k', '$v'));
        result = path == '/admin/calendar'
            ? await BackendApiService.instance.getMap(path, query: query)
            : await BackendApiService.instance.getList(path, query: query);
      }
      if (mounted)
        _send({
          'action': 'response',
          'requestId': data['requestId'],
          'data': result
        });
    } catch (error) {
      if (mounted)
        _send({
          'action': 'response',
          'requestId': data['requestId'],
          'error': UserErrorMessage.message(error)
        });
    }
  }

  Future<Map<String, dynamic>> _saveWeekWithRetry(
      String path, Map<String, dynamic> body) async {
    for (var attempt = 0; ; attempt++) {
      try {
        return await BackendApiService.instance
            .postMap(path, body: body)
            .timeout(const Duration(seconds: 15));
      } catch (error) {
        final temporary = error is http.ClientException ||
            error is TimeoutException ||
            (error is BackendApiException &&
                const {502, 503, 504}.contains(error.statusCode));
        if (!temporary) rethrow;
        if (attempt > 0 || !mounted) {
          throw const BackendApiException(
            code: 'schedule_connection_lost',
            message: 'Связь прервалась. Повторите запрос: введённый график сохранён в форме.',
            statusCode: 503,
          );
        }
        await Future<void>.delayed(const Duration(seconds: 1));
      }
    }
  }

  @override
  void didUpdateWidget(covariant AdminReferencePlanner oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.drawerOpen != widget.drawerOpen)
      _frame.style.pointerEvents =
          widget.drawerOpen || _orderDetailsOpen ? 'none' : 'auto';
  }

  @override
  void dispose() {
    BackendApiService.instance.dataRevision.removeListener(_refresh);
    _messages?.cancel();
    _inbox?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => HtmlElementView(viewType: _view);
}
