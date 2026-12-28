import 'dart:async';
import 'dart:convert';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:workmanager/workmanager.dart';

import '../app/app_env.dart';
import '../app/app_flavor.dart';
import '../firebase_options.dart';
import '../utils/app_logger.dart';
import 'session_store.dart';
import 'push_registration_store.dart';

const pushRegistrationTask = 'com.domly.push.registration';

@pragma('vm:entry-point')
void pushRegistrationDispatcher() {
  Workmanager().executeTask((task, input) async {
    if (task != pushRegistrationTask && task != '$pushRegistrationTask.retry') {
      return true;
    }
    final flavor =
        input?['flavor'] == 'pro' ? AppFlavor.pro : AppFlavor.customer;
    try {
      if (Firebase.apps.isEmpty) {
        await Firebase.initializeApp(
          options: DefaultFirebaseOptions.forFlavor(flavor),
        );
      }
      return await syncPushRegistration(flavor: flavor);
    } catch (_) {
      return false; // Android retries; iOS schedules the next permitted run.
    }
  });
}

/// No login refresh or session writes: safe to run beside the UI isolate.
Future<bool> syncPushRegistration({
  required AppFlavor flavor,
  http.Client? client,
  Future<String?> Function()? tokenSource,
  Future<String> Function()? installationSource,
}) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  final store = SessionStore(
    surface:
        flavor == AppFlavor.pro ? SessionSurface.pro : SessionSurface.customer,
  );
  if (!await flushSessionRevocations(store, client: client)) return false;
  final installationId =
      await (installationSource?.call() ?? currentPushInstallationId());
  if (!await flushPushRevocation(
    store,
    client: client,
    installationId: installationId,
  )) return false;
  await prefs.reload();
  String? read(String key) => prefs.getString(store.storageKey(key));
  final userId = read('domly_backend_user_id');
  final refresh = await store.refreshTokenForPush();
  final expectedRole = flavor == AppFlavor.pro ? 'cleaner' : 'customer';
  if (read('domly_backend_user_role') != expectedRole) return true;
  if (userId == null) return true;
  final grant = readPushGrant(prefs, store);
  final validGrant = grant != null &&
      grant['userId'] == userId &&
      grant['installationId'] == installationId;
  if (!validGrant && refresh == null) return true;
  String? token;
  if (tokenSource != null) {
    token = await tokenSource();
  } else {
    final messaging = FirebaseMessaging.instance;
    final settings = await messaging.getNotificationSettings();
    if (settings.authorizationStatus == AuthorizationStatus.denied ||
        settings.authorizationStatus == AuthorizationStatus.notDetermined) {
      return true;
    }
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      await const MethodChannel('domly/ios_push')
          .invokeMethod<void>('registerForRemoteNotifications')
          .timeout(const Duration(seconds: 5));
      for (var attempt = 0;
          attempt < 6 && await messaging.getAPNSToken() == null;
          attempt++) {
        await Future<void>.delayed(const Duration(milliseconds: 500));
      }
      if (await messaging.getAPNSToken() == null) {
        return false;
      }
    }
    token = await messaging.getToken().timeout(const Duration(seconds: 15));
  }
  if (token == null || token.isEmpty) return false;
  await prefs.reload();
  if (read('domly_backend_user_id') != userId ||
      await store.refreshTokenForPush() != refresh) {
    return false;
  }
  final transport = client ?? http.Client();
  try {
    final base = AppEnv.backendBaseUrl.replaceFirst(RegExp(r'/+$'), '');
    final response = await transport
        .post(
          Uri.parse('$base/push/device-token/refresh'),
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'userId': userId,
            if (validGrant) ...{
              'registrationId': grant['registrationId'],
              'registrationSecret': grant['registrationSecret'],
            } else
              'refreshToken': refresh,
            'token': token,
            'platform':
                defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
          }),
        )
        .timeout(const Duration(seconds: 20));
    // Never clear a login on background 401/409: it may belong to a session
    // that the foreground just rotated or replaced with another account.
    if ([401, 403, 409].contains(response.statusCode)) return true;
    if (response.statusCode >= 200 && response.statusCode < 300) {
      try {
        final decoded = jsonDecode(response.body);
        if (decoded is Map && decoded['data'] is Map) {
          await savePushGrant(
            Map<String, dynamic>.from(decoded['data']),
            store,
            userId,
            installationId: installationId,
          );
        }
      } catch (_) {}
    }
    return response.statusCode >= 200 && response.statusCode < 300;
  } finally {
    if (client == null) transport.close();
  }
}

class PushTokenSync with WidgetsBindingObserver {
  PushTokenSync._();
  static final instance = PushTokenSync._();
  AppFlavor? _flavor;
  Future<void>? _pending;
  Timer? _retry;
  int _failures = 0;
  bool _scheduled = false;
  Future<void>? _scheduling;

  void start(AppFlavor flavor) {
    if (kIsWeb || _flavor != null || Firebase.apps.isEmpty) return;
    _flavor = flavor;
    WidgetsBinding.instance.addObserver(this);
    FirebaseMessaging.instance.onTokenRefresh.listen(
      (_) => sync(),
      onError: (Object _) => unawaited(sync()),
    );
    Connectivity().onConnectivityChanged.listen(
          (_) => sync(),
          onError: (Object _) {},
        );
    unawaited(_schedule());
    unawaited(sync());
  }

  Future<void> _schedule() async {
    if (_scheduled) return;
    if (_scheduling != null) return _scheduling;
    final done = Completer<void>();
    _scheduling = done.future;
    try {
      await Workmanager().initialize(pushRegistrationDispatcher);
      await Workmanager().registerPeriodicTask(
        pushRegistrationTask,
        pushRegistrationTask,
        frequency: const Duration(hours: 6),
        existingWorkPolicy: ExistingPeriodicWorkPolicy.keep,
        constraints: Constraints(networkType: NetworkType.connected),
        inputData: {'flavor': _flavor!.name},
      );
      _scheduled = true;
    } catch (_) {
      AppLogger.w(
        'PUSH',
        'Background registration scheduling will retry on resume',
      );
    } finally {
      done.complete();
      _scheduling = null;
    }
  }

  Future<void> sync() =>
      _pending ??= _run().whenComplete(() => _pending = null);

  Future<void> _run() async {
    if (_flavor == null) return;
    _retry?.cancel();
    try {
      if (await syncPushRegistration(flavor: _flavor!)) {
        _failures = 0;
        return;
      }
    } catch (_) {}
    try {
      await _schedule();
      if (_scheduled) {
        await Workmanager().registerOneOffTask(
          '$pushRegistrationTask.retry',
          pushRegistrationTask,
          existingWorkPolicy: ExistingWorkPolicy.keep,
          constraints: Constraints(networkType: NetworkType.connected),
          backoffPolicy: BackoffPolicy.exponential,
          backoffPolicyDelay: const Duration(seconds: 30),
          inputData: {'flavor': _flavor!.name},
        );
      }
    } catch (_) {}
    _failures++;
    final seconds = 5 * (1 << _failures.clamp(0, 7));
    _retry = Timer(Duration(seconds: seconds), () => unawaited(sync()));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_schedule());
      unawaited(sync());
    }
  }
}
