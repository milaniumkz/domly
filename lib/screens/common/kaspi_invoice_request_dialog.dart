import 'dart:async';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter/foundation.dart';
import '../../ui/company_gift_policy.dart';
import '../../theme/domly_palette.dart';
import '../../services/backend_api_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../localization/translation_controller.dart';
import '../../ui/domly_ui.dart';

enum DomlyPaymentMethod {
  kaspi,
  online,
  bonus,
}

class KaspiInvoiceRequestResult {
  const KaspiInvoiceRequestResult({
    required this.phone,
    required this.useBonus,
  });

  final String phone;
  final bool useBonus;
}

class DomlyPaymentSelection {
  const DomlyPaymentSelection({
    required this.method,
    required this.useBonus,
    this.useGiftCertificate,
    this.giftApplied=0,
  });

  final DomlyPaymentMethod method;
  final bool useBonus;
  final bool? useGiftCertificate;
  final int giftApplied;
}

String kaspiSum(int n)=>n.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'),(m)=>'${m[1]} ');
Future<String?> showKaspiInvoiceRequestDialog(BuildContext context,{int total=0,int gift=0,bool switching=false,BackendApiService? api}) async {
  final result = await showKaspiInvoiceRequestOptionsDialog(context,webTotal:total,webGift:gift, switching:switching,api:api);
  return result?.phone;
}

Future<DomlyPaymentMethod?> showPaymentMethodDialog(
  BuildContext context,
) async {
  final result = await showPaymentMethodOptionsDialog(context);
  return result?.method;
}

