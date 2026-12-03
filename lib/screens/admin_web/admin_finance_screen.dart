import 'package:flutter/material.dart';

import '../../localization/translation_controller.dart';
import '../../services/backend_api_service.dart';
import '../../utils/user_error_message.dart';

const _financeBlue = Color(0xFF1D4ED8);
const _muted = Color(0xFF475569);
const _border = Color(0xFFE0E7F0);
const _months = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек'
];

String _iso(DateTime date) => date.toIso8601String().substring(0, 10);
String _day(DateTime date) => '${date.day} ${_months[date.month - 1].tr()}';
num _number(Object? value) => num.tryParse('$value') ?? 0;

String _format(Object? value, {bool money = false}) {
  final number = _number(value);
  final parts =
      number.abs().toStringAsFixed(number % 1 == 0 ? 0 : 2).split('.');
  final integer = parts.first.replaceAllMapped(
    RegExp(r'\B(?=(\d{3})+(?!\d))'),
    (_) => ' ',
  );
  return '${number < 0 ? '−' : ''}$integer'
      '${parts.length == 2 ? ',${parts.last}' : ''}${money ? ' ₸' : ''}';
}

class _Metric {
  const _Metric(this.key, this.title, this.subtitle, {this.money = false});
  final String key;
  final String title;
  final String subtitle;
  final bool money;
}

const _cards = [
  _Metric('net', 'Чистые поступления', 'Оплаты за вычетом возвратов',
      money: true),
  _Metric('package_cash', 'Оплаты за пакеты', 'Оплачено деньгами', money: true),
  _Metric('addon_cash', 'Оплаты за допуслуги', 'Оплачено деньгами',
      money: true),
  _Metric('packages', 'Куплено пакетов', 'Подтверждённые покупки'),
  _Metric('addons', 'Заказано допуслуг', 'Количество в заказах'),
  _Metric('bonus_addons', 'Допуслуги за бонусы', 'Полностью покрыты бонусами'),
  _Metric('bonus_spent', 'Списано бонусов',
      'За допуслуги, включая частичную оплату'),
  _Metric('customers', 'Клиенты', 'Зарегистрированы к концу периода'),
];
const _cashRows = [
  _Metric('gross', 'Поступило', '', money: true),
  _Metric('refunds', 'Возвращено', '', money: true),
  _Metric('net', 'Чистые поступления', '', money: true),
];

class AdminFinanceScreen extends StatefulWidget {
  const AdminFinanceScreen({super.key});

  @override
  State<AdminFinanceScreen> createState() => _AdminFinanceScreenState();
}

class _AdminFinanceScreenState extends State<AdminFinanceScreen> {
  int _preset = 2;
  late final DateTime _today;
  DateTimeRange? _range;
  late Future<Map<String, dynamic>> _summary;

  Map<String, String> get _query => {
        if (_range case final range?) ...{
          'from': _iso(range.start),
          'to': _iso(range.end)
        },
      };

  @override
  void initState() {
    super.initState();
    final astana = DateTime.now().toUtc().add(const Duration(hours: 5));
    _today = DateTime(astana.year, astana.month, astana.day);
    _range = _presetRange(2);
    _load();
  }

  DateTimeRange? _presetRange(int value) => switch (value) {
        0 => DateTimeRange(start: _today, end: _today),
        1 => DateTimeRange(
            start: DateTime(_today.year, _today.month, _today.day - 6),
            end: _today),
        2 => DateTimeRange(
            start: DateTime(_today.year, _today.month, 1), end: _today),
        _ => null,
      };

  void _load() {
    _summary =
        BackendApiService.instance.getMap('/admin/finance', query: _query);
  }

  Future<void> _selectPeriod(int index) async {
    final range = index == 4
        ? await showDateRangePicker(
            context: context,
            firstDate: DateTime(2000),
            lastDate: _today,
            initialDateRange: _range ?? _presetRange(2),
            currentDate: _today,
            helpText: 'Свой период'.tr(),
            saveText: 'Применить'.tr(),
          )
        : _presetRange(index);
    if (!mounted || (index == 4 && range == null)) return;
    setState(() {
      _preset = index;
      _range = range;
      _load();
    });
  }

