import '../services/support_whatsapp.dart';
import '../localization/translation_controller.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import '../app/debug_session.dart';
import '../services/backend_api_service.dart';

final _api = BackendApiService.instance;

Future<bool> acknowledgeScope(BuildContext context, String kind,
    {String? orderId,
    String? packageId,
    String? subscriptionId,
    String? date,
    String? time,
    BackendApiService? api,
    List addons = const []}) async {
  if (DebugSession.enabled) return true;
  final body = {
    'kind': kind,
    'orderId': orderId,
    'packageId': packageId,
    'subscriptionId': subscriptionId,
    'date': date,
    'time': time,
    'addons': addons
  };
  try {
    final data = await (api ?? _api)
        .postMap('/quality', body: {...body, 'preview': true});
    if (!context.mounted) return false;
    final scope = data['scope'] as Map;
    final cleaner = kind == 'cleaner_start';
    bool checked = false, busy = false;
    String? error;
    int open = 0;
    final extras = scope['extras'] as List;
    return await showDialog<bool>(
            context: context,
            barrierDismissible: false,
            builder: (context) => StatefulBuilder(builder: (context, update) {
                  Future<void> submit() async {
                    if (busy || !checked) return;
                    update(() => busy = true);
                    try {
                      await (api ?? _api).postMap('/quality', body: {
                        ...body,
                        'scope': scope,
                      });
                      if (context.mounted) Navigator.pop(context, true);
                    } catch (e) {
                      if (context.mounted) {
                        update(() {
                          busy = false;
                          error = e.toString();
                        });
                      }
                    }
                  }

                  Widget section(int index, String label,
                      List<Widget> Function() contents) {
                    final expanded = open == index;
                    return Container(
                        margin: const EdgeInsets.only(top: 10),
                        decoration: BoxDecoration(
                            border: Border.all(color: const Color(0xffcbded4)),
                            borderRadius: BorderRadius.circular(15)),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Semantics(
                                  expanded: expanded,
                                  button: true,
                                  child: InkWell(
                                      borderRadius: BorderRadius.circular(15),
                                      onTap: () => update(
                                          () => open = expanded ? 0 : index),
                                      child: Padding(
                                          padding: const EdgeInsets.all(14),
                                          child: Row(children: [
                                            Expanded(
                                                child: Text(label,
                                                    style: const TextStyle(
                                                        fontWeight:
                                                            FontWeight.w600))),
                                            Icon(
                                                expanded
                                                    ? Icons.keyboard_arrow_up
                                                    : Icons.keyboard_arrow_down,
                                                color: const Color(0xff397658))
                                          ])))),
                              if (expanded)
                                Padding(
                                    padding: const EdgeInsets.fromLTRB(
                                        14, 0, 14, 12),
                                    child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: contents()))
                            ]));
                  }

                  final title = (scope['title'] ?? '').toString();
                  final action = kind == 'booking'
                      ? 'Подтвердить заказ'
                      : kind == 'change'
                          ? 'Сохранить изменения'
                          : cleaner
                              ? 'Продолжить'
                              : 'Подтвердить начало';
                  return PopScope(
                      canPop: false,
                      child: Dialog(
                          insetPadding: const EdgeInsets.symmetric(
                              horizontal: 12, vertical: 20),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(26)),
                          child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 450),
                              child: SingleChildScrollView(
                                  padding:
                                      const EdgeInsets.fromLTRB(20, 12, 20, 10),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        Row(children: [
                                          Image.asset('assets/logo.png',
                                              width: 66,
                                              height: 66,
                                              semanticLabel: 'DomLY'),
                                          const SizedBox(width: 10),
                                          Expanded(
                                              child: Text(
                                                  (kind == 'booking'
                                                          ? 'Оформление заказа'
                                                          : kind == 'change'
                                                              ? 'Изменение заказа'
                                                              : 'Начало уборки')
                                                      .tr(),
                                                  textAlign: TextAlign.end))
                                        ]),
                                        Text(
                                            (kind == 'booking' ||
                                                        kind == 'change'
                                                    ? 'Проверьте заказ'
                                                    : 'Проверьте состав уборки')
                                                .tr(),
                                            style: Theme.of(context)
                                                .textTheme
                                                .headlineSmall
                                                ?.copyWith(
                                                    fontWeight:
                                                        FontWeight.bold)),
                                        if (title.isNotEmpty) Text(title.tr()),
                                        if (date != null)
                                          Text([date, if (time != null) time]
                                              .join(' · ')),
                                        section(
                                            1,
                                            'Что входит в уборку'.tr(),
                                            () => [
                                                  for (final task
                                                      in (scope['tasks'] as List)
                                                          .cast<String>())
                                                    if (task.endsWith(':'))
                                                      Padding(
                                                          padding:
                                                              const EdgeInsets.symmetric(
                                                                  vertical: 6),
                                                          child: Text(
                                                              task
                                                                  .substring(
                                                                      0,
                                                                      task.length -
                                                                          1)
                                                                  .tr(),
                                                              style: const TextStyle(
                                                                  fontWeight:
                                                                      FontWeight
                                                                          .bold)))
                                                    else
                                                      Padding(
                                                          padding: const EdgeInsets.only(bottom: 5),
                                                          child: Text('• ' + task.tr())),
                                                  if (extras.isEmpty)
                                                    Text(scope['exclusions']
                                                        .toString()
                                                        .tr())
                                                ]),
                                        if (extras.isNotEmpty)
                                          section(
                                              2,
                                              '${'Дополнительные услуги'.tr()} · ${extras.length}',
                                              () => [
                                                    for (final item
                                                        in extras) ...[
                                                      Text(
                                                          "${item['title_ru']} × ${item['quantity'].toString().replaceFirst(RegExp(r'\.0+$'), '')}",
                                                          style: const TextStyle(
                                                              fontWeight:
                                                                  FontWeight
                                                                      .bold)),
                                                      Padding(
                                                          padding:
                                                              const EdgeInsets
                                                                  .only(
                                                                  bottom: 10),
                                                          child: Text(
                                                              (item['description_ru'] ??
                                                                      '')
                                                                  .toString()
                                                                  .tr()))
                                                    ],
                                                    Text(scope['exclusions']
                                                        .toString()
                                                        .tr())
                                                  ]),
                                        Container(
                                            margin: const EdgeInsets.symmetric(
                                                vertical: 14),
                                            padding: const EdgeInsets.all(15),
                                            decoration: BoxDecoration(
                                                color: const Color(0xfffff3df),
                                                borderRadius:
                                                    BorderRadius.circular(16)),
                                            child: DefaultTextStyle(
                                                style: const TextStyle(
                                                    color: Color(0xff694618),
                                                    fontSize: 14,
                                                    height: 1.4),
                                                child: Column(
                                                    crossAxisAlignment:
                                                        CrossAxisAlignment
                                                            .start,
                                                    children: [
                                                      Text('Важно!'.tr(),
                                                          style:
                                                              const TextStyle(
                                                                  fontWeight:
                                                                      FontWeight
                                                                          .bold,
                                                                  fontSize:
                                                                      16)),
                                                      const SizedBox(height: 5),
                                                      Text(scope['warning']
                                                          .toString()
                                                          .tr())
                                                    ]))),
                                        CheckboxListTile(
                                            contentPadding: EdgeInsets.zero,
                                            controlAffinity:
                                                ListTileControlAffinity.leading,
                                            activeColor:
                                                const Color(0xff24664e),
                                            value: checked,
                                            title: Text(
                                                'С перечнем работ и порядком приёмки ознакомлен(а)'
                                                    .tr(),
                                                style: const TextStyle(
                                                    fontSize: 14)),
                                            onChanged: busy
                                                ? null
                                                : (v) => update(
                                                    () => checked = v == true)),
                                        if (error != null)
                                          Text(error!,
                                              style: TextStyle(
                                                  color: Theme.of(context)
                                                      .colorScheme
                                                      .error)),
                                        const SizedBox(height: 8),
                                        FilledButton(
                                            style: FilledButton.styleFrom(
                                                backgroundColor:
                                                    const Color(0xffcb5331),
                                                foregroundColor: Colors.white,
                                                minimumSize: const Size(0, 50),
                                                shape: RoundedRectangleBorder(
                                                    borderRadius:
                                                        BorderRadius.circular(
                                                            14))),
                                            onPressed: checked && !busy
                                                ? submit
                                                : null,
                                            child: busy
                                                ? const SizedBox.square(
                                                    dimension: 20,
                                                    child:
                                                        CircularProgressIndicator(
                                                            strokeWidth: 2))
                                                : Text(action.tr())),
                                        TextButton(
                                            onPressed: busy
                                                ? null
                                                : () => Navigator.pop(
                                                    context, false),
                                            child: Text('Вернуться'.tr()))
                                      ])))));
                })) ??
        false;
  } catch (e) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Не удалось получить состав уборки. $e')));
    }
    return false;
  }
}

