import 'dart:async';
import 'package:domly/screens/common/notifications_screen.dart';
import 'package:domly/services/firestore_data_service.dart';
import 'package:domly/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('admin opens separately billed order from inbox', (tester) async {
    SharedPreferences.setMockInitialValues({});
    Uri? target;
    await tester.pumpWidget(MaterialApp(theme: AppTheme.lightTheme, home: Builder(
      builder: (context) => Scaffold(body: TextButton(
        child: const Text('Inbox'),
        onPressed: () async {
          target = await Navigator.push<Uri>(context, MaterialPageRoute(
            builder: (_) => NotificationsScreen(surface: NotificationSurface.admin,
              historySource: (_) => Stream.value(NotificationHistoryPage(total: 1, items: [
                {'title':'Допуслуги с оплатой по факту','body':'Заказ №33','targetType':'order',
                 'targetId':'visit-33','read':true,'createdAt':DateTime(2026,12,29)}
              ])))));
        },
      )))));
    await tester.tap(find.text('Inbox'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Допуслуги с оплатой по факту'));
    await tester.pumpAndSettle();
    expect(target?.queryParameters, {'section':'orders','target':'order','id':'visit-33'});
  });

  for (final surface in NotificationSurface.values) {
    testWidgets('newest stays first after read on $surface', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final history = StreamController<NotificationHistoryPage>();
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme,
        home: NotificationsScreen(surface: surface, historySource: (_) => history.stream),
      ));
      final date = DateTime(2026, 12, 28, 9, 15);
      for (final read in [false, true]) {
        history.add(NotificationHistoryPage(items: [
          {'id': 'old', 'title': 'Старое', 'body': 'Текст', 'read': false,
           'createdAt': date.subtract(const Duration(minutes: 1))},
          {'id': 'new', 'title': 'Свежая запись', 'body': 'Текст', 'read': read,
           'createdAt': date.toUtc().toIso8601String()},
        ], total: 2));
        await tester.pumpAndSettle();
        expect(tester.getTopLeft(find.text('Свежая запись')).dy,
            lessThan(tester.getTopLeft(find.text('Старое')).dy));
        expect(find.text('28.12.2026 · 09:15'), findsOneWidget);
        expect(find.text('Недавно'), findsNothing);
        expect(find.text('Новое'), findsNWidgets(read ? 1 : 2));
      }
      await tester.pumpWidget(const SizedBox.shrink());
      unawaited(history.close());
      await tester.pump();
    });
  }
  testWidgets('history keeps total, loads older messages and retains cards while loading', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final first = StreamController<NotificationHistoryPage>();
    final more = StreamController<NotificationHistoryPage>();
    final limits = <int>[];
    await tester.pumpWidget(MaterialApp(theme: AppTheme.lightTheme,
      home: NotificationsScreen(surface: NotificationSurface.client, historySource: (limit) {
        limits.add(limit);
        return limit == 50 ? first.stream : more.stream;
      })));
    final item = <String, dynamic>{'id': 'first', 'title': 'Первое событие', 'body': 'Текст', 'read': false};
    first.add(NotificationHistoryPage(items: [item], total: 51));
    await tester.pumpAndSettle();
    expect(find.text('Всего уведомлений: 51'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Показать ещё'), 200);
    await tester.tap(find.text('Показать ещё'));
    await tester.pump();
    expect(limits, [50, 100]);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text('Всего уведомлений: 51'), findsOneWidget);
    more.add(NotificationHistoryPage(items: [item, {...item, 'id': 'older', 'title': 'Старое событие'}], total: 2));
    await tester.pumpAndSettle();
    expect(find.text('Показать ещё'), findsNothing);
    expect(find.text('Всего уведомлений: 2'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox());
    unawaited(first.close());
    unawaited(more.close());
  });
}
