import 'package:flutter/material.dart';
import '../services/firestore_data_service.dart';
import '../app/debug_session.dart';
import '../services/backend_api_service.dart';
import 'domly_ui.dart';

const visitTerms =
    'Отмена и перенос без потерь доступны до 17:00 накануне по времени Астаны. После 17:00 при отмене уборка сгорает. Перенос разовой уборки требует повторной оплаты, а перенос уборки из пакета — ещё одной уборки.';
const lateVisitWarning =
    'При отмене уборки сейчас услуга сгорает. Оплаченная сумма не возвращается и не переносится на другую дату.';

Future<Map<String, dynamic>?> confirmVisitCancellation(
    BuildContext context, FirestoreDataService data, String id,
    {bool rebook = false}) async {
  try {
    final policy = await data.visitCancellationPolicy(id);
    if (!context.mounted) return null;
    if (rebook && (policy['late'] != true || policy['oneOff'] != true)) {
      showDomlySnackBar(context,
          title: 'Условия изменились. Проверьте заказ заново.',
          type: DomlySnackBarType.error);
      return null;
    }
    final accepted = await confirmVisitCancellationPolicy(
        context, {...policy, 'rebook': rebook});
    return accepted == true ? policy : null;
  } catch (_) {
    if (context.mounted)
      showDomlySnackBar(context,
          title: 'Не удалось проверить условия отмены. Попробуйте ещё раз.',
          type: DomlySnackBarType.error);
    return null;
  }
}

Future<bool> confirmVisitCancellationPolicy(
    BuildContext context, Map<String, dynamic> policy) async {
  if (await showVisitConfirmation(context, policy) != true || !context.mounted)
    return false;
  final late = policy['late'] == true;
  return await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          scrollable: true,
          title: Text('Вы точно хотите отменить?'.tr()),
          content: Text(
              (late ? lateVisitWarning : 'Уборка будет отменена. Продолжить?')
                  .tr(),
              style: late
                  ? TextStyle(
                      color: Theme.of(dialog).colorScheme.error,
                      fontWeight: FontWeight.bold)
                  : null),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(dialog, false),
                child: Text('Нет, оставить уборку'.tr())),
            FilledButton(
                onPressed: () => Navigator.pop(dialog, true),
                child: Text('Да, отменить'.tr())),
          ],
        ),
      ) ??
      false;
}

Future<bool?> showVisitConfirmation(
    BuildContext context, Map<String, dynamic> policy) {
  final late = policy['late'] == true;
  final oneOff = policy['oneOff'] == true;
  final rebook = policy['rebook'] == true;
  final date = (policy['day'] as String?)?.split('-').reversed.join('.');
  return showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
            scrollable: true,
            title: Text(
                (rebook ? 'Перенос с повторной оплатой' : 'Отменить уборку?')
                    .tr()),
            content:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (date != null)
                Text(
                    [date, if (policy['time'] != null) policy['time']]
                        .join(' · '),
                    style: const TextStyle(fontWeight: FontWeight.bold)),
              if (policy['deadline'] != null) ...[
                const SizedBox(height: 12),
                Text((late
                        ? 'Срок бесплатной отмены и переноса истёк в 17:00 {date} (по времени Астаны).'
                        : 'Бесплатно отменить или перенести уборку можно до 17:00 {date} (по времени Астаны).')
                    .tr(params: {'date': policy['deadline']})),
                const SizedBox(height: 12),
                Text(
                    'После 17:00 {date}:'
                        .tr(params: {'date': policy['deadline']}),
                    style: const TextStyle(fontWeight: FontWeight.bold)),
                const SizedBox(height: 6),
                Text(
                    (late
                            ? lateVisitWarning
                            : 'При отмене уборки после этого срока услуга сгорает. Оплаченная сумма не возвращается и не переносится на другую дату.')
                        .tr(),
                    style: TextStyle(
                        color: Theme.of(dialog).colorScheme.error,
                        fontWeight: FontWeight.bold)),
                const SizedBox(height: 8),
                Text((oneOff
                        ? 'Перенос разовой уборки требует повторной оплаты нового заказа.'
                        : 'При переносе из пакета списывается ещё одна уборка.')
                    .tr()),
              ],
              const SizedBox(height: 12),
              Text(
                  (rebook
                          ? 'Текущая запись будет аннулирована без возврата оплаты. После подтверждения откроется оформление новой уборки с повторной оплатой.'
                          : late
                              ? 'Вы подтверждаете отмену на этих условиях?'
                              : policy['reserved'] == true
                                  ? oneOff
                                      ? 'Сейчас уборку можно отменить без потери оплаты.'
                                      : 'При отмене сейчас уборка вернётся в пакет.'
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
                  child: Text((rebook
                          ? 'Отменить и оформить заново'
                          : late
                              ? 'Отменить без возврата оплаты'
                              : 'Да, отменить')
                      .tr())),
            ],
          ));
}

Future<bool> confirmExtraVisit(BuildContext context) => _choice(
    context,
    'За перенос после 17:00 из пакета спишется ещё одна уборка. Если новое время недоступно, заказ останется без изменений.',
    'Перенести и списать ещё одну уборку');

// false means choose another day, null means stop (dismissal or API failure).
Future<bool?> checkBookingDay(BuildContext context, String day,
    {bool oneOff = false}) async {
  if (DebugSession.enabled) return true;
  try {
    final policy = await BackendApiService.instance.getMap('/booking-cutoff');
    if (!context.mounted) return null;
    if (day.compareTo(policy['through'] as String) > 0) return true;
    return confirmLateBooking(context, day, oneOff: oneOff);
  } catch (_) {
    if (context.mounted) {
      showDomlySnackBar(context,
          title: 'Не удалось проверить условия отмены. Попробуйте ещё раз.',
          type: DomlySnackBarType.error);
    }
    return null;
  }
}

Future<bool?> confirmLateBooking(BuildContext context, String day,
    {bool oneOff = false}) async {
  final date = day.split('-').reversed.join('.');
  while (context.mounted) {
    final proceed = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
                scrollable: true,
                title: Text('Обратите внимание'.tr()),
                content: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Вы оформляете уборку на завтра после 17:00.'.tr()),
                      const SizedBox(height: 12),
                      Text(oneOff
                          ? 'После оформления заказа при отмене разовой уборки оплата не возвращается. Для переноса потребуется повторная оплата.'
                              .tr()
                          : 'После оформления заказа при его отмене уборка не возвращается в пакет. При переносе списывается ещё одна уборка.'
                              .tr()),
                      const SizedBox(height: 12),
                      Text(
                          'Сейчас заказ ещё не оформлен, никаких списаний не произошло.'
                              .tr()),
                    ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(dialog, false),
                      child: Text('Выбрать другую дату'.tr())),
                  FilledButton(
                      onPressed: () => Navigator.pop(dialog, true),
                      child: Text('Продолжить оформление'.tr())),
                ]));
    if (proceed != true || !context.mounted) return proceed;
    final confirmed = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (dialog) => AlertDialog(
                scrollable: true,
                title: Text('Продолжить оформление?'.tr()),
                content: Text(
                    'Вы ознакомились с условиями отмены и переноса и хотите продолжить оформление уборки на {date}?'
                        .tr(params: {'date': date})),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(dialog, false),
                      child: Text('Назад'.tr())),
                  FilledButton(
                      onPressed: () => Navigator.pop(dialog, true),
                      child: Text('Да, продолжить'.tr())),
                ]));
    if (confirmed != false) return confirmed;
  }
  return null;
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
