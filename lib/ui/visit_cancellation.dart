import 'package:flutter/material.dart';
import '../services/firestore_data_service.dart';
import '../localization/translation_controller.dart';
import 'domly_ui.dart';

const visitTerms =
    'Отмена и перенос без потери уборки доступны до 17:00 накануне по времени Астаны. С 17:00 перенос недоступен, а при отмене уборка не возвращается в пакет.';
const lateVisitWarning =
    'Срок бесплатной отмены истёк. Заказ будет отменён, а уборка не вернётся в пакет. Вы согласны потерять одну уборку?';

Future<Map<String, dynamic>?> confirmVisitCancellation(
    BuildContext context, FirestoreDataService data, String id) async {
  try {
    final policy = await data.visitCancellationPolicy(id);
    if (!context.mounted) return null;
    final accepted = await showVisitConfirmation(context, policy);
    return accepted == true ? policy : null;
  } catch (_) {
    if (context.mounted)
      showDomlySnackBar(context,
          title: 'Не удалось проверить условия отмены. Попробуйте ещё раз.',
          type: DomlySnackBarType.error);
    return null;
  }
}

Future<bool?> showVisitConfirmation(
    BuildContext context, Map<String, dynamic> policy) {
  final late = policy['late'] == true;
  final date = (policy['day'] as String?)?.split('-').reversed.join('.');
  return showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
            scrollable: true,
            title: Text('Отменить уборку?'.tr()),
            content:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (date != null)
                Text(
                    [date, if (policy['time'] != null) policy['time']]
                        .join(' · '),
                    style: const TextStyle(fontWeight: FontWeight.bold)),
              if (policy['reserved'] == true && policy['deadline'] != null)
                Text('Бесплатная отмена до 17:00 {date} по времени Астаны.'
                    .tr(params: {'date': policy['deadline']})),
              const SizedBox(height: 12),
              Text(
                  (late
                          ? lateVisitWarning
                          : policy['reserved'] == true
                              ? 'При отмене сейчас уборка вернётся в пакет.'
                              : 'Вы уверены, что хотите отменить заказ?')
                      .tr(),
                  style: late
                      ? TextStyle(
                          color: Theme.of(dialog).colorScheme.error,
                          fontWeight: FontWeight.bold)
                      : null),
            ]),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(dialog, false),
                  child: Text('Нет'.tr())),
              FilledButton(
                  onPressed: () => Navigator.pop(dialog, true),
                  child: Text(
                      (late ? 'Согласен на списание и отмену' : 'Да, отменить')
                          .tr())),
            ],
          ));
}
