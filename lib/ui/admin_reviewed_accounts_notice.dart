import '../localization/translation_controller.dart';
import 'package:flutter/material.dart';
import '../services/backend_api_service.dart';
import '../utils/user_error_message.dart';

class AdminReviewedAccountsNotice extends StatefulWidget {
  const AdminReviewedAccountsNotice(
      {super.key, required this.customers, required this.onOpen});
  final List<Map<String, dynamic>> customers;
  final VoidCallback onOpen;
  @override
  State<AdminReviewedAccountsNotice> createState() =>
      _AdminReviewedAccountsNoticeState();
}

class _AdminReviewedAccountsNoticeState
    extends State<AdminReviewedAccountsNotice> {
  final _reviewed = <String>{};
  bool _busy = false;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await BackendApiService.instance
          .getMap('/admin/dashboard/reviewed-accounts');
      if (mounted)
        setState(
            () => _reviewed.addAll((r['ids'] as List? ?? []).map((v) => '$v')));
    } catch (_) {/* A failed preference read never hides the warning. */}
  }

  Future<void> _ack(List<String> ids) async {
    setState(() => _busy = true);
    try {
      await BackendApiService.instance
          .postMap('/admin/dashboard/reviewed-accounts', body: {'ids': ids});
      if (mounted) setState(() => _reviewed.addAll(ids));
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(UserErrorMessage.message(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    final ids = widget.customers
        .where((c) =>
            c['deletedWithPayments'] == true &&
            !_reviewed.contains('${c['id']}'))
        .map((c) => '${c['id']}')
        .toList();
    if (ids.isEmpty) return const SizedBox.shrink();
    return Card(
        color: const Color(0xFFFEE2E2),
        child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.warning_amber_rounded,
                          color: Color(0xFFB91C1C)),
                      title: Text(
                          'Удалённые аккаунты с оплатами: ${ids.length}',
                          style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: const Text(
                          'Проверьте пакеты и возможность восстановления клиента.'),
                      onTap: widget.onOpen),
                  Wrap(spacing: 8, children: [
                    TextButton(
                        onPressed: widget.onOpen,
                        child: Text('Посмотреть'.tr())),
                    OutlinedButton(
                        onPressed: _busy ? null : () => _ack(ids),
                        child: Text(_busy ? 'Сохраняем…' : 'Рассмотрено'))
                  ])
                ])));
  }
}
