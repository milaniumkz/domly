import 'dart:async';
import 'dart:convert';

import 'package:domly/services/auth_service.dart';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/ios_notification_badge.dart';
import 'package:domly/services/session_store.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();

  test('clears the iOS badge at zero and ignores a slower stale count',
      () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    AuthService.restoredSessionUidListenable.value = 'customer';
    SharedPreferences.setMockInitialValues({});
    final store = SessionStore(surface: SessionSurface.customer);
    await store.saveBackendSession(const BackendSession(
      accessToken: 'fixture',
      refreshToken: 'fixture',
      userId: 'customer',
      role: 'customer',
    ));
    final earlier = Completer<http.Response>();
    final earlierStarted = Completer<void>();
    final counts = <int>[];
    const channel = MethodChannel('domly/ios_push');
    binding.defaultBinaryMessenger.setMockMethodCallHandler(channel,
        (call) async {
      expect(call.method, 'setBadgeCount');
      counts.add(call.arguments as int);
    });
    addTearDown(() {
      binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
      AuthService.restoredSessionUidListenable.value = null;
      debugDefaultTargetPlatformOverride = null;
    });
    http.Response countResponse(int count) => http.Response(
        jsonEncode({
          'ok': true,
          'data': {'count': count}
        }),
        200);
    final api = BackendApiService.forTesting(
      sessionStore: store,
      client: MockClient((request) async {
        expect(request.url.path, endsWith('/notifications/unread-count'));
        if (!earlierStarted.isCompleted) {
          earlierStarted.complete();
          return earlier.future;
        }
        return countResponse(0);
      }),
    );

    final olderRefresh = IosNotificationBadge.refresh(api: api);
    await earlierStarted.future;
    await IosNotificationBadge.refresh(api: api);
    earlier.complete(countResponse(4));
    await olderRefresh;
    expect(counts, [0]);
  });
}
