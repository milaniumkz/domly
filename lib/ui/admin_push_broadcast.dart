import 'admin_schedule.dart';
import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';
import '../utils/admin_date_time.dart';
import '../utils/user_error_message.dart';

typedef PushDraftAction = Future<Map<String, dynamic>> Function(
    Map<String, dynamic>);
typedef PushHistoryLoader = Future<List<Map<String, dynamic>>> Function(
    int, int);

class AdminPushBroadcast extends StatefulWidget {
  const AdminPushBroadcast(
      {super.key, this.preview, this.submit, this.loadHistory});
  final PushDraftAction? preview, submit;
  final PushHistoryLoader? loadHistory;
  @override
  State<AdminPushBroadcast> createState() => _AdminPushBroadcastState();
}

class _AdminPushBroadcastState extends State<AdminPushBroadcast> {
  static const labels = {
    'customer': 'Клиенты',
    'cleaner': 'Уборщицы',
    'all': 'Все пользователи'
  };
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController(), _body = TextEditingController();
  final _api = BackendApiService.instance;
  DateTime? _when;
  String? _audience, _error, _historyError;
  late String _requestKey;
  bool _isPromotion = false;
  bool _checking = false,
      _reviewing = false,
      _sending = false,
      _loadingHistory = false,
      _more = false;
  Map<String, dynamic>? _pending, _result;
  List<Map<String, dynamic>> _history = [];
  Timer? _timer;
  bool get _locked =>
      _checking ||
      _reviewing ||
      _sending ||
      _pending != null ||
      _result != null;
  @override
  void initState() {
    super.initState();
    _requestKey = _newKey();
    _loadHistory();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!_loadingHistory && _history.length <= 20) _loadHistory();
    });
  }

  // Web bitwise shifts are 32-bit: `1 << 32` becomes zero in JavaScript.
  // Keep the intended 2^32 bound as an exactly representable integer literal.
  String _newKey() =>
      'push-${DateTime.now().microsecondsSinceEpoch}-${Random.secure().nextInt(0x100000000)}';
  @override
  void dispose() {
    _timer?.cancel();
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _loadHistory({bool more = false}) async {
    if (_loadingHistory) return;
    setState(() {
      _loadingHistory = true;
      _historyError = null;
    });
    try {
      final offset = more ? _history.length : 0;
      final rows = await (widget.loadHistory?.call(offset, 20) ??
          _api.getList('/admin/push-campaigns',
              query: {'limit': '20', 'offset': '$offset', 'scope': 'all'}));
      if (!mounted) return;
      setState(() {
        _history = {
          ...{
            for (final row in more ? _history : <Map<String, dynamic>>[])
              '${row['id']}': row
          },
          for (final row in rows) '${row['id']}': row
        }.values.toList();
        _more = rows.length == 20;
      });
    } catch (e) {
      if (mounted) setState(() => _historyError = UserErrorMessage.message(e));
    } finally {
      if (mounted) setState(() => _loadingHistory = false);
    }
  }

  Future<void> _prepare() async {
    if (_locked || !(_form.currentState?.validate() ?? false)) return;
    if(_when!=null&&!_when!.isAfter(DateTime.now())){
      setState(()=>_error='Выберите время в будущем.');
      return;
    }
    FocusScope.of(context).unfocus();
    final draft = <String, dynamic>{
      if(_when!=null)'scheduledAt':_when!.toIso8601String(),
      'audience': _audience,
      'title': _title.text.trim(),
      'body': _body.text.trim(),
      'isPromotion': _isPromotion
    };
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      final preview = await (widget.preview?.call(draft) ??
          _api.postMap('/admin/push-campaigns/preview', body: draft));
      if (!mounted) return;
      final recipients = int.tryParse('${preview['recipients']}') ?? 0;
      if (recipients == 0) {
        setState(() => _error = 'В выбранной группе нет пользователей.');
        return;
      }
      setState(() {
        _checking = false;
        _reviewing = true;
      });
      var dialogClosed = false;
      final accepted = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                  title: const Text('Проверить рассылку'),
                  content: SizedBox(
                      width: 480,
                      child: SingleChildScrollView(
                          child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                            Text(
                                'Получатели: ${labels[_audience]} · $recipients',
                                style: const TextStyle(
                                    fontWeight: FontWeight.w700)),
                            if(_when!=null)Text('Отправка: ${astanaStamp(_when)} · Астана'),
                            if (_audience == 'all')
                              const Text('Клиенты, уборщицы и администраторы.'),
                            if (_isPromotion) const Text('Акция · специальный звук'),
                            const SizedBox(height: 20),
                            Text(draft['title'] as String,
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold, fontSize: 18)),
                            const SizedBox(height: 12),
                            Text(draft['body'] as String),
                          ]))),
                  actions: [
                    TextButton(
                        onPressed: () {
                          if (dialogClosed) return;
                          dialogClosed = true;
                          Navigator.pop(context, false);
                        },
                        child: const Text('Назад')),
                    FilledButton(
                        key: const ValueKey('confirm-broadcast'),
                        onPressed: () {
                          if (dialogClosed) return;
                          dialogClosed = true;
                          Navigator.pop(context, true);
                        },
                        child: Text(_when==null?'Отправить':'Запланировать'))
                  ]));
      if (accepted == true && mounted)
        await _send({
          ...draft,
          'expectedRecipients': recipients,
          'requestKey': _requestKey
        });
    } catch (e) {
      if (mounted) setState(() => _error = UserErrorMessage.message(e));
    } finally {
      if (mounted)
        setState(() {
          _checking = false;
          _reviewing = false;
        });
    }
  }

  Future<void> _send(Map<String, dynamic> payload) async {
    if (_sending) return;
    setState(() {
      _sending = true;
      _pending = payload;
      _error = null;
    });
    try {
      final result = await (widget.submit?.call(payload) ??
          _api.postMap('/admin/push-campaigns', body: payload));
      if (!mounted) return;
      setState(() {
        _result = result;
        _pending = null;
      });
      await _loadHistory();
    } catch (e) {
      if (mounted)
        setState(() {
          _error = UserErrorMessage.message(e);
          // A definite client error did not create a new campaign. Keep the request key.
          if (e is BackendApiException &&
              e.statusCode >= 400 &&
              e.statusCode < 500 &&
              e.statusCode != 408 &&
              e.statusCode != 429) _pending = null;
        });
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  bool get _canRepeat => !_locked || (_result != null && !_sending);

  Future<void> _repeatPromotion(Map<String, dynamic> row) async {
    if (!_canRepeat) return;
    if (_result == null &&
        (_title.text.isNotEmpty || _body.text.isNotEmpty ||
            _when!=null || _audience != null || _isPromotion)) {
      final replace = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: const Text('Заменить текущий черновик?'),
          content: const Text('Текст и получатели будут взяты из выбранной рассылки.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dialog, false),
                child: const Text('Назад')),
            FilledButton(onPressed: () => Navigator.pop(dialog, true),
                child: const Text('Заменить')),
          ],
        ),
      );
      if (!mounted || replace != true || !_canRepeat) return;
    }
    FocusScope.of(context).unfocus();
    _newDraft();
    setState(() {
      _title.text = row['title'] as String;
      _body.text = row['body'] as String;
      _audience = row['audience'] as String;
      _isPromotion = row['is_promotion']==true;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _form.currentContext != null) {
        Scrollable.ensureVisible(_form.currentContext!,
            duration: const Duration(milliseconds: 250));
      }
    });
  }

  void _newDraft() => setState(() {
        _isPromotion = false;
        _when=null;
        _title.clear();
        _body.clear();
        _audience = null;
        _result = null;
        _pending = null;
        _error = null;
        _requestKey = _newKey();
        _form.currentState?.reset();
      });
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Align(
          alignment: Alignment.topLeft,
          child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 900),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Card(
                        child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Form(
                                key: _form,
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.stretch,
                                    children: [
                                      Text('Новая рассылка',
                                          style: Theme.of(context)
                                              .textTheme
                                              .titleLarge),
                                      const SizedBox(height: 8),
                                      const Text(
                                          'Заголовок будет показан сверху, текст — отдельным блоком ниже. Уведомление также сохранится в приложении.'),
                                      const SizedBox(height: 18),
                                      DropdownButtonFormField<String>(
                                          key:
                                              ValueKey('audience-$_requestKey'),
                                          initialValue: _audience,
                                          isExpanded: true,
                                          decoration: const InputDecoration(
                                              labelText: 'Получатели *',
                                              border: OutlineInputBorder()),
                                          hint: const Text('Выберите группу'),
                                          items: [
                                            for (final entry in labels.entries)
                                              DropdownMenuItem(
                                                  value: entry.key,
                                                  child: Text(entry.value))
                                          ],
                                          onChanged: _locked
                                              ? null
                                              : (v) =>
                                                  setState(() => _audience = v),
                                          validator: (v) => v == null
                                              ? 'Выберите получателей'
                                              : null),
                                      const SizedBox(height: 16),
                                      TextFormField(
                                          key:
                                              const ValueKey('broadcast-title'),
                                          controller: _title,
                                          enabled: !_locked,
                                          maxLength: 120,
                                          decoration: const InputDecoration(
                                              labelText: 'Заголовок *',
                                              border: OutlineInputBorder()),
                                          validator: (v) =>
                                              (v ?? '').trim().isEmpty
                                                  ? 'Введите заголовок'
                                                  : null),
                                      const SizedBox(height: 8),
                                      TextFormField(
                                          key: const ValueKey('broadcast-body'),
                                          controller: _body,
                                          enabled: !_locked,
                                          maxLength: 1500,
                                          minLines: 4,
                                          maxLines: 8,
                                          decoration: const InputDecoration(
                                              labelText: 'Текст уведомления *',
                                              border: OutlineInputBorder()),
                                          validator: (v) =>
                                              (v ?? '').trim().isEmpty
                                                  ? 'Введите текст'
                                                  : null),
                                      AdminSchedule('Отправка по Астане',_when,_locked?null:(date)=>setState(()=>_when=date),futureOnly:true),
                                      if(_when==null)const Text('Без даты отправим сразу после подтверждения.'),
                                      CheckboxListTile(
                                        key: const ValueKey('broadcast-promotion'),
                                        value: _isPromotion,
                                        contentPadding: EdgeInsets.zero,
                                        title: const Text('Акция'),
                                        subtitle: const Text('Звук «В DomLY новая акция!»'),
                                        onChanged: _locked ? null : (value) =>
                                            setState(() => _isPromotion = value ?? false),
                                      ),
                                      if (_error != null)
                                        Padding(
                                            padding: const EdgeInsets.symmetric(
                                                vertical: 8),
                                            child: Text(_error!,
                                                style: TextStyle(
                                                    color: Theme.of(context)
                                                        .colorScheme
                                                        .error))),
                                      if (_pending != null && !_sending) ...[
                                        const Text(
                                            'Результат отправки ещё не получен. Повторный запрос проверит эту же рассылку и не создаст дубликаты.'),
                                        const SizedBox(height: 8),
                                        FilledButton(
                                            onPressed: () => _send(_pending!),
                                            child:
                                                const Text('Повторить запрос')),
                                      ] else if (_result != null) ...[
                                        Text(
                                            _result!['scheduled_at']!=null&&_result!['released_at']==null?'В очереди до ${astanaStamp(_result!['scheduled_at'])} · Астана':
                                            'Рассылка сохранена. Получателей: ${_result!['recipient_count']}. Пуши отправляются в фоне.',
                                            style: const TextStyle(
                                                color: Color(0xFF16745C),
                                                fontWeight: FontWeight.w600)),
                                        const SizedBox(height: 8),
                                        OutlinedButton(
                                            key:
                                                const ValueKey('new-broadcast'),
                                            onPressed: _sending || _checking
                                                ? null
                                                : _newDraft,
                                            child:
                                                const Text('Новая рассылка')),
                                      ] else
                                        FilledButton.icon(
                                            key: const ValueKey(
                                                'prepare-broadcast'),
                                            onPressed:
                                                _locked ? null : _prepare,
                                            icon: _checking || _sending
                                                ? const SizedBox(
                                                    width: 18,
                                                    height: 18,
                                                    child:
                                                        CircularProgressIndicator(
                                                            strokeWidth: 2))
                                                : const Icon(
                                                    Icons.campaign_outlined),
                                            label: Text(_sending
                                                ? 'Отправляем…'
                                                : _checking
                                                    ? 'Проверяем…'
                                                    : 'Проверить и отправить')),
                                    ])))),
                    const SizedBox(height: 20),
                    _historySection(context),
                  ]))));

  Widget _pushCount(Map<String, dynamic> row, String label, String key) {
    final count = row[key];
    final unknown = (row['push_unconfirmed'] ?? 0) != 0 &&
        (row['push_sent'] ?? 0) == 0 && (row['push_failed'] ?? 0) == 0;
    return Text('$label: ${unknown ? '—' : count ?? '—'}');
  }

  Widget _historySection(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 12,
        children: [
          Text(
            'История уведомлений',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          TextButton.icon(
            onPressed: _loadingHistory ? null : () => _loadHistory(),
            icon: const Icon(Icons.refresh),
            label: const Text('Обновить'),
          ),
        ],
      ),
      const Text(
        '«Отправлено» — число получателей, для которых сервер сделал запрос к FCM. «Доставлено до FCM» — сервис принял пуш, получение на телефоне не подтверждается. В «Не доставлено» входят отклонённые пуши и получатели без устройства для пушей.',
      ),
      if (_historyError != null)
        Padding(
          padding: const EdgeInsets.all(8),
          child: Text(
            _historyError!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
        ),
      if (_history.isEmpty)
        Padding(
          padding: const EdgeInsets.all(20),
          child: Text(
            _loadingHistory
                ? 'Загрузка…'
                : 'Отправленных уведомлений пока нет.',
          ),
        ),
      for (final row in _history)
        Card(
          child: ExpansionTile(
            title: Text(row['is_promotion'] == true ? '${row['title']} · Акция' : '${row['title']}'),
            subtitle: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${labels[row['audience']] ?? (row['audience'] == 'personal' ? 'Личное уведомление' : 'Системное уведомление')} · ${formatAdminDateTime(row['created_at'])}',
                ),
                if(row['scheduled_at']!=null)Text(row['released_at']==null?'В очереди · ${astanaStamp(row['scheduled_at'])} · Астана · ${row['recipient_count']} получателей':'Запущено · ${astanaStamp(row['released_at'])} · Астана'),
                const SizedBox(height: 6),
                if(row['scheduled_at']==null||row['released_at']!=null)Wrap(
                  spacing: 12,
                  runSpacing: 4,
                  children: [
                    Text('Прочитано: ${row['read_count'] ?? '—'}'),
                    _pushCount(row, 'Отправлено', 'push_sent'),
                    _pushCount(row, 'Доставлено до FCM', 'push_accepted'),
                    _pushCount(row, 'Не доставлено', 'push_failed'),
                    Text('Непрочитано: ${row['unread_count'] ?? '—'}'),
                  ],
                ),
                if ((row['scheduled_at']==null||row['released_at']!=null) && row['is_campaign'] != false &&
                    labels.containsKey(row['audience']) &&
                    row['title'] is String && row['body'] is String)
                  TextButton.icon(
                    icon: const Icon(Icons.replay),
                    label: Text(row['is_promotion']==true?'Повторить акцию':'Повторить рассылку'),
                    onPressed: _canRepeat ? () => _repeatPromotion(row) : null,
                  ),
              ],
            ),
            childrenPadding: const EdgeInsets.all(16),
            expandedCrossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('${row['body']}'),
              const SizedBox(height: 12),
              if (row['is_campaign'] != false)
                Text(
                  'Отправил: ${row['created_by_name'] ?? 'Администратор'}',
                ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 12,
                runSpacing: 6,
                children: [
                  if (row['recipient_count'] != null)
                    Text('Получателей: ${row['recipient_count']}'),
                  if ((int.tryParse('${row['push_unconfirmed']}') ?? 0) >
                      0)
                    Text(
                      'Без подтверждения FCM: ${row['push_unconfirmed']}',
                    ),
                  if ((int.tryParse('${row['pending']}') ?? 0) > 0)
                    Text('В очереди: ${row['pending']}'),
                  if ((int.tryParse('${row['retrying']}') ?? 0) > 0)
                    Text('Повторная отправка: ${row['retrying']}'),
                ],
              ),
            ],
          ),
        ),
      if (_more)
        TextButton(
          onPressed: _loadingHistory
              ? null
              : () => _loadHistory(more: true),
          child: const Text('Показать ещё'),
        ),
    ],
  );
}
