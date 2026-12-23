import '../../theme/domly_palette.dart';
import '../../utils/legal_document_sections.dart';
import 'package:flutter/material.dart';

import '../../localization/translation_controller.dart';
import '../../services/app_config_service.dart';
import '../../theme/app_theme.dart';

class LegalDocumentScreen extends StatefulWidget {
  const LegalDocumentScreen({
    super.key,
    required this.contentKey,
    required this.fallback,
  });

  static const String offerRoute = '/legal/offer';
  static const String privacyRoute = '/legal/privacy';

  final String contentKey;
  final LegalDocumentFallback fallback;

  static LegalDocumentScreen offer() => const LegalDocumentScreen(
        contentKey: LegalDocumentFallback.offerKey,
        fallback: LegalDocumentFallback.offer,
      );

  static LegalDocumentScreen privacy() => const LegalDocumentScreen(
        contentKey: LegalDocumentFallback.privacyKey,
        fallback: LegalDocumentFallback.privacy,
      );

  @override
  State<LegalDocumentScreen> createState() => _LegalDocumentScreenState();
}

class _LegalDocumentScreenState extends State<LegalDocumentScreen> {
  final _scrollController = ScrollController();
  late Stream<Map<String, dynamic>?> _content;

  @override
  void initState() {
    super.initState();
    _content =
        AppConfigService.instance.infoContentStreamByKey(widget.contentKey);
  }

