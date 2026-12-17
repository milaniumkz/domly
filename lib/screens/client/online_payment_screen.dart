import '../../theme/domly_palette.dart';
import 'package:flutter/material.dart';

import '../../localization/translation_controller.dart';
import '../../ui/domly_ui.dart';
import 'online_payment_view.dart';

class OnlinePaymentScreen extends StatelessWidget {
  const OnlinePaymentScreen({
    super.key,
    required this.orderId,
    required this.paymentHtml,
    this.actionUrl,
    this.onClose,
  });

  final String orderId;
  final String paymentHtml;
  final String? actionUrl;
  final VoidCallback? onClose;

  static OnlinePaymentScreen fromArgs(Object? args) {
    final map = args is Map ? Map<String, dynamic>.from(args) : {};
    return OnlinePaymentScreen(
      orderId: (map['orderId'] ?? '').toString(),
      paymentHtml: (map['paymentHtml'] ?? '').toString(),
      actionUrl: map['actionUrl']?.toString(),
    );
  }

  void _close(BuildContext context) {
    if (!context.mounted) return;
    if (onClose != null) {
      onClose!();
      return;
    }
    Navigator.of(context).pushNamedAndRemoveUntil(
      '/client/orders',
      (route) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Scaffold(
      backgroundColor: DomlyPalette.background(DomlyColors.background),
      appBar: AppBar(
        title: Text('Онлайн-платёж'.tr()),
        leading: IconButton(
          icon: const Icon(Icons.close),
          onPressed: () => _close(context),
        ),
      ),
      body: paymentHtml.trim().isEmpty
          ? Center(
              child: Text(
                'Не удалось открыть оплату'.tr(),
                style: TextStyle(
                    color: DomlyPalette.foreground(DomlyColors.foreground)),
              ),
            )
          : OnlinePaymentView(
              html: paymentHtml,
              baseUrl: actionUrl,
              onReturned: () => _close(context),
            ),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 8, 16, 16),
        child: DomlySecondaryButton(
          label: onClose == null ? 'Вернуться к заказам'.tr() : 'Назад'.tr(),
          onPressed: () => _close(context),
        ),
      ),
    );
  }
}
