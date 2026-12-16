import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../app/app_env.dart';
import '../utils/app_logger.dart';
import 'backend_api_service.dart';
import 'cleaner_order_history.dart';
import 'ios_notification_badge.dart';
import 'push_token_sync.dart';

class NotificationService {
  NotificationService({required this.userId, this.adminSurface = false});

  final String userId;
  final bool adminSurface;

  final FlutterLocalNotificationsPlugin _localNotifications =
      FlutterLocalNotificationsPlugin();

  static final StreamController<Map<String, dynamic>> _tapController =
      StreamController<Map<String, dynamic>>.broadcast();

  static final List<Map<String, dynamic>> _pendingTaps = [];

  static List<Map<String, dynamic>> takePendingTaps() {
    final taps = List<Map<String, dynamic>>.from(_pendingTaps);
    _pendingTaps.clear();
    return taps;
  }

  static bool isOrderOffer(Map<String, dynamic> data) => [
        'order_offer',
        'new_order_offer',
        'scheduled_order_offer'
      ].contains(data['targetType'] ?? data['type']);

  static Stream<Map<String, dynamic>> get notificationTaps =>
      _tapController.stream;

  static final _foregroundMessages =
      StreamController<Map<String, dynamic>>.broadcast();
  static final Set<String> _foregroundIds = {};
  static Stream<Map<String, dynamic>> get foregroundMessages =>
      _foregroundMessages.stream;
  static void forwardForegroundMessage(RemoteMessage message) {
    if (!['assistant_chat', 'assistant_guest', 'gift_certificate', 'gift_certificate_purchased']
        .contains(message.data['targetType'])) return;
    final id = message.messageId;
    if (id != null && !_foregroundIds.add(id)) return;
    if (_foregroundIds.length > 500)
      _foregroundIds.remove(_foregroundIds.first);
    _foregroundMessages.add({
      ...message.data,
      'title': message.notification?.title ?? 'Помощник DomLY',
      'body': message.notification?.body ?? 'Новое сообщение от помощника'
    });
  }

  static const int _androidFlagInsistent = 4;
  static const _promotionChannel = 'domly_promotion_v1';
  static const _promotionChannelName = 'DomLY Акции';
  static const _promotionSound = RawResourceAndroidNotificationSound('domly_promo_f_092');

  static const _orderAlarmSound = RawResourceAndroidNotificationSound(
    'domly_order_alarm',
  );
  static final _orderAlarmVibrationPattern = Int64List.fromList(const <int>[
    0,
    900,
    180,
    900,
    180,
    900,
    180,
    1200,
  ]);

  Future<void> _storeInboxMessage(RemoteMessage message) async {
    CleanerOrderHistory.instance.push(message.data, opened: false);
    BackendApiService.instance.dataRevision.value++;
    forwardForegroundMessage(message);
    // Inbox entries are created by the backend. Firebase remains only the
    // transport for push delivery.
  }

  Future<void> init() async {
    if (kIsWeb) {
      final settings = await FirebaseMessaging.instance.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        return;
      }
      final token = await FirebaseMessaging.instance.getToken(
        vapidKey: AppEnv.firebaseMessagingVapidKey.isEmpty
            ? null
            : AppEnv.firebaseMessagingVapidKey,
      );
      if (token != null) {
        await _saveBackendDeviceToken(platform: 'web', token: token);
      }
      FirebaseMessaging.instance.onTokenRefresh.listen((nextToken) async {
        await _saveBackendDeviceToken(platform: 'web', token: nextToken);
      });
      FirebaseMessaging.onMessage.listen(_storeInboxMessage);
      FirebaseMessaging.onMessageOpenedApp.listen((message) {
        _emitNotificationTap(message.data);
      });
      final initialMessage =
          await FirebaseMessaging.instance.getInitialMessage();
      if (initialMessage != null) {
        _emitNotificationTap(initialMessage.data);
      }
      return;
    }

