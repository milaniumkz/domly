import 'package:flutter/material.dart';
import '../services/firestore_data_service.dart';
import '../app/debug_session.dart';
import '../services/backend_api_service.dart';
import 'domly_ui.dart';

const visitTerms =
    'Отмена и перенос без потери уборки доступны до 17:00 накануне по времени Астаны. С 17:00 для переноса нужна ещё одна уборка, а при отмене уборка не возвращается в пакет.';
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

Future<bool> confirmExtraVisit(BuildContext context) => _choice(
    context,
    'За перенос после 17:00 из пакета спишется ещё одна уборка. Если новое время недоступно, заказ останется без изменений.',
    'Перенести и списать ещё одну уборку');

Future<bool> checkBookingDay(BuildContext context, String day) async {
  if (DebugSession.enabled) return true;
  try {
    final policy = await BackendApiService.instance.getMap('/booking-cutoff');
    if (!context.mounted) return false;
    if (day.compareTo(policy['through'] as String) > 0) return true;
    return _choice(
        context,
        'Срок бесплатной отмены для выбранной даты уже прошёл. Вы можете отменить заказ, но уборка не вернётся в пакет. При переносе спишется ещё одна уборка.',
        'Продолжить оформление');
  } catch (_) {
    if (context.mounted) {
      showDomlySnackBar(context,
          title: 'Не удалось проверить условия отмены. Попробуйте ещё раз.',
          type: DomlySnackBarType.error);
    }
    return false;
  }
}

Future<bool> _choice(BuildContext context, String text, String action) async {
  return await showDialog<bool>(
          context: context,
          builder: (dialog) => AlertDialog(
                  scrollable: true,
                  title: Text('Важно!'.tr()),
                  content: Text(text.tr()),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(dialog, false),
                        child: Text('Назад'.tr())),
                    FilledButton(
                        onPressed: () => Navigator.pop(dialog, true),
                        child: Text(action.tr()))
                  ])) ??
      false;
}
