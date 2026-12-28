import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';

class AdminQuality extends StatefulWidget {
  const AdminQuality({super.key});
  @override
  State<AdminQuality> createState() => _AdminQualityState();
}

class _AdminQualityState extends State<AdminQuality> {
  final api = BackendApiService.instance;
  String number = '';
  bool busy = false;
  Map config = {};
  List rows = [];
  String message = '';
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load({bool save = false}) async {
    if (busy) return;
    setState(() {
      busy = true;
      message = '';
    });
    try {
      if (save) {
        await api.postMap('/admin/settings',
            body: {'key': 'qualityRules', 'value': config});
      }
      final response = await api.getMap('/quality', query: {'number': number});
      if (!mounted) return;
      if (config.isEmpty || save) config = Map.of(response['config']);
      rows = response['rows'];
      if (save) message = 'Изменения сохранены';
    } catch (e) {
      message = e.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  static final labels = {
    'booking': 'Условия при записи',
    'change': 'Ознакомление с изменениями',
    'cleaner_start': 'Клинер ознакомился',
    'customer_start': 'Клиент ознакомился перед началом',
    'completed': 'Уборка завершена',
    'accepted': 'Принято без замечаний',
    'absent': 'Личная проверка невозможна',
    'issue': 'Замечания',
    'fixed': 'Исправлено, ожидает проверки',
    'rating': 'Оценка уборки',
    'inspection':'Передано клиенту на проверку',
    'part_ready':'Участник команды готов к приёмке',
    'client_rating':'Оценка клиента • внутренняя',
    'comfort':'Комфорт работы',
    'returnVisit':'Возвращение к клиенту',
    'partial':'Частично',
    'conditional':'При определённых условиях',
    for(int i=1;i<=5;i++) 'client$i':'Оценка клиента • $i ★',
    'task': 'Чек-лист',
    'photos': 'Фотоотчёт',
    'status': 'Статус заказа',
    'standardScope': 'Стандартная влажная уборка • заголовки заканчиваются двоеточием',
    'scope': 'Базовые работы при отсутствии шаблона',
    'warning': 'Важно при приёмке',
    'repeat': 'Повторный визит',
    'recommend': 'Рекомендация',
    'exclusions': 'Ограничения',
    'skills': 'Профессионализм',
    'communication': 'Общение',
    'quality': 'Качество',
    'discipline': 'Дисциплина',
    'yes': 'Да',
    'no': 'Нет',
    'unsure': 'Не уверен(а)',
    'true': 'Да',
    'false': 'Нет'
  };
  Widget event(Map row) {
    final d = row['details'] as Map, s = d['scope'];
    final photo = d['photo']?.toString() ?? '';
    return ExpansionTile(
        title: Text(
            "№${row['numeric_id'] ?? '—'} · ${labels[row['kind']] ?? row['kind']} ${d['rating'] ?? ''}"),
        subtitle: Text(DateTime.parse(row['created_at'])
            .toLocal()
            .toString()
            .split('.')
            .first),
        children: [
          SelectableText([
            if (row['actor_id'] != null) "Участник · ${row['actor_id']}",
            if (d['date'] != null) "${d['date']} ${d['time']}",
            if (s != null) ...[
              ...s['tasks'],
              for (final x in s['extras'])
                "${x['title_ru']} × ${x['quantity']} ${x['description_ru'] ?? ''}",
              s['exclusions'],
              s['warning']
            ],

            if (d['note'] != null) d['note'],
            ...?d['positive'],
            ...?d['negative'],
            if (d['feedback'] != null)
              for (final e in (d['feedback'] as Map).entries)
                "${labels[e.key]} · ${labels[e.value.toString()] ?? e.value}",
            if (d['comment'] != null) d['comment'],
            ...?d['photos'],
            if (photo.isNotEmpty) photo
          ].join('\n'))
        ]);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Приёмка и оценки')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (busy) const LinearProgressIndicator(),
        if (message.isNotEmpty) Text(message),
        ExpansionTile(title: const Text('Условия и вопросы'), children: [
          const Text(
              'Каждый пункт с новой строки. Работы по пакетам меняются в шаблонах чек-листов, описания допуслуг — в каталоге.'),
          for (final k in config.keys)
            Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: TextFormField(
                    key: ValueKey(k),
                    initialValue: config[k],
                    minLines: 1,
                    maxLines: 12,
                    enabled: !busy,
                    decoration: InputDecoration(
                        labelText: labels[k] ?? 'Характеристики • $k ★',
                        border: const OutlineInputBorder()),
                    onChanged: (s) => config[k] = s)),
          FilledButton(
              onPressed: busy ? null : () => load(save: true),
              child: const Text('Сохранить'))
        ]),
        TextField(
            keyboardType: TextInputType.number,
            onChanged: (s) => number = s.trim(),
            onSubmitted: (_) => load(),
            decoration: InputDecoration(
                labelText: 'Номер заказа',
                suffixIcon: IconButton(
                    onPressed: busy ? null : () => load(),
                    icon: const Icon(Icons.search)))),
        if (rows.isEmpty && !busy) const Text('Нет записей'),
        for (final row in rows) event(row)
      ]));
}
