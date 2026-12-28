import '../../quality/quality.dart';
import '../../ui/quarterly_visits_dialog.dart' show packageGiftLabel;
import '../../ui/special_cleaning_booking_picker.dart';
import '../../ui/package_consent_dialog.dart';
import '../../services/backend_api_service.dart';
import '../../theme/domly_palette.dart';
import '../../utils/service_coverage.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../../app/debug_session.dart';
import '../../app/auth_gate.dart';
import '../../services/app_config_service.dart';
import '../../ui/info_dialog.dart';
import '../common/kaspi_invoice_request_dialog.dart';
import '../../services/firestore_data_service.dart';
import '../../services/payment_link_service.dart';
import '../../ui/customer_new_year.dart';
import '../../ui/domly_ui.dart';
import '../../utils/app_logger.dart';
import '../../utils/package_catalog_utils.dart';
import '../../utils/user_error_message.dart';
import 'payment_history_screen.dart';
import 'profile_screen.dart';
import '../../localization/translation_controller.dart';

class PackageSelectionScreen extends StatefulWidget {
  const PackageSelectionScreen({super.key});

  @override
  State<PackageSelectionScreen> createState() => _PackageSelectionScreenState();
}

class _PackageSelectionScreenState extends State<PackageSelectionScreen> {
  final _data = FirestoreDataService.instance;
  final _configService = AppConfigService.instance;
  late final Stream<Map<String, dynamic>?> _profileStream;
  late final Stream<List<Map<String, dynamic>>> _packagesStream;
  static const List<Map<String, dynamic>> _fallbackPackages = [
    {
      'id': 'single',
      'name': 'Разовый пакет',
      'price': 0,
      'frequency': 'Разовая уборка',
      'sortOrder': 1,
      'isActive': true,
      'cleaningsPerMonth': 1,
      'billingPeriodMonths': 1,
      'discountPercent': 0,
    },
    {
      'id': 'basic',
      'name': 'Два раза в месяц',
      'price': 0,
      'frequency': '2 раза в месяц',
      'sortOrder': 2,
      'isActive': true,
      'cleaningsPerMonth': 2,
      'billingPeriodMonths': 1,
      'discountPercent': 0,
    },
    {
      'id': 'standard',
      'name': '4 раза в месяц',
      'price': 0,
      'frequency': '4 раза в месяц',
      'sortOrder': 3,
      'isActive': true,
      'cleaningsPerMonth': 4,
      'billingPeriodMonths': 1,
      'discountPercent': 0,
    },
    {
      'id': 'premium',
      'name': '8 раз в месяц',
      'price': 0,
      'frequency': '8 раз в месяц',
      'sortOrder': 4,
      'isActive': true,
      'cleaningsPerMonth': 8,
      'billingPeriodMonths': 1,
      'discountPercent': 0,
    },
    {
      'id': 'quarter',
      'name': 'Квартальный пакет',
      'price': 0,
      'frequency': 'Квартальный пакет',
      'sortOrder': 5,
      'isActive': true,
      'isQuarterly': true,
      'billingPeriodMonths': 3,
      'discountPercent': 10,
    },
  ];
  static const List<int> _quarterlyOptions = [2, 4, 8];
  String? _selectedPackageId;
  bool _submittingPackage = false;
  bool _openingCheckout = false;
  bool _openSpecialCheckout = false;
  double? _area;
  int _baseCleaningPrice = 0;
  int _quarterlyVisitsPerMonth = 2;
  String? _selectedApartmentKey;
  final Map<String, GlobalKey> _packageKeys = <String, GlobalKey>{};
  final Map<String, Map<String, dynamic>> _infoCache = {};
  Map<String, dynamic> _latestProfile = const <String, dynamic>{};
  StreamSubscription<List<Map<String, dynamic>>>? _infoSubscription;
  bool _routeArgsApplied = false;
  bool _debugAutoFlowTriggered = false;