  @override
  void didUpdateWidget(covariant LegalDocumentScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.contentKey != widget.contentKey) {
      _content =
          AppConfigService.instance.infoContentStreamByKey(widget.contentKey);
    }
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Scaffold(
      backgroundColor: DomlyPalette.background(AppTheme.backgroundCream),
      body: SafeArea(
        child: Stack(
          children: [
            Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 820),
                child: StreamBuilder<Map<String, dynamic>?>(
                  stream: _content,
                  builder: (context, snapshot) {
                    TranslationScope.watch(context);
                    if (snapshot.connectionState == ConnectionState.waiting) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (snapshot.hasError && !snapshot.hasData) {
                      return Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child:
                              Column(mainAxisSize: MainAxisSize.min, children: [
                            Text('Не удалось загрузить документ'.tr()),
                            const SizedBox(height: 12),
                            FilledButton(
                              onPressed: () => setState(() {
                                _content = AppConfigService.instance
                                    .infoContentStreamByKey(widget.contentKey);
                              }),
                              child: Text('Попробовать снова'.tr()),
                            ),
                          ]),
                        ),
                      );
                    }
                    final data = snapshot.data;
                    final title = _read(data, 'title', widget.fallback.title);
                    final shortInfo =
                        _read(data, 'shortInfo', widget.fallback.shortInfo);
                    final fullInfo =
                        _read(data, 'fullInfo', widget.fallback.fullInfo);
                    return Scrollbar(
                      controller: _scrollController,
                      thumbVisibility: true,
                      child: SingleChildScrollView(
                        controller: _scrollController,
                        padding: const EdgeInsets.fromLTRB(24, 72, 24, 24),
                        child: Container(
                          padding: const EdgeInsets.all(24),
                          decoration: BoxDecoration(
                            color: DomlyPalette.surface(Colors.white),
                            borderRadius: BorderRadius.circular(24),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.08),
                                blurRadius: 24,
                                offset: const Offset(0, 12),
                              ),
                            ],
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                title.tr(),
                                style: Theme.of(context)
                                    .textTheme
                                    .headlineSmall
                                    ?.copyWith(
                                      color: DomlyPalette.foreground(
                                          AppTheme.darkText),
                                      fontWeight: FontWeight.w800,
                                    ),
                              ),
                              if (shortInfo.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                Text(
                                  shortInfo,
                                  style: Theme.of(context)
                                      .textTheme
                                      .bodyMedium
                                      ?.copyWith(
                                        color: DomlyPalette.foreground(
                                            AppTheme.mutedText),
                                        height: 1.45,
                                      ),
                                ),
                              ],
                              const SizedBox(height: 22),
                              if (widget.contentKey == LegalDocumentFallback.privacyKey) ...[
                                SelectableText('Оценка рекламы в Meta'.tr(),
                                    style: Theme.of(context).textTheme.titleMedium),
                                const SizedBox(height: 10),
                                SelectableText('DomLY фиксирует первый запуск, случайный ID установки и вход в профиль для внутренней статистики. С вашего разрешения сервер DomLY передаёт Meta сведения об установке, источнике из Google Play, устройстве, приложении, сумме и времени оплаты, ID событий, хешах телефона и ID аккаунта для оценки рекламы. Meta может сопоставить их с вашим аккаунтом. На iOS требуется разрешение Apple. Передачу можно отключить в настройках DomLY без ограничений для заказов.'.tr()),
                                const SizedBox(height: 22),
                              ],
                              for (final section
                                  in legalDocumentSections(fullInfo)) ...[
                                if (section.heading != null) ...[
                                  SelectableText(section.heading!,
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleMedium
                                          ?.copyWith(
                                              color: DomlyPalette.foreground(
                                                  AppTheme.darkText),
                                              fontWeight: FontWeight.w800,
                                              height: 1.4)),
                                  const SizedBox(height: 10),
                                ],
                                if (section.body.isNotEmpty)
                                  SelectableText(section.body,
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodyMedium
                                          ?.copyWith(
                                              color: DomlyPalette.foreground(
                                                  AppTheme.darkText),
                                              height: 1.6)),
                                const SizedBox(height: 24),
                              ],
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 10, 0, 0),
              child: Material(
                color:
                    DomlyPalette.surface(Colors.white.withValues(alpha: 0.94)),
                shape: const CircleBorder(),
                elevation: 8,
                shadowColor: Colors.black26,
                child: IconButton(
                  tooltip: 'Назад'.tr(),
                  icon: const Icon(Icons.arrow_back_ios_new_rounded),
                  onPressed: () {
                    final navigator = Navigator.of(context);
                    if (navigator.canPop()) {
                      navigator.pop();
                    } else {
                      navigator.pushReplacementNamed('/login');
                    }
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _read(Map<String, dynamic>? data, String key, String fallbackValue) {
    String clean(String value) => value
        .replaceAll(RegExp(r'^\s{0,3}#{1,6}\s*', multiLine: true), '')
        .replaceAll(RegExp(r'\*\*([^*]+)\*\*'), r'$1')
        .replaceAll(RegExp(r'^\s*\*\s+', multiLine: true), '• ')
        .replaceAll(RegExp(r'^\s*---+\s*$', multiLine: true), '')
        .replaceAll(RegExp(r'\n{3,}'), '\n\n')
        .trim();

    if (data == null) {
      return clean(fallbackValue.tr());
    }
    return clean(TranslationController.localizedValue(
      data,
      [key],
      fallback: fallbackValue,
    ));
  }
}

class LegalDocumentFallback {
  const LegalDocumentFallback({
    required this.title,
    required this.shortInfo,
    required this.fullInfo,
  });

  static const offerKey = 'legal_offer';
  static const privacyKey = 'legal_privacy';

  final String title;
  final String shortInfo;
  final String fullInfo;

  static const offer = LegalDocumentFallback(
    title: 'Договор оферты DomLY',
    shortInfo:
        'Публичные условия оказания услуг уборки, оплаты, отмены и возврата.',
    fullInfo: '''
1. Модель работы
DomLY принимает заявки клиента на уборку квартиры или дома, рассчитывает стоимость по выбранному пакету, площади и дополнительным услугам, принимает оплату и передает заказ исполнителю. Исполнитель выполняет уборку по чек-листу, клиент может общаться с исполнителем и поддержкой через приложение.

2. Оплата
Клиент оплачивает пакет уборки или дополнительные услуги банковской картой через интернет-эквайринг либо через Kaspi.kz. Заказ считается подтвержденным после успешной оплаты или подтверждения счета.

3. Проверка площади
Если площадь не подтверждена, DomLY может запросить проверку квадратуры отделом контроля качества. После подтверждения площади стоимость заказа может быть пересчитана.

4. Отмена и возврат
Отмена и возврат рассматриваются администрацией DomLY по обращению клиента. Возврат выполняется тем же способом, которым была произведена оплата, если это поддерживается платежной системой.

5. Реквизиты организации
Наименование: ТОО «DomLY»
БИН: 260440000313
Юридический адрес: Адрес уточняется
Банк: АО «Банк ЦентрКредит»
ИИК: KZ11 8562 2031 5395 7207
БИК: KCJBKZKX
КБе: 17
Телефон: +7 778 111 0170
Email: milaniumkz@yandex.kz
''',
  );

  static const privacy = LegalDocumentFallback(
    title: 'Политика конфиденциальности DomLY',
    shortInfo:
        'Как DomLY собирает, использует и защищает данные пользователей и исполнителей.',
    fullInfo: '''
1. Какие данные собираются
DomLY может собирать имя, номер телефона, адрес, город, координаты дома, данные заказов, оплат, сообщений, фотографий отчетов, жалоб, отзывов и техническую информацию приложения.

2. Для чего используются данные
Данные нужны для регистрации, подтверждения адреса и площади, расчета стоимости, приема оплаты, назначения исполнителя, выполнения уборки, поддержки клиента, уведомлений и контроля качества.

3. Передача данных
DomLY передает исполнителю только данные, необходимые для выполнения заказа: адрес, время, параметры уборки, чек-лист и контактные данные для связи по заказу. Данные оплаты обрабатываются платежными провайдерами.

4. Хранение и защита
DomLY хранит данные на сервере DomLY и применяет технические меры защиты доступа. Доступ к данным предоставляется только пользователю, исполнителю, администратору и сервисным ролям в рамках их задач.

5. Права пользователя
Пользователь может запросить уточнение, исправление или удаление своих данных через поддержку DomLY, если хранение этих данных больше не требуется для исполнения обязательств и требований закона.

6. Реквизиты организации
Наименование: ТОО «DomLY»
БИН: 260440000313
Юридический адрес: Адрес уточняется
Телефон: +7 778 111 0170
Email: milaniumkz@yandex.kz
''',
  );
}
