import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../localization/translation_controller.dart';

Future<void> openSupportWhatsApp(BuildContext context) async {
  final uri = Uri.https('wa.me', '/77011120695');
  var opened = false;
  try {
    opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
  } catch (_) {
    opened = false;
  }
  if (!opened && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text('Не удалось открыть ссылку. Попробуйте позже.'.tr()),
    ));
  }
}
