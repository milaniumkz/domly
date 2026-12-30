import 'package:flutter/material.dart';
import '../localization/translation_controller.dart';

class VisitStars extends StatelessWidget {
  final Map<String, dynamic> order;
  final bool pro;
  const VisitStars(this.order, {super.key, this.pro = false});

  @override
  Widget build(BuildContext context) {
    final team = (order['team_members'] as List? ?? const [])
        .whereType<Map>()
        .where((m) => m['cleaner_id'] != null)
        .toList();
    final scores = (order['visit_stars'] as List? ?? const []).whereType<Map>();
    Widget line(String label, dynamic value) {
      final n = num.tryParse('$value');
      final number = n == null || n < 1 || n > 5
          ? '—'
          : n
              .toStringAsFixed(2)
              .replaceFirst(RegExp(r'0+$'), '')
              .replaceFirst(RegExp(r'\.$'), '')
              .replaceAll('.', ',');
      return Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Row(children: [
            const Icon(Icons.star_rounded, size: 18, color: Color(0xffde9500)),
            const SizedBox(width: 4),
            Expanded(
                child: Text('$label · $number',
                    style: Theme.of(context)
                        .textTheme
                        .bodyMedium
                        ?.copyWith(fontWeight: FontWeight.w600))),
          ]));
    }

    return Column(mainAxisSize: MainAxisSize.min, children: [
      if (pro) ...[
        line('Рейтинг клиента'.tr(), order['customer_stars']),
        if (order['received_stars'] != null)
          line('Оценка от клиента'.tr(), order['received_stars']),
      ] else ...[
        if (team.length > 1)
          for (final member in team)
            line('${'Рейтинг клинера'.tr()} · ${member['name'] ?? '—'}',
                member['stars'])
        else if (team.isNotEmpty || order['cleanerId'] != null)
          line('Рейтинг клинера'.tr(),
              team.isEmpty ? order['cleaner_stars'] : team.first['stars']),
        for (final score in scores)
          line('${'Ваша оценка от клинера'.tr()} · ${score['name'] ?? '—'}',
              score['stars']),
      ],
    ]);
  }
}
