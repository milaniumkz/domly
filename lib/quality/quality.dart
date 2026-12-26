import 'dart:async';
import 'package:flutter/material.dart';
import '../app/debug_session.dart';
import '../services/backend_api_service.dart';
import '../services/photo_upload_service.dart';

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
    String? photo, error;
    String note = '';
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
                        'photo': photo,
                        'note': note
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

                  return PopScope(
                      canPop: false,
                      child: AlertDialog(
                          scrollable: true,
                          title: const Text('Что входит в уборку'),
                          content: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              if (date != null) Text('$date · $time'),
                              for (final task in scope['tasks'])
                                Padding(
                                    padding: const EdgeInsets.only(bottom: 8),
                                    child: Text('• $task')),
                              if ((scope['extras'] as List).isNotEmpty)
                                const Text('Дополнительные услуги',
                                    style:
                                        TextStyle(fontWeight: FontWeight.bold)),
                              for (final item in scope['extras'])
                                ListTile(
                                    contentPadding: EdgeInsets.zero,
                                    title: Text(
                                        "${item['title_ru']} × ${item['quantity']}"),
                                    subtitle:
                                        Text(item['description_ru'] ?? '')),
                              Text(scope['exclusions']),
                              Card(
                                  color: const Color(0xffFFF0D6),
                                  child: Padding(
                                      padding: const EdgeInsets.all(14),
                                      child: Text("Важно! ${scope['warning']}",
                                          style: const TextStyle(
                                              color: Color(0xff633400),
                                              fontWeight: FontWeight.bold)))),
                              if (cleaner) ...[
                                const Text(
                                    'Состояние квартиры до уборки • необязательно'),
                                TextField(
                                    maxLength: 2000,
                                    onChanged: (v) => note = v,
                                    decoration: const InputDecoration(
                                        hintText: 'Что заметили?')),
                                TextButton(
                                    onPressed: busy
                                        ? null
                                        : () async {
                                            if (photo != null) {
                                              update(() => photo = null);
                                              return;
                                            }
                                            update(() => busy = true);
                                            try {
                                              final url = await PhotoUploadService()
                                                  .pickAndUpload(
                                                      folder:
                                                          'photo_reports/$orderId',
                                                      filePrefix: 'before');
                                              if (context.mounted) {
                                                update(() => photo = url);
                                              }
                                            } catch (_) {
                                              if (context.mounted) {
                                                update(() => error =
                                                    'Фото не загружено. Можно продолжить без фото.');
                                              }
                                            } finally {
                                              if (context.mounted) {
                                                update(() => busy = false);
                                              }
                                            }
                                          },
                                    child: Text(photo == null
                                        ? 'Добавить фото с разрешения клиента'
                                        : 'Убрать фото'))
                              ],
                              CheckboxListTile(
                                  contentPadding: EdgeInsets.zero,
                                  value: checked,
                                  title: const Text(
                                      'С перечнем работ и порядком приёмки ознакомлен(а)'),
                                  onChanged: busy
                                      ? null
                                      : (v) =>
                                          update(() => checked = v == true)),
                              if (error != null) Text(error!)
                            ],
                          ),
                          actions: [
                            TextButton(
                                onPressed: busy
                                    ? null
                                    : () => Navigator.pop(context, false),
                                child: const Text('Вернуться')),
                            FilledButton(
                                onPressed: checked && !busy ? submit : null,
                                child: Text(cleaner && photo == null
                                    ? 'Продолжить без фото'
                                    : 'Продолжить'))
                          ]));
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
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => check());
    timer = Timer.periodic(const Duration(seconds: 45), (_) => check());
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
        final result = await _api.getMap('/quality');
        if (!mounted ||
            ModalRoute.of(context)?.isCurrent != true ||
            result['pending'] == null) {
          return;
        }
        final p = result['pending'] as Map;
        final done = await showDialog<bool>(
            context: context,
            barrierDismissible: false,
            builder: (_) => QualityForm(order: p, config: result['config']));
        if (done != true) return;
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

class QualityForm extends StatefulWidget {
  const QualityForm({super.key, required this.order, required this.config});
  final Map order, config;
  @override
  State<QualityForm> createState() => _FormState();
}

