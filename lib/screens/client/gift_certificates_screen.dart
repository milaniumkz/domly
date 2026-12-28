import '../../ui/company_gift_policy.dart';
import 'dart:math';

import 'package:file_saver/file_saver.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

import '../../localization/translation_controller.dart';
import '../../services/backend_api_service.dart';
import '../../services/firestore_data_service.dart';
import '../../services/payment_link_service.dart';
import '../../theme/app_theme.dart';
import '../../theme/domly_palette.dart';
import '../../ui/domly_ui.dart';
import '../common/kaspi_invoice_request_dialog.dart';
import 'online_payment_screen.dart';
import 'profile_screen.dart';

String _amount(Object? value) {
  final digits = '${value ?? 0}';
  return '${digits.replaceAllMapped(RegExp(r'(?<=\d)(?=(\d{3})+$)'), (_) => ' ')} ₸';
}

class GiftRecipientPhoneFormatter extends TextInputFormatter {
  const GiftRecipientPhoneFormatter();

  @override
  TextEditingValue formatEditUpdate(
      TextEditingValue previous, TextEditingValue next) {
    final input = next.text.trimLeft();
    var digits = input.replaceAll(RegExp(r'\D'), '');
    if (input.startsWith('+') &&
        (!input.startsWith('+7') || digits.length != 11)) {
      return previous;
    }
    if (digits.length == 11 &&
        (digits.startsWith('7') || digits.startsWith('8'))) {
      digits = digits.substring(1);
    }
    if (digits.length > 10) return previous;
    if (digits == next.text) return next;
    return TextEditingValue(
      text: digits,
      selection: TextSelection.collapsed(offset: digits.length),
    );
  }
}

Future<Map<String, dynamic>> giftPurchasesAvailable() =>
    BackendApiService.instance
        .getMap('/gifts/config', authenticated: false)
        .catchError((Object _) => <String, dynamic>{});

const _giftForest = Color(0xff102f24);
const _giftGold = Color(0xfff4d392);
const _giftCream = Color(0xfffff3d9);
const _giftGoldGradient = LinearGradient(
  colors: [Color(0xffffe7b4), Color(0xffe6b86c)],
);

final _giftGoldButtonStyle = FilledButton.styleFrom(
  backgroundColor: _giftGold,
  foregroundColor: _giftForest,
  minimumSize: const Size(0, 48),
  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
);

class GiftEntryButton extends StatelessWidget {
  const GiftEntryButton(
      {super.key, required this.available, this.banner = false});

