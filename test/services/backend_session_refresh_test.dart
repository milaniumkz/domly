import 'dart:convert';
import 'dart:async';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:domly/services/push_registration_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));
  test(
    'concurrent unauthorized requests share refresh failure without unhandled errors',
    () async {
      final store = SessionStore(surface: SessionSurface.customer);
      await store.saveBackendSession(
        const BackendSession(
          accessToken: 'expired',
          refreshToken: 'invalid',
          userId: 'user',
          role: 'customer',
        ),
      );
      var refreshes = 0;
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            refreshes++;
            await Future<void>.delayed(const Duration(milliseconds: 20));
          }
          return http.Response(
            jsonEncode({
              'error': {'code': 'unauthenticated', 'message': 'Login required'},
            }),
            401,
          );
        }),
      );
      await Future.wait(
        List.generate(
          3,
          (_) => expectLater(
            api.getMap('/orders'),
            throwsA(isA<BackendApiException>()),
          ),
        ),
      );
      expect(refreshes, 1);
      expect(await store.backendSession(), isNull);
    },
  );
  test('temporary refresh outage preserves the session for retry', () async {
    final store = SessionStore(surface: SessionSurface.customer);
    await store.saveBackendSession(
      const BackendSession(
        accessToken: 'expired',
        refreshToken: 'valid',
        userId: 'user',
        role: 'customer',
      ),
    );
    final api = BackendApiService.forTesting(
      sessionStore: store,
      client: MockClient(
        (request) async => http.Response(
          '{}',
          request.url.path.endsWith('/auth/refresh') ? 503 : 401,
        ),
      ),
    );
    await expectLater(
      api.getMap('/orders'),
      throwsA(isA<BackendApiException>()),
    );
    expect(await store.refreshToken(), 'valid');
  });
  test(
    'successful mutations refresh live data immediately; errors do not',
    () async {
      final api = BackendApiService.forTesting(
        sessionStore: SessionStore(surface: SessionSurface.customer),
        client: MockClient(
          (request) async => http.Response(
            jsonEncode(
              request.url.path.endsWith('/failed')
                  ? {
                      'error': {'code': 'conflict', 'message': 'Conflict'},
                    }
                  : {
                      'data': {'ok': true},
                    },
            ),
            request.url.path.endsWith('/failed') ? 409 : 200,
          ),
        ),
      );
      await api.getMap('/orders');
      expect(api.dataRevision.value, 0);
      await api.postMap('/orders/one/status', body: {'status': 'in_progress'});
      expect(api.dataRevision.value, 1);
      await expectLater(
        api.postMap('/failed', body: {}),
        throwsA(isA<BackendApiException>()),
      );
      expect(api.dataRevision.value, 1);
    },
  );
  test('expired Pro token refreshes before parallel reads and upload',
      () async {
    final store = SessionStore(surface: SessionSurface.pro);
    final expired = 'e30.${base64Url.encode(utf8.encode(jsonEncode({
              'exp': 1
            }))).replaceAll('=', '')}.signature';
    await store.saveBackendSession(
      BackendSession(
        accessToken: expired,
        refreshToken: 'valid',
        userId: 'cleaner',
        role: 'cleaner',
      ),
    );
    var refreshes = 0;
    final usedTokens = <String?>[];
    final api = BackendApiService.forTesting(
      sessionStore: store,
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/refresh')) {
          refreshes++;
          await Future<void>.delayed(const Duration(milliseconds: 20));
          return http.Response(
            jsonEncode({
              'data': {
                'accessToken': 'fresh',
                'refreshToken': 'rotated',
                'user': {
                  'id': 'cleaner',
                  'role': 'cleaner',
                  'phone': '+77000000000',
                },
              },
            }),
            200,
          );
        }
        usedTokens.add(request.headers['Authorization']);
        return http.Response(
          jsonEncode({
            'data': {'ok': true, 'public_url': 'https://example.com/image.jpg'},
          }),
          200,
        );
      }),
    );
    await Future.wait([
      api.getMap('/cleaner/orders'),
      api.getMap('/cleaner/profile'),
      api.uploadFile(
        path: '/files',
        bytes: [1, 2, 3],
        filename: 'image.jpg',
        contentType: 'image/jpeg',
      ),
    ]);
    expect(refreshes, 1);
    expect(usedTokens, everyElement('Bearer fresh'));
    expect(await store.refreshToken(), 'rotated');
  });
  String jwt(Map<String, dynamic> payload) =>
      'e30.${base64Url.encode(utf8.encode(jsonEncode(payload))).replaceAll('=', '')}.fixture';
  BackendSession nativeSession(String refresh) => BackendSession(
        accessToken: jwt({'exp': 1}),
        refreshToken: refresh,
        userId: 'user',
        role: 'customer',
      );
  Map<String, dynamic> reply(String refresh) => {
        'data': {
          'accessToken': jwt({
            'exp': DateTime.now().millisecondsSinceEpoch ~/ 1000 + 900,
          }),
          'refreshToken': refresh,
          'user': {'id': 'user', 'role': 'customer'},
        },
      };
  SessionStore secureStore() => SessionStore(
        surface: SessionSurface.customer,
        secureStorage: const FlutterSecureStorage(),
      );
  void resetSecure() => FlutterSecureStorage.setMockInitialValues({});

  test(
    'lost committed response and app restart use same persisted rotation proof',
    () async {
      resetSecure();
      final initial = secureStore();
      final oldRefresh = jwt({
        'exp': DateTime.now().millisecondsSinceEpoch ~/ 1000 + 600,
      });
      final newRefresh = jwt({'sessionFamilyId': 'family'});
      await initial.saveBackendSession(nativeSession(oldRefresh));
      String? rotation;
      final first = BackendApiService.forTesting(
        sessionStore: initial,
        client: MockClient((request) async {
          expect(request.url.path, endsWith('/auth/refresh'));
          final body = jsonDecode(request.body) as Map;
          expect(body['persistentSession'], true);
          expect(body['refreshToken'], oldRefresh);
          rotation = body['rotationRequestId'] as String;
          throw http.ClientException('response lost after server commit');
        }),
      );
      await expectLater(
        first.getMap('/orders'),
        throwsA(isA<http.ClientException>()),
      );
      expect(rotation, hasLength(43));
      expect((await initial.backendSession())?.rotationRequestId, rotation);
      // Even a fresh service/store instance recovers the same request ID.
      final reopened = secureStore();
      final api = BackendApiService.forTesting(
        sessionStore: reopened,
        client: MockClient((request) async {
          if (request.url.path.endsWith('/auth/refresh')) {
            final body = jsonDecode(request.body) as Map;
            expect(body['rotationRequestId'], rotation);
            return http.Response(jsonEncode(reply(newRefresh)), 200);
          }
          expect(request.headers['Authorization'], startsWith('Bearer e30.'));
          return http.Response('{"data":{"ok":true}}', 200);
        }),
      );
      expect((await api.getMap('/orders'))['ok'], true);
      expect(await reopened.refreshToken(), newRefresh);
      expect((await reopened.backendSession())?.rotationRequestId, isNull);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('domly_backend_refresh_token_customer'), isNull);
      expect(prefs.getString('domly_backend_session_v2_customer'), isNull);
    },
  );

  test(
    'gateway authorization page cannot discard durable mobile session',
    () async {
      resetSecure();
      final store = secureStore();
      await store.saveBackendSession(
        nativeSession(jwt({'sessionFamilyId': 'family'})),
      );
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient(
          (_) async => http.Response('<html>gateway</html>', 401),
        ),
      );
      await expectLater(
        api.getMap('/orders'),
        throwsA(isA<BackendApiException>()),
      );
      expect(await store.backendSession(), isNotNull);
    },
  );

  test(
    'logout wins over late refresh and queues only a revoke proof for reconnect',
    () async {
      resetSecure();
      final store = secureStore();
      final old = jwt({'sessionFamilyId': 'family'});
      await store.saveBackendSession(nativeSession(old));
      final inFlight = Completer<void>(), response = Completer<http.Response>();
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) {
          expect(request.url.path, endsWith('/auth/refresh'));
          inFlight.complete();
          return response.future;
        }),
      );
      final read = api.getMap('/orders');
      final check = expectLater(read, throwsA(isA<BackendApiException>()));
      await inFlight.future;
      await store.logoutLocally();
      response.complete(
        http.Response(
          jsonEncode(reply(jwt({'sessionFamilyId': 'family2'}))),
          200,
        ),
      );
      await check;
      expect(await store.backendSession(), isNull);
      final pending = await store.pendingSessionRevocations();
      expect(pending, hasLength(1));
      expect(pending.single, isNot(contains(old)));
      expect(
        (jsonDecode(pending.single) as Map)['sessionRevocationToken'],
        hasLength(64),
      );
      expect(
        await flushSessionRevocations(
          store,
          client: MockClient((_) async => http.Response('{}', 503)),
        ),
        false,
      );
      expect(await store.pendingSessionRevocations(), pending);
      expect(
        await flushSessionRevocations(
          store,
          client: MockClient((request) async {
            expect(request.url.path, endsWith('/auth/session/revoke'));
            expect(request.body, pending.single);
            return http.Response('{"data":{"loggedOut":true}}', 200);
          }),
        ),
        true,
      );
      expect(await store.pendingSessionRevocations(), isEmpty);
      expect(await store.backendSession(), isNull);
    },
  );

  test(
    'reinstall or clear app data cannot restore old keychain entry',
    () async {
      resetSecure();
      final store = secureStore();
      await store.saveBackendSession(
        nativeSession(jwt({'sessionFamilyId': 'family'})),
      );
      expect(await store.backendSession(), isNotNull);
      expect(
        await const FlutterSecureStorage().read(
          key: 'domly_backend_session_v2_customer',
        ),
        isNotNull,
      );
      SharedPreferences.setMockInitialValues({});
      expect(await secureStore().backendSession(), isNull);
      expect(
        await const FlutterSecureStorage().read(
          key: 'domly_backend_session_v2_customer',
        ),
        isNull,
      );
    },
  );
  test(
      'stable family proof survives rotation and is the only queued offline credential',
      () async {
    resetSecure();
    final store = secureStore();
    final stable = List.filled(64, 'a').join();
    final session = BackendSession(
        accessToken: 'access',
        refreshToken: 'rotated-secret',
        userId: 'user',
        role: 'customer',
        sessionFamilyId: 'family',
        sessionRevocationToken: stable);
    await store.saveBackendSession(session);
    final prepared = await store.prepareRefresh();
    expect(prepared?.sessionRevocationToken, stable);
    await store.logoutLocally();
    final pending = await store.pendingSessionRevocations();
    expect(pending, hasLength(1));
    expect(jsonDecode(pending.single), {
      'userId': 'user',
      'sessionFamilyId': 'family',
      'sessionRevocationToken': stable
    });
    expect(pending.single, isNot(contains('rotated-secret')));
  });
  test(
      'interrupted secure migration cleans residual legacy plaintext on next open',
      () async {
    resetSecure();
    final secure = secureStore();
    final old = nativeSession('legacy-refresh');
    await secure.saveBackendSession(old);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
        'domly_backend_refresh_token_customer', 'stale-plaintext');
    await prefs.setString(
        'domly_backend_access_token_customer', 'stale-access');
    final reopened = secureStore();
    expect((await reopened.backendSession())?.refreshToken, old.refreshToken);
    expect(prefs.getString('domly_backend_refresh_token_customer'), isNull);
    expect(prefs.getString('domly_backend_access_token_customer'), isNull);
  });
  test(
      'hard kill loses pending rotation write but durable seed regenerates exact request',
      () async {
    resetSecure();
    final storage = const FlutterSecureStorage();
    final old = jwt({'sessionFamilyId': 'family'});
    final store = secureStore();
    await store.saveBackendSession(nativeSession(old));
    const storageKey = 'domly_backend_session_v2_customer';
    final previousDurableRecord = (await storage.read(key: storageKey))!;
    final seed =
        (jsonDecode(previousDurableRecord) as Map)['rotationSeed'] as String;
    expect(seed, hasLength(43));
    expect((jsonDecode(previousDurableRecord) as Map)['rotationRequestId'],
        isNull);
    String? requestId;
    final first = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          final body = jsonDecode(request.body) as Map;
          requestId = body['rotationRequestId'] as String;
          expect(body.containsKey('rotationSeed'), false);
          throw http.ClientException('committed response lost');
        }));
    await expectLater(
        first.getMap('/orders'), throwsA(isA<http.ClientException>()));
    expect(requestId, hasLength(43));
    // Simulate abrupt process death before Android apply() flushed the
    // pending-ID write: only the previously durable token+seed survived.
    await storage.write(key: storageKey, value: previousDurableRecord);
    final reopened = secureStore();
    expect((await reopened.backendSession())?.rotationRequestId, isNull);
    final prepared = await reopened.prepareRefresh();
    expect(prepared?.rotationRequestId, requestId);
    expect(prepared?.rotationSeed, seed);
    final successor = BackendSession(
        accessToken: 'next-access',
        refreshToken: 'next-token',
        userId: 'user',
        role: 'customer');
    expect(await reopened.replaceAfterRefresh(prepared!, successor), true);
    expect((await reopened.backendSession())?.rotationSeed, seed);
    expect(
        (await reopened.prepareRefresh())?.rotationRequestId, isNot(requestId));

    // Exact same old bearer, independent fresh installation => different proof.
    SharedPreferences.setMockInitialValues({});
    resetSecure();
    final other = secureStore();
    await other.saveBackendSession(nativeSession(old));
    final otherPrepared = await other.prepareRefresh();
    expect(otherPrepared?.rotationSeed, isNot(seed));
    expect(otherPrepared?.rotationRequestId, isNot(requestId));
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys().any((key) => key.toLowerCase().contains('seed')),
        false);
  });

  test(
      'failed durable barrier cannot send refresh; next retry flushes before request',
      () async {
    resetSecure();
    var failFlush = false, flushes = 0, network = 0;
    final store = SessionStore(
        surface: SessionSurface.customer,
        secureStorage: const FlutterSecureStorage(),
        durabilityBarrier: () async {
          flushes++;
          if (failFlush) throw StateError('simulated disk write failure');
        });
    await store
        .saveBackendSession(nativeSession(jwt({'sessionFamilyId': 'family'})));
    failFlush = true;
    final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          network++;
          expect(flushes, greaterThan(2));
          if (request.url.path.endsWith('/auth/refresh')) {
            return http.Response(
                jsonEncode(reply(jwt({'sessionFamilyId': 'family'}))), 200);
          }
          return http.Response('{"data":{"ok":true}}', 200);
        }));
    await expectLater(api.getMap('/orders'), throwsStateError);
    expect(network, 0);
    expect(await store.backendSession(), isNotNull);
    failFlush = false;
    expect((await api.getMap('/orders'))['ok'], true);
    expect(network, 2);
  });
}