class _FormState extends State<QualityForm> {
  int score = 0;
  final tags = <String>{};
  final feedback = <String, dynamic>{};
  bool busy = false, issue = false, late = false;
  String note = '';
  String? photo, error;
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
        await _api.postMap('/reviews', body: {
          ...body,
          'rating': score,
          'feedback': feedback,
          'comment': note,
          'photoUrl': photo,
          'positiveTraits': score >= 4 ? tags.toList() : [],
          'negativeTraits': [
            if (score < 4) ...tags,
            if (late) 'Клинер опоздала'
          ]
        });
      } else {
        await _api.postMap('/quality',
            body: {...body, 'kind': kind, 'note': note, 'photo': photo});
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
      onPressed: busy || !enabled ? null : () => send(kind), child: Text(text));
  @override
  Widget build(BuildContext context) {
    final p = widget.order, c = widget.config;
    final fixing = p['kind'] == 'issue',
        review = ['absent', 'accepted'].contains(p['kind']);
    return PopScope(
        canPop: false,
        child: AlertDialog(
            scrollable: true,
            title: Text(
                "Заказ №${p['numeric_id']} • ${review ? 'Оцените уборку' : fixing ? 'Замечания клиента' : 'Приёмка уборки'}"),
            content: SizedBox(
                width: 420,
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (!fixing)
                        Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                                onPressed: () =>
                                    Navigator.pushNamed(context, '/assistant'),
                                child: const Text('Помощь'))),
                      if (review) ...[
                        stars(score, (i) {
                          if (score != i) tags.clear();
                          score = i;
                        }),
                        if (score > 0) ...[
                          Text(const [
                            '',
                            'Очень плохо',
                            'Плохо',
                            'Удовлетворительно',
                            'Очень хорошо',
                            'Превосходно'
                          ][score]),
                          const Text(
                              'Что вы хотите отметить? Можно выбрать несколько пунктов или пропустить.'),
                          Wrap(spacing: 5, children: [
                            for (final t in (c['$score'] as String)
                                .split('\n')
                                .map((e) => e.trim())
                                .where((e) => e.isNotEmpty)
                                .toSet())
                              FilterChip(
                                  label: Text(t, softWrap: true),
                                  selected: tags.contains(t),
                                  onSelected: (v) => setState(() {
                                        if (v) {
                                          tags.add(t);
                                          if (t == 'Пришла вовремя') {
                                            late = false;
                                          }
                                        } else {
                                          tags.remove(t);
                                        }
                                      }))
                          ]),
                          CheckboxListTile(
                              value: late,
                              title: const Text('Клинер опоздала'),
                              onChanged: (v) => setState(() {
                                    late = v == true;
                                    if (late) tags.remove('Пришла вовремя');
                                  })),
                          ExpansionTile(
                              title: const Text('Оценить по категориям'),
                              children: [
                                for (final entry in const {
                                  'quality': 'Качество уборки',
                                  'skills': 'Профессионализм',
                                  'communication': 'Общение',
                                  'discipline': 'Дисциплина'
                                }.entries) ...[
                                  Text(entry.value),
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
                                ChoiceChip(
                                    label: Text(opt.value),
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
                      ] else ...[
                        if (p['kind'] == 'fixed' || fixing)
                          Text(p['details']['note'] ?? ''),
                        if (!fixing && !issue) ...[
                          Text(c['warning']),
                          action('accepted', 'Принимаю без замечаний', true),
                          OutlinedButton(
                              onPressed: busy
                                  ? null
                                  : () => setState(() => issue = true),
                              child: const Text('Есть замечания')),
                          action('absent', 'Не могу проверить лично', true)
                        ]
                      ],
                      if (review || issue || fixing) ...[
                        TextField(
                            maxLines: 3,
                            maxLength: 2000,
                            onChanged: (v) => setState(() => note = v),
                            decoration: InputDecoration(
                                hintText: review
                                    ? 'Комментарий'
                                    : fixing
                                        ? 'Что исправили?'
                                        : 'Где и что нужно исправить?')),
                        TextButton(
                            onPressed: busy
                                ? null
                                : () async {
                                    if (photo != null) {
                                      setState(() => photo = null);
                                      return;
                                    }
                                    setState(() => busy = true);
                                    try {
                                      final url = await PhotoUploadService()
                                          .pickAndUpload(
                                              folder: "reviews/${p['id']}",
                                              filePrefix: 'quality');
                                      if (mounted) setState(() => photo = url);
                                    } catch (_) {
                                      if (mounted) {
                                        setState(() => error =
                                            'Не удалось прикрепить фото');
                                      }
                                    } finally {
                                      if (mounted) setState(() => busy = false);
                                    }
                                  },
                            child: Text(photo == null
                                ? 'Прикрепить фото'
                                : 'Удалить фото')),
                        if (review)
                          action('rating', 'Отправить оценку', score > 0)
                        else
                          action(
                              fixing ? 'fixed' : 'issue',
                              fixing
                                  ? 'Передать на проверку'
                                  : 'Сообщить о недочётах',
                              note.trim().isNotEmpty),
                        if (issue)
                          TextButton(
                              onPressed: busy
                                  ? null
                                  : () => setState(() {
                                        issue = false;
                                        note = '';
                                        photo = null;
                                      }),
                              child: const Text('Назад'))
                      ],
                      if (fixing)
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => Navigator.pop(context, false),
                            child: const Text('Исправить позже')),
                      if (error != null) ...[
                        Text(error!),
                        TextButton(
                            onPressed: busy
                                ? null
                                : () => Navigator.pop(context, true),
                            child: const Text('Обновить статус'))
                      ]
                    ]))));
  }
}
