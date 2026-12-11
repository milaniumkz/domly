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
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await _api.getMap('/gifts/config', authenticated: false);
      if (mounted) setState(() => _enabled = result['enabled'] == true);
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
    return SwitchListTile(
      title: const Text('Подарочные сертификаты'),
      subtitle: const Text(
          'Показывать клиентам кнопку «Подарить уборку» и разрешить покупку'),
      value: _enabled!,
      onChanged: _loading ? null : _save,
    );
  }
}
