import 'package:flutter/material.dart';
import '../../services/backend_api_service.dart';
import '../../localization/translation_controller.dart';

// Keep existing deep links to the cleaner's handoff screen.
class PhotoReportScreen extends StatefulWidget {
  const PhotoReportScreen({super.key, required this.orderId});
  final String orderId;
  @override
  State<PhotoReportScreen> createState() => _Handoff();
}

class _Handoff extends State<PhotoReportScreen> {
  bool busy = false;
  String? message;
  Future<void> send() async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final result = await BackendApiService.instance.postMap(
          '/orders/${widget.orderId}/status',
          body: {'status': 'completed'});
      if (!mounted) return;
      final text = switch (result['inspection']) {
        'team' => 'Ждём остальных участников команды.',
        'issue' =>
          'Клиент оставил замечания. Исправьте их и отправьте результат повторно.',
        _ => result['status'] == 'completed'
            ? 'Уборка завершена'
            : 'Ожидаем подтверждения клиента.'
      };
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(text.tr())));
      Navigator.pop(context);
    } catch (e) {
      if (mounted)
        setState(() {
          busy = false;
          message = e.toString();
        });
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: Text('Приёмка уборки'.tr())),
      body: ListView(padding: const EdgeInsets.all(22), children: [
        Text(
            'Проверьте чек-лист и покажите результат клиенту. Уборка завершится после его подтверждения.'
                .tr()),
        const SizedBox(height: 20),
        OutlinedButton(
            onPressed: busy
                ? null
                : () => Navigator.pushNamed(context, '/cleaner/checklist',
                    arguments: {'orderId': widget.orderId}),
            child: Text('Чек-лист'.tr())),
        FilledButton(
            onPressed: busy ? null : send,
            child: Text('Передать на проверку'.tr())),
        if (message != null)
          Text(message!,
              style: TextStyle(color: Theme.of(context).colorScheme.error))
      ]));
}