  void _detail(_Metric metric, {String? day, String? through}) {
    showDialog<void>(
      context: context,
      builder: (_) => _FinanceDetails(
        metric: metric,
        query: {
          ..._query,
          'metric': metric.key,
          if (day != null) 'day': day,
          if (through != null) 'through': through
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return LayoutBuilder(builder: (context, constraints) {
      final compact = constraints.maxWidth < 650;
      final columns = constraints.maxWidth >= 940
          ? 4
          : constraints.maxWidth >= 650
              ? 3
              : constraints.maxWidth >= 290
                  ? 2
                  : 1;
      return ListView(
        padding: EdgeInsets.all(compact ? 12 : 24),
        children: [
          Row(children: [
            Expanded(
                child: Text('Финансы'.tr(),
                    style: TextStyle(
                        fontSize: compact ? 27 : 34,
                        fontWeight: FontWeight.w800,
                        color: const Color(0xFF0F172A)))),
            IconButton(
                tooltip: 'Обновить'.tr(),
                onPressed: () => setState(_load),
                icon: const Icon(Icons.refresh)),
          ]),
          Text('Продажи, бонусы и клиенты'.tr(),
              style: const TextStyle(color: _muted)),
          const SizedBox(height: 16),
          _panel(Padding(
            padding: const EdgeInsets.all(9),
            child: Wrap(
                spacing: 6,
                runSpacing: 5,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  for (final entry in [
                    'Сегодня',
                    'Неделя',
                    'Месяц',
                    'Всё время',
                    'Свой период'
                  ].indexed)
                    ChoiceChip(
                      label: Text(entry.$2.tr()),
                      selected: _preset == entry.$1,
                      showCheckmark: false,
                      selectedColor: const Color(0xFFEAF1FF),
                      onSelected: (_) => _selectPeriod(entry.$1),
                    ),
                  OutlinedButton.icon(
                    onPressed: () => _selectPeriod(4),
                    icon: const Icon(Icons.calendar_today_outlined, size: 17),
                    label: Text(_range == null
                        ? 'Весь период'.tr()
                        : '${_day(_range!.start)} – ${_day(_range!.end)} ${_range!.end.year}'),
                  ),
                ]),
          )),
          const SizedBox(height: 14),
          FutureBuilder<Map<String, dynamic>>(
            future: _summary,
            builder: (context, snapshot) {
              if (snapshot.connectionState == ConnectionState.waiting) {
                return const Padding(
                    padding: EdgeInsets.all(28),
                    child: Center(child: CircularProgressIndicator()));
              }
              if (snapshot.hasError) {
                return _panel(ListTile(
                  leading: const Icon(Icons.error_outline),
                  title: Text('Не удалось загрузить финансы'.tr()),
                  subtitle: Text(UserErrorMessage.message(snapshot.error!)),
                  trailing: IconButton(
                      tooltip: 'Повторить'.tr(),
                      icon: const Icon(Icons.refresh),
                      onPressed: () => setState(_load)),
                ));
              }
              final values = (snapshot.data?['metrics'] as Map?) ?? const {};
              final series = (snapshot.data?['series'] as List? ?? const [])
                  .whereType<Map>()
                  .toList();
              return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    LayoutBuilder(
                        builder: (context, grid) =>
                            Wrap(spacing: 10, runSpacing: 10, children: [
                              for (final metric in _cards)
                                SizedBox(
                                    width:
                                        (grid.maxWidth - 10 * (columns - 1)) /
                                            columns,
                                    child: _tile(metric, values, compact)),
                            ])),
                    const SizedBox(height: 12),
                    LayoutBuilder(builder: (context, slot) {
                      final chart = _chart(series);
                      final cash = _cash(values);
                      return slot.maxWidth < 740
                          ? Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                  chart,
                                  const SizedBox(height: 12),
                                  cash
                                ])
                          : Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                  Expanded(flex: 3, child: chart),
                                  const SizedBox(width: 12),
                                  Expanded(flex: 2, child: cash),
                                ]);
                    }),
                    const SizedBox(height: 14),
                    Text('Все суммы в тенге · Часовой пояс Астаны'.tr(),
                        style: const TextStyle(color: _muted, fontSize: 12)),
                  ]);
            },
          ),
        ],
      );
    });
  }

  Widget _tile(_Metric metric, Map values, bool compact) {
    final primary = metric.key == 'net';
    final color = primary ? Colors.white : const Color(0xFF0F172A);
    final hint = primary ? const Color(0xFFEAF1FF) : _muted;
    return _panel(
        InkWell(
          onTap: () => _detail(metric),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: compact ? 105 : 113),
            child: Padding(
              padding: EdgeInsets.all(compact ? 10 : 13),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                              child: Text(metric.title.tr(),
                                  style: TextStyle(
                                      color: hint,
                                      fontWeight: FontWeight.w700))),
                          Icon(Icons.chevron_right,
                              color: primary ? Colors.white : _financeBlue,
                              size: 18),
                        ]),
                    const SizedBox(height: 5),
                    FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Text(
                            _format(values[metric.key], money: metric.money),
                            style: TextStyle(
                                fontSize: compact ? 22 : 26,
                                color: color,
                                fontWeight: FontWeight.w800))),
                    const SizedBox(height: 3),
                    if (metric.key == 'customers')
                      InkWell(
                          onTap: () => _detail(const _Metric(
                              'new_customers', 'Новые клиенты', '')),
                          child: Text(
                              '${_format(values['new_customers'])} ${'новых за период'.tr()} ›',
                              style: const TextStyle(
                                  color: _financeBlue, fontSize: 12)))
                    else
                      Text(metric.subtitle.tr(),
                          style: TextStyle(color: hint, fontSize: 12)),
                  ]),
            ),
          ),
        ),
        color: primary ? _financeBlue : Colors.white);
  }

  Widget _cash(Map values) => _panel(Padding(
        padding: const EdgeInsets.all(14),
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _heading('Оплаты и возвраты'),
          const SizedBox(height: 5),
          Text('Деньги за выбранный период'.tr(),
              style: const TextStyle(color: _muted)),
          const SizedBox(height: 8),
          for (final metric in _cashRows) ...[
            const Divider(height: 1, color: _border),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(metric.title.tr()),
              onTap: () => _detail(metric),
              trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(
                    _format(
                        _number(values[metric.key]) *
                            (metric.key == 'refunds' ? -1 : 1),
                        money: true),
                    style: const TextStyle(fontWeight: FontWeight.w700)),
                const Icon(Icons.chevron_right, color: _financeBlue, size: 18),
              ]),
            ),
          ],
        ]),
      ));

  Widget _chart(List<Map> series) => _panel(Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _heading('Динамика поступлений'),
          const SizedBox(height: 5),
          Text('Денежные оплаты до вычета возвратов'.tr(),
              style: const TextStyle(color: _muted)),
          const SizedBox(height: 10),
          if (series.isEmpty)
            Padding(
                padding: const EdgeInsets.symmetric(vertical: 30),
                child: Text('За этот период поступлений нет'.tr()))
          else
            LayoutBuilder(builder: (context, limits) {
              final max = series
                  .map((item) => _number(item['value']))
                  .fold<num>(1, (a, b) => a > b ? a : b);
              final width = (limits.maxWidth / series.length).clamp(25.0, 73.0);
              return SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child:
                    Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  for (final item in series)
                    SizedBox(
                        width: width,
                        child: InkWell(
                          onTap: () => _detail(_cashRows.first,
                              day: item['day']?.toString(),
                              through: item['through']?.toString()),
                          child: Tooltip(
                            message: _format(item['value'], money: true),
                            child: Column(
                                mainAxisAlignment: MainAxisAlignment.end,
                                children: [
                                  Container(
                                    height: (_number(item['value']) / max * 108)
                                        .clamp(3.0, 108.0),
                                    margin: const EdgeInsets.symmetric(
                                        horizontal: 3),
                                    decoration: const BoxDecoration(
                                        color: Color(0xFF3968DD),
                                        borderRadius: BorderRadius.vertical(
                                            top: Radius.circular(4))),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                      _day(DateTime.parse(
                                          item['day'].toString())),
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                          color: _muted, fontSize: 10)),
                                ]),
                          ),
                        )),
                ]),
              );
            }),
        ]),
      ));

  Widget _heading(String title) => Text(title.tr(),
      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800));
}