  final Future<Map<String, dynamic>> available;
  final bool banner;

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    void open() => Navigator.pushNamed(context, '/client/gifts');
    return FutureBuilder<Map<String, dynamic>>(
      future: available,
      builder: (context, snapshot) {
        final config = snapshot.data;
        if (config == null || config['enabled'] != true)
          return const SizedBox.shrink();
        if (!banner)
          return Padding(
            padding: const EdgeInsets.only(top: 12),
            child: DomlyPrimaryButton(
                icon: Icons.card_giftcard,
                label: 'Подарить уборку',
                onPressed: open),
          );
        final range = 'От {p0} до {p1}'.tr(params: {
          'p0': _amount(config['minAmount'] ?? 1),
          'p1': _amount(config['maxAmount'] ?? 1000000),
        });
        return Card(
          margin: const EdgeInsets.only(bottom: 12),
          color: _giftForest,
          elevation: 0,
          clipBehavior: Clip.antiAlias,
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          child: InkWell(
            onTap: open,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              child: Row(
                children: [
                  ExcludeSemantics(
                    child: Image.asset(
                      'assets/seasonal/gift_box.webp',
                      width: 45,
                      height: 45,
                      fit: BoxFit.contain,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          config['title'] as String? ?? 'Подарите уборку'.tr(),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(range, style: const TextStyle(color: _giftCream)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  const Icon(Icons.chevron_right,
                      color: AppTheme.primaryTerracotta),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class ReceivedGiftHomeCard extends StatefulWidget {
  const ReceivedGiftHomeCard({super.key, this.api});

  @visibleForTesting
  final BackendApiService? api;

  @override
  State<ReceivedGiftHomeCard> createState() => _ReceivedGiftHomeCardState();
}

class _ReceivedGiftHomeCardState extends State<ReceivedGiftHomeCard> {
  late final _api = widget.api ?? BackendApiService.instance;
  late final AppLifecycleListener _lifecycle;
  Map<String, dynamic>? _gift;
  int _request = 0;

  @override
  void initState() {
    super.initState();
    _api.dataRevision.addListener(_refresh);
    _lifecycle = AppLifecycleListener(onResume: _refresh);
    _refresh();
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _api.dataRevision.removeListener(_refresh);
    super.dispose();
  }

  Future<void> _refresh() async {
    final request = ++_request;
    try {
      final result = await _api.getMap('/gifts/my');
      final received = (result['received'] as List? ?? [])
          .whereType<Map<String, dynamic>>()
          .where((gift) => gift['id'] is String)
          .toList();
      if (!mounted || request != _request) return;
      setState(() {
        _gift =
            received.where((gift) => gift['redeemed_at'] == null).firstOrNull ??
                received.firstOrNull;
      });
    } catch (_) {
      // A temporary connection error should leave the last displayed gift visible.
    }
  }

  Future<void> _open(String id, {required bool activate}) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => GiftCertificatesScreen(
        openGift: id,
        activateOnOpen: activate,
        api: widget.api,
      ),
    ));
    if (mounted) await _refresh();
  }

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    final gift = _gift;
    if (gift == null) return const SizedBox.shrink();
    final id = gift['id'] as String;
    final pending = gift['redeemed_at'] == null;
    return Card(
      color: _giftForest,
      margin: const EdgeInsets.only(bottom: 12),
      elevation: 0,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
      child: Container(
        width: double.infinity,
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.bottomLeft,
            end: Alignment.topRight,
            colors: [Color(0xff08251c), Color(0xff144432)],
          ),
        ),
        child: Stack(
          children: [
            const Positioned(
              right: 16,
              top: -14,
              width: 118,
              height: 96,
              child: IgnorePointer(
                  child: CustomPaint(painter: _GiftSparkles(.58))),
            ),
            const Positioned(
              right: 39,
              top: 0,
              bottom: 0,
              width: 30,
              child: IgnorePointer(
                child: CustomPaint(painter: _GiftWrapRibbon(vertical: true)),
              ),
            ),
            Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 13, 64, 7),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Вам подарили сертификат'.tr(),
                        style: const TextStyle(
                          color: _giftCream,
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(
                        _amount(gift['amount']),
                        style: const TextStyle(
                          color: _giftCream,
                          fontSize: 30,
                          height: 1.12,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(
                  height: 18,
                  child: IgnorePointer(
                    child: Stack(
                      fit: StackFit.expand,
                      clipBehavior: Clip.none,
                      children: [
                        CustomPaint(painter: _GiftWrapRibbon()),
                        Positioned(
                          top: -25,
                          right: 4,
                          width: 100,
                          height: 100,
                          child: Image(
                            image: AssetImage('assets/seasonal/gift_bow.webp'),
                            fit: BoxFit.contain,
                            excludeFromSemantics: true,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 7, 104, 10),
                  child: Wrap(spacing: 6, runSpacing: 4, children: [
                    DecoratedBox(
                      decoration: const ShapeDecoration(
                        gradient: _giftGoldGradient,
                        shape: StadiumBorder(),
                      ),
                      child: FilledButton(
                        style: _giftGoldButtonStyle.copyWith(
                          backgroundColor:
                              const WidgetStatePropertyAll(Colors.transparent),
                          padding: const WidgetStatePropertyAll(
                              EdgeInsets.symmetric(
                                  horizontal: 12, vertical: 12)),
                        ),
                        onPressed: () => _open(id, activate: false),
                        child: Text('Открыть'.tr()),
                      ),
                    ),
                    if (pending)
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: _giftCream,
                          side: const BorderSide(color: _giftGold),
                          minimumSize: const Size(0, 48),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 12, vertical: 12),
                        ),
                        onPressed: () => _open(id, activate: true),
                        child: Text('Активировать'.tr()),
                      ),
                  ]),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _GiftWrapRibbon extends CustomPainter {
  const _GiftWrapRibbon({this.vertical = false});

  final bool vertical;

  @override
  void paint(Canvas canvas, Size size) {
    final ribbon = Offset.zero & size;
    canvas.drawRect(
      ribbon.shift(vertical ? const Offset(-3, 0) : const Offset(0, 3)),
      Paint()
        ..color = const Color(0x99000000)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 3),
    );
    canvas.drawRect(
      ribbon,
      Paint()
        ..shader = LinearGradient(
          begin: vertical ? Alignment.centerLeft : Alignment.topCenter,
          end: vertical ? Alignment.centerRight : Alignment.bottomCenter,
          colors: const [
            Color(0xff460719),
            Color(0xff8d1033),
            Color(0xffce4c68),
            Color(0xffa11b42),
            Color(0xff59091f),
          ],
          stops: const [0, .18, .46, .68, 1],
        ).createShader(ribbon),
    );
    final shine = Paint();
    final length = vertical ? size.height : size.width;
    final width = vertical ? size.width : size.height;
    for (var i = 0; i < length / 3; i++) {
      final along = i * 3.0 + (i % 3) * .4;
      final across = 2 + ((i * 23) % 17) / 17 * (width - 4);
      final point = vertical ? Offset(across, along) : Offset(along, across);
      shine.color =
          const Color(0xffffe5a1).withValues(alpha: .32 + (i % 5) * .13);
      canvas.drawCircle(point, i % 7 == 0 ? 1.05 : .6, shine);
      if (i % 19 == 0 && along > 2 && along < length - 2) {
        canvas.drawLine(
            point - const Offset(1.7, 0), point + const Offset(1.7, 0), shine);
        canvas.drawLine(
            point - const Offset(0, 1.7), point + const Offset(0, 1.7), shine);
      }
    }
  }

  @override
  bool shouldRepaint(_GiftWrapRibbon oldDelegate) =>
      oldDelegate.vertical != vertical;
}

class GiftCertificatesScreen extends StatefulWidget {
  const GiftCertificatesScreen(
      {super.key, this.openGift, this.activateOnOpen = false, this.api});

  final String? openGift;
  final bool activateOnOpen;
  @visibleForTesting
  final BackendApiService? api;

  @override
  State<GiftCertificatesScreen> createState() => _GiftCertificatesScreenState();
}

class _GiftCertificatesScreenState extends State<GiftCertificatesScreen> {
  late final _api = widget.api ?? BackendApiService.instance;
  late final AppLifecycleListener _lifecycle;
  final _amountInput = TextEditingController();
  final _phoneInput = TextEditingController();
  late final _previewFields = Listenable.merge([_phoneInput, _amountInput]);
  Map<String, dynamic> _gifts = {};
  bool _enabled = false;
  int _minAmount = 1;
  int _maxAmount = 1000000;
  String _purchaseHint = '';
  String get _amountRange =>
      'От ${_amount(_minAmount)} до ${_amount(_maxAmount)}';
  bool _loading = true;
  bool _busy = false;
  String? _error;
  String? _fingerprint;
  String? _requestKey;

  List<Map<String, dynamic>> _items(String key) =>
      (_gifts[key] as List? ?? []).whereType<Map<String, dynamic>>().toList();

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onResume: () {
      if (!_loading) _run(_reload);
    });
    _initialize();
  }

  Future<void> _initialize() async {
    try {
      await _reload();
      final matches =
          _items('received').where((gift) => gift['id'] == widget.openGift);
      if (mounted && matches.isNotEmpty) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          final gift = matches.first;
          if (widget.activateOnOpen && gift['redeemed_at'] == null) {
            _run(() => _redeem(gift));
          } else if (!widget.activateOnOpen) {
            _showGift(gift);
          }
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = '$error');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _reload() async {
    final config = await _api.getMap('/gifts/config', authenticated: false);
    final gifts = await _api.getMap('/gifts/my');
    if (!mounted) return;
    setState(() {
      _enabled = config['enabled'] == true;
      _minAmount = config['minAmount'] as int? ?? 1;
      _maxAmount = config['maxAmount'] as int? ?? 1000000;
      _purchaseHint = config['purchaseHint'] as String? ??
          'После оплаты получателю автоматически отправится уведомление в DomLY или сообщение в WhatsApp.';
      _gifts = gifts;
      _error = null;
    });
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } catch (error) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('$error')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _purchase() async {
    final amount = int.tryParse(_amountInput.text);
    final digits = _phoneInput.text;
    final phone = '+7$digits';
    if (amount == null ||
        amount < _minAmount ||
        amount > _maxAmount ||
        !RegExp(r'^\d{10}$').hasMatch(digits)) {
      throw FormatException(
          'Проверьте номер получателя и сумму. $_amountRange.');
    }
    final fingerprint = '$amount:$phone';
    if (_fingerprint != fingerprint) {
      _fingerprint = fingerprint;
      _requestKey = List.generate(
          20,
          (_) => Random.secure()
              .nextInt(256)
              .toRadixString(16)
              .padLeft(2, '0')).join();
    }
    final gift = await _api.postMap('/gifts', body: {
      'amount': amount,
      'recipientPhone': phone,
      'idempotencyKey': _requestKey,
    });
    if (!mounted) return;
    _fingerprint = null;
    _amountInput.clear();
    _phoneInput.clear();
    await _choosePayment({...gift, 'amount': amount});
  }

  Future<void> _choosePayment(Map<String, dynamic> gift) async {
    try {
      if(kIsWeb && gift['provider']=='kaspi_direct' && gift['direct_mode']=='kaspi_manual'){
        await showKaspiWaiting(context,{'kaspiWebId':gift['payment_id'],'webMode':'remote','bankState':'pending'},destination:'/client/gifts');
        return;
      }
      final selection = await showPaymentMethodOptionsDialog(
        context,
        paymentAmount: num.tryParse('${gift['amount']}')?.toInt() ?? 0,
        allowKaspi: gift['provider'] != 'bcc',
        api: _api,
      );
      if (selection == null || !mounted) return;
      final paymentId = gift['payment_id'];
      if (selection.method == DomlyPaymentMethod.kaspi) {
        final phone = await showKaspiInvoiceRequestDialog(context,total:num.tryParse('${gift['amount']}')?.round()??0,switching:gift['provider']=='kaspi_direct');
        if (phone == null || !mounted) return;
        final invoice=await PaymentLinkService.runBlocking(
          context,
          task: () => _api.postMap('/payments/$paymentId/kaspi-invoice',
              body: {'invoicePhone': phone}),
          message: 'Отправляем заявку на счёт...',
        );
        if(!mounted || await showKaspiWaiting(context,invoice,destination:'/client/gifts'))return;
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('Заявка отправлена'.tr())),
          );
        }
      } else if (selection.method == DomlyPaymentMethod.online) {
        final session = await PaymentLinkService.runBlocking(
          context,
          task: () => _api.postMap('/payments/$paymentId/bcc-session'),
          message: 'Открываем онлайн-оплату...',
        );
        if (!mounted) return;
        if (session['alreadyPaid'] != true) {
          final html = session['paymentHtml']?.toString() ?? '';
          if (html.trim().isEmpty) {
            throw StateError('Не удалось открыть оплату'.tr());
          }
          await Navigator.of(context).push<void>(MaterialPageRoute(
            builder: (routeContext) => OnlinePaymentScreen(
              orderId: '$paymentId',
              paymentHtml: html,
              actionUrl: session['actionUrl']?.toString(),
              onClose: () {
                if (routeContext.mounted) Navigator.of(routeContext).pop();
              },
            ),
          ));
        }
      }
      if (mounted) await _api.postMap("/gifts/${gift['id']}/refresh-payment");
    } finally {
      if (mounted) await _reload();
    }
  }

  Future<void> _refreshGift(Object? id) async {
    await _api.postMap('/gifts/$id/refresh-payment');
    await _reload();
  }

  Future<void> _download(Object? id) async {
    final bytes = await _api.getBytes('/gifts/$id/pdf');
    if (kIsWeb) {
      await FileSaver.instance.saveFile(
        name: 'DomLY-certificate',
        bytes: bytes,
        ext: 'pdf',
        mimeType: MimeType.pdf,
      );
    } else {
      final saved = await FileSaver.instance.saveAs(
        name: 'DomLY-certificate',
        bytes: bytes,
        ext: 'pdf',
        mimeType: MimeType.pdf,
      );
      if (saved == null) return;
    }
    if (mounted)
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Сертификат сохранён')));
  }

  String _terms(Map<String,dynamic> gift) =>
      gift['company']==true ? companyGiftTerms(_gifts['companyPolicy']) : '';

  Future<void> _showGift(Map<String, dynamic> gift) async {
    final open = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => _GiftReveal(
        amount: gift['amount'],
        terms: _terms(gift),
        onContinue: () => Navigator.pop(dialogContext, true),
      ),
    );
    if (open != true || !mounted) return;
    final action = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        scrollable: true,
        title: const Text('Ваш подарок от DomLY'),
        content: SizedBox(
          width: 390,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _GiftCover(amount: gift['amount']),
              const SizedBox(height: 16),
              if (_terms(gift).isNotEmpty) Text(_terms(gift)),
              if (gift['redeemed_at'] == null) ...[
                if (_terms(gift).isEmpty) _GiftIntroduction(amount: gift['amount']),
                const SizedBox(height: 12),
                const Text(
                  'Нажмите «Активировать», чтобы зачислить сумму на подарочный баланс.',
                ),
              ] else if (_terms(gift).isEmpty)
                const Text(
                  'Подарок активирован. Остаток доступен при оплате уборки и дополнительных услуг в DomLY.',
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, 'pdf'),
              child: const Text('Скачать PDF')),
          if (gift['redeemed_at'] == null)
            FilledButton(
                onPressed: () => Navigator.pop(context, 'redeem'),
                child: const Text('Активировать')),
        ],
      ),
    );
    if (!mounted) return;
    if (action == 'pdf') await _run(() => _download(gift['id']));
    if (action == 'redeem') await _run(() => _redeem(gift));
  }

  Future<void> _redeem(Map<String, dynamic> gift) async {
    try {
      await _api.postMap('/gifts/${gift['id']}/redeem');
      await _reload();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('Сертификат активирован. Подарок на вашем балансе.'),
        ));
      }
    } on BackendApiException catch (error) {
      if (error.code != 'gift_area_required' || !mounted) rethrow;
      final open = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          scrollable: true,
          title: const Text('Добро пожаловать в DomLY!'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_terms(gift).isNotEmpty) Text(_terms(gift)) else _GiftIntroduction(amount: gift['amount']),
              const SizedBox(height: 16),
              const Text(
                'Чтобы зачислить подарок, добавьте адрес уборки и подтвердите площадь. '
                'По площади DomLY рассчитывает стоимость уборки. '
                'После подтверждения сумма сертификата автоматически поступит на подарочный баланс.',
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Позже'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Указать адрес и площадь'),
            ),
          ],
        ),
      );
      if (open != true || !mounted) return;
      var addresses = await _api.getList('/addresses');
      if (!mounted) return;
      if (addresses.isEmpty) {
        final user = await _api.me();
        if (!mounted) return;
        final saved = await ProfileScreen.openProfileEditor(
          context,
          FirestoreDataService.instance,
          {'fullName': user['full_name'], 'phone': user['phone']},
          stayInCurrentFlow: true,
        );
        if (!saved || !mounted) return;
        addresses = await _api.getList('/addresses');
      }
      if (!mounted || addresses.isEmpty) return;
      await Navigator.pushNamed(
        context,
        '/client/area-confirmation',
        arguments: {'addressId': addresses.first['id'], 'fromGift': true},
      );
      if (mounted) await _reload();
    }
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _amountInput.dispose();
    _phoneInput.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return Scaffold(
      appBar: AppBar(title: Text('Выбрать подарок'.tr()), actions: [
        IconButton(
            onPressed: _busy ? null : () => _run(_reload),
            icon: const Icon(Icons.refresh),
            tooltip: 'Обновить')
      ]),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_error != null) Text(_error!),
                if (_enabled) ...[
                  const _GiftPurchaseGuide(),
                  const SizedBox(height: 16),
                  TextField(
                      controller: _phoneInput,
                      keyboardType: TextInputType.phone,
                      autofillHints: const [AutofillHints.telephoneNumber],
                      inputFormatters: const [GiftRecipientPhoneFormatter()],
                      decoration: const InputDecoration(
                        labelText: 'Номер получателя',
                        prefixIcon: Padding(
                          padding: EdgeInsets.symmetric(horizontal: 12),
                          child: Text('+7'),
                        ),
                        prefixIconConstraints: BoxConstraints(),
                      )),
                  const SizedBox(height: 8),
                  TextField(
                      controller: _amountInput,
                      keyboardType: TextInputType.number,
                      inputFormatters: [
                        FilteringTextInputFormatter.digitsOnly,
                        LengthLimitingTextInputFormatter(7)
                      ],
                      decoration: InputDecoration(labelText: _amountRange)),
                  const SizedBox(height: 8),
                  Text(_purchaseHint),
                  const SizedBox(height: 12),
                  AnimatedBuilder(
                    animation: _previewFields,
                    builder: (context, _) {
                      final amount = int.tryParse(_amountInput.text);
                      final showAmount = amount != null &&
                          amount >= _minAmount &&
                          amount <= _maxAmount;
                      return _GiftCover(
                        amount: showAmount ? amount : null,
                        recipientPhone: _phoneInput.text.isEmpty
                            ? '+7 XXX XXX XX XX'
                            : '+7${_phoneInput.text}',
                      );
                    },
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                      onPressed: _busy ? null : () => _run(_purchase),
                      child: const Text('Создать сертификат')),
                ],
                if (_items('received').isNotEmpty ||
                    (_gifts['balance'] as num? ?? 0) > 0)
                  ListTile(
                      title: const Text('Подарочный баланс'),
                      trailing: Text(_amount(_gifts['balance'])),
                      subtitle: _items('received').any((g)=>g['company']==true) ? null : const Text(
                          'Применяется при оплате уборки и допуслуг')),
                for (final gift in _items('received'))
                  Card(
                      child: ListTile(
                    title: Text('Вам подарили ${_amount(gift['amount'])}'),
                    subtitle: Text([gift['redeemed_at'] == null
                        ? 'Готов к активации'
                        : 'Активирован', if (_terms(gift).isNotEmpty) _terms(gift)].join('\n')),
                    onTap: () => _showGift(gift),
                    trailing: gift['redeemed_at'] != null
                        ? IconButton(
                            onPressed: _busy
                                ? null
                                : () => _run(() => _download(gift['id'])),
                            icon: const Icon(Icons.download),
                            tooltip: 'Скачать сертификат')
                        : TextButton(
                            onPressed:
                                _busy ? null : () => _run(() => _redeem(gift)),
                            child: const Text('Активировать')),
                  )),
                for (final gift in _items('sent'))
                  if (['pending', 'invoice_requested', 'paid']
                      .contains(gift['status']))
                    _sentGift(gift),
              ],
            ),
    );
  }

  Widget _sentGift(Map<String, dynamic> gift) {
    final id = gift['id'];
    final issued = gift['issued_at'] != null && gift['status'] == 'paid';
    return Card(
        child: Padding(
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${_amount(gift['amount'])} · ${gift['recipient_phone']}'),
        Text((gift['status'] == 'paid'
                ? 'Оплата подтверждена'
                : 'Ожидает оплаты')
            .tr()),
        Wrap(spacing: 8, children: [
          if (gift['status'] == 'pending'||(kIsWeb && gift['status']=='invoice_requested' && gift['provider']=='kaspi_direct'))
            TextButton(
                onPressed:
                    _busy ? null : () => _run(() => _choosePayment(gift)),
                child: Text('Оплатить'.tr())),
          if (!issued)
            TextButton(
                onPressed: _busy ? null : () => _run(() => _refreshGift(id)),
                child: const Text('Проверить оплату')),
          if (issued && gift['registered'] == true) ...[
            if (gift['sent_at'] != null)
              const Text('Сертификат отправлен')
            else
              FilledButton(
                  onPressed: _busy
                      ? null
                      : () => _run(() async {
                            await _api.postMap('/gifts/$id/send');
                            await _reload();
                          }),
                  child: const Text('Отправить сертификат')),
          ],
          if (issued)
            TextButton(
                onPressed: _busy ? null : () => _run(() => _download(id)),
                child: Text('Скачать PDF для печати'.tr())),
          if (issued && (gift['registered'] != true || gift['sent_at'] != null))
            Builder(
                builder: (context) => TextButton(
                    onPressed: _busy
                        ? null
                        : () => _run(() async {
                              final box =
                                  context.findRenderObject() as RenderBox?;
                              final origin = box == null
                                  ? null
                                  : box.localToGlobal(Offset.zero) & box.size;
                              await Share.share(
                                'Вам подарили сертификат DomLY на ${_amount(gift['amount'])}!\n\n'
                                '1. Установите DomLY или откройте приложение, если оно уже установлено.\n'
                                '2. Зарегистрируйтесь или войдите по номеру ${gift['recipient_phone']}.\n'
                                '3. Откройте и активируйте подарок. Если адрес и площадь ещё не подтверждены, приложение подскажет, как это сделать. Подарком можно оплатить уборку и дополнительные услуги.\n\n'
                                'Открыть подарок\nhttps://domly.kz/api/v1/gifts/open/$id\n\n'
                                'App Store (iPhone)\nhttps://apps.apple.com/kz/app/domly-kz/id6789061543\n\n'
                                'Google Play (Android)\nhttps://play.google.com/store/apps/details?id=com.domly.customer',
                                sharePositionOrigin: origin,
                              );
                            }),
                    child: const Text('Поделиться'))),
        ]),
      ]),
    ));
  }
}

