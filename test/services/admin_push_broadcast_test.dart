import 'dart:async';
import 'package:domly/ui/admin_push_broadcast.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> choose(WidgetTester tester, String label) async {
  await tester.ensureVisible(find.byType(DropdownButtonFormField<String>));
  await tester.tap(find.byType(DropdownButtonFormField<String>));
  await tester.pumpAndSettle();
  await tester.tap(find.text(label).last);
  await tester.pumpAndSettle();
}

Future<void> prepare(WidgetTester tester) async {
  final button = find.byKey(const ValueKey('prepare-broadcast'));
  await tester.ensureVisible(button);
  await tester.tap(button);
  await tester.pumpAndSettle();
}

Future<void> fill(WidgetTester tester) async {
  await tester.enterText(
      find.byKey(const ValueKey('broadcast-title')), 'Заголовок DomLY');
  await tester.enterText(find.byKey(const ValueKey('broadcast-body')),
      'Описание отдельным блоком.');
}

void main() {
  testWidgets('repeat promotion creates an editable draft and requires confirmation', (tester) async {
    tester.view.physicalSize = const Size(375, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final sends = <Map>[];
    final previews = <Map>[];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: AdminPushBroadcast(
      loadHistory: (_, __) async => [
        for (final id in ['original', 'system', 'regular'])
          {'id': id, 'title': 'Подарок', 'body': 'Дарим скидку', 'audience': 'customer',
           'is_promotion': id != 'regular', 'is_campaign': id != 'system',
           'requestKey': 'old'}
      ],
      preview: (draft) async { previews.add(draft); return {'recipients': 9}; },
      submit: (draft) async { sends.add(draft); return {'recipientCount': 9}; },
    ))));
    await tester.pumpAndSettle();
    final repeat = find.text('Повторить акцию');
    expect(repeat, findsOneWidget);
    expect(find.text('Повторить рассылку'), findsOneWidget);
    await tester.ensureVisible(repeat);
    await tester.tap(repeat);
    await tester.pumpAndSettle();
    expect(previews, isEmpty);
    expect(sends, isEmpty);
    await tester.ensureVisible(repeat);
    await tester.tap(repeat);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Назад'));
    await tester.pumpAndSettle();
    await prepare(tester);
    expect(previews.single, {'audience':'customer','title':'Подарок','body':'Дарим скидку','isPromotion':true});
    expect(sends, isEmpty);
    await tester.tap(find.byKey(const ValueKey('confirm-broadcast')));
    await tester.pumpAndSettle();
    expect(sends.single['expectedRecipients'], 9);
    expect(sends.single['requestKey'], startsWith('push-'));
  });

  testWidgets(
      'phone form requires audience and review, supports cancellation and prevents double submit',
      (tester) async {
    tester.view.physicalSize = const Size(375, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var previews = 0, sends = 0;
    Map<String, dynamic>? submitted;
    final sent = Completer<Map<String, dynamic>>();
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminPushBroadcast(
                loadHistory: (_, __) async => [],
                preview: (draft) async {
                  previews++;
                  return {...draft, 'recipients': 7};
                },
                submit: (draft) {
                  sends++;
                  submitted = draft;
                  return sent.future;
                }))));
    await tester.pumpAndSettle();
    await fill(tester);
    await prepare(tester);
    expect(find.text('Выберите получателей'), findsOneWidget);
    expect(previews, 0);
    expect(sends, 0);
    await choose(tester, 'Клиенты');
    await prepare(tester);
    expect(find.text('Получатели: Клиенты · 7'), findsOneWidget);
    expect(
        find.descendant(
            of: find.byType(AlertDialog),
            matching: find.text('Заголовок DomLY')),
        findsOneWidget);
    expect(
        find.descendant(
            of: find.byType(AlertDialog),
            matching: find.text('Описание отдельным блоком.')),
        findsOneWidget);
    await tester.tap(find.text('Назад'));
    await tester.pumpAndSettle();
    expect(sends, 0);
    await prepare(tester);
    await tester.tap(find.byKey(const ValueKey('confirm-broadcast')));
    await tester.pump();
    expect(sends, 1);
    expect(submitted!['audience'], 'customer');
    expect(submitted!['expectedRecipients'], 7);
    final button = tester
        .widget<FilledButton>(find.byKey(const ValueKey('prepare-broadcast')));
    expect(button.onPressed, isNull);
    sent.complete({'id': 'campaign', 'recipient_count': 7});
    await tester.pumpAndSettle();
    expect(find.textContaining('Рассылка сохранена.'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'cleaner and all-user selections are explicit and empty groups cannot send',
      (tester) async {
    final sent = <Map<String, dynamic>>[];
    var empty = true;
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminPushBroadcast(
                loadHistory: (_, __) async => [],
                preview: (d) async => {...d, 'recipients': empty ? 0 : 3},
                submit: (d) async {
                  sent.add(d);
                  return {'id': 'c', 'recipient_count': 3};
                }))));
    await tester.pumpAndSettle();
    await fill(tester);
    await choose(tester, 'Уборщицы');
    await prepare(tester);
    expect(find.text('В выбранной группе нет пользователей.'), findsOneWidget);
    expect(sent, isEmpty);
    empty = false;
    await prepare(tester);
    expect(find.text('Получатели: Уборщицы · 3'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('confirm-broadcast')));
    await tester.pumpAndSettle();
    expect(sent.single['audience'], 'cleaner');
    await tester.ensureVisible(find.byKey(const ValueKey('new-broadcast')));
    await tester.tap(find.byKey(const ValueKey('new-broadcast')));
    await tester.pumpAndSettle();
    await fill(tester);
    await choose(tester, 'Все пользователи');
    await prepare(tester);
    expect(find.text('Клиенты, уборщицы и администраторы.'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('confirm-broadcast')));
    await tester.pumpAndSettle();
    expect(sent.last['audience'], 'all');
    expect(sent.last['requestKey'], isNot(sent.first['requestKey']));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets(
      'uncertain network result locks the draft and retries the identical request key',
      (tester) async {
    final requests = <Map<String, dynamic>>[];
    await tester.pumpWidget(MaterialApp(
        home: Scaffold(
            body: AdminPushBroadcast(
                loadHistory: (_, __) async => [],
                preview: (d) async => {...d, 'recipients': 2},
                submit: (d) async {
                  requests.add(Map.of(d));
                  if (requests.length == 1)
                    throw Exception('network unavailable');
                  return {'id': 'saved', 'recipient_count': 2};
                }))));
    await tester.pumpAndSettle();
    await fill(tester);
    await choose(tester, 'Клиенты');
    await prepare(tester);
    await tester.tap(find.byKey(const ValueKey('confirm-broadcast')));
    await tester.pumpAndSettle();
    expect(
        tester
            .widget<TextFormField>(
                find.byKey(const ValueKey('broadcast-title')))
            .enabled,
        isFalse);
    await tester.ensureVisible(find.text('Повторить запрос'));
    await tester.tap(find.text('Повторить запрос'));
    await tester.pumpAndSettle();
    expect(requests.length, 2);
    expect(requests[0], requests[1]);
    expect(find.textContaining('Рассылка сохранена.'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