Future<DomlyPaymentSelection?> showPaymentMethodOptionsDialog(
  BuildContext context, {
  int bonusBalance = 0,
  int maxBonusToSpend = 0,
  int paymentAmount = 0,
  int alreadyPaidBonus = 0,
  int? giftBalance,
  bool personalOnly = false,
  String? giftPackageId,
  String? giftAddressId,
  bool extras = false,
  bool allowKaspi = true,
  BackendApiService? api,
}) async {
  bool onlineAvailable = false;
  bool onlineTest = false;
  try {
    final methods = await (api ?? BackendApiService.instance)
        .getMap('/payments/methods', authenticated: false);
    onlineAvailable = methods['online'] == true;
    onlineTest = methods['onlineTest'] == true;
  } catch (_) {}
  String terms = '';
  bool blocked = false;
  int pendingAmount = 0;
  int pendingCount = 0;
  if (personalOnly || giftPackageId != null) giftBalance = 0;
  if (giftBalance != null || extras) {
    try {
      final gifts = await (api ?? BackendApiService.instance)
          .postMap('/gifts/checkout-balance', body: {
            if (personalOnly) 'personalOnly': true,
            if (giftPackageId != null) 'packageId': giftPackageId,
            if (extras) 'extras': true,
          });
      if (giftPackageId != null && !extras) {
        pendingAmount = (gifts['pendingAreaAmount'] as num?)?.toInt() ?? 0;
        pendingCount = (gifts['pendingAreaCount'] as num?)?.toInt() ?? 0;
      }
      if(gifts['hasCompany']==true){
        blocked=gifts['companyAllowed']==false;
        terms=companyGiftTerms(gifts['companyPolicy']);
      }
      if (!extras)
      giftBalance = (gifts['balance'] as num?)?.toInt() ?? giftBalance;
    } on BackendApiException {
      // If the balance lookup fails, checkout still uses the last profile balance.
    }
  }
  if (!context.mounted) return null;
  final availableBonus =
      bonusBalance.clamp(0, maxBonusToSpend).clamp(0, paymentAmount).toInt();
  final canPayFullyWithBonus =
      paymentAmount > 0 && availableBonus >= paymentAmount;
  final availableGift = (giftBalance ?? 0).clamp(0, paymentAmount).toInt();
  var useGift = availableGift > 0;
  var useBonus = false;
  bool verifyArea = false;
  final formattedAmount = pendingAmount.toString().replaceAllMapped(
    RegExp(r'(\d)(?=(\d{3})+$)'), (match) => '${match[1]} ',
  );
  final selection = await showDialog<DomlyPaymentSelection>(
    context: context,
    barrierDismissible: true,
    builder: (dialogContext) {
      return StatefulBuilder(builder: (context, setState) {
        TranslationScope.watch(context);
        Widget option({
          required IconData icon,
          required String title,
          required String subtitle,
          required DomlyPaymentMethod method,
          bool enabled = true,
        }) {
          return InkWell(
            borderRadius: BorderRadius.circular(18),
            onTap: enabled
                ? () => Navigator.of(dialogContext).pop(
                      DomlyPaymentSelection(
                          method: method,
                          giftApplied:useGift?availableGift:0,
                          useGiftCertificate:
                              giftBalance == null ? null : useGift,
                          useBonus:
                              method == DomlyPaymentMethod.online && onlineTest
                                  ? false
                                  : useBonus),
                    )
                : null,
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                border:
                    Border.all(color: DomlyPalette.border(DomlyColors.border)),
                color: DomlyPalette.surface(DomlyColors.card),
              ),
              child: Row(
                children: [
                  Icon(icon,
                      color: DomlyPalette.foreground(DomlyColors.primary)),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          title.tr(),
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                            color:
                                DomlyPalette.foreground(DomlyColors.foreground),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          subtitle.tr(),
                          style: TextStyle(
                            fontSize: 12,
                            color: DomlyPalette.foreground(DomlyColors.muted),
                          ),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right,
                      color: DomlyPalette.foreground(DomlyColors.muted)),
                ],
              ),
            ),
          );
        }

        return AlertDialog(
          insetPadding:
              const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
          contentPadding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          content: SingleChildScrollView(
              child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Выберите способ оплаты'.tr(),
                style: TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w800,
                  color: DomlyPalette.foreground(DomlyColors.foreground),
                ),
              ),
              if (pendingAmount > 0) ...[
                const SizedBox(height: 12),
                Card(
                  margin: EdgeInsets.zero,
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          pendingCount > 1
                              ? 'Ваши сертификаты — {amount} ₸'.tr(params: {'amount': formattedAmount})
                              : 'Ваш сертификат — {amount} ₸'.tr(params: {'amount': formattedAmount}),
                          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 6),
                        Text('Чтобы применить подарок, подтвердите площадь квартиры. Пока сумма счёта не уменьшена.'.tr()),
                        const SizedBox(height: 10),
                        FilledButton(
                          onPressed: () {
                            if (verifyArea) return;
                            verifyArea = true;
                            Navigator.of(dialogContext).pop();
                          },
                          child: Text('Подтвердить площадь'.tr()),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              if (availableGift > 0)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Оплатить сертификатом'.tr()),
                  subtitle: Text('С сертификата: {amount} ₸'.tr(
                    params: {'amount': '${useGift ? availableGift : 0}'},
                  )),
                  value: useGift,
                  onChanged: (value) => setState(() => useGift = value == true),
                ),
              if (blocked) Text('Сертификат от DomLY здесь не действует'.tr(),
                style:const TextStyle(fontWeight:FontWeight.w600)),
              if (terms.isNotEmpty) Text(terms,style:Theme.of(context).textTheme.bodySmall),
              if (paymentAmount > 0 || alreadyPaidBonus > 0) ...[
                const SizedBox(height: 12),
                if (alreadyPaidBonus > 0)
                  Text('Уже оплачено бонусами: {amount} ₸'
                      .tr(params: {'amount': '$alreadyPaidBonus'})),
                if (useBonus && availableBonus > 0)
                  Text('Дополнительно бонусами: {amount} ₸'
                      .tr(params: {'amount': '$availableBonus'})),
                const SizedBox(height: 6),
                Text(
                    'Сумма нового счёта: {amount} ₸'.tr(params: {
                      'amount':
                          '${(paymentAmount - (useBonus ? availableBonus : 0) - (useGift ? availableGift : 0)).clamp(0, paymentAmount)}',
                    }),
                    style: const TextStyle(
                        fontSize: 17, fontWeight: FontWeight.w800)),
              ],
              if (bonusBalance > 0 ||
                  (paymentAmount > 0 && availableGift == 0 && pendingAmount == 0)) ...[
                const SizedBox(height: 6),
                Text('Бонусов на балансе: {amount} ₸'
                    .tr(params: {'amount': '$bonusBalance'})),
                Text('Бонусов останется после оплаты: {amount} ₸'.tr(params: {
                  'amount':
                      '${(bonusBalance - (useBonus ? availableBonus : 0)).clamp(0, bonusBalance > 0 ? bonusBalance : 0)}',
                })),
              ],
              if (availableBonus > 0) ...[
                const SizedBox(height: 12),
                InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => setState(() => useBonus = !useBonus),
                  child: Row(
                    children: [
                      Checkbox(
                        value: useBonus,
                        onChanged: (value) {
                          setState(() => useBonus = value ?? false);
                        },
                        activeColor:
                            DomlyPalette.foreground(DomlyColors.primary),
                      ),
                      Expanded(
                        child: Text(
                          "Оплатить бонусами: доступно {p0} ₸"
                              .tr(params: {'p0': (availableBonus).toString()}),
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color:
                                DomlyPalette.foreground(DomlyColors.foreground),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (canPayFullyWithBonus) ...[
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: DomlyPrimaryButton(
                    label: 'Оплатить бонусами',
                    icon: Icons.card_giftcard,
                    onPressed: useBonus
                        ? () => Navigator.of(dialogContext).pop(
                              const DomlyPaymentSelection(
                                method: DomlyPaymentMethod.bonus,
                                useBonus: true,
                              ),
                            )
                        : null,
                  ),
                ),
                if (!useBonus) ...[
                  const SizedBox(height: 6),
                  Text(
                    'Чтобы оплатить бонусами, сначала поставьте галочку.'.tr(),
                    style: TextStyle(
                      fontSize: 12,
                      color: DomlyPalette.foreground(DomlyColors.muted),
                    ),
                  ),
                ],
              ],
              const SizedBox(height: 14),
              if (useGift && availableGift == paymentAmount)
                DomlyPrimaryButton(
                  label: 'Оплатить',
                  icon: Icons.card_giftcard,
                  onPressed: () => Navigator.of(dialogContext).pop(
                    const DomlyPaymentSelection(
                      method: DomlyPaymentMethod.bonus,
                      useBonus: false,
                      useGiftCertificate: true,
                    ),
                  ),
                )
              else ...[
                option(
                  icon: Icons.credit_card,
                  title:
                      onlineTest ? 'Онлайн-платёж — тест BCC' : 'Онлайн-платёж',
                  subtitle: onlineAvailable
                      ? onlineTest
                          ? 'Только тестовые карты. Покупка не будет оплачена настоящими деньгами; бонусы не используются.'
                          : 'Оплата картой внутри приложения'
                      : 'Временно недоступно: банк не настроен на сервере',
                  enabled: onlineAvailable,
                  method: DomlyPaymentMethod.online,
                ),
                if (allowKaspi) const SizedBox(height: 10),
                if (allowKaspi)
                  option(
                    icon: Icons.phone_iphone,
                    title: 'Kaspi.kz',
                    subtitle: 'Выставить счёт по номеру телефона',
                    method: DomlyPaymentMethod.kaspi,
                  ),
              ],
            ],
          )),
        );
      });
    },
  );
  if (verifyArea && context.mounted) {
    await Navigator.of(context).pushNamed(
      '/client/area-confirmation',
      arguments: {
        'fromGift': true,
        if (giftAddressId != null) 'addressId': giftAddressId,
      },
    );
    return null;
  }
  return selection;
}