    final settings = await FirebaseMessaging.instance.requestPermission();

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const initSettings = InitializationSettings(
        android: androidInit, iOS: DarwinInitializationSettings());
    await _localNotifications.initialize(
      initSettings,
      onDidReceiveNotificationResponse: (response) {
        final payload = response.payload;
        if (payload == null || payload.trim().isEmpty) {
          return;
        }
        try {
          final decoded = jsonDecode(payload);
          if (decoded is Map) {
            _emitNotificationTap(
              decoded.map((key, value) => MapEntry(key.toString(), value)),
            );
          }
        } catch (_) {}
      },
    );
    await _configureAndroidChannels();
    final launch = await _localNotifications.getNotificationAppLaunchDetails();
    final launchPayload = launch?.notificationResponse?.payload;
    if (launch?.didNotificationLaunchApp == true && launchPayload != null) {
      try {
        final decoded = jsonDecode(launchPayload);
        if (decoded is Map) {
          _emitNotificationTap(Map<String, dynamic>.from(decoded));
        }
      } catch (_) {}
    }

    final platform =
        defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android';
    FirebaseMessaging.instance.onTokenRefresh.listen((nextToken) async {
      if (adminSurface) {
        await _saveBackendDeviceToken(platform: platform, token: nextToken);
      } else {
        await PushTokenSync.instance.sync();
      }
    });

    if (settings.authorizationStatus != AuthorizationStatus.denied) {
      unawaited(_registerNativeDeviceToken(platform));
    }

    FirebaseMessaging.onMessage.listen((message) async {
      unawaited(IosNotificationBadge.refresh());
      final notification = message.notification;
      if (notification == null) {
        CleanerOrderHistory.instance.push(message.data, opened: false);
        return;
      }

      await _storeInboxMessage(message);

      final type = (message.data['type'] ?? '').toString();
      final isUrgentOrderOffer =
          NotificationService.isOrderOffer(message.data) &&
          type != 'scheduled_order_offer';
      final isScheduledOrderOffer = type == 'scheduled_order_offer';
      final isOrderOffer = isUrgentOrderOffer || isScheduledOrderOffer;
      final isPromotion = !isOrderOffer && message.data['soundProfile'] == 'promo_f_092';
      final channelId = isPromotion ? _promotionChannel : isUrgentOrderOffer
          ? 'domly_order_offer_alarm_v2'
          : isScheduledOrderOffer
              ? 'domly_schedule_offer_alarm_v2'
              : 'domly_main';
      final channelName = isPromotion ? _promotionChannelName : isUrgentOrderOffer
          ? 'Order Offers Alarm'
          : isScheduledOrderOffer
              ? 'Scheduled Offers Alarm'
              : 'DomLY Notifications';

      final androidDetails = AndroidNotificationDetails(
        channelId,
        channelName,
        importance: Importance.max,
        priority: isOrderOffer ? Priority.max : Priority.high,
        category: isOrderOffer ? AndroidNotificationCategory.alarm : null,
        fullScreenIntent: isOrderOffer,
        ongoing: isOrderOffer,
        autoCancel: !isOrderOffer,
        onlyAlertOnce: false,
        playSound: true,
        enableVibration: true,
        sound: isPromotion ? _promotionSound : isOrderOffer ? _orderAlarmSound : null,
        vibrationPattern: isOrderOffer ? _orderAlarmVibrationPattern : null,
        additionalFlags: isOrderOffer
            ? Int32List.fromList(const <int>[_androidFlagInsistent])
            : null,
        audioAttributesUsage: isOrderOffer
            ? AudioAttributesUsage.alarm
            : AudioAttributesUsage.notification,
      );
      final details = NotificationDetails(
        android: androidDetails,
        iOS: DarwinNotificationDetails(
          presentSound: true,
          presentBadge: false,
          sound: isPromotion ? 'domly_promo_f_092.wav' : null,
        ),
      );

      await _localNotifications.show(
        notification.hashCode,
        notification.title,
        notification.body,
        details,
        payload: jsonEncode(message.data),
      );
    });

