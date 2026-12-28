import 'package:flutter/foundation.dart' show kIsWeb;
import '../common/kaspi_invoice_request_dialog.dart';
import '../../theme/domly_palette.dart';
import '../../utils/backend_compat.dart';
import 'package:flutter/material.dart';

import '../../services/backend_api_service.dart';
import '../../services/firestore_data_service.dart';
import '../../ui/domly_ui.dart';
import '../../utils/order_display.dart';

class PaymentHistoryScreen extends StatefulWidget {
  const PaymentHistoryScreen({super.key, this.payments});

  final Stream<List<Map<String, dynamic>>>? payments;

  @override
  State<PaymentHistoryScreen> createState() => _PaymentHistoryScreenState();
}

class _PaymentHistoryScreenState extends State<PaymentHistoryScreen> {
  static const _background = Color(0xFFF2FAF7);
  static const _foreground = Color(0xFF20382F);
  static const _muted = Color(0xFF6C8A7B);
  static const _border = Color(0xFFDDEAE3);
  static const _green = Color(0xFF439F73);

  late final _payments =
      widget.payments ?? FirestoreDataService.instance.customerPaymentsStream();

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return DomlyShell(
      showBackButton: false,
      bottomNavigationBar: const DomlyClientBottomNav(currentIndex: 2),
      child: ColoredBox(
        color: DomlyPalette.background(_background),
        child: SafeArea(
          bottom: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 390),
              child: StreamBuilder<List<Map<String, dynamic>>>(
                stream: _payments,
                builder: (context, paymentsSnap) {
                  TranslationScope.watch(context);
                  if (paymentsSnap.hasError) {
                    return const _PaymentHistoryError();
                  }
                  final loading =
                      paymentsSnap.connectionState == ConnectionState.waiting &&
                          !paymentsSnap.hasData;
                  if (loading) {
                    return Center(
                      child: SizedBox(
                        width: 28,
                        height: 28,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.4,
                          color: DomlyPalette.foreground(_green),
                        ),
                      ),
                    );
                  }

                  final payments = List<Map<String, dynamic>>.from(
                    paymentsSnap.data ?? const [],
                  )..sort((a, b) {
                      final due = _areaTopupPriority(a)
                          .compareTo(_areaTopupPriority(b));
                      return due == 0
                          ? _paymentDate(b).compareTo(_paymentDate(a))
                          : due;
                    });

                  return SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(15, 0, 15, 120),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const _PaymentHistoryHeader(),
                        const SizedBox(height: 12),
                        Padding(
                          padding: EdgeInsets.only(left: 30),
                          child: Text(
                            'Последние платежи'.tr(),
                            style: TextStyle(
                              color: DomlyPalette.foreground(_foreground),
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        const SizedBox(height: 9),
                        Padding(
                          padding: EdgeInsets.only(left: 30),
                          child: Text(
                            'Оплачено, ожидает, отклонено'.tr(),
                            style: TextStyle(
                              color: DomlyPalette.foreground(_muted),
                              fontSize: 12,
                              fontWeight: FontWeight.w400,
                            ),
                          ),
                        ),
                        const SizedBox(height: 16),
                        if (payments.isEmpty)
                          const _PaymentEmptyCard()
                        else ...[
                          ...payments.map(
                            (order) => Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: _PaymentHistoryCard(
                                key: ValueKey(order['id']),
                                order: order,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  static int _areaTopupPriority(Map<String, dynamic> payment) =>
      payment['type'] == 'area_recalculation' &&
              {'pending', 'invoice_requested'}
                  .contains(payment['paymentStatus'])
          ? 0
          : 1;

  static DateTime _paymentDate(Map<String, dynamic> order) {
    final value = order['paidAt'] ?? order['createdAt'] ?? order['date'];
    if (value is Timestamp) {
      return value.toDate();
    }
    if (value is DateTime) {
      return value;
    }
    if (value is String) {
      return DateTime.tryParse(value) ?? DateTime.fromMillisecondsSinceEpoch(0);
    }
    return DateTime.fromMillisecondsSinceEpoch(0);
  }

  static String _paymentTitle(Map<String, dynamic> order) {
    final status = (order['paymentStatus'] ?? '').toString().toLowerCase();
    if (order['bccTestMode'] == true && status != 'paid') {
      return order['bccBankStatus'] == 'paid'
          ? 'Тест BCC выполнен'
          : 'Тестовая оплата BCC';
    }
    final orderStatus = (order['orderStatus'] ?? '').toString().toLowerCase();
    if (status == 'paid') {
      return 'Оплачено';
    }
    if (status == 'invoice_requested' ||
        status == 'initiated' ||
        orderStatus == 'pending_payment') {
      return 'Ожидает счет';
    }
    if (status == 'failed' || status == 'rejected') {
      return 'Отклонено';
    }
    if (status == 'canceled' || status == 'cancelled') {
      return 'Отменено';
    }
    return paymentStatusLabel(status, fallback: 'Ожидает счет');
  }

  static String _paymentSubtitle(Map<String, dynamic> order) {
    final status = (order['paymentStatus'] ?? '').toString().toLowerCase();
    if (order['bccTestMode'] == true && status != 'paid') {
      return 'Реальная покупка ещё не оплачена';
    }
    final price = (order['price'] as num?)?.toInt() ??
        (order['amount'] as num?)?.toInt() ??
        (order['total'] as num?)?.toInt() ??
        0;
    if (status == 'paid') {
      return '$price ₸ · ${_dateText(_paymentDate(order))}';
    }
    if (status == 'failed' || status == 'rejected') {
      return '$price ₸ · ошибка оплаты';
    }
    if (status == 'canceled' || status == 'cancelled') {
      final packageName =
          (order['package'] ?? order['frequencyLabel'] ?? 'допуслуги')
              .toString()
              .toLowerCase();
      return '$price ₸ · $packageName';
    }
    final packageName = (order['package'] ?? order['frequencyLabel'] ?? 'пакет')
        .toString()
        .toLowerCase();
    return '$price ₸ · $packageName';
  }

  static String _dateText(DateTime date) {
    if (date.millisecondsSinceEpoch == 0) {
      return 'дата не указана';
    }
    return domlyDateText(date);
  }
}

class _PaymentHistoryHeader extends StatelessWidget {
  const _PaymentHistoryHeader();

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Container(
      height: 130,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            DomlyPalette.surface(Color(0xFF439F73)),
            DomlyPalette.surface(Color(0xFF80D4B0)),
          ],
        ),
        borderRadius: BorderRadius.circular(28),
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        children: [
          Positioned(
            right: -17,
            top: -22,
            child: Container(
              width: 120,
              height: 120,
              decoration: BoxDecoration(
                color: DomlyPalette.surface(
                  Colors.white.withValues(alpha: 0.08),
                ),
                shape: BoxShape.circle,
              ),
            ),
          ),
          Positioned(
            left: -49,
            bottom: -75,
            child: Container(
              width: 138,
              height: 138,
              decoration: BoxDecoration(
                color: DomlyPalette.surface(
                  Colors.white.withValues(alpha: 0.08),
                ),
                shape: BoxShape.circle,
              ),
            ),
          ),
          Positioned(
            left: 8,
            top: 20,
            child: Material(
              color: DomlyPalette.surface(const Color(0xFFF5F5F5)),
              borderRadius: BorderRadius.circular(12),
              elevation: 4,
              shadowColor: Colors.black.withValues(alpha: 0.25),
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () => Navigator.maybePop(context),
                child: SizedBox(
                  width: 36,
                  height: 36,
                  child: Icon(
                    Icons.arrow_back,
                    color: DomlyPalette.foreground(Color(0xFF2E7D5B)),
                    size: 22,
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            left: 52,
            top: 17,
            right: 20,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'История платежей'.tr(),
                  style: TextStyle(
                    color: DomlyPalette.foreground(Colors.white),
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    height: 31 / 20,
                  ),
                ),
                Text(
                  'Все статусы счетов и платежей'.tr(),
                  style: TextStyle(
                    color: DomlyPalette.foreground(Color(0xFFEDFAF2)),
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    height: 16 / 12,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PaymentHistoryCard extends StatefulWidget {
  const _PaymentHistoryCard({required this.order, super.key});

  final Map<String, dynamic> order;

  @override
  State<_PaymentHistoryCard> createState() => _PaymentHistoryCardState();
}

class _PaymentHistoryCardState extends State<_PaymentHistoryCard> {
  bool _sending = false;
  bool _requested = false;

  Future<void> _pay() async {
    final payment = widget.order;
    setState(() => _sending = true);
    try {
      final phone=(!kIsWeb || const bool.fromEnvironment('DOMLY_KASPI_WEB'))
          ? await showKaspiInvoiceRequestDialog(context) : payment['kaspiPhone'];
      if(phone==null)return;
      final invoice=await BackendApiService.instance.postMap(
        '/payments/${payment['paymentId']}/kaspi-invoice',
        body: {'invoicePhone': phone},
      );
      if (!mounted || await showKaspiWaiting(context,invoice) || !mounted) return;
      setState(() => _requested = true);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Запрос отправлен. Проверьте счета в Kaspi.kz.'.tr()),
        ),
      );
    } on BackendApiException catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.message)));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    final order = widget.order;
    final topup = order['type'] == 'area_recalculation';
    final canPay = topup &&
        !_requested &&
        order['paymentStatus'] == 'pending' &&
        (order['kaspiPhone'] ?? '').toString().isNotEmpty;

    return Container(
      constraints: const BoxConstraints(minHeight: 88),
      padding: const EdgeInsets.fromLTRB(26, 16, 26, 14),
      decoration: BoxDecoration(
        color: DomlyPalette.surface(Colors.white),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: DomlyPalette.border(_PaymentHistoryScreenState._border),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (topup)
            Text(
              'Доплата после подтверждения площади'.tr(),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
          Text(
            _PaymentHistoryScreenState._paymentTitle(order).tr(),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: DomlyPalette.foreground(
                _PaymentHistoryScreenState._foreground,
              ),
              fontSize: 15,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _PaymentHistoryScreenState._paymentSubtitle(order).tr(),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              color: DomlyPalette.foreground(_PaymentHistoryScreenState._muted),
              fontSize: 12,
              fontWeight: FontWeight.w400,
            ),
          ),
          if (canPay)
            FilledButton(
              onPressed: _sending ? null : _pay,
              child: Text('Оплатить'.tr()),
            ),
        ],
      ),
    );
  }
}

class _PaymentEmptyCard extends StatelessWidget {
  const _PaymentEmptyCard();

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Container(
      height: 96,
      padding: const EdgeInsets.fromLTRB(27, 0, 27, 0),
      alignment: Alignment.centerLeft,
      decoration: BoxDecoration(
        color: DomlyPalette.surface(Colors.white),
        borderRadius: BorderRadius.circular(22),
        border: Border.all(
          color: DomlyPalette.border(_PaymentHistoryScreenState._border),
        ),
      ),
      child: Text(
        'История пока пуста'.tr(),
        style: TextStyle(
          color: DomlyPalette.foreground(
            _PaymentHistoryScreenState._foreground,
          ),
          fontSize: 16,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _PaymentHistoryError extends StatelessWidget {
  const _PaymentHistoryError();

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return const Center(
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: 24),
        child: DomlyEmptyStateCard(
          icon: Icons.receipt_long_outlined,
          title: 'Не удалось загрузить платежи',
          subtitle: 'Обновите экран и попробуйте снова.',
        ),
      ),
    );
  }
}
