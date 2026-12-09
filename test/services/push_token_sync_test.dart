import 'dart:convert';
import 'package:domly/app/app_flavor.dart';
import 'package:domly/services/push_token_sync.dart';
import 'package:domly/services/push_registration_store.dart';
import 'package:domly/services/session_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({
        'domly_backend_user_id_customer': 'customer-test',
        'domly_backend_user_role_customer': 'customer',
        'domly_backend_refresh_token_customer': 'customer-refresh',
        'domly_backend_user_id_pro': 'cleaner-test',
        'domly_backend_user_role_pro': 'cleaner',
        'domly_backend_refresh_token_pro': 'cleaner-refresh',
      }));

  test('background sync uses the app surface and does not rotate credentials',
      () async {
    final client = MockClient((request) async {
      expect(request.url.path, endsWith('/push/device-token/refresh'));
      final body = jsonDecode(request.body);
      expect(body['userId'], 'cleaner-test');
      expect(body['refreshToken'], 'cleaner-refresh');
      expect(body['token'], 'test-fcm-token');
      return http.Response('{}', 200);
    });
    expect(
        await syncPushRegistration(
            flavor: AppFlavor.pro,
            background: true,
            client: client,
            tokenSource: () async => 'test-fcm-token'),
        isTrue);
    final prefs = await SharedPreferences.getInstance();
    expect(
        prefs.getString('domly_backend_refresh_token_pro'), 'cleaner-refresh');
    expect(prefs.getString('domly_backend_refresh_token_customer'),
        'customer-refresh');
  });

  test('revoked session cannot log the foreground user out', () async {
    for (final status in [401, 403, 409]) {
      expect(
          await syncPushRegistration(
              flavor: AppFlavor.customer,
              client: MockClient((_) async => http.Response('{}', status)),
              tokenSource: () async => 'test-fcm-token'),
          isTrue);
      expect(
          (await SharedPreferences.getInstance())
              .getString('domly_backend_refresh_token_customer'),
          'customer-refresh');
    }
  });

  test('network/server errors request retry', () async {
    expect(
        await syncPushRegistration(
            flavor: AppFlavor.customer,
            client: MockClient((_) async => http.Response('{}', 503)),
            tokenSource: () async => 'test-fcm-token'),
        isFalse);
  });

  test('logout while reading the FCM token prevents upload', () async {
    expect(
        await syncPushRegistration(
            flavor: AppFlavor.customer,
            client:
                MockClient((_) async => throw StateError('must not upload')),
            tokenSource: () async {
              await (await SharedPreferences.getInstance())
                  .remove('domly_backend_user_id_customer');
              return 'test-fcm-token';
            }),
        isFalse);
  });

  test('push-only permission works without a login refresh token', () async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('domly_backend_refresh_token_customer');
    await prefs.setString(
        '${pushGrantKey}_customer',
        jsonEncode({
          'userId': 'customer-test',
          'registrationId': 'device-test',
          'registrationSecret': 'push-only-test-secret',
        }));
    expect(
        await syncPushRegistration(
            flavor: AppFlavor.customer,
            tokenSource: () async => 'current-fcm-token',
            client: MockClient((request) async {
              final body = jsonDecode(request.body);
              expect(body['registrationId'], 'device-test');
              expect(body['registrationSecret'], 'push-only-test-secret');
              expect(body.containsKey('refreshToken'), isFalse);
              return http.Response('{}', 200);
            })),
        isTrue);
  });

  test('offline logout revocation survives session clearing and retries',
      () async {
    final store = SessionStore(surface: SessionSurface.customer);
    await savePushGrant({
      'registrationId': 'device-test',
      'registrationSecret': 'push-only-test-secret'
    }, store, 'customer-test');
    await queuePushRevocation(store);
    await store.clearBackendSession();
    expect(
        await flushPushRevocation(store,
            client: MockClient((_) async => http.Response('{}', 503))),
        isFalse);
    expect(
        await syncPushRegistration(
            flavor: AppFlavor.customer,
            tokenSource: () async => throw StateError('logged out'),
            client: MockClient((request) async {
              expect(request.url.path, endsWith('/push/device-token/revoke'));
              return http.Response('{}', 200);
            })),
        isTrue);
    expect(
        (await SharedPreferences.getInstance())
            .getString(store.storageKey(pushRevocationKey)),
        isNull);
  });
}
