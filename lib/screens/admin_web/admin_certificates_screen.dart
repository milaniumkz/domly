import '../../ui/company_gift_policy.dart';
import 'package:flutter/material.dart';

import '../../localization/translation_controller.dart';
import '../../services/backend_api_service.dart';
import '../../utils/admin_date_time.dart';
import '../../utils/user_error_message.dart';

const _filters = {
  'all': 'Все',
  'paid': 'Оплаченные',
  'awaiting_activation': 'Ожидают активации',
  'activated': 'Активированные',
  'unpaid': 'Не оплаченные',
  'cancelled': 'Отменённые',
  'rejected': 'Отклонённые',
  'refunded': 'Возвращённые',
};

const _paymentLabels = {
  'draft': 'Черновик',
  'invoice_requested': 'Запрошен счёт',
  'pending': 'Ожидает оплаты',
  'paid': 'Оплачено',
  'cancelled': 'Отменено',
  'rejected': 'Отклонено',
  'refunded': 'Возвращено',
  'campaign': 'Подарок DomLY',
};

const _providers = {
  'kaspi': 'Kaspi',
  'bcc': 'Онлайн-оплата BCC',
  'bonus': 'Бонусы',
  'manual': 'Ручная оплата',
  'campaign': 'Подарок от DomLY',
};

class AdminCertificatesScreen extends StatefulWidget {
  const AdminCertificatesScreen({super.key, this.focusedId});

  final String? focusedId;

  @override
  State<AdminCertificatesScreen> createState() =>
      _AdminCertificatesScreenState();
}

class _AdminCertificatesScreenState extends State<AdminCertificatesScreen> {
  final _search = TextEditingController();
  String _query = '';
  String _status = 'all';
  int _offset = 0;
  late Future<Map<String, dynamic>> _result;

  @override
  void initState() {
    super.initState();
    _query = _search.text = widget.focusedId ?? '';
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _load() {
    _result = BackendApiService.instance.getMap('/admin/certificates', query: {
      'status': _status,
      'q': _query,
      'offset': '$_offset',
    });
  }

  void _submitSearch(String value) => setState(() {
        _query = value.trim();
        _offset = 0;
        _load();
      });

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Text('Сертификаты'.tr(),
                  style: Theme.of(context).textTheme.headlineSmall),
            ),
            IconButton(
              tooltip: 'Обновить'.tr(),
              onPressed: () => setState(_load),
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        const SizedBox(height: 12),
        const CompanyGiftSettings(),
        const SizedBox(height: 12),
        TextField(
          controller: _search,
          maxLength: 150,
          textInputAction: TextInputAction.search,
          onSubmitted: _submitSearch,
          decoration: InputDecoration(
            labelText: 'Имя, телефон или номер платежа'.tr(),
            counterText: '',
            border: const OutlineInputBorder(),
            suffixIcon: IconButton(
              tooltip: 'Найти'.tr(),
              onPressed: () => _submitSearch(_search.text),
              icon: const Icon(Icons.search),
            ),
          ),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            for (final filter in _filters.entries)
              ChoiceChip(
                label: Text(filter.value.tr()),
                selected: _status == filter.key,
                onSelected: (selected) {
                  if (!selected) return;
                  setState(() {
                    _status = filter.key;
                    _offset = 0;
                    _load();
                  });
                },
              ),
          ],
        ),
        const SizedBox(height: 16),
        FutureBuilder<Map<String, dynamic>>(
          future: _result,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return Text(UserErrorMessage.message(snapshot.error!));
            }
            final data = snapshot.data!;
            final items = (data['items'] as List).cast<Map<String, dynamic>>();
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (items.isEmpty) Text('Сертификаты не найдены'.tr()),
                for (final item in items)
                  _CertificateCard(
                    key: ValueKey(item['id']),
                    item: item,
                    expanded: item['id'] == widget.focusedId,
                  ),
                if (_offset > 0 || data['hasMore'] == true)
                  Wrap(
                    spacing: 8,
                    children: [
                      OutlinedButton(
                        onPressed: _offset == 0
                            ? null
                            : () => setState(() {
                                  _offset -= 25;
                                  _load();
                                }),
                        child: Text('Назад'.tr()),
                      ),
                      OutlinedButton(
                        onPressed: data['hasMore'] != true
                            ? null
                            : () => setState(() {
                                  _offset += 25;
                                  _load();
                                }),
                        child: Text('Далее'.tr()),
                      ),
                    ],
                  ),
              ],
            );
          },
        ),
      ],
    );
  }
}

class _CertificateCard extends StatelessWidget {
  const _CertificateCard({super.key, required this.item, required this.expanded});

  final bool expanded;

  final Map<String, dynamic> item;

  String _person(String key, String fallback) {
    if (item['source'] == 'campaign' && key == 'purchaser') return 'DomLY';
    final name = item['${key}_name']?.toString().trim() ?? '';
    final phone = item['${key}_phone'];
    return '${name.isEmpty ? fallback : name}${phone == null ? '' : ' · $phone'}';
  }

  @override
  Widget build(BuildContext context) {
    final status = item['payment_status'];
    final activated = item['redeemed_at'] != null;
    final paymentNumber = item['payment_number'];
    final amount = '${item['amount']}'.replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (_) => '\u00a0',
    );
    final paymentLabel = (_paymentLabels[status] ?? 'Неизвестный статус').tr();
    final activationLabel = activated
        ? 'Активирован'.tr()
        : status == 'paid'
            ? 'Ожидает активации'.tr()
            : null;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ExpansionTile(
        initiallyExpanded: expanded,
        title: Text('$amount ₸ · $paymentLabel'
            '${activationLabel == null ? '' : ' · $activationLabel'}'),
        subtitle: Text([
          '${'Даритель'.tr()}: ${_person('purchaser', 'Имя не указано'.tr())}',
          '${'Получатель'.tr()}: ${_person('recipient', item['recipient_id'] == null ? 'Аккаунт не найден'.tr() : 'Имя не указано'.tr())}',
        ].join('\n')),
        childrenPadding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _detail('Создан', formatAdminDateTime(item['created_at'])),
          _detail('Способ оплаты', (_providers[item['provider']] ?? '—').tr()),
          _detail(
              'Платёж',
              item['source'] == 'campaign'
                  ? 'Не требуется · сертификат от DomLY'.tr()
                  : paymentNumber == null
                      ? '${item['payment_id']}'
                      : '№$paymentNumber'),
          if (item['paid_at'] != null)
            _detail('Оплачен', formatAdminDateTime(item['paid_at'])),
          if (item['issued_at'] != null)
            _detail('Выпущен', formatAdminDateTime(item['issued_at'])),
          if (item['sent_at'] != null)
            _detail(
                'Уведомление создано', formatAdminDateTime(item['sent_at'])),
          if (activated)
            _detail('Активирован', formatAdminDateTime(item['redeemed_at'])),
          _detail('ID сертификата', '${item['id']}'),
        ],
      ),
    );
  }

  Widget _detail(String label, String value) => SizedBox(
        width: double.infinity,
        child: Padding(
          padding: const EdgeInsets.only(top: 6),
          child: SelectableText('${label.tr()}: $value'),
        ),
      );
}