Widget _panel(Widget child, {Color color = Colors.white}) => Material(
      color: color,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(15),
          side: BorderSide(color: color == Colors.white ? _border : color)),
      child: child,
    );

class _FinanceDetails extends StatefulWidget {
  const _FinanceDetails({required this.metric, required this.query});
  final _Metric metric;
  final Map<String, String> query;

  @override
  State<_FinanceDetails> createState() => _FinanceDetailsState();
}

class _FinanceDetailsState extends State<_FinanceDetails> {
  final _items = <Map>[];
  bool _busy = false;
  bool _more = true;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  Future<void> _fetch() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await BackendApiService.instance.getMap('/admin/finance',
          query: {...widget.query, 'offset': '${_items.length}'});
      if (!mounted) return;
      setState(() {
        _items.addAll((result['items'] as List? ?? const []).whereType<Map>());
        _more = result['hasMore'] == true;
      });
    } catch (error) {
      if (mounted) setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final displayWidth = MediaQuery.sizeOf(context).width;
    return AlertDialog(
      title: Text(widget.metric.title.tr()),
      content: SizedBox(
        width: displayWidth < 680 ? displayWidth : 590,
        height: (MediaQuery.sizeOf(context).height * .55).clamp(180.0, 490.0),
        child: ListView(
          children: [
            for (final item in _items)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text([
                  item['title'],
                  if (item['numeric_id'] != null) '№${item['numeric_id']}'
                ].join(' ')),
                subtitle: Text([
                  if ('${item['customer_name'] ?? ''}'.isNotEmpty)
                    item['customer_name'],
                  if (DateTime.tryParse('${item['occurred_at']}')
                      case final date?)
                    _iso(date.toUtc().add(const Duration(hours: 5))),
                ].join(' · ')),
                trailing: ['customers', 'new_customers']
                        .contains(widget.metric.key)
                    ? null
                    : Text(_format(item['value'], money: widget.metric.money)),
              ),
            if (_busy)
              const Center(
                  child: Padding(
                      padding: EdgeInsets.all(12),
                      child: CircularProgressIndicator())),
            if (!_busy && _error != null)
              Text(UserErrorMessage.message(_error!)),
            if (!_busy && _items.isEmpty && !_more)
              Text('За выбранный период записей нет'.tr()),
            if (!_busy && _more)
              TextButton(
                  onPressed: _fetch,
                  child: Text(
                      (_error == null ? 'Показать ещё' : 'Повторить').tr())),
          ],
        ),
      ),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text('Закрыть'.tr()))
      ],
    );
  }
}
