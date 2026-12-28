import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../services/backend_api_service.dart';

class KaspiCashier extends StatefulWidget {
  const KaspiCashier({super.key});
  @override
  State<KaspiCashier> createState() => _CashierState();
}

class _CashierState extends State<KaspiCashier> {
  final phone = TextEditingController(text: '+7');
  final otp = TextEditingController();
  Map<String, dynamic> state = {};
  bool busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    call('getStatus');
  }

  @override
  void dispose() {
    phone.dispose();
    otp.dispose();
    super.dispose();
  }

  Future<void> call(String action, {String? org, String? audience}) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await BackendApiService.instance
          .postMap('/admin/kaspi-cashier/$action', body: {
        if (audience != null) 'audience': audience,
        if (action == 'startLogin' || audience == 'pilot') 'phone': phone.text,
        if (action == 'verifyLogin') ...{
          'challengeId': state['challengeId'],
          'otp': otp.text
        },
        if (org != null) 'organizationId': org,
      });
      if (mounted) {
        state = result;
        if (action == 'verifyLogin' || action == 'disconnect') phone.text = '+7';
      }
    } catch (e) {
      if (mounted) error = e.toString();
    } finally {
      if (mounted) {
        otp.clear();
        setState(() => busy = false);
      }
    }
  }

  Future<void> disconnect() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Выйти из Kaspi кассира?'),
        content: const Text('Выставленные счета сохранятся. До нового входа прямые платежи Kaspi и проверка счетов будут недоступны. Для сверки прежних счетов выберите ту же организацию.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialog, false), child: const Text('Назад')),
          FilledButton(onPressed: () => Navigator.pop(dialog, true), child: const Text('Выйти')),
        ],
      ),
    );
    if (mounted && yes == true) await call('disconnect');
  }

  Widget button(String label, String action) => FilledButton(
      onPressed: busy ? null : () => call(action), child: Text(label));
  @override
  Widget build(BuildContext context) {
    final pending = state['pendingAuth'] == true;
    return Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 510),
            child: Card(
                child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text('Kaspi кассир',
                              style: Theme.of(context).textTheme.titleLarge),
                          const SizedBox(height: 16),
                          if (busy) const LinearProgressIndicator(),
                          if (error != null)
                            Text(error!,
                                style: TextStyle(
                                    color:
                                        Theme.of(context).colorScheme.error)),
                          if (state['enabled'] == false)
                            const Text('Подключение выключено на сервере.'),
                          if (state['connected'] == true) ...[
                            Text(
                                'Подключено · ${state['organization']?['name'] ?? 'Выберите организацию'}'),
                            OutlinedButton.icon(
                                onPressed: busy ? null : disconnect,
                                icon: const Icon(Icons.logout),
                                label: const Text('Выйти')),
                            for (final org in state['organizations'] ?? [])
                              RadioListTile<String>(
                                  title: Text(org['name'] ?? ''),
                                  value: org['id'].toString(),
                                  groupValue:
                                      state['organization']?['id']?.toString(),
                                  onChanged: busy
                                      ? null
                                      : (id) =>
                                          call('selectOrganization', org: id)),
                            if (state['connectionActive'] == true)
                              const Text('Связь с Kaspi подтверждена'),
                            button('Проверить соединение', 'checkConnection'),
                            const Divider(height: 32),
                            Text(switch (state['audience']) {
                              'pilot' => 'Прямой Kaspi для одного клиента',
                              'web' => 'Прямой Kaspi для всего сайта',
                              _ => 'На сайте действует прежняя оплата'
                            }),
                            const Text(
                                'Мобильное приложение продолжит работать через MoonAI. Все счета Kaspi реальные.'),
                            TextField(
                                controller: phone,
                                keyboardType: TextInputType.phone,
                                decoration: const InputDecoration(
                                    labelText: 'Телефон клиента для проверки')),
                            OutlinedButton(
                                onPressed: busy
                                    ? null
                                    : () =>
                                        call('configure', audience: 'pilot'),
                                child:
                                    const Text('Включить для одного клиента')),
                            FilledButton(
                                onPressed: busy
                                    ? null
                                    : () async {
                                        final yes = await showDialog<bool>(
                                            context: context,
                                            builder: (ctx) => AlertDialog(
                                                    title: const Text(
                                                        'Переключить весь сайт на Kaspi?'),
                                                    content: const Text(
                                                        'Новые счета сайта пойдут напрямую в Kaspi. Существующие счета сохранятся.'),
                                                    actions: [
                                                      TextButton(
                                                          onPressed: () =>
                                                              Navigator.pop(
                                                                  ctx, false),
                                                          child: const Text(
                                                              'Назад')),
                                                      FilledButton(
                                                          onPressed: () =>
                                                              Navigator.pop(
                                                                  ctx, true),
                                                          child: const Text(
                                                              'Переключить'))
                                                    ]));
                                        if (yes == true && mounted)
                                          await call('configure',
                                              audience: 'web');
                                      },
                                child: const Text('Включить на всём сайте')),
                            TextButton(
                                onPressed: busy
                                    ? null
                                    : () => call('configure', audience: 'off'),
                                child: const Text('Вернуть сайт на MoonAI')),
                          ] else if (state['enabled'] == true) ...[
                            if (pending)
                              Text('СМС отправлено на ${state['phoneHint']}'),
                            TextField(
                                controller: pending ? otp : phone,
                                enabled: !busy,
                                keyboardType: TextInputType.phone,
                                obscureText: pending,
                                maxLength: pending ? 8 : 12,
                                inputFormatters: pending
                                    ? [FilteringTextInputFormatter.digitsOnly]
                                    : [],
                                decoration: InputDecoration(
                                    labelText: pending
                                        ? 'Код из СМС'
                                        : 'Телефон кассира Kaspi')),
                            button(pending ? 'Подтвердить код' : 'Получить СМС',
                                pending ? 'verifyLogin' : 'startLogin'),
                          ],
                          TextButton(
                              onPressed: busy ? null : () => call('getStatus'),
                              child: const Text('Обновить статус')),
                        ])))));
  }
}
