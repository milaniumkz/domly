import 'package:flutter/material.dart';
import '../localization/translation_controller.dart';

Future<int?> showQuarterlyVisitsDialog(
  BuildContext context, {
  required int selectedVisits,
  Map<String, dynamic>? package,
  Stream<List<Map<String, dynamic>>>? packages,
}) =>
    showDialog<int>(
      context: context,
      builder: (_) => StreamBuilder<List<Map<String, dynamic>>>(
        stream: packages,
        initialData: [if (package != null) package],
        builder: (context, snapshot) => QuarterlyVisitsDialog(
          selectedVisits: selectedVisits,
          package: snapshot.data
              ?.where((item) => item['id'] == package?['id'])
              .firstOrNull,
        ),
      ),
    );

class QuarterlyVisitsDialog extends StatelessWidget {
  const QuarterlyVisitsDialog(
      {super.key, required this.selectedVisits, this.package});
  final int selectedVisits;
  final Map<String, dynamic>? package;
  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    final colors = Theme.of(context).colorScheme;
    return AlertDialog(
      backgroundColor: colors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      title: Text('Квартальный пакет'.tr(),
          style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w700,
              color: colors.onSurface)),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        Text('Выберите количество уборок в месяц:'.tr(),
            style:
                TextStyle(fontSize: 13, height: 1.45, color: colors.onSurface)),
        const SizedBox(height: 12),
        for (final value in [2, 4, 8])
          ListTile(
            key: ValueKey('quarterly_visits_$value'),
            contentPadding: EdgeInsets.zero,
            title: Text(
                (value == 8
                        ? '{count} уборок в месяц'
                        : '{count} уборки в месяц')
                    .tr(params: {'count': '$value'}),
                style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: colors.onSurface)),
            subtitle: _giftSubtitle(package, value),
            trailing: value == selectedVisits
                ? Icon(Icons.check, color: colors.primary)
                : null,
            onTap: () => Navigator.pop(context, value),
          ),
      ]),
    );
  }
}

Widget? _giftSubtitle(Map<String, dynamic>? package, int visits) {
  final label = packageGiftLabel(package, visits);
  return label == null ? null : Text(label);
}

String? packageGiftLabel(Map<String, dynamic>? package, int visits) {
  final offers = package?['gift_offers'];
  if (offers is! List) return null;
  var count = 0;
  for (final offer in offers.whereType<Map>()) {
    final months = int.tryParse('${offer['months']}') ?? 1;
    final fixed = num.tryParse('${offer['cleanings']}')?.round() ?? 0;
    count += offer['matchingMonthly'] == true ? visits * months : fixed;
  }
  if (count <= 0) return null;
  final unit = count % 100 >= 11 && count % 100 <= 14
      ? '{count} уборок в подарок'
      : switch (count % 10) {
          1 => '{count} уборка в подарок',
          2 || 3 || 4 => '{count} уборки в подарок',
          _ => '{count} уборок в подарок',
        };
  return unit.tr(params: {'count': '$count'});
}