class QualityGate extends StatefulWidget {
  const QualityGate({super.key, required this.child});
  final Widget child;
  @override
  State<QualityGate> createState() => _GateState();
}

class _GateState extends State<QualityGate> {
  Timer? timer;
  bool checking = false;
  static DateTime? snooze;
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => check());
    timer = Timer.periodic(const Duration(seconds: 15), (_) => check());
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Future<void> check() async {
    if (checking ||
        !mounted ||
        DebugSession.enabled ||
        ModalRoute.of(context)?.isCurrent != true ||
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      return;
    }
    checking = true;
    try {
      while (mounted && ModalRoute.of(context)?.isCurrent == true) {
        final result =
            await _api.getMap('/quality', query: {'bidirectional': '1'});
        if (!mounted ||
            ModalRoute.of(context)?.isCurrent != true ||
            result['pending'] == null) {
          return;
        }
        final p = result['pending'] as Map;
        if (p['kind'] == 'client_rating' &&
            (snooze?.isAfter(DateTime.now()) ?? false)) return;
        final done = await showDialog<bool>(
            context: context,
            barrierDismissible: false,
            builder: (_) => QualityForm(order: p, config: result['config']));
        if (done != true) {
          if (p['kind'] == 'client_rating')
            snooze = DateTime.now().add(const Duration(hours: 1));
          return;
        }
      }
    } catch (e) {
      debugPrint('Quality check unavailable: ${e.runtimeType}');
    } finally {
      checking = false;
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class _ReviewOption extends StatelessWidget {
  const _ReviewOption(
      {required this.label, required this.selected, required this.onSelected});
  final String label;
  final bool selected;
  final ValueChanged<bool> onSelected;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final ink = selected ? colors.onSecondaryContainer : colors.onSurface;
    final radius = BorderRadius.circular(10);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Semantics(
        selected: selected,
        button: true,
        child: Material(
          color: selected ? colors.secondaryContainer : colors.surface,
          shape: RoundedRectangleBorder(
              borderRadius: radius,
              side: BorderSide(
                  color:
                      selected ? colors.secondaryContainer : colors.outline)),
          child: InkWell(
            borderRadius: radius,
            onTap: () => onSelected(!selected),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (selected) ...[
                    Icon(Icons.check, size: 18, color: ink),
                    const SizedBox(width: 8)
                  ],
                  Flexible(
                      child: Text(label,
                          softWrap: true,
                          style: Theme.of(context)
                              .textTheme
                              .labelLarge
                              ?.copyWith(color: ink))),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class QualityForm extends StatefulWidget {
  const QualityForm(
      {super.key, required this.order, required this.config, this.api});
  final Map order, config;
  final BackendApiService? api;
  @override
  State<QualityForm> createState() => _FormState();
}

class _FormState extends State<QualityForm> {
  int score = 0;
  final tags = <String>{};
  final feedback = <String, dynamic>{};
  bool busy = false, late = false;
  String note = '';
  String? error;
  bool get pro => widget.order['kind'] == 'client_rating';
  Widget stars(int value, ValueChanged<int> change) => Row(children: [
        for (int i = 1; i <= 5; i++)
          Expanded(
              child: IconButton(
                  tooltip: '$i из 5',
                  padding: EdgeInsets.zero,
                  onPressed: busy ? null : () => setState(() => change(i)),
                  icon: Icon(i <= value ? Icons.star : Icons.star_border,
                      color: Colors.orange)))
      ]);
  Future<void> send(String kind) async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final body = {
        'orderId': widget.order['id'],
        'revision': widget.order['revision']
      };
      if (kind == 'rating') {
        await (widget.api ?? _api).postMap('/reviews', body: {
          ...body,
          'rating': score,
          'feedback': feedback,
          'comment': note,
          'positiveTraits': score >= 4 ? tags.toList() : [],
          'negativeTraits': [
            if (score < 4) ...tags,
            if (late) 'Клинер опоздала'
          ]
        });
      } else {
        await (widget.api ?? _api)
            .postMap('/quality', body: {...body, 'kind': kind, 'note': note});
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = e.toString();
        });
      }
    }
  }

  Widget action(String kind, String text, bool enabled) => FilledButton(
      onPressed: busy || !enabled ? null : () => send(kind),
      child: Text(text.tr()));
  @override
  Widget build(BuildContext context) {
    final p = widget.order, c = widget.config;
    final fixing = p['kind'] == 'issue',
        review = ['client_rating', 'absent', 'accepted'].contains(p['kind']);
    return PopScope(
        canPop: pro && !busy,
        child: AlertDialog(
            scrollable: true,
            title: Text(
                "${p['numeric_id'] == null ? '' : 'Заказ №${p['numeric_id']} • '}${pro ? 'Оцените клиента' : review ? 'Оцените уборку' : fixing ? 'Замечания клиента' : 'Приёмка уборки'}"),
            content: SizedBox(
                width: 420,
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (pro)
                        Text('Клиент увидит звёзды. Комментарий, характеристики и ответы увидят только сотрудники DOMLY.'.tr()),
                      if (review && !pro)
                        Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                                onPressed: () =>
                                    Navigator.pushNamed(context, '/assistant'),
                                child: Text('Помощь'.tr()))),
                      if (review) ...[
                        stars(score, (i) {
                          if (score != i) tags.clear();
                          score = i;
                        }),
                        if (score > 0) ...[
                          if (pro)
                            Text(const [
                              '',
                              'Неприемлемое поведение',
                              'Сложный клиент',
                              'Нейтральный клиент',
                              'Хороший клиент',
                              'Отличный клиент'
                            ][score]
                                .tr())
                          else
                            Text(const [
                              '',
                              'Очень плохо',
                              'Плохо',
                              'Удовлетворительно',
                              'Очень хорошо',
                              'Превосходно'
                            ][score]
                                .tr()),
                          Text(
                              'Что вы хотите отметить? Можно выбрать несколько пунктов или пропустить.'
                                  .tr()),
                          Wrap(spacing: 5, children: [
                            for (final t in (c[pro ? 'client$score' : '$score']
                                        as String? ??
                                    '')
                                .split('\n')
                                .map((e) => e.trim())
                                .where((e) => e.isNotEmpty)
                                .toSet())
                              _ReviewOption(
                                  label: t,
                                  selected: tags.contains(t),
                                  onSelected: (v) => setState(() {
                                        if (v) {
                                          tags.add(t);
                                          if (t == 'Пришла вовремя' ||
                                              t == 'Пунктуальная') {
                                            late = false;
                                          }
                                        } else {
                                          tags.remove(t);
                                        }
                                      }))
                          ]),
                          if (pro) ...[
                            for (final key in ['comfort', 'returnVisit']) ...[
                              Text(c[key].toString().tr()),
                              Wrap(spacing: 6, children: [
                                for (final opt in {
                                  'yes': 'Да',
                                  'no': 'Нет',
                                  if (key == 'comfort')
                                    'partial': 'Частично'
                                  else
                                    'conditional': 'При определённых условиях'
                                }.entries)
                                  _ReviewOption(
                                      label: opt.value.tr(),
                                      selected: feedback[key] == opt.key,
                                      onSelected: (v) => setState(() {
                                            if (v) {
                                              feedback[key] = opt.key;
                                            } else {
                                              feedback.remove(key);
                                            }
                                          }))
                              ])
                            ]
                          ] else ...[
                            CheckboxListTile(
                                value: late,
                                title: Text('Клинер опоздала'.tr()),
                                onChanged: (v) => setState(() {
                                      late = v == true;
                                      if (late)
                                        tags.removeAll(
                                            ['Пришла вовремя', 'Пунктуальная']);
                                    })),
                            ExpansionTile(
                                title: Text('Оценить по категориям'.tr()),
                                children: [
                                  for (final entry in const {
                                    'quality': 'Качество уборки',
                                    'skills': 'Профессионализм',
                                    'communication': 'Общение',
                                    'discipline': 'Дисциплина'
                                  }.entries) ...[
                                    Text(entry.value.tr()),
                                    stars(feedback[entry.key] ?? 0, (i) {
                                      if (feedback[entry.key] == i) {
                                        feedback.remove(entry.key);
                                      } else {
                                        feedback[entry.key] = i;
                                      }
                                    })
                                  ]
                                ]),
                            for (final key in ['repeat', 'recommend']) ...[
                              Text(c[key]),
                              Wrap(spacing: 6, children: [
                                for (final opt in (key == 'repeat'
                                        ? <dynamic, String>{
                                            'yes': 'Да',
                                            'no': 'Нет',
                                            'unsure': 'Не уверен(а)'
                                          }
                                        : <dynamic, String>{
                                            true: 'Да',
                                            false: 'Нет'
                                          })
                                    .entries)
                                  _ReviewOption(
                                      label: opt.value.tr(),
                                      selected: feedback[key] == opt.key,
                                      onSelected: (v) => setState(() {
                                            if (v) {
                                              feedback[key] = opt.key;
                                            } else {
                                              feedback.remove(key);
                                            }
                                          }))
                              ])
                            ]
                          ]
                        ]
                      ] else ...[
                        if (p['kind'] == 'fixed' || fixing)
                          Text(p['details']['note'] ?? ''),
                        if (!fixing) ...[
                          if (p['scope'] is Map) ...[
                            ExpansionTile(
                                title: Text('Что входит в уборку'.tr()),
                                children: [
                                  for (final t in p['scope']['tasks'])
                                    ListTile(title: Text(t.toString().tr()))
                                ]),
                            if ((p['scope']['extras'] as List).isNotEmpty)
                              ExpansionTile(
                                  title: Text('Дополнительные услуги'.tr()),
                                  children: [
                                    for (final a in p['scope']['extras'])
                                      ListTile(
                                          title: Text(
                                              "${a['title_ru']} × ${a['quantity']}"),
                                          subtitle:
                                              Text(a['description_ru'] ?? ''))
                                  ])
                          ],
                          Card(
                              color: const Color(0xfffff3df),
                              child: Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Text(c['warning'].toString().tr(),
                                      style: const TextStyle(
                                          color: Color(0xff694618))))),
                          action('accepted', 'Претензий не имею', true),
                          OutlinedButton(
                            onPressed: busy
                                ? null
                                : () => openSupportWhatsApp(context),
                            child: Text('Связаться с отделом качества'.tr(),
                                textAlign: TextAlign.center),
                          ),
                        ]
                      ],
                      if (review || fixing) ...[
                        TextField(
                            maxLines: 3,
                            maxLength: 2000,
                            onChanged: (v) => setState(() => note = v),
                            decoration: InputDecoration(
                                hintText:
                                    review ? 'Комментарий' : 'Что исправили?')),
                        if (pro && score > 0 && score <= 2)
                          Text('Комментарий обязателен при 1–2 звёздах'.tr()),
                        if (review)
                          action(
                              'rating',
                              'Отправить оценку',
                              score > 0 &&
                                  (!pro || score > 2 || note.trim().isNotEmpty))
                        else
                          action('fixed', 'Передать на проверку',
                              note.trim().isNotEmpty),
                      ],
                      if (pro)
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => Navigator.pop(context, false),
                            child: Text('Позже'.tr())),
                      if (fixing)
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => Navigator.pop(context, false),
                            child: Text('Исправить позже'.tr())),
                      if (error != null) ...[
                        Text(error!),
                        if (review || fixing)
                          TextButton(
                              onPressed: busy
                                  ? null
                                  : () => Navigator.pop(context, true),
                              child: Text('Обновить статус'.tr()))
                      ]
                    ]))));
  }
}

Future<void> openOrderRating(BuildContext context, String id,
    {bool pro = false}) async {
  try {
    final data = await _api.getMap('/quality', query: {'settings': '1'});
    if (!context.mounted) return;
    await showDialog<bool>(
        context: context,
        barrierDismissible: pro,
        builder: (_) => QualityForm(
            order: {'id': id, 'kind': pro ? 'client_rating' : 'accepted'},
            config: data['config']));
  } catch (_) {
    if (context.mounted)
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Не удалось загрузить форму оценки.'.tr())));
  }
}