Future<KaspiInvoiceRequestResult?> showKaspiInvoiceRequestOptionsDialog(
  BuildContext context, {
  int bonusBalance = 0,
  int maxBonusToSpend = 0,
  int paymentAmount = 0,
  bool initialUseBonus = false,
  int webTotal=0, int webGift=0, bool switching=false, bool remoteOnly=false,
  BackendApiService? api,
}) async {
  var direct=!kIsWeb || const bool.fromEnvironment('DOMLY_KASPI_WEB');
  if(direct){
    late final Map<String,dynamic> status;
    try {
      status=await (api ?? BackendApiService.instance).getMap('/kaspi-web/ready');
    } catch (_) {
      if(context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text('Оплата временно недоступна.'.tr())));
      return null;
    }
    if(!context.mounted)return null;
    direct=status['active']==true;
    if((!kIsWeb || direct)&&status['ready']!=true){
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text('Оплата временно недоступна.'.tr())));
      return null;
    }
  }
  if(remoteOnly && !direct)return null;
  if(direct && !remoteOnly){
    final giftApplied=webGift;
    if(webTotal>0)paymentAmount=webTotal;
    final availableBonus=bonusBalance.clamp(0,maxBonusToSpend).clamp(0,paymentAmount).toInt();
    final due = paymentAmount - giftApplied - (initialUseBonus ? availableBonus : 0);
    final mode = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        insetPadding: const EdgeInsets.symmetric(horizontal:16,vertical:24),
        contentPadding: const EdgeInsets.fromLTRB(18,14,18,16),
        title: const Text('Kaspi.kz'),
        children: [
          if (paymentAmount>0) ...[
            if(giftApplied>0) ...[
              Text('Стоимость пакета: {amount} ₸'.tr(params:{'amount':kaspiSum(paymentAmount)})),
              Text('С сертификата: {amount} ₸'.tr(params:{'amount':kaspiSum(giftApplied)})),
            ],
            Text('${'К оплате'.tr()}  ${kaspiSum(due.clamp(0,paymentAmount).toInt())} ₸',
              style:const TextStyle(fontWeight:FontWeight.w800,fontSize:20)),
            const SizedBox(height:16),
          ],
          FilledButton(
            style:FilledButton.styleFrom(
              backgroundColor:const Color(0xffF14635),foregroundColor:Colors.white,
              shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(16)),
              minimumSize:const Size(0,64),
              padding:const EdgeInsets.symmetric(horizontal:14,vertical:12)),
            onPressed:()=>Navigator.pop(ctx,'link'),
            child:Row(children:[
              Container(
                padding:const EdgeInsets.all(3),
                decoration:const BoxDecoration(color:Colors.white,shape:BoxShape.circle),
                child:Image.network(Uri.base.resolve('kaspi-mark.png').toString(),width:36,height:36,
                  excludeFromSemantics:true,errorBuilder:(_,__,___)=>const Icon(Icons.payment,color:Color(0xffF14635)))),
              const SizedBox(width:12),
              Expanded(child:Text('Перейти к оплате'.tr(),style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800))),
              const Icon(Icons.arrow_forward_rounded,size:20),
            ])),
          const SizedBox(height:10),
          ListTile(contentPadding:const EdgeInsets.symmetric(horizontal:6),
            leading:const Icon(Icons.phone_android),title:Text('Выставить удалённый счёт'.tr()),
            subtitle:Text('Указать номер телефона'.tr()),onTap:()=>Navigator.pop(ctx,'remote')),
        ]));
    if(mode==null||!context.mounted)return null;
    if(mode=='link')return KaspiInvoiceRequestResult(phone:'kaspi-web:link',useBonus:initialUseBonus);
  }
  if(direct && webTotal>0)paymentAmount=(webTotal-webGift).clamp(0,webTotal).toInt();
  final controller = TextEditingController(text: '+7 ');
  String? errorText;
  final availableBonus =
      bonusBalance.clamp(0, maxBonusToSpend).clamp(0, paymentAmount).toInt();
  bool useBonus = initialUseBonus && availableBonus > 0;

  return showDialog<KaspiInvoiceRequestResult>(
    context: context,
    barrierDismissible: false,
    builder: (dialogContext) {
      return StatefulBuilder(
        builder: (context, setState) {
          TranslationScope.watch(context);
          String normalizePhone(String value) {
            final digits = value.replaceAll(RegExp(r'[^0-9]'), '');
            if (digits.length == 11 && digits.startsWith('8')) {
              return '7${digits.substring(1)}';
            }
            if (digits.length == 11 && digits.startsWith('7')) {
              return digits;
            }
            if (digits.length == 10) {
              return '7$digits';
            }
            return '';
          }

          return AlertDialog(
            insetPadding: const EdgeInsets.symmetric(
              horizontal: 20,
              vertical: 24,
            ),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(24),
            ),
            contentPadding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
            content: SizedBox(
              width: (MediaQuery.sizeOf(context).width - 88).clamp(0.0, 340.0),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Введите номер KASPI.KZ'.tr(),
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: DomlyPalette.foreground(DomlyColors.foreground),
                      ),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      'На этот номер будет выставлен счёт на оплату.'.tr(),
                    ),
                    if(direct && switching) Padding(
                      padding:const EdgeInsets.only(top:12),
                      child:Text('После выставления счёта не оплачивайте по старой ссылке. Она может оставаться активной.'.tr(),style:const TextStyle(fontWeight:FontWeight.w700)),
                    ),
                    if (paymentAmount > 0) ...[
                      const SizedBox(height: 10),
                      Builder(builder: (_) {
                        final bonusAmount = useBonus
                            ? availableBonus.clamp(0, paymentAmount)
                            : 0;
                        final payable = (paymentAmount - bonusAmount)
                            .clamp(0, paymentAmount);
                        final bonusText =
                            bonusAmount > 0 ? ' · бонусами $bonusAmount ₸' : '';
                        return Text(
                          "Сумма счёта: {p0} ₸{p1}".tr(params: {
                            'p0': (payable).toString(),
                            'p1': (bonusText).toString()
                          }),
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color:
                                DomlyPalette.foreground(DomlyColors.foreground),
                          ),
                        );
                      }),
                    ],
                    if (bonusBalance > 0 || (!direct && paymentAmount > 0)) ...[
                      const SizedBox(height: 6),
                      Text('Бонусов на балансе: {amount} ₸'
                          .tr(params: {'amount': '$bonusBalance'})),
                      Text('Бонусов останется после оплаты: {amount} ₸'
                          .tr(params: {
                        'amount':
                            '${(bonusBalance - (useBonus ? availableBonus : 0)).clamp(0, bonusBalance > 0 ? bonusBalance : 0)}',
                      })),
                    ],
                    const SizedBox(height: 14),
                    TextField(
                      controller: controller,
                      keyboardType: TextInputType.phone,
                      inputFormatters: [
                        FilteringTextInputFormatter.allow(
                          RegExp(r'[0-9+()\-\s]'),
                        ),
                      ],
                      decoration: InputDecoration(
                        labelText: 'Номер телефона'.tr(),
                        hintText: '+7 777 000 00 00'.tr(),
                        errorText: errorText?.tr(),
                      ),
                    ),
                    if (availableBonus > 0) ...[
                      const SizedBox(height: 12),
                      InkWell(
                        borderRadius: BorderRadius.circular(12),
                        onTap: () => setState(() => useBonus = !useBonus),
                        child: Row(
                          children: [
                            Checkbox(
                              value: useBonus,
                              onChanged: (value) {
                                setState(() => useBonus = value ?? false);
                              },
                              activeColor:
                                  DomlyPalette.foreground(DomlyColors.primary),
                            ),
                            Expanded(
                              child: Text(
                                "Оплатить бонусами: доступно {p0} ₸".tr(
                                    params: {
                                      'p0': (availableBonus).toString()
                                    }),
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                  color: DomlyPalette.foreground(
                                      DomlyColors.foreground),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    LayoutBuilder(
                      builder: (context, constraints) {
                        TranslationScope.watch(context);
                        final stackVertically = constraints.maxWidth < 320;
                        final secondaryButton = SizedBox(
                          width: stackVertically ? double.infinity : 132,
                          child: DomlySecondaryButton(
                            label: 'Отмена'.tr(),
                            onPressed: () => Navigator.of(dialogContext).pop(),
                          ),
                        );
                        final primaryButton = SizedBox(
                          width: stackVertically ? double.infinity : 156,
                          child: DomlyPrimaryButton(
                            label: 'Выставить счёт',
                            onPressed: () {
                              final normalized =
                                  normalizePhone(controller.text);
                              if (normalized.isEmpty) {
                                setState(() {
                                  errorText = 'Введите номер полностью'.tr();
                                });
                                return;
                              }
                              Navigator.of(dialogContext).pop(
                                KaspiInvoiceRequestResult(
                                  phone: direct ? 'kaspi-web:$normalized' : normalized,
                                  useBonus: useBonus,
                                ),
                              );
                            },
                          ),
                        );

                        return Wrap(
                          alignment: WrapAlignment.end,
                          runAlignment: WrapAlignment.end,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 12,
                          runSpacing: 12,
                          children: [secondaryButton, primaryButton],
                        );
                      },
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      );
    },
  );
}

Future<bool> showKaspiBatch(BuildContext context,Iterable<Map> results)async{
  final invoices=results.where((r)=>r['kaspiWebId']!=null).toList();
  if(invoices.isEmpty)return false;
  final nav=Navigator.of(context,rootNavigator:true);
  for(final r in invoices){
    if(!context.mounted)return true;
    final paid=await showDialog<bool>(context:context,barrierDismissible:false,builder:(_)=>_KaspiWaiting(r));
    if(paid!=true)return true;
  }
  if(nav.mounted){
    BackendApiService.instance.dataRevision.value++;
    nav.pushNamedAndRemoveUntil('/client/home',(_)=>false);
  }
  return true;
}

Future<bool> showKaspiWaiting(BuildContext context,Map result,{String destination='/client/home'}) async {
  if(result['kaspiWebId']==null)return false;
  final nav=Navigator.of(context,rootNavigator:true);
  final paid=await showDialog<bool>(context:context,barrierDismissible:false,
    builder:(_)=>_KaspiWaiting(result));
  if(paid==true && nav.mounted){
    BackendApiService.instance.dataRevision.value++;
    nav.pushNamedAndRemoveUntil(destination,(_)=>false);
  }
  return true;
}

class _KaspiWaiting extends StatefulWidget{
  const _KaspiWaiting(this.result);
  final Map result;
  @override
  State<_KaspiWaiting> createState()=>_KaspiWaitingState();
}

class _KaspiWaitingState extends State<_KaspiWaiting> with WidgetsBindingObserver{
  final api=BackendApiService.instance;
  Timer? timer;
  late bool remote;
  late String status;
  bool checking=false,changing=false;
  String? issue;
  String get id=>widget.result['kaspiWebId'].toString();
  bool get ended=>['cancelled','expired','failed','refunded','insufficient_funds'].contains(status);
  @override
  void initState(){
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    remote=widget.result['webMode']=='remote';
    status=widget.result['bankState']?.toString()??'unknown';
    WidgetsBinding.instance.addPostFrameCallback((_){
      if(!mounted)return;
      if(!remote)openLink();
      timer=Timer.periodic(const Duration(seconds:2),(_)=>poll());
      poll();
    });
  }
  Future<void> openLink() async {
    final url=Uri.tryParse(widget.result['webUrl']?.toString()??'');
    try{
      if(url!=null&&url.scheme=='https'&&url.host=='pay.kaspi.kz'&&url.userInfo.isEmpty&&!url.hasPort&&await launchUrl(url,mode:LaunchMode.externalApplication,webOnlyWindowName:'_blank'))return;
    }catch(_){}
    if(mounted)setState(()=>issue='Откройте Kaspi кнопкой ниже.'.tr());
  }
  Future<void> poll()async{
    if(!mounted||checking||changing||ended)return;
    checking=true;
    try{
      final r=await api.postMap('/kaspi-web/$id/status',body:{});
      if(!mounted||changing)return;
      setState(()=>status=r['status']?.toString()??'unknown');
      if(status=='paid'||ended){
        timer?.cancel();
        if(status=='paid' && ModalRoute.of(context)?.isCurrent==true)Navigator.pop(context,true);
        if(ended)api.dataRevision.value++;
      }
    }catch(_){
      if(mounted && !changing)setState(()=>status='unknown');
    }finally{checking=false;}
  }
  Future<void> change()async{
    if(changing)return;
    setState(()=>changing=true);
    try{
      final choice=await showKaspiInvoiceRequestOptionsDialog(context,switching:true,remoteOnly:true);
      if(choice==null||!mounted)return;
      final r=await api.postMap('/payments/$id/kaspi-invoice',body:{'invoicePhone':choice.phone});
      if(!mounted)return;
      if(r['alreadyPaid']==true){Navigator.pop(context,true);return;}
      setState((){
        remote=true;
        status=r['bankState']?.toString()??'unknown';
        issue=null;
      });
      timer?.cancel();
      timer=Timer.periodic(const Duration(seconds:2),(_)=>poll());
    }catch(e){
      if(mounted)setState(()=>issue=e is BackendApiException && ['kaspi_paid','kaspi_invoice_active','kaspi_conflict','kaspi_status_unknown'].contains(e.code) ? e.message : 'Оплата временно недоступна.'.tr());
    }finally{
      if(mounted){setState(()=>changing=false);poll();}
    }
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed)poll();
  }
  @override
  void dispose(){WidgetsBinding.instance.removeObserver(this);timer?.cancel();super.dispose();}
  @override
  Widget build(BuildContext context)=>AlertDialog(
    scrollable:true,
    title:Text(ended?(remote?'Счёт отклонён или закрыт'.tr():'Ссылка закрыта'.tr()):'Ожидаем оплаты'.tr()),
    content:Column(mainAxisSize:MainAxisSize.min,children:[
      if(!ended)const Padding(padding:EdgeInsets.all(16),child:CircularProgressIndicator()),
      if(status=='unknown'||status=='verifying')
        Text('Уточняем статус в Kaspi. Проверьте счета в приложении. Не оплачивайте повторно.'.tr())
      else if(!ended)
        Text(remote?'Оплатите выставленный счёт в приложении Kaspi.'.tr():'Оплатите в приложении Kaspi или выставьте удалённый счёт на другой номер Kaspi.'.tr()),
      if(issue!=null)Text(issue!),
      if(!remote && !ended && widget.result['webUrl']!=null)TextButton(onPressed:changing?null:openLink,child:Text('Перейти к оплате'.tr())),
      if(!remote && status!='refunded') FilledButton(onPressed:changing?null:change,child:Text('Выставить удалённый счёт'.tr())),
    ]),
    actions:[TextButton(onPressed:()=>Navigator.pop(context,false),child:Text('Закрыть'.tr()))]);
}
