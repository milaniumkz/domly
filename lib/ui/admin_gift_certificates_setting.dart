import 'package:flutter/material.dart';

import '../services/backend_api_service.dart';

class AdminGiftCertificatesSetting extends StatefulWidget {
  const AdminGiftCertificatesSetting({super.key});

  @override
  State<AdminGiftCertificatesSetting> createState() =>
      _AdminGiftCertificatesSettingState();
}

class _AdminGiftCertificatesSettingState
    extends State<AdminGiftCertificatesSetting> {
  final _api = BackendApiService.instance;
  bool? _enabled;
  Map<String, dynamic> _config = {};
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await _api.getMap('/gifts/config', authenticated: false);
      if (mounted) {
        setState(() {
          _config = result;
          _enabled = result['enabled'] == true;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _enabled = null);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save(bool value) async {
    setState(() => _loading = true);
    try {
      await _api.postMap('/admin/settings',
          body: {'key': 'giftCertificatesEnabled', 'value': value});
      if (mounted) setState(() => _enabled = value);
    } catch (error) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('$error')));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _editPresentation() async {
    final values = await showDialog<Map<String, Object>>(
      context: context,
      builder: (_) => _GiftPresentationDialog(config: _config),
    );
    if (!mounted || values == null) return;
    setState(() => _loading = true);
    try {
      await _api.postMap('/admin/settings',
          body: {'key': 'giftCertificatesPresentation', 'value': values});
      await _load();
    } catch (error) {
      if (!mounted) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_enabled == null)
      return ListTile(
        title: const Text('Подарочные сертификаты'),
        subtitle: Text(
            _loading ? 'Загрузка настройки' : 'Не удалось загрузить настройку'),
        trailing: _loading
            ? null
            : IconButton(
                icon: const Icon(Icons.refresh),
                onPressed: () {
                  setState(() => _loading = true);
                  _load();
                }),
      );
    return Column(children: [
      SwitchListTile(
        title: const Text('Подарочные сертификаты'),
        subtitle: const Text(
            'Показывать клиентам кнопку «Подарить уборку» и разрешить покупку'),
        value: _enabled!,
        onChanged: _loading ? null : _save,
      ),
      ListTile(
        title: const Text('Тексты и суммы сертификатов'),
        trailing: const Icon(Icons.edit_outlined),
        enabled: !_loading,
        onTap: _loading ? null : _editPresentation,
      ),
    ]);
  }
}

class _GiftPresentationDialog extends StatefulWidget {
  const _GiftPresentationDialog({required this.config});

  final Map<String, dynamic> config;

  @override
  State<_GiftPresentationDialog> createState() =>
      _GiftPresentationDialogState();
}

class _GiftPresentationDialogState extends State<_GiftPresentationDialog> {
  late final _title =
      TextEditingController(text: widget.config['title'] as String?);
  late final _hint =
      TextEditingController(text: widget.config['purchaseHint'] as String?);
  late final _min =
      TextEditingController(text: '${widget.config['minAmount'] ?? 1}');
  late final _max =
      TextEditingController(text: '${widget.config['maxAmount'] ?? 1000000}');
  String? _error;

  @override
  void dispose() {
    for (final controller in [_title, _hint, _min, _max]) {
      controller.dispose();
    }
    super.dispose();
  }

  void _submit() {
    final min = int.tryParse(_min.text.trim());
    final max = int.tryParse(_max.text.trim());
    if (min == null || max == null || min < 1 || min > max || max > 1000000) {
      setState(() => _error = 'Укажите диапазон от 1 до 1 000 000 ₸.');
      return;
    }
    Navigator.pop(context, <String, Object>{
      'minAmount': min,
      'maxAmount': max,
      'title': _title.text.trim(),
      'purchaseHint': _hint.text.trim(),
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Подарочные сертификаты'),
        content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(
              controller: _title,
              maxLength: 180,
              decoration:
                  const InputDecoration(labelText: 'Заголовок баннера')),
          TextField(
              controller: _hint,
              maxLength: 180,
              decoration:
                  const InputDecoration(labelText: 'Инструкция при покупке')),
          TextField(
              controller: _min,
              keyboardType: TextInputType.number,
              decoration:
                  const InputDecoration(labelText: 'Минимальная сумма, ₸')),
          TextField(
              controller: _max,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(
                  labelText: 'Максимальная сумма, ₸', errorText: _error)),
        ])),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Отмена')),
          FilledButton(onPressed: _submit, child: const Text('Сохранить')),
        ],
      );
}
