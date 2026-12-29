import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../../services/backend_api_service.dart';

class OtpWhatsAppPage extends StatefulWidget {
  const OtpWhatsAppPage({super.key});
  @override
  State<OtpWhatsAppPage> createState() => _OtpPage();
}

class _OtpPage extends State<OtpWhatsAppPage> {
  final phone = TextEditingController(text: '+7');
  Map<String, dynamic> data = {};
  Timer? timer;
  bool busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    call('status');
  }

  @override
  void dispose() {
    timer?.cancel();
    phone.dispose();
    super.dispose();
  }

  Future<void> call(String action) async {
    if (busy) return;
    timer?.cancel();
    busy = true;
    if (action != 'status') {
      setState(() {
        error = null;
      });
    }
    try {
      final value = await BackendApiService.instance.postMap(
          '/admin/otp-whatsapp/$action',
          body: {if (action == 'code') 'phone': phone.text});
      if (mounted) {
        setState(() {
          data = value;
          error = null;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          data = {};
          error = e is BackendApiException && e.statusCode == 403
              ? 'Подключение доступно только суперадмину.'
              : 'Не удалось обновить WhatsApp. Проверьте доступ и повторите попытку.';
        });
      }
    } finally {
      busy = false;
      if (mounted && error == null) {
        final fast =
            ['connecting', 'pairing', 'reconnecting'].contains(data['state']);
        timer = Timer(Duration(seconds: fast ? 3 : 25), () => call('status'));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = data['state'];
    final ready = state == 'online';
    final enabled = data['enabled'] == true;
    final pairing = ['pairing', 'connecting'].contains(state);
    final qr = data['qr'] as String?;
    return ListView(padding: const EdgeInsets.all(16), children: [
      Align(
          alignment: Alignment.topLeft,
          child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 560),
              child: Card(
                  child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Row(children: [
                              const Icon(Icons.message_outlined,
                                  color: Color(0xff187951)),
                              const SizedBox(width: 10),
                              Expanded(
                                  child: Text('WhatsApp',
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleLarge)),
                              IconButton(
                                  tooltip: 'Обновить',
                                  onPressed: () => call('status'),
                                  icon: const Icon(Icons.refresh)),
                            ]),
                            const SizedBox(height: 12),
                            Text(
                                error ??
                                    (ready
                                        ? 'Подключён •••• ${data['account'] ?? ''}'
                                        : const {
                                              'idle': 'Нет подключения',
                                              'lost':
                                                  'Сессия завершена. Подключите WhatsApp заново.',
                                              'reconnecting':
                                                  'Восстанавливаем соединение…',
                                              'connecting': 'Подключаемся…',
                                              'expired':
                                                  'Подключение не завершено. Попробуйте ещё раз.',
                                              'pairing':
                                                  'Ожидаем подтверждения в WhatsApp'
                                            }[state] ??
                                            'Проверяем подключение…'),
                                style: TextStyle(
                                    fontWeight: FontWeight.w600,
                                    color:
                                        ready ? Colors.green.shade800 : null)),
                            const SizedBox(height: 12),
                            if (state != null)
                              Text(ready && enabled
                                  ? 'Коды входа отправляются с этого номера.'
                                  : 'Коды входа отправляются через прежний канал.'),
                            const SizedBox(height: 14),
                            if (ready) ...[
                              FilledButton(
                                  onPressed: busy
                                      ? null
                                      : () =>
                                          call(enabled ? 'disable' : 'enable'),
                                  child: Text(enabled
                                      ? 'Вернуть прежний канал'
                                      : 'Включить отправку кодов')),
                              const Text(
                                  'Чтобы отвязать устройство, завершите сеанс в WhatsApp на телефоне.'),
                            ],
                            if (['idle', 'lost', 'expired']
                                .contains(state)) ...[
                              const Text(
                                  'Используйте выделенный рабочий номер. Связанное устройство получит доступ к аккаунту WhatsApp.'),
                              const SizedBox(height: 14),
                              FilledButton.icon(
                                  onPressed: busy ? null : () => call('qr'),
                                  icon: const Icon(Icons.qr_code),
                                  label: const Text('Подключить по QR-коду')),
                              const SizedBox(height: 20),
                              TextField(
                                  controller: phone,
                                  keyboardType: TextInputType.phone,
                                  decoration: const InputDecoration(
                                      labelText:
                                          'Номер WhatsApp с кодом страны',
                                      border: OutlineInputBorder())),
                              const SizedBox(height: 10),
                              OutlinedButton(
                                  onPressed: busy
                                      ? null
                                      : () {
                                          if (!RegExp(r'^[1-9]\d{7,14}$')
                                              .hasMatch(phone.text.replaceAll(
                                                  RegExp(r'[ +()-]'), ''))) {
                                            ScaffoldMessenger.of(context)
                                                .showSnackBar(const SnackBar(
                                                    content: Text(
                                                        'Проверьте номер телефона')));
                                            return;
                                          }
                                          call('code');
                                        },
                                  child: const Text('Подключить по коду')),
                            ],
                            if (pairing) ...[
                              const Text(
                                  'На телефоне откройте WhatsApp → Связанные устройства → Привязка устройства. Отсканируйте QR или выберите привязку по номеру и введите код. Никому его не передавайте.'),
                              if (qr != null)
                                Image.memory(base64Decode(qr.split(',').last),
                                    height: 280, fit: BoxFit.contain)
                              else if (data['code'] != null)
                                SelectableText(data['code'],
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                        fontSize: 28, letterSpacing: 3))
                              else
                                const LinearProgressIndicator(),
                              Text(
                                  'До завершения попытки осталось ${data['seconds']} с'),
                              TextButton(
                                  onPressed: busy ? null : () => call('cancel'),
                                  child: const Text('Отменить привязку')),
                            ],
                            const Divider(height: 32),
                            const Text(
                                'При потере сессии администраторы получат уведомление. Регулярно открывайте WhatsApp на основном телефоне.'),
                          ]))))),
    ]);
  }
}
