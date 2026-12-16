import '../utils/admin_date_time.dart';
import '../localization/translation_controller.dart';
import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';
import '../utils/admin_calendar_data.dart';
import '../utils/user_error_message.dart';

class AdminDispatchDialog extends StatefulWidget {
  const AdminDispatchDialog({
    super.key,
    required this.day,
    required this.cleaner,
    required this.cleaners,
    this.visit,
    this.initialShift,
  });
  final String day, cleaner;
  final List<Map<String, dynamic>> cleaners;
  final AdminCalendarVisit? visit;
  final Map<String, dynamic>? initialShift;
  @override
  State<AdminDispatchDialog> createState() => _AdminDispatchDialogState();
}

class _AdminDispatchDialogState extends State<AdminDispatchDialog> {
  late String _date, _time, _end, _cleaner;
  bool _working = true, _saving = false, _override = false;
  String? _error, _revision;
  List<String>? _warnings;
  final _reason = TextEditingController();
  bool get shift => widget.visit == null;
  @override
  void initState() {
    super.initState();
    _date = widget.day;
    _cleaner = widget.cleaner;
    _time = shift
        ? '${widget.initialShift?['start_time'] ?? '10:00'}'
        : '${widget.visit!.order['start_time']}'.substring(0, 5);
    _end = '${widget.initialShift?['end_time'] ?? '18:00'}';
    if (shift) _working = widget.initialShift != null;
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  void _invalidate() {
    _warnings = null;
    _override = false;
    _error = null;
  }

  Future<void> _save() async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = <String, dynamic>{
      'date': _date,
      'time': _time,
      'startTime': _time,
      'endTime': _end,
      'working': _working,
      'fromCleanerId': widget.visit?.cleanerId ?? widget.cleaner,
      'toCleanerId': _cleaner,
      'expectedUpdatedAt':
          shift ? null : (_revision ?? widget.visit?.order['updated_at']),
      'expectedRevision': _revision,
      'preview': _warnings == null,
      'override': _override,
      'reason': _reason.text.trim(),
    };
    try {
      final response = await BackendApiService.instance.postMap(
        shift
            ? '/admin/calendar/cleaners/$_cleaner/shift'
            : '/admin/calendar/orders/${widget.visit!.id}/dispatch',
        body: body,
      );
      if (!mounted) return;
      if (body['preview'] == true) {
        _revision = '${response['revision'] ?? ''}';
        setState(
          () => _warnings =
              (response['warnings'] as List? ?? []).map((v) => '$v').toList(),
        );
      } else {
        BackendApiService.instance.dataRevision.value++;
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) setState(() => _error = UserErrorMessage.message(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _clock(String label, String value, ValueChanged<String> change) =>
      DropdownButtonFormField<String>(
        key: ValueKey('$label-$value'),
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
        ),
        items: [
          for (var i = 0; i < 48; i++)
            DropdownMenuItem(
              value: calendarClockLabel(i * 30),
              child: Text(calendarClockLabel(i * 30)),
            ),
          if (!RegExp(r':(00|30)$').hasMatch(value))
            DropdownMenuItem(value: value, child: Text(value)),
        ],
        onChanged: _saving
            ? null
            : (v) => setState(() {
                  change(v!);
                  _invalidate();
                }),
      );
  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return AlertDialog(
      title: Text(
        shift
            ? 'Изменить смену'
            : 'Перенести заказ №${widget.visit!.order['numeric_id'] ?? ''}',
      ),
      content: SizedBox(
        width: 480,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!shift)
                const Text(
                  'Для команды дата и время изменятся у всех участников. Выбранного исполнителя можно заменить.',
                ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _cleaner,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'Уборщица',
                  border: OutlineInputBorder(),
                ),
                items: [
                  for (final c in widget.cleaners)
                    DropdownMenuItem(
                      value: '${c['id']}',
                      child: Text(
                        '${c['full_name'] ?? 'Уборщица'}',
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: shift || _saving
                    ? null
                    : (v) => setState(() {
                          _cleaner = v!;
                          _invalidate();
                        }),
              ),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                icon: const Icon(Icons.calendar_month),
                label: Text(formatAdminDateInput(DateTime.parse(_date))),
                onPressed: _saving
                    ? null
                    : () async {
                        final now = DateTime.now().toUtc().add(
                              const Duration(hours: 5),
                            );
                        final first = DateTime(now.year, now.month, now.day);
                        final parsed = DateTime.parse(_date);
                        final d = await showDatePicker(
                          context: context,
                          initialDate: parsed.isBefore(first) ? first : parsed,
                          firstDate: first,
                          lastDate: DateTime(now.year + 2),
                        );
                        if (d != null && mounted)
                          setState(() {
                            _date = adminCalendarDay(d);
                            _invalidate();
                          });
                      },
              ),
              if (shift)
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Рабочий день'.tr()),
                  value: _working,
                  onChanged: _saving
                      ? null
                      : (v) => setState(() {
                            _working = v;
                            _invalidate();
                          }),
                ),
              if (!shift || _working) ...[
                const SizedBox(height: 12),
                _clock('Начало', _time, (v) => _time = v),
                if (shift) ...[
                  const SizedBox(height: 12),
                  _clock('Конец', _end, (v) => _end = v),
                ],
              ],
              if (_warnings != null) ...[
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: _warnings!.isEmpty
                        ? const Color(0xFFEDF8F2)
                        : const Color(0xFFFFF4D7),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    _warnings!.isEmpty
                        ? 'Проверка пройдена. Можно сохранить.'
                        : _warnings!.join('\n'),
                  ),
                ),
                if (_warnings!.isNotEmpty) ...[
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('Подтверждаю исключение'.tr()),
                    value: _override,
                    onChanged: _saving
                        ? null
                        : (v) => setState(() => _override = v ?? false),
                  ),
                  TextField(
                    controller: _reason,
                    maxLength: 2000,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      labelText: 'Обязательная причина',
                      border: OutlineInputBorder(),
                    ),
                    onChanged: (_) => setState(() {}),
                  ),
                ],
              ],
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Text(
                    _error!,
                    style:
                        TextStyle(color: Theme.of(context).colorScheme.error),
                  ),
                ),
              const SizedBox(height: 12),
              const Text(
                'После сохранения участники получат уведомления. Все изменения фиксируются в журнале.',
                style: TextStyle(fontSize: 12),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: Text('Отмена'.tr()),
        ),
        FilledButton(
          onPressed: _saving ||
                  (_warnings?.isNotEmpty == true &&
                      (!_override || _reason.text.trim().length < 5))
              ? null
              : _save,
          child: Text(
            _saving
                ? 'Сохраняем…'
                : _warnings == null
                    ? 'Проверить'
                    : 'Сохранить и уведомить',
          ),
        ),
      ],
    );
  }
}
