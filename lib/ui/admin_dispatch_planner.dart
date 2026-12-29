import '../utils/admin_order_data.dart';
import '../localization/translation_controller.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';
import '../utils/admin_calendar_data.dart';
import '../utils/user_error_message.dart';
import 'admin_dispatch_dialog.dart';
import 'admin_calendar_assignment_dialog.dart';

enum AdminPlannerPeriod { day, week, month }

class AdminDispatchPlanner extends StatefulWidget {
  const AdminDispatchPlanner({
    super.key,
    required this.onOpenOrder,
    this.onShowInOrders,
    this.load,
    this.initialDay,
    this.embedded = false,
    this.revision = 0,
    this.search = '',
  });
  final Future<void> Function(Map<String, dynamic>) onOpenOrder;
  final void Function(Map<String, dynamic>)? onShowInOrders;
  final Future<Map<String, dynamic>> Function(String, String)? load;
  final DateTime? initialDay;
  final bool embedded;
  final int revision;
  final String search;
  @override
  State<AdminDispatchPlanner> createState() => _AdminDispatchPlannerState();
}

class _AdminDispatchPlannerState extends State<AdminDispatchPlanner>
    with WidgetsBindingObserver {
  static const green = Color(0xFF176750), muted = Color(0xFF70837B);
  static const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  static const months = [
    'января',
    'февраля',
    'марта',
    'апреля',
    'мая',
    'июня',
    'июля',
    'августа',
    'сентября',
    'октября',
    'ноября',
    'декабря',
  ];
  late DateTime _selected;
  AdminPlannerPeriod _period = AdminPlannerPeriod.week;
  AdminCalendarSnapshot? _data;
  bool _loading = true,
      _filters = false,
      _onlyWorking = false,
      _cancelled = false;
  String _query = '', _cleaner = '';
  String? _error;
  int _request = 0;
  Timer? _timer;
  DateTime get _first => switch (_period) {
        AdminPlannerPeriod.day => _selected,
        AdminPlannerPeriod.week => _selected.subtract(
            Duration(days: _selected.weekday - 1),
          ),
        AdminPlannerPeriod.month => DateTime(_selected.year, _selected.month),
      };
  DateTime get _last => switch (_period) {
        AdminPlannerPeriod.day => _selected,
        AdminPlannerPeriod.week => _first.add(const Duration(days: 6)),
        AdminPlannerPeriod.month => DateTime(
            _selected.year,
            _selected.month + 1,
            0,
          ),
      };
  String get _day => adminCalendarDay(_selected);
  @override
  void initState() {
    super.initState();
    final now = widget.initialDay ??
        DateTime.now().toUtc().add(const Duration(hours: 5));
    _selected = DateTime(now.year, now.month, now.day);
    WidgetsBinding.instance.addObserver(this);
    BackendApiService.instance.dataRevision.addListener(_refresh);
    _reload();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!_loading) _reload();
    });
  }

  @override
  void didUpdateWidget(covariant AdminDispatchPlanner old) {
    super.didUpdateWidget(old);
    if (old.revision != widget.revision) _reload();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    BackendApiService.instance.dataRevision.removeListener(_refresh);
    _timer?.cancel();
    super.dispose();
  }

  void _refresh() {
    if (mounted && !_loading) _reload();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _reload() async {
    final token = ++_request;
    setState(() {
      _loading = true;
      _error = null;
      if (_data != null &&
          ('${_data!.raw['from']}' != adminCalendarDay(_first) ||
              '${_data!.raw['to']}' != adminCalendarDay(_last))) _data = null;
    });
    try {
      final raw = await (widget.load?.call(
            adminCalendarDay(_first),
            adminCalendarDay(_last),
          ) ??
          BackendApiService.instance.getMap(
            '/admin/calendar',
            query: {
              'from': adminCalendarDay(_first),
              'to': adminCalendarDay(_last),
            },
          ));
      if (mounted && token == _request)
        setState(() => _data = AdminCalendarSnapshot(raw));
    } catch (e) {
      if (mounted && token == _request)
        setState(() => _error = UserErrorMessage.message(e));
    } finally {
      if (mounted && token == _request) setState(() => _loading = false);
    }
  }

  void _navigate(int direction) {
    setState(() {
      _selected = _period == AdminPlannerPeriod.month
          ? DateTime(_selected.year, _selected.month + direction, 1)
          : _selected.add(
              Duration(
                days: direction * (_period == AdminPlannerPeriod.week ? 7 : 1),
              ),
            );
      _data = null;
    });
    _reload();
  }

  void _select(DateTime day, {bool drill = false}) {
    setState(() {
      _selected = day;
      if (drill) _period = AdminPlannerPeriod.day;
    });
    _reload();
  }

  List<Map<String, dynamic>> get _cleaners =>
      _data?.cleaners.where((c) {
        final query = '$_query ${widget.search}'.trim().toLowerCase();
        return (_cleaner.isEmpty || c['id'] == _cleaner) &&
            (query.isEmpty ||
                '${c['full_name']} ${c['phone']}'.toLowerCase().contains(
                      query,
                    ) ||
                _data!.visits.any(
                  (v) =>
                      v.cleanerId == c['id'] &&
                      '${v.order['customer_name']} ${v.order['street']} ${v.order['numeric_id']}'
                          .toLowerCase()
                          .contains(query),
                )) &&
            (!_onlyWorking || _data!.workingDay('${c['id']}', _day) != null);
      }).toList() ??
      [];
  Future<void> _edit(
    String cleaner,
    String day, {
    AdminCalendarVisit? visit,
  }) async {
    final changed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (_) => AdminDispatchDialog(
        day: day,
        cleaner: cleaner,
        cleaners: _data!.cleaners,
        visit: visit,
        initialShift: _data!.workingDay(cleaner, day),
      ),
    );
    if (changed == true && mounted) await _reload();
  }

  Future<void> _open(AdminCalendarVisit v) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Заказ №${v.order['numeric_id'] ?? ''}',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 12),
                if (_hasSeparate(v.order)) _separateLabel(v.order),
                if (adminOrderUnpaid(v.order)) _unpaidLabel(v.order),
                Text(
                  '${v.order['customer_name'] ?? 'Клиент'}\n${v.order['customer_phone'] ?? ''}\n${v.order['street'] ?? ''}, ${v.order['house'] ?? ''}\n${v.day} · ${calendarClockLabel(v.start)}–${calendarClockLabel(v.start + v.duration)}\n${v.area.toStringAsFixed(1)} м² · ${(v.duration / 60).toStringAsFixed(1)} ч',
                ),
                const SizedBox(height: 16),
                FilledButton.icon(
                  icon: const Icon(Icons.open_in_new),
                  label: Text('Открыть заказ — все действия'.tr()),
                  onPressed: () {
                    Navigator.pop(context);
                    if (widget.onShowInOrders != null)
                      widget.onShowInOrders!(v.order);
                    else
                      widget.onOpenOrder(v.order);
                  },
                ),
                if ([
                      'assigned',
                      'pending_assignment',
                      'waiting_cleaner',
                      'confirmed',
                    ].contains(v.parentStatus) &&
                    v.status == 'accepted') ...[
                  OutlinedButton.icon(
                    onPressed: () {
                      Navigator.pop(context);
                      _edit(v.cleanerId, v.day, visit: v);
                    },
                    icon: const Icon(Icons.edit_calendar),
                    label: Text('Перенести / передать'.tr()),
                  ),
                  OutlinedButton.icon(
                    onPressed: () async {
                      Navigator.pop(context);
                      final changed = await showDialog<bool>(
                        context: this.context,
                        builder: (_) =>
                            AdminCalendarAssignmentDialog(visit: v, swap: true),
                      );
                      if (changed == true && mounted) _reload();
                    },
                    icon: const Icon(Icons.swap_horiz),
                    label: Text('Обменяться заказами'.tr()),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _pill(String label, String value, {bool warning = false}) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: warning ? const Color(0xFFFFF3D4) : const Color(0xFFEDF6F1),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              value,
              style: const TextStyle(
                fontWeight: FontWeight.w800,
                fontSize: 20,
                color: green,
              ),
            ),
            Text(label, style: const TextStyle(fontSize: 11, color: muted)),
          ],
        ),
      );
  static const _yellow = Color(0xFFFFF3B0);
  static const _gold = Color(0xFFF2B705);
  bool _hasSeparate(Map<String, dynamic> order) => (order['separate_addons'] as List?)?.isNotEmpty ?? false;

  String _separateText(Map<String, dynamic> order) {
    final titles = (order['separate_addons'] as List).whereType<String>().map((title) => title.tr());
    return ['Отдельная оплата'.tr(), ...titles].join(' · ');
  }

  Widget _separateLabel(Map<String, dynamic> order) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
    decoration: BoxDecoration(
      color: const Color(0xFFFFDF59),
      borderRadius: BorderRadius.circular(6),
    ),
    child: Text(_separateText(order),
        style: const TextStyle(color: Color(0xFF493400), fontSize: 11, fontWeight: FontWeight.w700)),
  );

  Widget _unpaidLabel(Map<String,dynamic> order) => Text(order['addon_debt'] == true ? 'Есть доплата'.tr() : 'Не оплачен'.tr(),
      style: const TextStyle(color: Color(0xFFB91C1C),fontSize: 11,fontWeight: FontWeight.w800));

  Widget _visit(AdminCalendarVisit v, {bool compact = false}) {
    final card = InkWell(
      key: ValueKey('calendar-order-${v.id}-${v.cleanerId}'),
      onTap: () => _open(v),
      child: Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 6),
        padding: EdgeInsets.all(compact ? 7 : 12),
        decoration: BoxDecoration(
          color: adminOrderUnpaid(v.order) ? const Color(0xFFFFE4E4) : _hasSeparate(v.order) ? _yellow : v.status == 'completed'
              ? const Color(0xFFE3F4E9)
              : const Color(0xFFE9F0FA),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_hasSeparate(v.order)) _separateLabel(v.order),
            if (adminOrderUnpaid(v.order)) _unpaidLabel(v.order),
            Text(
              '${calendarClockLabel(v.start)}–${calendarClockLabel(v.start + v.duration)}',
              style: TextStyle(
                fontWeight: FontWeight.w800,
                fontSize: compact ? 11 : 13,
              ),
            ),
            Text(
              '№${v.order['numeric_id']} · ${v.order['customer_name'] ?? 'Клиент'}',
              maxLines: compact ? 1 : 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: compact ? 10 : 13),
            ),
            Text(
              '${v.area.toStringAsFixed(0)} м²${compact ? '' : ' · ${(v.duration / 60).toStringAsFixed(1)} ч'}',
              style: const TextStyle(fontSize: 11, color: green),
            ),
            if (!compact)
              Text(
                '${v.order['street'] ?? ''}, ${v.order['house'] ?? ''}',
                style: const TextStyle(fontSize: 12, color: muted),
              ),
          ],
        ),
      ),
    );
    if (![
          'assigned',
          'pending_assignment',
          'waiting_cleaner',
          'confirmed',
        ].contains(v.parentStatus) ||
        v.status != 'accepted') return card;
    return Draggable<AdminCalendarVisit>(
      data: v,
      feedback: Material(
        elevation: 8,
        borderRadius: BorderRadius.circular(12),
        child: SizedBox(width: 200, child: card),
      ),
      childWhenDragging: Opacity(opacity: 0.35, child: card),
      child: card,
    );
  }

  Widget _cell(
    Map<String, dynamic> cleaner,
    String day, {
    bool compact = false,
  }) {
    final id = '${cleaner['id']}',
        shift = _data!.workingDay(id, day),
        visits = _data!.forCleaner(id, day, includeCancelled: _cancelled);
    return DragTarget<AdminCalendarVisit>(
      onWillAcceptWithDetails: (d) =>
          d.data.cleanerId != id || d.data.day != day,
      onAcceptWithDetails: (d) => _edit(
        id,
        day,
        visit: AdminCalendarVisit(d.data.order, {
          ...d.data.assignment,
          'cleaner_id': d.data.cleanerId,
        }),
      ),
      builder: (context, candidates, rejected) => Container(
        padding: EdgeInsets.all(compact ? 6 : 12),
        decoration: BoxDecoration(
          color: candidates.isNotEmpty
              ? const Color(0xFFD9EEE1)
              : shift == null
                  ? const Color(0xFFF3F4F2)
                  : Colors.white,
          border: Border.all(color: const Color(0xFFE1E8E3)),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            InkWell(
              onTap: () => _edit(id, day),
              child: Text(
                shift == null
                    ? (_data!.approvedWeek(id, day)
                        ? 'Выходной'
                        : 'График не утверждён')
                    : '${shift['start_time']}–${shift['end_time']}',
                style: TextStyle(
                  fontSize: compact ? 10 : 12,
                  color: shift == null ? muted : green,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(height: 4),
            Text(
              '${_data!.dailyArea(id, day).toStringAsFixed(0)} / 250 м² · ${(visits.fold<int>(0, (n, v) => n + v.duration) / 60).toStringAsFixed(1)} ч',
              style: TextStyle(fontSize: compact ? 9 : 11, color: muted),
            ),
            if (!compact) ...[
              const SizedBox(height: 8),
              LinearProgressIndicator(
                  value:
                      (_data!.dailyArea(id, day) / _data!.maximum).clamp(0, 1),
                  backgroundColor: const Color(0xFFE8EFEA),
                  color: _data!.dailyArea(id, day) > _data!.maximum
                      ? Colors.red
                      : green),
              const SizedBox(height: 8),
              Text('Норма 220 м² · максимум 250 м²'.tr(),
                  style: const TextStyle(fontSize: 11, color: muted)),
              if (shift != null)
                Text(
                    'Свободно: ${calendarFreeIntervals(shift, visits, day).map((v) => '${calendarClockLabel(v.start)}–${calendarClockLabel(v.end)}').join(', ')}',
                    style: const TextStyle(fontSize: 11, color: green)),
            ],
            for (final v in visits) _visit(v, compact: compact),
            if (visits.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Text(
                  shift == null ? 'Нет смены' : 'Свободно',
                  style: const TextStyle(fontSize: 11, color: muted),
                ),
              ),
            if (!compact)
              TextButton.icon(
                onPressed: () => _edit(id, day),
                icon: const Icon(Icons.edit_outlined, size: 16),
                label: Text('Изменить смену'.tr()),
              ),
          ],
        ),
      ),
    );
  }

  Widget _specialOrderCard(Map<String, dynamic> order) {
    final status = adminOrderUnpaid(order) ? (order['addon_debt'] == true ? 'Есть доплата'.tr() : 'Не оплачен'.tr()) : switch (order['status']) {
      'completed' => 'Завершён',
      'confirmed' => 'Принят',
      'pending_payment' => 'Ожидает оплаты',
      _ => 'В ожидании',
    };
    return TextButton(
      style: TextButton.styleFrom(
        padding: const EdgeInsets.all(4),
        foregroundColor: adminOrderUnpaid(order) ? const Color(0xFFB91C1C) : null,
        backgroundColor: adminOrderUnpaid(order) ? const Color(0xFFFFE4E4) : _hasSeparate(order) ? _yellow : order['status'] == 'completed'
            ? const Color(0xFFE8F4E9)
            : const Color(0xFFE9F1FC),
      ),
      onPressed: () => widget.onOpenOrder(order),
      child: Text(
        '${calendarClockLabel(calendarClockMinutes(order['start_time']))}'
        ' · №${order['numeric_id']}\n$status'
        "${_hasSeparate(order) ? '\n' + _separateText(order) : ''}",
        textAlign: TextAlign.start,
        style: const TextStyle(fontSize: 10),
      ),
    );
  }

  List<String> _specialTypes(List<DateTime> dates) => {
    for (final date in dates)
      for (final order in _data!.specialOrdersOn(adminCalendarDay(date)))
        AdminCalendarSnapshot.specialOrderType(order),
  }.toList();

  List<Widget> _specialWeekRows(List<DateTime> dates, double labelWidth) => [
    for (final type in _specialTypes(dates))
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: labelWidth, child: Text(type, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700))),
          for (final date in dates)
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(2),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final order in _data!.specialOrdersOn(adminCalendarDay(date)))
                      if (AdminCalendarSnapshot.specialOrderType(order) == type) _specialOrderCard(order),
                  ],
                ),
              ),
            ),
        ],
      ),
  ];

  Widget _dayCards() => LayoutBuilder(
        builder: (context, box) {
          final columns = box.maxWidth >= 1200
              ? 3
              : box.maxWidth >= 760
                  ? 2
                  : 1;
          return Wrap(
            spacing: 12,
            runSpacing: 12,
            children: [
              for (final c in _cleaners)
                SizedBox(
                  width: (box.maxWidth - 12 * (columns - 1)) / columns,
                  child: _panel(
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _name(c),
                        const SizedBox(height: 12),
                        _cell(c, _day),
                      ],
                    ),
                  ),
                ),
              for (final type in _specialTypes([_selected]))
                SizedBox(
                  width: (box.maxWidth - 12 * (columns - 1)) / columns,
                  child: _panel(Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(type, style: const TextStyle(fontWeight: FontWeight.w700)),
                      for (final order in _data!.specialOrdersOn(_day))
                        if (AdminCalendarSnapshot.specialOrderType(order) == type) _specialOrderCard(order),
                    ],
                  )),
                ),
            ],
          );
        },
      );
  Widget _name(Map<String, dynamic> c) => Row(
        children: [
          CircleAvatar(
            radius: 18,
            backgroundColor: const Color(0xFFE3F1E9),
            child: Text(
              '${c['full_name'] ?? '?'}'.substring(0, 1),
              style: const TextStyle(color: green),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '${c['full_name'] ?? 'Уборщица'}',
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
            ),
          ),
        ],
      );
  Widget _week() => LayoutBuilder(
        builder: (context, box) {
          final dates = List.generate(7, (i) => _first.add(Duration(days: i)));
          if (box.maxWidth < 720)
            return Column(
              children: [
                _panel(
                  Column(
                    children: [
                      Row(
                        children: [
                          const SizedBox(width: 76),
                          for (final d in dates)
                            Expanded(
                              child: InkWell(
                                onTap: () => _select(d),
                                child: Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 8),
                                  child: Text(
                                    '${weekdays[d.weekday - 1]}\n${d.day}',
                                    textAlign: TextAlign.center,
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: adminCalendarDay(d) == _day
                                          ? green
                                          : muted,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                      for (final c in _cleaners)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 7),
                          child: Row(
                            children: [
                              SizedBox(
                                width: 76,
                                child: Text(
                                  '${c['full_name'] ?? ''}',
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                              for (final d in dates)
                                Expanded(
                                  child: InkWell(
                                    onTap: () => _select(d),
                                    child: Container(
                                      height: 36,
                                      margin: const EdgeInsets.all(2),
                                      alignment: Alignment.center,
                                      decoration: BoxDecoration(
                                        color: _data!.workingDay(
                                                  '${c['id']}',
                                                  adminCalendarDay(d),
                                                ) ==
                                                null
                                            ? const Color(0xFFF0F1EF)
                                            : const Color(0xFFE2F0E8),
                                        borderRadius: BorderRadius.circular(6),
                                        border: adminCalendarDay(d) == _day
                                            ? Border.all(color: green)
                                            : null,
                                      ),
                                      child: Text(
                                        _data!
                                                .forCleaner(
                                                  '${c['id']}',
                                                  adminCalendarDay(d),
                                                )
                                                .isEmpty
                                            ? (_data!.workingDay(
                                                      '${c['id']}',
                                                      adminCalendarDay(d),
                                                    ) ==
                                                    null
                                                ? '—'
                                                : '•')
                                            : '${_data!.forCleaner('${c['id']}', adminCalendarDay(d)).length}',
                                        style: const TextStyle(
                                          fontSize: 11,
                                          color: green,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ..._specialWeekRows(dates, 76),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                _dayCards(),
              ],
            );
          return _panel(
            Column(
              children: [
                Row(
                  children: [
                    const SizedBox(width: 150),
                    for (final d in dates)
                      Expanded(
                        child: TextButton(
                          onPressed: () => _select(d, drill: true),
                          child:
                              Text('${weekdays[d.weekday - 1]}, ${d.day}'.tr()),
                        ),
                      ),
                  ],
                ),
                for (final c in _cleaners)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: IntrinsicHeight(
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          SizedBox(
                            width: 150,
                            child: Padding(
                              padding: const EdgeInsets.all(8),
                              child: _name(c),
                            ),
                          ),
                          for (final d in dates)
                            Expanded(
                              child: Padding(
                                padding: const EdgeInsets.all(3),
                                child: _cell(c, adminCalendarDay(d),
                                    compact: true),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ..._specialWeekRows(dates, 150),
              ],
            ),
          );
        },
      );
  Widget _month() {
    final begin = DateTime(_selected.year, _selected.month);
    final offset = begin.weekday - 1,
        count = DateTime(_selected.year, _selected.month + 1, 0).day;
    return _panel(
      Column(
        children: [
          Row(
            children: [
              for (final name in weekdays)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Text(
                      name,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: muted),
                    ),
                  ),
                ),
            ],
          ),
          for (var row = 0; row < (offset + count + 6) ~/ 7; row++)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var column = 0; column < 7; column++)
                    Expanded(
                      child: Builder(
                        builder: (context) {
                          final n = row * 7 + column - offset + 1;
                          if (n < 1 || n > count) return const SizedBox();
                          final d = DateTime(
                                _selected.year,
                                _selected.month,
                                n,
                              ),
                              key = adminCalendarDay(d),
                              orders = _data!.ordersOn(key),
                              specials = _data!.specialOrdersOn(key),
                              hasSeparate = [...orders, ...specials].any(_hasSeparate),
                              unpaid = [...orders,...specials].where(adminOrderUnpaid).length,
                              working = _cleaners
                                  .where(
                                    (c) =>
                                        _data!.workingDay('${c['id']}', key) !=
                                        null,
                                  )
                                  .length;
                          return InkWell(
                            onTap: () => _select(d, drill: true),
                            child: Container(
                              margin: const EdgeInsets.all(2),
                              padding: const EdgeInsets.symmetric(
                                vertical: 12,
                                horizontal: 4,
                              ),
                              decoration: BoxDecoration(
                                color: unpaid > 0 ? const Color(0xFFFFE4E4) : hasSeparate ? _yellow : key == _day
                                    ? const Color(0xFFE4F2EA)
                                    : const Color(0xFFFAFBF9),
                                borderRadius: BorderRadius.circular(8),
                                border: Border.all(
                                  color: hasSeparate ? _gold : const Color(0xFFE1E8E3),
                                  width: hasSeparate ? 2 : 1,
                                ),
                              ),
                              child: Column(
                                children: [
                                  Text(
                                    unpaid > 0 ? '$n  ! $unpaid' : '$n',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    '$working смен',
                                    style: const TextStyle(
                                      fontSize: 9,
                                      color: muted,
                                    ),
                                  ),
                                  Text(
                                    '${orders.length} зак.',
                                    style: const TextStyle(
                                      fontSize: 10,
                                      color: green,
                                    ),
                                  ),
                                  if (specials.isNotEmpty)
                                    Text('${specials.length} спец.', style: const TextStyle(fontSize: 9)),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _panel(Widget child) => Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: Color(0xFFE1E8E3))),
        child: Padding(padding: const EdgeInsets.all(12), child: child),
      );
  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    final data = _data;
    final children = <Widget>[
      _panel(
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 6,
              runSpacing: 10,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                IconButton(
                  tooltip: 'Предыдущий период',
                  onPressed: () => _navigate(-1),
                  icon: const Icon(Icons.chevron_left),
                ),
                Text(
                  _period == AdminPlannerPeriod.day
                      ? '${_selected.day} ${months[_selected.month - 1]} ${_selected.year}'
                      : _period == AdminPlannerPeriod.month
                          ? '${_selected.month}.${_selected.year}'
                          : '${_first.day} ${months[_first.month - 1]} — ${_last.day} ${months[_last.month - 1]}',
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 17,
                  ),
                ),
                IconButton(
                  tooltip: 'Следующий период',
                  onPressed: () => _navigate(1),
                  icon: const Icon(Icons.chevron_right),
                ),
                TextButton(
                  onPressed: () {
                    final now = DateTime.now().toUtc().add(
                          const Duration(hours: 5),
                        );
                    setState(
                      () => _selected = DateTime(now.year, now.month, now.day),
                    );
                    _reload();
                  },
                  child: Text('Сегодня'.tr()),
                ),
                OutlinedButton.icon(
                    onPressed: () async {
                      final d = await showDatePicker(
                          context: context,
                          initialDate: _selected,
                          firstDate: DateTime(2020),
                          lastDate: DateTime(2100));
                      if (d != null && mounted) {
                        setState(() => _selected = d);
                        _reload();
                      }
                    },
                    icon: const Icon(Icons.calendar_month_outlined, size: 18),
                    label: Text('Выбрать дату'.tr())),
                IconButton(
                  tooltip: 'Обновить',
                  onPressed: _loading ? null : _reload,
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                SegmentedButton<AdminPlannerPeriod>(
                  showSelectedIcon: false,
                  style: const ButtonStyle(
                      padding: WidgetStatePropertyAll(
                          EdgeInsets.symmetric(horizontal: 8)),
                      textStyle:
                          WidgetStatePropertyAll(TextStyle(fontSize: 13))),
                  segments: [
                    ButtonSegment(
                      value: AdminPlannerPeriod.day,
                      label: Text('День'.tr()),
                    ),
                    ButtonSegment(
                      value: AdminPlannerPeriod.week,
                      label: Text('Неделя'.tr()),
                    ),
                    ButtonSegment(
                      value: AdminPlannerPeriod.month,
                      label: Text('Месяц'.tr()),
                    ),
                  ],
                  selected: {_period},
                  onSelectionChanged: (s) {
                    setState(() {
                      _period = s.first;
                      _data = null;
                    });
                    _reload();
                  },
                ),
                TextButton.icon(
                  onPressed: () => setState(() => _filters = !_filters),
                  icon: const Icon(Icons.filter_list),
                  label: Text('Фильтры'.tr()),
                ),
              ],
            ),
            if (_filters) ...[
              const SizedBox(height: 12),
              TextField(
                decoration: const InputDecoration(
                  labelText: 'Уборщица, клиент, адрес или номер заказа',
                  prefixIcon: Icon(Icons.search),
                  border: OutlineInputBorder(),
                ),
                onChanged: (v) => setState(() => _query = v),
              ),
              DropdownButtonFormField<String>(
                  key: ValueKey('filter-cleaner-${_data?.cleaners.length}'),
                  initialValue:
                      _data?.cleaners.any((c) => c['id'] == _cleaner) == true
                          ? _cleaner
                          : '',
                  isExpanded: true,
                  decoration: InputDecoration(labelText: 'Уборщица'.tr()),
                  items: [
                    DropdownMenuItem(
                        value: '', child: Text('Все уборщицы'.tr())),
                    for (final c in _data?.cleaners ?? <Map<String, dynamic>>[])
                      DropdownMenuItem(
                          value: '${c['id']}',
                          child: Text('${c['full_name'] ?? 'Уборщица'}',
                              overflow: TextOverflow.ellipsis))
                  ],
                  onChanged: (v) => setState(() => _cleaner = v ?? '')),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('Только на смене в выбранный день'.tr()),
                value: _onlyWorking,
                onChanged: (v) => setState(() => _onlyWorking = v ?? false),
              ),
              CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Показать отменённые'.tr()),
                  value: _cancelled,
                  onChanged: (v) => setState(() => _cancelled = v ?? false)),
            ],
          ],
        ),
      ),
      if (_loading) const LinearProgressIndicator(),
      if (_error != null)
        _panel(
          Column(
            children: [
              Text('Не удалось обновить данные. $_error'.tr()),
              TextButton(onPressed: _reload, child: Text('Повторить'.tr())),
            ],
          ),
        ),
      if (data != null) ...[
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _pill(
              'На смене · $_day',
              '${_cleaners.where((c) => data.workingDay('${c['id']}', _day) != null).length}',
            ),
            _pill('Заказов · $_day', '${data.ordersOn(_day).length}'),
            _pill('Спецзаказы', '${data.specialOrdersOn(_day).length}'),
            _pill(
              'Площадь · $_day',
              '${data.totalArea(_day).toStringAsFixed(0)} м²',
            ),
            _pill(
              'Без назначения',
              '${data.unassignedOn(_day).length}',
              warning: data.unassignedOn(_day).isNotEmpty,
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (data.unassignedOn(_day).isNotEmpty) ...[
          _panel(
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'Требуют назначения',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
                for (final o in data.unassignedOn(_day))
                  TextButton(
                    style: adminOrderUnpaid(o) ? TextButton.styleFrom(
                      backgroundColor: const Color(0xFFFFE4E4),foregroundColor: const Color(0xFFB91C1C),
                      side: _hasSeparate(o) ? const BorderSide(color: _gold, width: 2) : null,
                    ) : _hasSeparate(o) ? TextButton.styleFrom(backgroundColor: _yellow) : null,
                    onPressed: () => widget.onOpenOrder(o),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        "${adminOrderUnpaid(o) ? '${o['addon_debt'] == true ? 'Есть доплата'.tr() : 'Не оплачен'.tr()} · ' : ''}"
                        "${_hasSeparate(o) ? _separateText(o) + ' · ' : ''}"
                        '№${o['numeric_id']} · ${o['customer_name']} · ${o['start_time']}',
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        switch (_period) {
          AdminPlannerPeriod.day => _dayCards(),
          AdminPlannerPeriod.week => _week(),
          AdminPlannerPeriod.month => _month(),
        },
        const SizedBox(height: 12),
        const Text(
          'Нажмите на смену, чтобы изменить её, или на заказ — для действий. На компьютере заказ можно перетащить к другой уборщице. Все изменения проходят проверку.',
          style: TextStyle(fontSize: 12, color: muted),
        ),
      ],
      if (data != null && _cleaners.isEmpty)
        Padding(
          padding: const EdgeInsets.all(20),
          child: Text('Уборщицы не найдены. Измените фильтры.'.tr()),
        ),
    ];
    return widget.embedded
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: children,
          )
        : ListView(padding: const EdgeInsets.all(16), children: children);
  }
}