    FirebaseMessaging.onMessageOpenedApp.listen((message) {
      _emitNotificationTap(message.data);
    });
    final initialMessage = await FirebaseMessaging.instance.getInitialMessage();
    if (initialMessage != null) {
      _emitNotificationTap(initialMessage.data);
    }
  }

  static void forwardNotificationTap(Map<String, dynamic> data) =>
      _emitNotificationTap(data);

  static void _emitNotificationTap(Map<String, dynamic> data) {
    if (data.isEmpty || _tapController.isClosed) {
      return;
    }
    CleanerOrderHistory.instance.push(data, opened: true);
    final tap = Map<String, dynamic>.from(data);
    if (!_tapController.hasListener) {
      _pendingTaps.add(tap);
      return;
    }
    _tapController.add(tap);
  }

  Future<void> _registerNativeDeviceToken(String platform) async {
    try {
      final messaging = FirebaseMessaging.instance;
      if (platform == 'ios') {
        // UIScene can initialize FlutterFire after its launch observer ran.
        const channel = MethodChannel('domly/ios_push');
        await channel.invokeMethod<void>('registerForRemoteNotifications');
        for (var attempt = 0; await messaging.getAPNSToken() == null; attempt++) {
          if (attempt == 20) {
            AppLogger.w('PUSH', 'iOS did not return an APNs token');
            return;
          }
          await Future<void>.delayed(const Duration(seconds: 1));
        }
      }
      final token = await messaging.getToken();
      if (token != null) {
        await _saveBackendDeviceToken(platform: platform, token: token);
      }
    } on PlatformException catch (error) {
      AppLogger.w('PUSH', 'Device registration failed: ${error.code}');
    } catch (_) {
      AppLogger.w('PUSH', 'Device registration failed');
    }
  }

  Future<void> _saveBackendDeviceToken({
    required String platform,
    required String token,
  }) async {
    try {
      await BackendApiService.instance.saveDeviceToken(
        platform: platform,
        token: token,
        role: adminSurface ? 'admin' : 'user',
      );
    } catch (_) {
      // Push token registration must not block app startup.
    }
  }

  Future<void> _configureAndroidChannels() async {
    if (defaultTargetPlatform != TargetPlatform.android) {
      return;
    }
    final androidPlatform =
        _localNotifications.resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>();
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        'domly_main',
        'DomLY Notifications',
        importance: Importance.high,
      ),
    );
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        _promotionChannel,
        _promotionChannelName,
        importance: Importance.high,
        sound: _promotionSound,
      ),
    );
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        'domly_order_offer',
        'Order Offers',
        description: 'Срочные предложения новых заказов',
        importance: Importance.max,
        playSound: true,
      ),
    );
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        'domly_schedule_offer',
        'Scheduled Offers',
        description: 'Подтверждение заказов на завтра и будущие даты',
        importance: Importance.high,
        playSound: true,
      ),
    );
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        'domly_order_offer_alarm_v2',
        'Order Offers Alarm',
        description: 'Навязчивый звук новых заказов для уборщицы',
        importance: Importance.max,
        playSound: true,
        sound: _orderAlarmSound,
        audioAttributesUsage: AudioAttributesUsage.alarm,
        enableVibration: true,
      ),
    );
    await androidPlatform?.createNotificationChannel(
      const AndroidNotificationChannel(
        'domly_schedule_offer_alarm_v2',
        'Scheduled Offers Alarm',
        description: 'Навязчивый звук предложений заказов по расписанию',
        importance: Importance.max,
        playSound: true,
        sound: _orderAlarmSound,
        audioAttributesUsage: AudioAttributesUsage.alarm,
        enableVibration: true,
      ),
    );
  }
}
