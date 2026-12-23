import 'package:flutter/material.dart';
import '../localization/translation_controller.dart';
import '../services/backend_api_service.dart';

const _ru = {
  'single': 'разовая уборка',
  'monthly': 'ежемесячные пакеты',
  'quarterly': 'квартальные пакеты',
  'general': 'генеральная уборка',
  'renovation': 'уборка после ремонта',
  'extras': 'отдельно оплачиваемые допуслуги',
};
const _kk = {
  'single': 'бір реттік тазалау',
  'monthly': 'айлық пакеттер',
  'quarterly': 'тоқсандық пакеттер',
  'general': 'күрделі тазалау',
  'renovation': 'жөндеуден кейінгі тазалау',
  'extras': 'бөлек төленетін қосымша қызметтер',
};

String companyGiftTerms(dynamic policy, {bool? kazakh}) {
  if (policy is! Map) return '';
  final kk = kazakh ?? (TranslationController.active?.localeCode == 'kk');
  final labels = kk ? _kk : _ru;
  String list(bool allowed) => labels.entries
      .where((e) => policy[e.key] == allowed)
      .map((e) => e.value)
      .join(', ');
  final yes = list(true), no = list(false);
  return [
    policy[kk ? 'kk' : 'ru'] ?? '',
    if (yes.isNotEmpty) '${kk ? 'Қолданылады' : 'Можно оплатить'}: $yes.',
    if (no.isNotEmpty)
      '${kk ? 'Қолданылмайды' : 'Не распространяется на услуги'}: $no.',
  ].join('\n');
}

class CompanyGiftSettings extends StatefulWidget {
  const CompanyGiftSettings({super.key});
  @override
  State<CompanyGiftSettings> createState() => _CompanyGiftSettingsState();
}

class _CompanyGiftSettingsState extends State<CompanyGiftSettings> {
  final api = BackendApiService.instance;
  bool busy = false;
  Future<void> edit() async {
    setState(() => busy = true);
    try {
      final data = await api.getMap('/gifts/config', authenticated: false);
      final draft = Map<String, dynamic>.from(data['companyPolicy'] as Map);
      if (!mounted) return;
      final saved = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) {
          bool saving = false, kk = false;
          String? error;
          return StatefulBuilder(
            builder: (ctx, update) => AlertDialog(
              scrollable: true,
              title: Text('Сертификаты от DomLY'.tr()),
              content: SizedBox(
                width: 530,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Условия действуют и для ранее выданных подарков компании. Купленные сертификаты не меняются.'
                          .tr(),
                    ),
                    for (final lang in ['ru', 'kk'])
                      Padding(
                        padding: const EdgeInsets.only(top: 14),
                        child: TextFormField(
                          enabled: !saving,
                          initialValue: draft[lang],
                          minLines: 2,
                          maxLines: 5,
                          maxLength: 500,
                          decoration: InputDecoration(
                            labelText: lang == 'ru'
                                ? 'Описание на русском'.tr()
                                : 'Описание на казахском'.tr(),
                            border: const OutlineInputBorder(),
                          ),
                          onChanged: (v) => update(() {
                            draft[lang] = v;
                            kk = lang == 'kk';
                          }),
                        ),
                      ),
                    Text(
                      'Что можно оплатить'.tr(),
                      style: Theme.of(ctx).textTheme.titleMedium,
                    ),
                    for (final e
                        in (TranslationController.active?.localeCode == 'kk'
                                ? _kk
                                : _ru)
                            .entries)
                      CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        controlAffinity: ListTileControlAffinity.leading,
                        title: Text(e.value),
                        value: draft[e.key] == true,
                        onChanged: saving
                            ? null
                            : (v) => update(() => draft[e.key] = v == true),
                      ),
                    Wrap(
                      spacing: 8,
                      children: [
                        for (final lang in ['RU', 'KK'])
                          ChoiceChip(
                            label: Text(lang),
                            selected: kk == (lang == 'KK'),
                            onSelected: (_) => update(() => kk = lang == 'KK'),
                          ),
                      ],
                    ),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Text(companyGiftTerms(draft, kazakh: kk)),
                      ),
                    ),
                    if (error != null)
                      Text(
                        error!,
                        style: TextStyle(
                          color: Theme.of(ctx).colorScheme.error,
                        ),
                      ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: saving ? null : () => Navigator.pop(ctx),
                  child: Text('Отмена'.tr()),
                ),
                FilledButton(
                  onPressed:
                      saving ||
                          [
                            'ru',
                            'kk',
                          ].any((l) => draft[l].toString().trim().isEmpty)
                      ? null
                      : () async {
                          update(() {
                            saving = true;
                            error = null;
                          });
                          try {
                            await api.postMap(
                              '/admin/settings',
                              body: {
                                'key': 'companyGiftPolicy',
                                'value': draft,
                              },
                            );
                            if (ctx.mounted) Navigator.pop(ctx, true);
                          } catch (_) {
                            if (ctx.mounted)
                              update(() {
                                saving = false;
                                error = 'Не удалось сохранить изменения'.tr();
                              });
                          }
                        },
                  child: Text('Сохранить'.tr()),
                ),
              ],
            ),
          );
        },
      );
      if (mounted && saved == true)
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Условия сохранены'.tr())));
    } catch (_) {
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Не удалось загрузить данные'.tr())),
        );
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Align(
    alignment: Alignment.centerLeft,
    child: OutlinedButton.icon(
      onPressed: busy ? null : edit,
      icon: const Icon(Icons.tune),
      label: Text('Условия сертификатов DomLY'.tr()),
    ),
  );
}