class _GiftPurchaseGuide extends StatelessWidget {
  const _GiftPurchaseGuide();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: DomlyPalette.surface(const Color(0xfffbf6e9)),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Как работает сертификат'.tr(),
              style: Theme.of(context)
                  .textTheme
                  .titleMedium
                  ?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text('Вы дарите сумму, а близкий сам выбирает, на что её потратить.'
              .tr()),
          const SizedBox(height: 8),
          for (final label in [
            'Разовая уборка или несколько уборок',
            'Один или несколько пакетов',
            'Дополнительные услуги',
          ])
            Padding(
              padding: const EdgeInsets.only(bottom: 5),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(Icons.check_circle,
                      size: 17, color: AppTheme.primaryGreen),
                  const SizedBox(width: 7),
                  Expanded(child: Text(label.tr())),
                ],
              ),
            ),
          const Divider(),
          Text('Баланс можно тратить частями.'.tr()),
        ],
      ),
    );
  }
}

class _GiftIntroduction extends StatelessWidget {
  const _GiftIntroduction({required this.amount});

  final Object? amount;

  @override
  Widget build(BuildContext context) {
    return Text(
      'Вам подарили сертификат на ${_amount(amount)} в DomLY, сервисе уборки дома. '
      'Этой суммой можно оплатить уборку и дополнительные услуги целиком или частично.',
    );
  }
}

