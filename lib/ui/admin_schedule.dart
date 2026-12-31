import 'package:flutter/material.dart';
import '../utils/admin_date_time.dart';

String astanaStamp(Object? raw) {
  final d = DateTime.tryParse('$raw')?.toUtc().add(const Duration(hours: 5));
  if (d == null) return '—';
  return '${formatAdminDateInput(d)} ${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

class AdminSchedule extends StatelessWidget {
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime?>? onChanged;
  final bool futureOnly;
  final bool end;
  const AdminSchedule(this.label, this.value, this.onChanged,
      {super.key, this.futureOnly = false, this.end = false});

  @override
  Widget build(BuildContext context) => Row(children: [
        Expanded(
            child: OutlinedButton.icon(
                icon: const Icon(Icons.event_outlined),
                label: Text(
                    '$label · ${value == null ? "Не задано" : astanaStamp(value)}'),
                onPressed: onChanged == null
                    ? null
                    : () async {
                        const offset = Duration(hours: 5);
                        final now = DateTime.now().toUtc().add(offset);
                        final initial = value?.toUtc().add(offset);
                        final d = initial == null ||
                                (futureOnly && initial.isBefore(now))
                            ? now.add(const Duration(minutes: 10))
                            : initial;
                        final day = await showDatePicker(
                            context: context,
                            initialDate: d,
                            firstDate: futureOnly ? now : DateTime(1900),
                            lastDate: DateTime(2200));
                        if (day == null || !context.mounted) return;
                        final t = await showTimePicker(
                            context: context,
                            helpText: 'Время Астаны',
                            initialTime: end && initial == null
                                ? const TimeOfDay(hour: 23, minute: 59)
                                : TimeOfDay.fromDateTime(d),
                            builder: (ctx, child) => MediaQuery(
                                data: MediaQuery.of(ctx)
                                    .copyWith(alwaysUse24HourFormat: true),
                                child: child!));
                        if (t == null || !context.mounted) return;
                        final at = DateTime.utc(day.year, day.month, day.day,
                                t.hour, t.minute, end ? 59 : 0, end ? 999 : 0)
                            .subtract(offset);
                        if (futureOnly && !at.isAfter(DateTime.now())) {
                          ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                  content: Text('Выберите время в будущем')));
                          return;
                        }
                        onChanged!(at);
                      })),
        if (value != null)
          IconButton(
              tooltip: 'Очистить',
              icon: const Icon(Icons.close),
              onPressed: onChanged == null ? null : () => onChanged!(null))
      ]);
}
