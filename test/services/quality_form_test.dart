import 'dart:convert';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:domly/quality/quality.dart';

void main() {
  for (final pro in [true, false]) {
    testWidgets(
        'review option grows to fit its full label before and after selection pro=$pro',
        (tester) async {
      tester.view.physicalSize = const Size(320, 780);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final text = pro
          ? 'Незначительные изменения в заказе'
          : 'Небрежное отношение к имуществу';
      final score = pro ? 4 : 1;
      await tester.pumpWidget(MaterialApp(
          home: Scaffold(
              body: QualityForm(
        order: {'kind': pro ? 'client_rating' : 'accepted'},
        config: {
          'repeat': 'Пригласить повторно?',
          'recommend': 'Порекомендовать?',
          pro ? 'client4' : '1': 'Кратко\n$text'
        },
      ))));
      await tester.tap(find.byTooltip('$score из 5'));
      await tester.pumpAndSettle();
      final label = find.text(text);
      Finder button(Finder child) =>
          find.ancestor(of: child, matching: find.byType(InkWell)).first;
      for (final selected in [false, true]) {
        await tester.ensureVisible(label);
        if (selected) {
          await tester.tap(label);
          await tester.pumpAndSettle();
        }
        final bounds = tester.getRect(button(label));
        final paragraph = tester.renderObject<RenderParagraph>(label);
        final painter =
            TextPainter(text: paragraph.text, textDirection: TextDirection.ltr)
              ..layout(maxWidth: paragraph.size.width);
        expect(painter.computeLineMetrics().length, greaterThan(1));
        expect(paragraph.size.height, greaterThanOrEqualTo(painter.height - 1));
        painter.dispose();
        expect(bounds.height,
            greaterThan(tester.getSize(button(find.text('Кратко'))).height));
        expect(bounds.contains(tester.getBottomRight(label)), isTrue);
      }
    });
  }

  for (final fixing in [false, true]) {
    testWidgets(
        fixing
            ? 'cleaner submits correction'
            : 'customer can contact support without accepting', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final store = SessionStore(surface: SessionSurface.customer);
      await store.saveBackendSession(const BackendSession(
          accessToken: 'test',
          refreshToken: 'test',
          userId: 'fixture',
          role: 'customer'));
      final requests = <Map>[];
      final api = BackendApiService.forTesting(
          sessionStore: store,
          client: MockClient((r) async {
            expect(r.url.path, endsWith('/quality'));
            requests.add(jsonDecode(r.body) as Map);
            return http.Response('{"ok":true,"data":{"id":"saved"}}', 200);
          }));
      bool? result;
      await tester.pumpWidget(MaterialApp(
          home: Builder(
              builder: (context) => Scaffold(
                  body: TextButton(
                      onPressed: () async {
                        result = await showDialog<bool>(
                            context: context,
                            builder: (_) => QualityForm(api: api, order: {
                                  'id': 'order',
                                  'numeric_id': 12,
                                  'revision': '9',
                                  'kind': fixing ? 'issue' : 'completed',
                                  'details': {
                                    'note': 'Кухня',
                                    'photo': 'https://example.invalid/photo.jpg'
                                  }
                                }, config: {
                                  'warning': 'Проверьте уборку'
                                }));
                      },
                      child: const Text('open'))))));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      final action = find.widgetWithText(
          FilledButton, fixing ? 'Передать на проверку' : 'Претензий не имею');
      if (!fixing) {
        expect(find.text('Проверьте уборку'), findsOneWidget);
        expect(find.text('Есть замечания'), findsNothing);
        expect(find.byType(TextField), findsNothing);
        final contact =
            find.widgetWithText(OutlinedButton, 'Связаться с отделом качества');
        expect(find.byType(OutlinedButton), findsOneWidget);
        await tester.ensureVisible(contact);
        await tester.tap(contact);
        await tester.pumpAndSettle();
        expect(requests, isEmpty);
        expect(result, isNull);
        expect(action, findsOneWidget);
        expect(
            find.descendant(
                of: find.byType(QualityForm),
                matching: find.byType(TextButton)),
            findsNothing);
        expect(find.byType(FilledButton), findsOneWidget);
      } else {
        expect(find.text('Кухня'), findsOneWidget);
        expect(find.byType(Image), findsNothing);
        expect(tester.widget<FilledButton>(action).onPressed, isNull);
        await tester.enterText(find.byType(TextField), 'Кухня исправлена');
        await tester.pumpAndSettle();
      }
      await tester.ensureVisible(action);
      await tester.pumpAndSettle();
      await tester.tap(action);
      await tester.pumpAndSettle();
      expect(result, true);
      expect(requests.single['kind'], fixing ? 'fixed' : 'accepted');
      expect(requests.single['revision'], '9');
      expect(requests.single['note'], fixing ? 'Кухня исправлена' : '');
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('cleaner can confirm scope without selecting or uploading photos',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    final store = SessionStore(surface: SessionSurface.pro);
    await store.saveBackendSession(const BackendSession(
        accessToken: 'test',
        refreshToken: 'test',
        userId: 'cleaner',
        role: 'cleaner'));
    final requests = <Map>[];
    final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((r) async {
          expect(r.url.path, endsWith('/quality'));
          final b = jsonDecode(r.body) as Map;
          requests.add(b);
          return http.Response(
              jsonEncode({
                'ok': true,
                'data': b['preview'] == true
                    ? {
                        'scope': {
                          'tasks': ['task'],
                          'extras': [
                            {
                              'title_ru': 'oven',
                              'quantity': 1,
                              'description_ru': 'inside'
                            }
                          ],
                          'exclusions': 'limits',
                          'warning': 'check'
                        }
                      }
                    : {'id': '1'}
              }),
              200);
        }));
    bool? result;
    await tester.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => Scaffold(
                body: TextButton(
                    onPressed: () async {
                      result = await acknowledgeScope(context, 'cleaner_start',
                          orderId: 'order', api: api);
                    },
                    child: const Text('start'))))));
    await tester.tap(find.text('start'));
    await tester.pumpAndSettle();
    expect(find.text('inside'), findsNothing);
    expect(find.text('check'), findsOneWidget);
    await tester.tap(find.text('Что входит в уборку'));
    await tester.pumpAndSettle();
    expect(find.text('• task'), findsOneWidget);
    await tester.tap(find.textContaining('Дополнительные услуги'));
    await tester.pumpAndSettle();
    expect(find.text('• task'), findsNothing);
    expect(find.text('inside'), findsOneWidget);
    await tester.tap(find.textContaining('Дополнительные услуги'));
    await tester.pumpAndSettle();
    expect(find.text('inside'), findsNothing);
    expect(find.text('check'), findsOneWidget);
    final next = find.widgetWithText(FilledButton, 'Продолжить');
    expect(tester.widget<FilledButton>(next).onPressed, isNull);
    await tester.ensureVisible(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    await tester.ensureVisible(next);
    await tester.tap(next);
    await tester.pumpAndSettle();
    expect(result, true);
    expect(requests.length, 2);
    expect(requests.last['photo'], isNull);
  });

  for (final width in [320.0, 430.0]) {
    testWidgets(
        'quality review $width: no default, mixed feedback, tag reset, no dismissal',
        (tester) async {
      tester.view.physicalSize = Size(width, 720);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(MaterialApp(
          home: Builder(
              builder: (context) => Scaffold(
                  body: TextButton(
                      onPressed: () => showDialog(
                          context: context,
                          barrierDismissible: false,
                          builder: (_) => MediaQuery(
                              data: MediaQuery.of(context)
                                  .copyWith(textScaler: TextScaler.linear(1.4)),
                              child: const QualityForm(order: {
                                'numeric_id': 12,
                                'kind': 'accepted'
                              }, config: {
                                '5': 'Вежливая и доброжелательная',
                                '2': 'Низкое качество уборки',
                                'repeat': 'Пригласить повторно?',
                                'recommend': 'Порекомендовать?'
                              }))),
                      child: const Text('test'))))));
      await tester.tap(find.text('test'));
      await tester.pumpAndSettle();
      expect(
          tester
              .widget<FilledButton>(
                  find.widgetWithText(FilledButton, 'Отправить оценку'))
              .onPressed,
          isNull);
      await tester.tap(find.byTooltip('5 из 5'));
      await tester.pumpAndSettle();
      expect(find.text('Клинер опоздала'), findsOneWidget);
      expect(find.text('Вежливая и доброжелательная'), findsOneWidget);
      final trait = find.text('Вежливая и доброжелательная');
      for (final selected in [false, true]) {
        if (selected) {
          await tester.ensureVisible(trait);
          await tester.tap(trait);
          await tester.pumpAndSettle();
        }
        expect(
            find.byIcon(Icons.check), selected ? findsOneWidget : findsNothing);
        final paragraph = tester.renderObject<RenderParagraph>(trait);
        expect(paragraph.maxLines, isNull);
        expect(paragraph.didExceedMaxLines, isFalse);
      }
      await tester.ensureVisible(find.byTooltip('2 из 5'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('2 из 5'));
      await tester.pumpAndSettle();
      expect(find.text('Вежливая и доброжелательная'), findsNothing);
      expect(find.text('Низкое качество уборки'), findsOneWidget);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(find.byType(QualityForm), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets(
      'private review requires a comment for two stars and supports multiple traits',
      (tester) async {
    tester.view.physicalSize = const Size(360, 760);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const MaterialApp(
        home: Scaffold(
            body: QualityForm(order: {
      'kind': 'client_rating',
      'numeric_id': 1
    }, config: {
      'client2':
          'Требование выполнить небезопасную работу\nНарушение согласованных условий заказа',
      'comfort': 'Комфорт',
      'returnVisit': 'Вернуться'
    }))));
    await tester.tap(find.byTooltip('2 из 5'));
    await tester.pumpAndSettle();
    expect(find.text('Комфорт'), findsOneWidget);
    expect(find.text('Вернуться'), findsOneWidget);
    expect(find.text('Прикрепить фото'), findsNothing);
    for (final text in [
      'Требование выполнить небезопасную работу',
      'Нарушение согласованных условий заказа'
    ]) {
      await tester.ensureVisible(find.text(text));
      await tester.tap(find.text(text));
      await tester.pumpAndSettle();
      final label = tester.renderObject<RenderParagraph>(find.text(text));
      expect(label.maxLines, isNull);
      expect(label.didExceedMaxLines, isFalse);
    }
    expect(find.byIcon(Icons.check), findsNWidgets(2));
    final submit = find.widgetWithText(FilledButton, 'Отправить оценку');
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(find.byType(TextField), 'Описание ситуации');
    await tester.pumpAndSettle();
    expect(tester.widget<FilledButton>(submit).onPressed, isNotNull);
  });
}