class _GiftReveal extends StatelessWidget {
  const _GiftReveal({required this.amount, required this.onContinue, required this.terms});
  final String terms;
  final Object? amount;
  final VoidCallback onContinue;

  @override
  Widget build(BuildContext context) {
    final reducedMotion = MediaQuery.disableAnimationsOf(context);
    return Dialog.fullscreen(
      backgroundColor: const Color(0xff0d2a22),
      child: DecoratedBox(
        decoration: const BoxDecoration(
            gradient: RadialGradient(
          center: Alignment(0, -.2),
          radius: .85,
          colors: [Color(0xff245244), Color(0xff0a211b)],
        )),
        child: SafeArea(
          child: Stack(children: [
            Center(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(24, 52, 24, 32),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 470),
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: reducedMotion ? 1 : 0, end: 1),
                    duration: reducedMotion
                        ? Duration.zero
                        : const Duration(milliseconds: 1000),
                    builder: (context, time, _) {
                      final reveal = Curves.easeOutCubic
                          .transform(((time - .31) / .52).clamp(0, 1));
                      final opened = Curves.easeOutCubic
                          .transform((time / .48).clamp(0, 1));
                      final details = Curves.easeOut
                          .transform(((time - .62) / .30).clamp(0, 1));
                      return Column(mainAxisSize: MainAxisSize.min, children: [
                        const Text('ВАМ ПОДАРИЛИ',
                            style: TextStyle(
                                letterSpacing: 2,
                                color: Color(0xffffd6a6),
                                fontWeight: FontWeight.bold)),
                        const SizedBox(height: 9),
                        const Text('Уют и чистоту',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                                color: Color(0xfffff5e0), fontSize: 32)),
                        const SizedBox(height: 10),
                        AspectRatio(
                            aspectRatio: 1.65,
                            child:
                                Stack(alignment: Alignment.center, children: [
                              Positioned.fill(
                                  child: CustomPaint(
                                      painter: _GiftSparkles(reveal))),
                              if (reveal < 1)
                                Opacity(
                                    opacity: 1 - reveal,
                                    child: SizedBox(
                                        width: 108,
                                        height: 125,
                                        child: Stack(
                                          alignment: Alignment.center,
                                          children: [
                                            const Positioned(
                                                bottom: 4,
                                                child: _GiftBoxPiece(
                                                    width: 91, height: 57)),
                                            Positioned(
                                                bottom: 56 + 38 * opened,
                                                child: Transform.rotate(
                                                    angle: -.22 * opened,
                                                    child: const _GiftBoxPiece(
                                                        width: 108,
                                                        height: 18))),
                                          ],
                                        ))),
                              if (reveal > 0)
                                FractionallySizedBox(
                                    widthFactor: .96,
                                    child: Opacity(
                                      opacity: reveal,
                                      child: Transform.translate(
                                        offset: Offset(0, 35 * (1 - reveal)),
                                        child: Transform.scale(
                                            scale: .76 + .24 * reveal,
                                            child: _GiftCover(amount: amount)),
                                      ),
                                    )),
                            ])),
                        Opacity(
                            opacity: details,
                            child: Column(children: [
                              Text(_amount(amount),
                                  style: const TextStyle(
                                      color: Color(0xffffd6a6),
                                      fontSize: 37,
                                      fontWeight: FontWeight.bold)),
                              const SizedBox(height: 7),
                              Text(
                                  terms.isNotEmpty ? terms : 'Подарок на уборку и дополнительные услуги в DomLY',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(color: Color(0xfffff5e0))),
                              const SizedBox(height: 25),
                              SizedBox(
                                  width: double.infinity,
                                  child: FilledButton(
                                    onPressed: onContinue,
                                    style: FilledButton.styleFrom(
                                        backgroundColor:
                                            const Color(0xffecc989),
                                        foregroundColor:
                                            const Color(0xff123b30),
                                        padding: const EdgeInsets.symmetric(
                                            vertical: 16)),
                                    child: const Text('Посмотреть сертификат'),
                                  )),
                            ])),
                      ]);
                    },
                  ),
                ),
              ),
            ),
            Align(
              alignment: Alignment.topRight,
              child: IconButton(
                tooltip: 'Закрыть',
                icon: const Icon(Icons.close, color: Colors.white),
                onPressed: () => Navigator.pop(context),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

class _GiftCover extends StatelessWidget {
  const _GiftCover({required this.amount, this.recipientPhone});
  final Object? amount;
  final String? recipientPhone;
  @override
  Widget build(BuildContext context) =>
      LayoutBuilder(builder: (context, constraints) {
        final width = constraints.maxWidth;
        return AspectRatio(
            aspectRatio: 551 / 192,
            child: Stack(children: [
              Positioned.fill(
                  child: ClipRRect(
                borderRadius: BorderRadius.circular(width * .04),
                child: Image.asset('assets/seasonal/gift_certificate.webp',
                    fit: BoxFit.fill),
              )),
              Positioned(
                  left: width * .06,
                  top: width * .249,
                  child: Text(amount == null ? '— ₸' : _amount(amount),
                      style: TextStyle(
                          color: const Color(0xff813b26),
                          fontSize: width * .038,
                          fontWeight: FontWeight.bold,
                          height: 1))),
              if (recipientPhone != null)
                Positioned(
                  right: width * .44,
                  top: width * .255,
                  child: Text(
                    recipientPhone!,
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                      color: const Color(0xff193a30),
                      fontSize: width * .027,
                      fontWeight: FontWeight.w600,
                      height: 1,
                    ),
                  ),
                ),
            ]));
      });
}

class _GiftBoxPiece extends StatelessWidget {
  const _GiftBoxPiece({required this.width, required this.height});
  final double width;
  final double height;
  @override
  Widget build(BuildContext context) => Container(
        width: width,
        height: height,
        alignment: Alignment.center,
        decoration: BoxDecoration(
            color: const Color(0xff3b8b68),
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: const Color(0xffe1bd82))),
        child: Container(width: 16, color: const Color(0xffe1bd82)),
      );
}

class _GiftSparkles extends CustomPainter {
  const _GiftSparkles(this.reveal);
  final double reveal;
  @override
  void paint(Canvas canvas, Size size) {
    if (reveal <= 0) return;
    for (var i = 0; i < 24; i++) {
      final angle = i * 2.39996;
      final radius = (.26 + reveal * .70) * (65 + (i % 5) * 15);
      final point = size.center(Offset.zero) +
          Offset(cos(angle) * radius, sin(angle) * radius * .66);
      final paint = Paint()
        ..color = const Color(0xffffcf81).withValues(alpha: reveal * .85);
      final arm = 1.5 + i % 3;
      canvas.drawLine(point - Offset(arm, 0), point + Offset(arm, 0), paint);
      canvas.drawLine(point - Offset(0, arm), point + Offset(0, arm), paint);
    }
  }

  @override
  bool shouldRepaint(_GiftSparkles oldDelegate) => oldDelegate.reveal != reveal;
}