  Future<void> _showSubmissionDialog({
    required String title,
    required String message,
    bool openPaymentHistoryAction = false,
    bool navigateHomeOnClose = false,
    bool openOrdersOnClose = false,
  }) {
    return showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(24),
        ),
        title: Text(
          title.tr(),
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: DomlyPalette.foreground(DomlyColors.foreground),
          ),
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              (message).tr(),
              style: TextStyle(
                fontSize: 13,
                color: DomlyPalette.foreground(DomlyColors.foreground),
                height: 1.4,
              ),
            ),
            if (openOrdersOnClose) ...[
              const SizedBox(height: 20),
              DomlyPrimaryButton(
                label: 'Открыть заказ',
                onPressed: () {
                  Navigator.of(dialogContext).pop();
                  Navigator.pushNamedAndRemoveUntil(
                    context,
                    '/client/orders',
                    (_) => false,
                    arguments: {'initialTab': 'active'},
                  );
                },
              ),
            ],
            if (openPaymentHistoryAction) ...[
              const SizedBox(height: 12),
              DomlySecondaryButton(
                label: 'Открыть историю оплат',
                onPressed: () {
                  Navigator.of(dialogContext).pop();
                  Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => const PaymentHistoryScreen(),
                    ),
                  );
                },
              ),
            ],
            const SizedBox(height: 12),
            DomlySecondaryButton(
              label: openPaymentHistoryAction ? 'Понятно' : 'Ок',
              onPressed: () {
                Navigator.of(dialogContext).pop();
                if (navigateHomeOnClose && mounted) {
                  Navigator.of(context).pushNamedAndRemoveUntil(
                    '/client/home',
                    (_) => false,
                  );
                }
              },
            ),
          ],
        ),
        actionsPadding: EdgeInsets.zero,
        actions: const [
          SizedBox.shrink(),
        ],
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _profileStream = _data.customerProfileStream();
    _packagesStream = _data.customerPackagesStream();
    _loadInfoContent();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_routeArgsApplied) {
      return;
    }
    _routeArgsApplied = true;
    final routeArgs = ModalRoute.of(context)?.settings.arguments;
    final args = routeArgs is Map ? routeArgs : const <String, dynamic>{};
    _openSpecialCheckout = args['openSpecialCheckout'] == true;
    final preselectedPackageId =
        args['preselectedPackageId']?.toString().trim() ?? '';
    if (preselectedPackageId.isNotEmpty) {
      _selectedPackageId = preselectedPackageId;
      _scrollSelectedPackageToCenter();
    }
  }

  Future<void> _loadInfoContent() async {
    try {
      final infoStream = _configService.infoContentStream();
      _infoSubscription?.cancel();
      _infoSubscription = infoStream.listen((infoList) {
        if (!mounted) return;
        setState(() {
          _infoCache.clear();
          for (final info in infoList) {
            _infoCache[info['key']?.toString() ?? ''] = info;
          }
        });
      });
    } catch (e) {
      AppLogger.w('PACKAGE', 'Error loading info content', e);
    }
  }

  Future<void> _showPackageInfo(Map<String, dynamic> package) async {
    final packageKey = _resolvePackageInfoKey(package);

    // Try to get info from Firestore config
    Map<String, dynamic>? infoConfig;
    if (packageKey.isNotEmpty) {
      infoConfig = await _configService.getInfoContent(packageKey);
    }
    if (!mounted) {
      return;
    }

    final packageInfo = {
      'title': package['name'] ?? package['title'] ?? 'Информация',
      'shortInfo': package['shortInfo'] ?? 'Информация по пакету',
      'fullInfo': package['fullInfo'] ?? '',
      'price': _packageDisplayPrice(package),
      'features': package['features'] is List
          ? List<String>.from(package['features'] as List)
          : null,
      if (PackageCatalogUtils.isSpecialPackage(package))
        ...PackageCatalogUtils.specialInfo(package),
    };
    await InfoDialog.showFromConfig(
      context,
      config: _mergePackageInfoConfig(infoConfig, packageInfo),
    );
  }

  Map<String, dynamic> _mergePackageInfoConfig(
    Map<String, dynamic>? infoConfig,
    Map<String, dynamic> packageInfo,
  ) {
    final merged = <String, dynamic>{
      if (infoConfig != null) ...infoConfig,
      ...packageInfo,
    };
    if ((packageInfo['shortInfo'] ?? '').toString().trim().isEmpty &&
        infoConfig != null) {
      merged['shortInfo'] =
          infoConfig['shortInfo'] ?? infoConfig['description'];
    }
    if ((packageInfo['fullInfo'] ?? '').toString().trim().isEmpty &&
        infoConfig != null) {
      merged['fullInfo'] =
          infoConfig['fullInfo'] ?? infoConfig['longDescription'];
    }
    if (packageInfo['features'] == null && infoConfig != null) {
      merged['features'] = infoConfig['features'];
    }
    return merged;
  }

  Future<void> _showInfoCardInfo({
    required String key,
    required String title,
    required String shortInfo,
    String fullInfo = '',
  }) async {
    Map<String, dynamic>? infoConfig;
    if (key.isNotEmpty) {
      infoConfig = await _configService.getInfoContent(key);
    }
    if (!mounted) {
      return;
    }

    if (infoConfig != null && infoConfig.isNotEmpty) {
      await InfoDialog.showFromConfig(context, config: infoConfig);
    } else {
      await InfoDialog.showFromConfig(context, config: {
        'title': title,
        'shortInfo': shortInfo,
        'fullInfo': fullInfo,
      });
    }
  }

  String _resolvePackageInfoKey(Map<String, dynamic> package) {
    final explicitKey = (package['key'] ?? '').toString().trim();
    if (explicitKey.isNotEmpty) {
      return explicitKey;
    }

    final id = (package['id'] ?? '').toString().trim();
    switch (id) {
      case 'single':
        return 'single_package';
      case 'basic':
        return '2x_month';
      case 'standard':
        return '4x_month';
      case 'premium':
        return '8x_month';
      case 'quarter':
      case 'quarterly':
        return 'quarter';
      case 'general_cleaning':
      case 'post_renovation':
        return id;
    }

    final name = (package['name'] ?? package['title'] ?? '')
        .toString()
        .trim()
        .toLowerCase();
    if (name.contains('разов')) return 'single_package';
    if (name.contains('два раза')) return '2x_month';
    if (name.contains('2 раза')) return '2x_month';
    if (name.contains('4 раза')) return '4x_month';
    if (name.contains('8 раз')) return '8x_month';
    if (name.contains('кварт')) return 'quarter';
    if (name.contains('ген')) return 'general_cleaning';
    if (name.contains('ремонт')) return 'post_renovation';

    return id;
  }

  List<Map<String, dynamic>> _profileApartments(Map<String, dynamic> profile) {
    final rawAddresses =
        (profile['addresses'] as List?)?.whereType<Map>() ?? [];
    final mapped = rawAddresses.map((raw) {
      final item = Map<String, dynamic>.from(raw);
      final key = (item['addressId'] ?? item['id'])?.toString() ?? [
        item['addressPlaceId'],
        item['houseId'],
        item['address'],
        item['apartment'],
      ].where((value) => value != null && '$value'.trim().isNotEmpty).join('|');
      return {
        ...item,
        '_key': key.isNotEmpty ? key : 'apt_${raw.hashCode}',
      };
    }).toList();
    if (mapped.isNotEmpty) {
      return mapped;
    }
    final fallbackAddress = (profile['address'] ?? '').toString().trim();
    final fallbackResidential =
        (profile['residentialComplex'] ?? '').toString().trim();
    if (fallbackAddress.isEmpty && fallbackResidential.isEmpty) {
      return const <Map<String, dynamic>>[];
    }
    return [
      {
        '_key': 'primary_profile_apartment',
        'address': fallbackAddress,
        'residentialComplex': fallbackResidential,
        'addressPlaceId': profile['addressPlaceId'],
        'addressLat': profile['addressLat'],
        'addressLng': profile['addressLng'],
        'houseId': profile['houseId'],
        'houseStatus': profile['houseStatus'],
        'entrance': profile['entrance'],
        'apartment': profile['apartment'],
        'area': profile['area'],
        'isPrimary': true,
      }
    ];
  }

  Map<String, dynamic>? _selectedApartment(Map<String, dynamic> profile) {
    final apartments = _profileApartments(profile);
    if (apartments.isEmpty) {
      return null;
    }
    final explicit = apartments.cast<Map<String, dynamic>?>().firstWhere(
          (item) => item?['_key']?.toString() == _selectedApartmentKey,
          orElse: () => null,
        );
    if (explicit != null) {
      return explicit;
    }
    return apartments.cast<Map<String, dynamic>?>().firstWhere(
          (item) => item?['isPrimary'] == true,
          orElse: () => apartments.first,
        );
  }

  Future<void> _chooseApartment(Map<String, dynamic> apartment) async {
    try {
      final id = (apartment['addressId'] ?? '').toString();
      if (id.isNotEmpty) await _data.selectCustomerApartment(id);
      if (!mounted) return;
      setState(() => _selectedApartmentKey = apartment['_key']?.toString());
      _applyApartmentArea(apartment);
    } catch (_) {
      if (mounted) {
        showDomlySnackBar(context, title: 'Не удалось выбрать квартиру', type: DomlySnackBarType.error);
      }
    }
  }

  void _applyApartmentArea(Map<String, dynamic>? apartment) {
    if (apartment == null) {
      return;
    }
    final apartmentArea = PackageCatalogUtils.numValue(
      apartment['areaVerified'] == true
          ? apartment['verifiedArea'] ?? apartment['area']
          : apartment['area'],
    )?.toDouble();
    if (apartmentArea == null || apartmentArea <= 0) {
      return;
    }
    setState(() {
      _area = apartmentArea;
      _baseCleaningPrice = _localBaseCleaningPrice(apartmentArea.ceil());
    });
  }

  void _seedAreaFromProfile(Map<String, dynamic> profile) {
    if (_area != null && _area! > 0 && _baseCleaningPrice > 0) {
      return;
    }
    final apartment = _selectedApartment(profile);
    final source = apartment ?? profile;
    final area = PackageCatalogUtils.numValue(
      source['areaVerified'] == true
          ? source['verifiedArea'] ?? source['area']
          : source['area'],
    )?.toDouble();
    if (area == null || area <= 0) {
      return;
    }
    _area = area;
    _baseCleaningPrice = _localBaseCleaningPrice(area.ceil());
  }

  int _localBaseCleaningPrice(int area) {
    if (area <= 0) return 0;
    return area * 120;
  }

  Future<bool> _requestProfileDataForCheckout() async {
    final saved = await ProfileScreen.openProfileEditor(
      context,
      _data,
      _latestProfile,
      requireCompletion: true,
      stayInCurrentFlow: true,
    );
    if (!mounted || !saved) {
      return false;
    }
    final profile = await _profileStream
        .where((value) => value != null)
        .cast<Map<String, dynamic>>()
        .first
        .timeout(
          const Duration(seconds: 2),
          onTimeout: () => _latestProfile,
        );
    _latestProfile = profile;
    final apartment = _selectedApartment(_latestProfile);
    final apartmentArea = (apartment?['area'] as num?)?.toDouble();
    if (apartmentArea != null && apartmentArea > 0) {
      _applyApartmentArea(apartment);
    } else {
      _area = null;
      _baseCleaningPrice = 0;
      _seedAreaFromProfile(_latestProfile);
    }
    return _area != null && _area! > 0 && _baseCleaningPrice > 0;
  }

  bool _requiresScheduleSelection(Map<String, dynamic> package) {
    if (PackageCatalogUtils.isSpecialPackage(package)) {
      return false;
    }
    final billingMonths = PackageCatalogUtils.billingPeriodMonths(package);
    final visits = PackageCatalogUtils.cleaningsPerMonth(
      package,
      quarterlyVisitsPerMonth: _quarterlyVisitsPerMonth,
    );
    return billingMonths > 1 || visits > 1;
  }

  Future<Map<String, dynamic>?> _ensureOrderApartment(
    Map<String, dynamic>? apartment,
  ) async {
    final base = <String, dynamic>{
      ..._latestProfile,
      if (apartment != null) ...apartment,
    };
    if (base['serviceAvailable'] == true ||
        hasCityWideService(base['city']?.toString()))
      return {...base, 'houseStatus': 'ACTIVE', 'serviceAvailable': true};
    final existingHouseId = (base['houseId'] ?? '').toString().trim();
    if (existingHouseId.isNotEmpty) {
      return base;
    }

    final address = (base['address'] ?? '').toString().trim();
    final residential = (base['residentialComplex'] ?? '').toString().trim();
    if (address.isEmpty && residential.isEmpty) {
      return base;
    }

    final house = await _data.resolveHouseForAddress(
      residentialComplex: residential,
      addressLine: address,
      placeId: (base['addressPlaceId'] ?? '').toString(),
      lat: (base['addressLat'] as num?)?.toDouble(),
      lng: (base['addressLng'] as num?)?.toDouble(),
    );
    final houseId = (house?['id'] ?? '').toString().trim();
    if (houseId.isEmpty) {
      return base;
    }

    final houseStatus = (house?['status'] ?? '').toString().trim();
    final resolved = {
      ...base,
      'houseId': houseId,
      if (houseStatus.isNotEmpty) 'houseStatus': houseStatus,
    };
    return resolved;
  }

  List<Map<String, dynamic>> _mergePackages(List<Map<String, dynamic>> remote) {
    final merged = remote.isNotEmpty
        ? remote.map((item) => Map<String, dynamic>.from(item)).toList()
        : _fallbackPackages
            .map((item) => Map<String, dynamic>.from(item))
            .toList();

    merged.sort((a, b) {
      final group = (PackageCatalogUtils.isSpecialPackage(a) ? 1 : 0)
          .compareTo(PackageCatalogUtils.isSpecialPackage(b) ? 1 : 0);
      if (group != 0) return group;
      final aOrder =
          PackageCatalogUtils.numValue(a['sortOrder'])?.toInt() ?? 999;
      final bOrder =
          PackageCatalogUtils.numValue(b['sortOrder'])?.toInt() ?? 999;
      return aOrder.compareTo(bOrder);
    });

    return merged.where((item) => item['isActive'] != false).toList();
  }

  int _packageDisplayVisits(Map<String, dynamic> package) {
    return PackageCatalogUtils.cleaningsPerMonth(
      package,
      quarterlyVisitsPerMonth: _quarterlyVisitsPerMonth,
    );
  }

  String _visitsLabel(int visits) {
    switch (visits) {
      case 1:
        return '1 уборка';
      case 2:
        return '2 уборки';
      case 4:
        return '4 уборки';
      case 8:
        return '8 уборок';
      default:
        return '$visits уборки';
    }
  }

  int _packageUnitAreaPrice(Map<String, dynamic> package) {
    return PackageCatalogUtils.numValue(package['price'])?.toInt() ?? 0;
  }

  double _accountDiscount(String key) {
    final percent = PackageCatalogUtils.numValue(_latestProfile[key]) ?? 0;
    return percent.clamp(0, 100).toDouble();
  }

  int _packageDisplayPrice(Map<String, dynamic> package) {
    final apartment = _selectedApartment(_latestProfile);
    final area = PackageCatalogUtils.numValue(apartment?['area']) ?? _area ?? 0;
    if (area <= 0) return _packageUnitAreaPrice(package);

    final basePrice = PackageCatalogUtils.numValue(package['basePrice']) ?? 0;
    final rate = PackageCatalogUtils.numValue(package['pricePerM2']);
    final pricePerVisit = rate == null
        ? _baseCleaningPrice
        : basePrice + rate * area;
    final subtotal = (pricePerVisit *
            _packageDisplayVisits(package) *
            PackageCatalogUtils.billingPeriodMonths(package))
        .round();
    final quarterly = PackageCatalogUtils.isQuarterlyPackage(package);
    final firstQuarterly = quarterly && PackageCatalogUtils.discountRate(package) > 0;
    final afterPackageDiscount =
        subtotal -
        (subtotal * PackageCatalogUtils.discountRate(package)).round();
    final afterTierDiscount = afterPackageDiscount -
        (afterPackageDiscount * (firstQuarterly ? 0 : _accountDiscount('tier_discount_percent')) / 100)
            .round();
    return afterTierDiscount -
        (afterTierDiscount * (quarterly ? 0 : _accountDiscount('referralDiscountPercent')) / 100)
            .round();
  }

  String _packagePriceCaption(Map<String, dynamic> package) {
    final caption = _packageBasePriceCaption(package);
    if ((_area ?? 0) <= 0) return caption;
    final quarterly = PackageCatalogUtils.isQuarterlyPackage(package);
    final tier = quarterly && PackageCatalogUtils.discountRate(package) > 0
        ? 0 : _accountDiscount('tier_discount_percent');
    final referral = quarterly ? 0 : _accountDiscount('referralDiscountPercent');
    return [
      caption,
      if (tier > 0) '−${tier.toStringAsFixed(tier % 1 == 0 ? 0 : 2)}%',
      if (referral > 0)
        '−${referral.toStringAsFixed(referral % 1 == 0 ? 0 : 2)}%',
    ].join(' · ');
  }

  String _packageBasePriceCaption(Map<String, dynamic> package) {
    final areaUnitPrice = _packageUnitAreaPrice(package);
    final visits = _packageDisplayVisits(package);
    final billingMonths = PackageCatalogUtils.billingPeriodMonths(package);
    if (PackageCatalogUtils.isQuarterlyPackage(package)) {
      final discount =
          (PackageCatalogUtils.discountRate(package) * 100).round();
      if (areaUnitPrice <= 0 && _baseCleaningPrice <= 0) {
        return 'Заполните площадь квартиры';
      }
      final frequency = _visitsLabel(_quarterlyVisitsPerMonth);
      final caption = (areaUnitPrice > 0
          ? '$areaUnitPrice ₸ за м² · $frequency/мес · $billingMonths мес'
          : '$frequency/мес · $billingMonths мес').tr();
      return discount > 0 ? '$caption · −$discount%' : caption;
    }
    if (PackageCatalogUtils.isSpecialPackage(package)) {
      final rate = PackageCatalogUtils.numValue(package['pricePerM2']) ?? 0;
      return rate > 0 ? '$rate ₸ за м²' : 'Фиксированная стоимость пакета';
    }
    if (areaUnitPrice > 0) {
      if (visits <= 1 && billingMonths <= 1) {
        return '$areaUnitPrice ₸ за м²';
      }
      final periodPart = billingMonths > 1 ? ' × $billingMonths мес.' : '';
      return '$areaUnitPrice ₸ за м² × ${_visitsLabel(visits)}$periodPart';
    }
    if (_baseCleaningPrice <= 0) {
      return 'Заполните площадь квартиры';
    }
    if (visits <= 1) {
      return '$_baseCleaningPrice ₸ за одну уборку';
    }
    return '$_baseCleaningPrice ₸ за уборку × $visits';
  }

  Future<void> _handlePackageTap(Map<String, dynamic> package) async {
    setState(() => _selectedPackageId = package['id'].toString());
    _scrollSelectedPackageToCenter();
    if (package['requiresConsent'] == true) await _selectPackage(package);
  }

  void _scrollSelectedPackageToCenter() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) {
        return;
      }
      final packageId = _selectedPackageId;
      if (packageId == null || packageId.isEmpty) {
        return;
      }
      final context = _packageKeys[packageId]?.currentContext;
      if (context == null) {
        return;
      }
      Scrollable.ensureVisible(
        context,
        duration: const Duration(milliseconds: 360),
        curve: Curves.easeOutCubic,
        alignment: 0.5,
      );
    });
  }

  @override
  void dispose() {
    _infoSubscription?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return StreamBuilder<Map<String, dynamic>?>(
      stream: _profileStream,
      initialData: const <String, dynamic>{},
      builder: (context, profileSnap) {
        TranslationScope.watch(context);
        if (profileSnap.hasError) {
          return const DomlyShell(
            child: SafeArea(
              child: Center(
                child: Padding(
                  padding: EdgeInsets.all(24),
                  child: DomlyEmptyStateCard(
                    title: 'Не удалось загрузить профиль',
                    subtitle: 'Обновите экран и попробуйте снова.',
                    icon: Icons.error_outline,
                  ),
                ),
              ),
            ),
          );
        }
        return StreamBuilder<List<Map<String, dynamic>>>(
          stream: _packagesStream,
          initialData: _fallbackPackages,
          builder: (context, snap) {
            TranslationScope.watch(context);
            _latestProfile = profileSnap.data ?? const <String, dynamic>{};
            _seedAreaFromProfile(_latestProfile);
            final packages = _mergePackages(
              snap.hasError
                  ? const <Map<String, dynamic>>[]
                  : (snap.data ?? const <Map<String, dynamic>>[]),
            );
            final selectedPackage =
                _selectedPackageId == null || packages.isEmpty
                    ? null
                    : packages.cast<Map<String, dynamic>?>().firstWhere(
                          (item) => item?['id'] == _selectedPackageId,
                          orElse: () => null,
                        );
            if (_openSpecialCheckout && selectedPackage != null) {
              _openSpecialCheckout = false;
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) _selectPackage(selectedPackage);
              });
            }
            _triggerDebugAutoFlowIfNeeded(packages, selectedPackage);
            return DomlyShell(
              bottomNavigationBar: const DomlyClientBottomNav(currentIndex: 0),
              child: ColoredBox(
                color: DomlyPalette.background(const Color(0xFFF2FAF7)),
                child: SafeArea(
                  bottom: false,
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 390),
                      child: Stack(
                        children: [
                          SingleChildScrollView(
                            padding: const EdgeInsets.fromLTRB(15, 0, 15, 220),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                const _PackageSelectionHeader(),
                                const SizedBox(height: 19),
                                if (packages.isEmpty)
                                  DomlyEmptyStateCard(
                                    title: snap.hasError
                                        ? 'Не удалось загрузить каталог'
                                        : 'Пакеты пока не загружены',
                                    subtitle: snap.hasError
                                        ? 'Сейчас показан резервный сценарий. Попробуйте открыть экран позже.'
                                        : 'Попробуйте обновить экран чуть позже.',
                                    icon: snap.hasError
                                        ? Icons.error_outline
                                        : Icons.inventory_2_outlined,
                                  )
                                else
                                  _PackagePickerCard(
                                    packages: packages,
                                    selectedPackageId: _selectedPackageId,
                                    packageKeys: _packageKeys,
                                    priceBuilder: _packageDisplayPrice,
                                    captionBuilder: _packagePriceCaption,
                                    quarterlyVisitsPerMonth:
                                        _quarterlyVisitsPerMonth,
                                    quarterlyOptions: _quarterlyOptions,
                                    onQuarterlyVisitsSelect: (value) =>
                                        setState(() =>
                                            _quarterlyVisitsPerMonth = value),
                                    onSelect: _handlePackageTap,
                                    onInfo: _showPackageInfo,
                                  ),
                                Builder(
                                  builder: (context) {
                                    TranslationScope.watch(context);
                                    final apartments =
                                        _profileApartments(_latestProfile);
                                    if (apartments.length <= 1) {
                                      return const SizedBox.shrink();
                                    }
                                    final selectedApartment =
                                        _selectedApartment(_latestProfile);
                                    return Padding(
                                      padding: const EdgeInsets.only(top: 18),
                                      child: _ApartmentPickerCard(
                                        apartments: apartments,
                                        selectedKey: selectedApartment?['_key']
                                            ?.toString(),
                                        onSelect: _chooseApartment,
                                      ),
                                    );
                                  },
                                ),
                                const SizedBox(height: 34),
                                _CreateCustomPackageButton(
                                  onTap: () => Navigator.pushNamed(
                                    context,
                                    '/client/calculator',
                                  ),
                                ),
                                const SizedBox(height: 28),
                                _PackageInfoCard(
                                  height: 90,
                                  title: 'Чем больше уборок — тем выгоднее',
                                  subtitle:
                                      'Подписки помогают снизить стоимость уборки и закрепить удобные даты.',
                                  titleBold: true,
                                  onInfo: () => _showInfoCardInfo(
                                    key: 'package_frequency_discount',
                                    title: 'Чем больше уборок — тем выгоднее',
                                    shortInfo:
                                        'Подписки помогают снизить стоимость одной уборки и закрепить удобные даты.',
                                  ),
                                ),
                                const SizedBox(height: 18),
                                _PackageInfoCard(
                                  height: 79,
                                  title: 'Скидки по количеству квартир',
                                  subtitle:
                                      '1 квартира — 3%, 10 квартир — 7%, 20 квартир — 10%',
                                  titleBold: false,
                                  onInfo: () => _showInfoCardInfo(
                                    key: 'package_apartment_discount',
                                    title: 'Скидки по количеству квартир',
                                    shortInfo:
                                        'Скидка зависит от количества квартир, подключенных в доме.',
                                  ),
                                ),
                              ],
                            ),
                          ),
                          if (selectedPackage != null)
                            Positioned(
                              left: 0,
                              right: 0,
                              bottom: 0,
                              child: _SelectedPackageFooter(
                                package: selectedPackage,
                                price: _packageDisplayPrice(selectedPackage),
                                submitting: _submittingPackage,
                                onContinue: () =>
                                    _selectPackage(selectedPackage),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  void _triggerDebugAutoFlowIfNeeded(
    List<Map<String, dynamic>> packages,
    Map<String, dynamic>? selectedPackage,
  ) {
    if (_debugAutoFlowTriggered ||
        !DebugSession.enabled ||
        DebugSession.uid != 'customer_demo') {
      return;
    }
    final debugPackageId = DebugSession.value('debug_package_id')?.trim();
    final autoSubmit = DebugSession.value('debug_autosubmit') == 'package';
    final areaText = DebugSession.value('debug_area')?.trim();
    if ((debugPackageId == null || debugPackageId.isEmpty) && !autoSubmit) {
      return;
    }

    final package = selectedPackage ??
        (debugPackageId == null || debugPackageId.isEmpty
            ? null
            : packages.cast<Map<String, dynamic>?>().firstWhere(
                  (item) => item?['id']?.toString() == debugPackageId,
                  orElse: () => null,
                ));
    if (package == null) {
      return;
    }

    _debugAutoFlowTriggered = true;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) {
        return;
      }
      final parsedArea = double.tryParse(
        (areaText ?? '60').replaceAll(',', '.'),
      );
      if (parsedArea != null && parsedArea > 0) {
        final quote = await _data.getCustomPackageQuote(
          rooms: 0,
          bathrooms: 0,
          area: parsedArea.toInt(),
          frequency: 1,
          billingPeriodMonths: 1,
          windows: false,
          ironing: false,
          balcony: false,
          addonsDetailed: const [],
        );
        if (!mounted) {
          return;
        }
        setState(() {
          _selectedPackageId = package['id']?.toString();
          _area = parsedArea;
          _baseCleaningPrice =
              (quote['perCleaningPrice'] as num?)?.toInt() ?? 0;
        });
      } else {
        setState(() {
          _selectedPackageId = package['id']?.toString();
        });
      }

      if (autoSubmit) {
        await _selectPackage(package);
      }
    });
  }

  Future<void> _selectPackage(Map<String, dynamic> package) async {
    if (_openingCheckout) return;
    _openingCheckout = true;
    try {
      String? acceptedTermsVersion;
      if (package['requiresConsent'] == true) {
        acceptedTermsVersion = await showPackageConsentDialog(context, package);
        if (!mounted || acceptedTermsVersion == null) return;
      }
      await _checkoutPackage(package, acceptedTermsVersion);
    } finally {
      _openingCheckout = false;
    }
  }

  Future<void> _checkoutPackage(
      Map<String, dynamic> package, String? acceptedTermsVersion) async {
    if (_submittingPackage) {
      return;
    }
    final authorized = await AuthGate.ensureAuthorized(context);
    if (!mounted || !authorized) {
      return;
    }

    var apartment = _selectedApartment(_latestProfile);
    final apartmentArea = (apartment?['area'] as num?)?.toDouble();
    if ((_area == null || _area! <= 0) &&
        apartmentArea != null &&
        apartmentArea > 0) {
      _applyApartmentArea(apartment);
    }

    if (_area == null || _area! <= 0 || _baseCleaningPrice <= 0) {
      final ready = await _requestProfileDataForCheckout();
      if (!mounted || !ready) {
        return;
      }
      setState(() {
        _selectedPackageId = package['id']?.toString();
      });
      return;
    }

    final isDebugAutoSubmit = DebugSession.enabled &&
        DebugSession.uid == 'customer_demo' &&
        DebugSession.value('debug_autosubmit') == 'package';
    if (!mounted) {
      return;
    }

    final frequencyLabel = PackageCatalogUtils.frequencyLabel(
      package,
      quarterlyVisitsPerMonth: _quarterlyVisitsPerMonth,
    );
    final billingPeriodMonths =
        PackageCatalogUtils.billingPeriodMonths(package);

    setState(() => _submittingPackage = true);
    try {
      apartment = await _ensureOrderApartment(apartment);
      if (!mounted) {
        return;
      }
      final houseId = (apartment?['houseId'] ?? _latestProfile['houseId'] ?? '')
          .toString()
          .trim();
      final houseStatus =
          (apartment?['houseStatus'] ?? _latestProfile['houseStatus'] ?? '')
              .toString()
              .trim()
              .toUpperCase();
      final cityWideService = apartment?['serviceAvailable'] == true ||
          hasCityWideService(
              (apartment?['city'] ?? _latestProfile['city'])?.toString());
      if (houseId.isEmpty && !cityWideService) {
        throw 'Выберите адрес из списка подключенных домов.';
      }
      if (!cityWideService &&
          houseStatus.isNotEmpty &&
          houseStatus != 'ACTIVE') {
        throw 'Этот дом еще не активирован для заказов. Выберите активный адрес.';
      }
      final quote =
          await BackendApiService.instance.postMap('/packages/quote', body: {
        'packageId': package['id'],
        'area': apartment?['area'] ?? _area,
        'cleaningsPerMonth': PackageCatalogUtils.cleaningsPerMonth(
          package,
          quarterlyVisitsPerMonth: _quarterlyVisitsPerMonth,
        ),
      });
      final price = (quote['monthlyPrice'] as num).round();
      if (!mounted) return;
      ({String date, String startTime})? selectedBooking;
      if (PackageCatalogUtils.requiresSpecialBooking(package)) {
        selectedBooking = await showSpecialCleaningBookingPicker(
          context, package['id'].toString(),
        );
        if (!mounted || selectedBooking == null) return;
      } else if (package['bookBeforePayment'] == true) {
        selectedBooking = await showSingleCleaningBookingPicker(
          context,
          packageId: package['id'].toString(),
          addressId: (apartment?['addressId'] ?? _latestProfile['addressId'])?.toString(),
          addons: const [],
        );
        if (!mounted || selectedBooking == null) return;
      }
      if(selectedBooking!=null&&(!await acknowledgeScope(context,'booking',packageId:package['id'].toString(),date:selectedBooking.date,time:selectedBooking.startTime,addons:const [])||!mounted))return;
      final paymentSelection = isDebugAutoSubmit
          ? const DomlyPaymentSelection(
              method: DomlyPaymentMethod.kaspi,
              useBonus: false,
            )
          : await showPaymentMethodOptionsDialog(
              context,
              bonusBalance: 0,
              maxBonusToSpend: 0,
              paymentAmount: price,
              giftAddressId: (apartment?['addressId'] ?? _latestProfile['addressId'])?.toString(),
              giftPackageId: package['id']?.toString(),
              personalOnly: PackageCatalogUtils.requiresSpecialBooking(package),
              giftBalance: (_latestProfile['giftBalance'] as num?)?.toInt() ?? 0,
            );
      if (!mounted || paymentSelection == null) {
        return;
      }
      final paymentMethod = paymentSelection.method;
      const bonusToSpend = 0;
      String? kaspiPhone;
      if (paymentMethod == DomlyPaymentMethod.kaspi) {
        kaspiPhone = isDebugAutoSubmit
            ? (DebugSession.value('debug_kaspi_phone')?.trim().isNotEmpty ==
                    true
                ? DebugSession.value('debug_kaspi_phone')!.trim()
                : '+77086362153')
            : await showKaspiInvoiceRequestDialog(context,total:price,gift:paymentSelection.giftApplied);
      }
      if (!mounted ||
          (paymentMethod == DomlyPaymentMethod.kaspi && kaspiPhone == null)) {
        return;
      }

      final result = await PaymentLinkService.runBlocking(
        context,
        task: () => _data.createOrderAndInvoice(
          amount: price,
          customerId: _data.currentUserId,
          packageName: (package['name'] ?? 'Пакет').toString(),
          packageId: package['id']?.toString(),
          pricingMode: 'package_catalog',
          acceptedTermsVersion: acceptedTermsVersion,
          selectedBooking: selectedBooking,
          cleaningsPerMonth: PackageCatalogUtils.cleaningsPerMonth(
            package,
            quarterlyVisitsPerMonth: _quarterlyVisitsPerMonth,
          ),
          accessMethod: 'Я дома',
          addons: const <String>[],
          addonsDetailed: const <Map<String, dynamic>>[],
          frequencyLabel: frequencyLabel,
          rooms: 0,
          bathrooms: 0,
          area: _area?.ceil() ?? 0,
          addressId: (apartment?['addressId'] ?? _latestProfile['addressId'])?.toString(),
          address:
              (apartment?['address'] ?? _latestProfile['address'])?.toString(),
          residentialComplex: (apartment?['residentialComplex'] ??
                  _latestProfile['residentialComplex'])
              ?.toString(),
          entrance: (apartment?['entrance'] ?? _latestProfile['entrance'])
              ?.toString(),
          apartment: (apartment?['apartment'] ?? _latestProfile['apartment'])
              ?.toString(),
          houseId: houseId,
          billingPeriodMonths: billingPeriodMonths,
          bonusToSpend: bonusToSpend,
          useGiftCertificate: paymentSelection.useGiftCertificate,
          giftOnly: paymentMethod == DomlyPaymentMethod.bonus,

        ),
        message: 'Создаем заявку на оплату...',
      );
      final createdLocally = result['localFallback'] == true;

      final orderId = result['orderId']?.toString();

      if (orderId != null && orderId.isNotEmpty) {
        if (!mounted) return;
        if (result['paymentStatus'] == 'paid') {
          await _showSubmissionDialog(title: 'Оплата подтверждена',
              message: 'Уборка оплачена подарочным сертификатом.');
          return;
        }

        if (paymentMethod == DomlyPaymentMethod.online) {
          final paymentSession = await PaymentLinkService.runBlocking(
            context,
            task: () => _data.createBccPaymentSession(orderId: orderId),
            message: 'Открываем онлайн-оплату...',
          );
          if (!mounted) return;
          Navigator.of(context).pushNamed(
            '/client/online-payment',
            arguments: paymentSession,
          );
          return;
        }

        final invoiceResult = await PaymentLinkService.runBlocking(
          context,
          task: () => _data.submitKaspiInvoiceRequest(
            orderId: orderId,
            kaspiPhone: kaspiPhone!,
          ),
          message: 'Отправляем заявку на счёт...',
        );
        if (!mounted || await showKaspiWaiting(context,invoiceResult)) return;
        final invoiceSentLocally = invoiceResult['localFallback'] == true;

        if (!mounted) return;
        if (invoiceSentLocally) {
          await _showSubmissionDialog(
            title: 'Заявка сохранена',
            message:
                'Мы сохранили вашу заявку. Менеджер свяжется с вами для выставления счёта, когда сервис оплаты будет доступен.',
            navigateHomeOnClose: true,
          );
          return;
        }
        if (isDebugAutoSubmit) {
          Navigator.pushNamedAndRemoveUntil(
            context,
            '/client/orders',
            (_) => false,
          );
          return;
        }
        await _showSubmissionDialog(
          title: createdLocally ? 'Заявка сохранена' : 'Заявка отправлена',
          message: createdLocally
              ? 'Мы сохранили вашу заявку. Менеджер свяжется с вами для выставления счёта.'
              : 'Менеджер выставит счёт в ближайшее время. После оплаты вы сможете продолжить оформление.',
          navigateHomeOnClose: true,
        );
        return;
      }

      if (!mounted) {
        return;
      }
      final packageLabel = (package['name'] ?? '').toString();
      final successText = _requiresScheduleSelection(package)
          ? 'Пакет $packageLabel оформлен. После оплаты выберите даты в подписке.'
          : 'Заявка на $packageLabel оформлена. После оплаты менеджер подтвердит заказ.';
      await _showSubmissionDialog(
        title: 'Оформление завершено',
        message: successText,
      );
    } catch (error) {
      if (!mounted) return;
      showDomlySnackBar(
        context,
        title: 'Не удалось оформить пакет',
        subtitle: _checkoutErrorText(error),
        type: DomlySnackBarType.error,
      );
    } finally {
      if (mounted) {
        setState(() => _submittingPackage = false);
      }
    }
  }

  String _checkoutErrorText(Object error) {
    if (UserErrorMessage.isAuthError(error)) {
      return UserErrorMessage.message(error);
    }
    final raw = error.toString();
    final text = raw.replaceFirst(RegExp(r'^FlutterError\s*'), '').trim();
    if (text.contains('Сумма платежа не совпадает')) {
      return 'Сумма изменилась. Обновите экран и попробуйте оформить пакет ещё раз.';
    }
    if (text.contains('customerId required') ||
        text.contains('Не удалось связать заявку')) {
      return 'Сессия устарела. Выйдите и войдите снова.';
    }
    if (text.contains('permission-denied') || text.contains('Not your order')) {
      return 'Нет доступа к этой заявке. Обновите экран и попробуйте снова.';
    }
    if (text.contains('unavailable') ||
        text.contains('internal') ||
        text.contains('Сервис оформления временно недоступен')) {
      return 'Сервис оформления временно недоступен. Попробуйте позже.';
    }
    final firstLine = text.split('\n').first.trim();
    if (firstLine.isEmpty) {
      return 'Попробуйте обновить экран и повторить оформление.';
    }
    return UserErrorMessage.message(
      error,
      fallback: 'Попробуйте обновить экран и повторить оформление.',
    );
  }
}

class _PackageSelectionHeader extends StatelessWidget {
  const _PackageSelectionHeader();

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Container(
      height: 130,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            DomlyPalette.surface(Color(0xFF439F73)),
            DomlyPalette.surface(Color(0xFF80D4B0))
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
                color:
                    DomlyPalette.surface(Colors.white.withValues(alpha: 0.08)),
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
                color:
                    DomlyPalette.surface(Colors.white.withValues(alpha: 0.08)),
                shape: BoxShape.circle,
              ),
            ),
          ),
          if (CustomerNewYear.enabledOf(context)) ...[
            const Positioned(
              right: -12,
              top: -6,
              child: NewYearOrnaments(width: 132),
            ),
            const Positioned.fill(child: NewYearLights(alongBottom: true)),
          ],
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
                  'Пакеты'.tr(),
                  style: TextStyle(
                    color: DomlyPalette.foreground(Colors.white),
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    height: 31 / 20,
                  ),
                ),
                Text(
                  'Подберите формат подписки'.tr(),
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

class _PackagePickerCard extends StatelessWidget {
  const _PackagePickerCard({
    required this.packages,
    required this.selectedPackageId,
    required this.packageKeys,
    required this.priceBuilder,
    required this.captionBuilder,
    required this.quarterlyVisitsPerMonth,
    required this.quarterlyOptions,
    required this.onQuarterlyVisitsSelect,
    required this.onSelect,
    required this.onInfo,
  });

  final List<Map<String, dynamic>> packages;
  final String? selectedPackageId;
  final Map<String, GlobalKey> packageKeys;
  final int Function(Map<String, dynamic>) priceBuilder;
  final String Function(Map<String, dynamic>) captionBuilder;
  final int quarterlyVisitsPerMonth;
  final List<int> quarterlyOptions;
  final ValueChanged<int> onQuarterlyVisitsSelect;
  final Future<void> Function(Map<String, dynamic>) onSelect;
  final Future<void> Function(Map<String, dynamic>) onInfo;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Container(
      padding: const EdgeInsets.fromLTRB(19, 25, 19, 15),
      decoration: BoxDecoration(
        color: DomlyPalette.surface(Colors.white),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: DomlyPalette.border(const Color(0xFFDEECE3))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: EdgeInsets.only(left: 9),
            child: Text(
              'Выберите пакет'.tr(),
              style: TextStyle(
                color: DomlyPalette.foreground(Color(0xFF2B4338)),
                fontSize: 18,
                fontWeight: FontWeight.w700,
                height: 23 / 18,
              ),
            ),
          ),
          const SizedBox(height: 14),
          ...packages.asMap().entries.map(
            (entry) {
              final package = entry.value;
              final startsSpecialGroup = entry.key > 0 &&
                  PackageCatalogUtils.isSpecialPackage(package) &&
                  !PackageCatalogUtils.isSpecialPackage(packages[entry.key - 1]);
              final packageId = package['id']?.toString() ?? '';
              return Padding(
                key: packageId.isEmpty
                    ? null
                    : packageKeys.putIfAbsent(packageId, GlobalKey.new),
                padding: EdgeInsets.only(top: startsSpecialGroup ? 14 : 0, bottom: 10),
                child: _PackageOptionRow(
                  package: package,
                  selected: packageId == selectedPackageId,
                  showQuarterlyOptions: packageId == selectedPackageId &&
                      PackageCatalogUtils.isQuarterlyPackage(package),
                  quarterlyVisitsPerMonth: quarterlyVisitsPerMonth,
                  quarterlyOptions: quarterlyOptions,
                  price: priceBuilder(package),
                  caption: captionBuilder(package),
                  onQuarterlyVisitsSelect: onQuarterlyVisitsSelect,
                  onSelect: () => onSelect(package),
                  onInfo: () => onInfo(package),
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _PackageOptionRow extends StatelessWidget {
  const _PackageOptionRow({
    required this.package,
    required this.selected,
    required this.showQuarterlyOptions,
    required this.quarterlyVisitsPerMonth,
    required this.quarterlyOptions,
    required this.price,
    required this.caption,
    required this.onQuarterlyVisitsSelect,
    required this.onSelect,
    required this.onInfo,
  });

  final Map<String, dynamic> package;
  final bool selected;
  final bool showQuarterlyOptions;
  final int quarterlyVisitsPerMonth;
  final List<int> quarterlyOptions;
  final int price;
  final String caption;
  final ValueChanged<int> onQuarterlyVisitsSelect;
  final VoidCallback onSelect;
  final VoidCallback onInfo;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Material(
                color: DomlyPalette.surface(
                    selected ? const Color(0xFFF0F7F2) : Colors.white),
                borderRadius: BorderRadius.circular(20),
                child: InkWell(
                  borderRadius: BorderRadius.circular(20),
                  onTap: onSelect,
                  child: Container(
                    height: 84,
                    padding: const EdgeInsets.fromLTRB(14, 7, 13, 10),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: DomlyPalette.border(selected
                            ? const Color(0xFF439F73)
                            : const Color(0xFFDEECE3)),
                        width: selected ? 2 : 1,
                      ),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      package.trValue(['name', 'title'],
                                          fallback: 'Пакет'),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        color: DomlyPalette.foreground(
                                            Color(0xFF2B4338)),
                                        fontSize: 16,
                                        fontWeight: FontWeight.w600,
                                        height: 21 / 16,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 4),
                              Text(
                                price > 0
                                    ? "{p0} ₸"
                                        .tr(params: {'p0': (price).toString()})
                                    : "Стоимость после выбора площади".tr(),
                                style: TextStyle(
                                  color: DomlyPalette.foreground(
                                      Color(0xFF2B4338)),
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                  height: 18 / 14,
                                ),
                              ),
                              const Spacer(),
                              Text(
                                (caption).tr(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  color: DomlyPalette.foreground(
                                      Color(0xFF658170)),
                                  fontSize: 11,
                                  fontWeight: FontWeight.w500,
                                  height: 14 / 11,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            color: DomlyPalette.surface(selected
                                ? const Color(0xFF439F73)
                                : Colors.white),
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: DomlyPalette.border(selected
                                  ? const Color(0xFF439F73)
                                  : const Color(0xFFDEECE3)),
                            ),
                          ),
                          child: selected
                              ? Icon(
                                  Icons.check,
                                  size: 14,
                                  color: DomlyPalette.foreground(Colors.white),
                                )
                              : null,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            Material(
              color: DomlyPalette.surface(const Color(0xFFCF7548)),
              shape: const CircleBorder(),
              elevation: 10,
              shadowColor: const Color(0xFFCF7548).withValues(alpha: 0.75),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onInfo,
                child: SizedBox(
                  width: 23,
                  height: 23,
                  child: Center(
                    child: Text(
                      'i',
                      style: TextStyle(
                        color: DomlyPalette.foreground(Colors.white),
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
        if (packageGiftLabel(package, quarterlyVisitsPerMonth) case final gift?)
          Text(gift, style: TextStyle(color: Theme.of(context).colorScheme.primary, fontWeight: FontWeight.w700)),
        if (showQuarterlyOptions) ...[
          const SizedBox(height: 8),
          Padding(
            padding: const EdgeInsets.only(right: 33),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: quarterlyOptions.map((value) {
                final selectedVisits = value == quarterlyVisitsPerMonth;
                return ChoiceChip(
                  label: Text(
                      "{p0} уборки/мес".tr(params: {'p0': (value).toString()})),
                  selected: selectedVisits,
                  onSelected: (_) => onQuarterlyVisitsSelect(value),
                  selectedColor: const Color(0xFFF0F7F2),
                  backgroundColor: DomlyPalette.surface(Colors.white),
                  side: BorderSide(
                    color: DomlyPalette.border(selectedVisits
                        ? const Color(0xFF439F73)
                        : const Color(0xFFDEECE3)),
                    width: selectedVisits ? 2 : 1,
                  ),
                  labelStyle: TextStyle(
                    color: DomlyPalette.foreground(selectedVisits
                        ? const Color(0xFF2B4338)
                        : const Color(0xFF658170)),
                    fontSize: 12,
                    fontWeight:
                        selectedVisits ? FontWeight.w700 : FontWeight.w600,
                  ),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(999),
                  ),
                );
              }).toList(),
            ),
          ),
        ],
      ],
    );
  }
}

class _CreateCustomPackageButton extends StatelessWidget {
  const _CreateCustomPackageButton({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 18),
      child: Material(
        color: DomlyPalette.surface(const Color(0xFFC96A4A)),
        borderRadius: BorderRadius.circular(18),
        elevation: 4,
        shadowColor: Colors.black.withValues(alpha: 0.25),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(18),
          child: SizedBox(
            height: 40,
            child: Center(
              child: Text(
                'Создать свой пакет'.tr(),
                style: TextStyle(
                  color: DomlyPalette.foreground(Colors.white),
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  height: 18 / 14,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _PackageInfoCard extends StatelessWidget {
  const _PackageInfoCard({
    required this.height,
    required this.title,
    required this.subtitle,
    required this.titleBold,
    required this.onInfo,
  });

  final double height;
  final String title;
  final String subtitle;
  final bool titleBold;
  final VoidCallback onInfo;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Container(
            height: height,
            padding: const EdgeInsets.fromLTRB(26, 11, 26, 10),
            decoration: BoxDecoration(
              color: DomlyPalette.surface(Colors.white),
              borderRadius: BorderRadius.circular(24),
              border: Border.all(
                  color: DomlyPalette.border(const Color(0xFFDEECE3))),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  title.tr(),
                  maxLines: titleBold ? 2 : 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: DomlyPalette.foreground(const Color(0xFF2B4338)),
                    fontSize: titleBold ? 18 : 16,
                    fontWeight: titleBold ? FontWeight.w700 : FontWeight.w600,
                    height: titleBold ? 23 / 18 : 21 / 16,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  subtitle.tr(),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: DomlyPalette.foreground(Color(0xFF658170)),
                    fontSize: 13,
                    fontWeight: FontWeight.w500,
                    height: 17 / 13,
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(width: 10),
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Material(
            color: DomlyPalette.surface(const Color(0xFFCF7548)),
            shape: const CircleBorder(),
            elevation: 10,
            shadowColor: const Color(0xFFCF7548).withValues(alpha: 0.75),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: onInfo,
              child: SizedBox(
                width: 23,
                height: 23,
                child: Center(
                  child: Text(
                    'i',
                    style: TextStyle(
                      color: DomlyPalette.foreground(Colors.white),
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _ApartmentPickerCard extends StatelessWidget {
  const _ApartmentPickerCard({
    required this.apartments,
    required this.selectedKey,
    required this.onSelect,
  });

  final List<Map<String, dynamic>> apartments;
  final String? selectedKey;
  final void Function(Map<String, dynamic> apartment) onSelect;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    return Container(
      padding: const EdgeInsets.fromLTRB(28, 28, 28, 24),
      decoration: BoxDecoration(
        color: DomlyPalette.surface(Colors.white),
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: DomlyPalette.border(const Color(0xFFDEECE3))),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Квартира для заказа'.tr(),
            style: TextStyle(
              color: DomlyPalette.foreground(Color(0xFF2B4338)),
              fontSize: 18,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 12),
          ...apartments.map((apartment) {
            final key = apartment['_key']?.toString();
            final selected = key == selectedKey;
            final residential =
                (apartment['residentialComplex'] ?? '').toString().trim();
            final address = (apartment['address'] ?? '').toString().trim();
            final entrance = (apartment['entrance'] ?? '').toString().trim();
            final apt = (apartment['apartment'] ?? '').toString().trim();
            final area = (apartment['area'] as num?)?.toInt() ?? 0;
            final summary = [
              if (residential.isNotEmpty) residential,
              if (entrance.isNotEmpty) 'подъезд $entrance',
              if (apt.isNotEmpty) 'кв. $apt',
              if (area > 0) '$area м²',
            ].join(', ');
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Material(
                color: DomlyPalette.surface(
                    selected ? const Color(0xFFF0F7F2) : Colors.white),
                borderRadius: BorderRadius.circular(18),
                child: InkWell(
                  borderRadius: BorderRadius.circular(18),
                  onTap: () => onSelect(apartment),
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(
                        color: DomlyPalette.border(selected
                            ? const Color(0xFF439F73)
                            : const Color(0xFFDEECE3)),
                        width: selected ? 2 : 1,
                      ),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                summary.isNotEmpty ? summary : "Квартира".tr(),
                                style: TextStyle(
                                  color: DomlyPalette.foreground(
                                      Color(0xFF2B4338)),
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              if (address.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  address,
                                  style: TextStyle(
                                    color: DomlyPalette.foreground(
                                        Color(0xFF658170)),
                                    fontSize: 12,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        const SizedBox(width: 12),
                        Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            color: DomlyPalette.surface(selected
                                ? const Color(0xFF439F73)
                                : Colors.white),
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: DomlyPalette.border(selected
                                  ? const Color(0xFF439F73)
                                  : const Color(0xFFDEECE3)),
                            ),
                          ),
                          child: selected
                              ? Icon(
                                  Icons.check,
                                  size: 14,
                                  color: DomlyPalette.foreground(Colors.white),
                                )
                              : null,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _SelectedPackageFooter extends StatelessWidget {
  const _SelectedPackageFooter({
    required this.package,
    required this.price,
    required this.submitting,
    required this.onContinue,
  });

  final Map<String, dynamic> package;
  final int price;
  final bool submitting;
  final VoidCallback onContinue;

  @override
  Widget build(BuildContext context) {
    DomlyPalette.watch(context);

    final name = package.trValue(['name', 'title'], fallback: 'Пакет');
    return Container(
      height: 107,
      padding: const EdgeInsets.fromLTRB(31, 6, 31, 6),
      decoration: BoxDecoration(
        color: DomlyPalette.surface(Color(0xFFF6F7F9)),
        boxShadow: [
          BoxShadow(
            color: Color(0x33000000),
            blurRadius: 4,
            offset: Offset(0, -2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Выбран пакет'.tr(),
            style: TextStyle(
              color: DomlyPalette.foreground(Color(0xFF658170)),
              fontSize: 12,
              fontWeight: FontWeight.w700,
              height: 16 / 12,
            ),
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: DomlyPalette.foreground(Color(0xFF2B4338)),
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    height: 23 / 18,
                  ),
                ),
              ),
              Text(
                price > 0
                    ? "{p0} ₸".tr(params: {'p0': (price).toString()})
                    : '—',
                style: TextStyle(
                  color: DomlyPalette.foreground(Color(0xFF2B4338)),
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  height: 23 / 18,
                ),
              ),
            ],
          ),
          const Spacer(),
          Material(
            color: DomlyPalette.surface(const Color(0xFFC96A4A)),
            borderRadius: BorderRadius.circular(16),
            elevation: 4,
            shadowColor: Colors.black.withValues(alpha: 0.25),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: submitting ? null : onContinue,
              child: SizedBox(
                height: 34,
                child: Center(
                  child: submitting
                      ? SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: DomlyPalette.foreground(Colors.white),
                          ),
                        )
                      : Text(
                          'Продолжить'.tr(),
                          style: TextStyle(
                            color: DomlyPalette.foreground(Colors.white),
                            fontSize: 14,
                            fontWeight: FontWeight.w600,
                            height: 17 / 14,
                          ),
                        ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
