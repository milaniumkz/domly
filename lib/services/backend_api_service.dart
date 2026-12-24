import '../localization/translation_controller.dart';
import 'client_telemetry.dart';
import 'purchase_measurement.dart';
import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import '../app/app_env.dart';
import 'session_store.dart';
import 'push_registration_store.dart';

class BackendApiException implements Exception {
  const BackendApiException({
    required this.code,
    required this.message,
    required this.statusCode,
  });

  final String code;
  final String message;
  final int statusCode;

  @override
  String toString() => message.tr();
}

class BackendApiService {
  static final ValueNotifier<bool> passwordChangeRequired = ValueNotifier<bool>(
    false,
  );
  final ValueNotifier<int> dataRevision = ValueNotifier<int>(0);
  BackendApiService._()
      : _client = http.Client(),
        _sessionStore = SessionStore();
  @visibleForTesting
  BackendApiService.forTesting({
    required http.Client client,
    required SessionStore sessionStore,
  })  : _client = client,
        _sessionStore = sessionStore;

  static final BackendApiService instance = BackendApiService._();

  final http.Client _client;
  final SessionStore _sessionStore;
  Future<void>? _refreshInFlight;

  Uri _uri(String path, [Map<String, String?>? query]) {
    final base = AppEnv.backendBaseUrl.replaceFirst(RegExp(r'/+$'), '');
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final uri = Uri.parse('$base$normalizedPath');
    final cleanQuery = <String, String>{};
    query?.forEach((key, value) {
      if (value != null && value.isNotEmpty) {
        cleanQuery[key] = value;
      }
    });
    return cleanQuery.isEmpty ? uri : uri.replace(queryParameters: cleanQuery);
  }

  Future<Uint8List> getBytes(String path) async {
    final generation = _sessionStore.generation;
    final token = await _accessToken();
    _assertSessionGeneration(generation);
    var response = await _send('GET', path, token: token);
    if (response.statusCode == 401) {
      _assertSessionGeneration(generation);
      final latest = await _sessionStore.accessToken();
      if (latest == token) await _refreshSession();
      _assertSessionGeneration(generation);
      response = await _send(
        'GET',
        path,
        token: await _sessionStore.accessToken(),
      );
    }
    _assertSessionGeneration(generation);
    if (response.statusCode != 200) _decodeResponse(response);
    return response.bodyBytes;
  }

  Future<Map<String, dynamic>> getMap(
    String path, {
    Map<String, String?>? query,
    bool authenticated = true,
  }) async {
    final data = await _request(
      'GET',
      path,
      query: query,
      authenticated: authenticated,
    );
    return Map<String, dynamic>.from(data as Map);
  }

  Future<List<Map<String, dynamic>>> getList(
    String path, {
    Map<String, String?>? query,
    bool authenticated = true,
  }) async {
    final data = await _request(
      'GET',
      path,
      query: query,
      authenticated: authenticated,
    );
    return (data as List? ?? const [])
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();
  }

  Future<Map<String, dynamic>> postMap(
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    final data = await _request(
      'POST',
      path,
      body: body,
      authenticated: authenticated,
    );
    return Map<String, dynamic>.from(data as Map);
  }

  Future<List<Map<String, dynamic>>> postList(
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    final data = await _request(
      'POST',
      path,
      body: body,
      authenticated: authenticated,
    );
    return (data as List)
        .map((item) => Map<String, dynamic>.from(item as Map))
        .toList();
  }

  Future<Map<String, dynamic>> patchMap(
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    final data = await _request(
      'PATCH',
      path,
      body: body,
      authenticated: authenticated,
    );
    return Map<String, dynamic>.from(data as Map);
  }

  Future<void> delete(
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
  }) async {
    await _request('DELETE', path, body: body, authenticated: authenticated);
  }

  Future<Map<String, dynamic>> uploadFile({
    required String path,
    required List<int> bytes,
    required String filename,
    required String contentType,
    Map<String, String> fields = const <String, String>{},
  }) async {
    final generation = _sessionStore.generation;
    String? usedToken;
    Future<http.Response> send() async {
      final token = usedToken = await _accessToken();
      _assertSessionGeneration(generation);
      final request = http.MultipartRequest('POST', _uri(path));
      request.headers['Accept'] = 'application/json';
      request.headers.addAll(ClientTelemetry.headers);
      if (token != null && token.isNotEmpty) {
        request.headers['Authorization'] = 'Bearer $token';
      }
      request.fields.addAll(fields);
      request.files.add(
        http.MultipartFile.fromBytes(
          'file',
          bytes,
          filename: filename,
          contentType: _mediaType(contentType),
        ),
      );
      return http.Response.fromStream(await _client.send(request));
    }

    var response = await send();
    if (response.statusCode == 401) {
      final latest = await _sessionStore.accessToken();
      _assertSessionGeneration(generation);
      if (latest == usedToken) await _refreshSession();
      _assertSessionGeneration(generation);
      response = await send();
    }
    _assertSessionGeneration(generation);
    final data = _decodeResponse(response);
    return Map<String, dynamic>.from(data as Map);
  }

  MediaType _mediaType(String contentType) {
    final parts = contentType.split('/');
    if (parts.length != 2) return MediaType('application', 'octet-stream');
    return MediaType(parts[0], parts[1]);
  }

  Future<String?> _accessToken() async {
    final session = await _sessionStore.backendSession();
    final token = session?.accessToken;
    if (token == null || token.isEmpty) return token;
    // Upgrade a valid legacy native installation immediately, rather than
    // waiting until its old 30-day refresh deadline.
    if (_sessionStore.persistentMobileSession &&
        session != null &&
        (session.rotationRequestId != null ||
            !_persistentRefresh(session.refreshToken))) {
      await _refreshSession();
      return _sessionStore.accessToken();
    }
    final parts = token.split('.');
    if (parts.length == 3) {
      int? expiry;
      try {
        final payload = jsonDecode(
          utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
        );
        if (payload is Map && payload['exp'] is num) {
          expiry = (payload['exp'] as num).toInt();
        }
      } catch (_) {}
      if (expiry != null &&
          expiry <= DateTime.now().millisecondsSinceEpoch ~/ 1000 + 30) {
        await _refreshSession();
        return _sessionStore.accessToken();
      }
    }
    return token;
  }

  bool _persistentRefresh(String token) {
    try {
      final parts = token.split('.');
      final payload = jsonDecode(
        utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
      );
      return payload is Map &&
          payload['sessionFamilyId'] is String &&
          !payload.containsKey('exp');
    } catch (_) {
      return false;
    }
  }

  void _assertSessionGeneration(int expected) {
    if (_sessionStore.generation != expected)
      throw const BackendApiException(
          code: 'session_changed',
          message: 'Не удалось выполнить запрос.',
          statusCode: 409);
  }

  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, String?>? query,
    Map<String, dynamic>? body,
    bool authenticated = true,
    bool retryOnUnauthorized = true,
  }) async {
    final generation = _sessionStore.generation;
    final token = authenticated ? await _accessToken() : null;
    if (authenticated) _assertSessionGeneration(generation);
    final response = await _send(
      method,
      path,
      query: query,
      body: body,
      token: token,
    );

    if (response.statusCode == 401 && authenticated && retryOnUnauthorized) {
      _assertSessionGeneration(generation);
      final latest = await _sessionStore.accessToken();
      if (latest == null || latest.isEmpty || latest == token) {
        await _refreshSession();
      }
      _assertSessionGeneration(generation);
      return _request(
        method,
        path,
        query: query,
        body: body,
        authenticated: authenticated,
        retryOnUnauthorized: false,
      );
    }

    if (authenticated) _assertSessionGeneration(generation);
    final decoded = _decodeResponse(response);
    if (method != 'GET') dataRevision.value++;
    if (method == 'POST' &&
        decoded is Map &&
        token != null &&
        PurchaseMeasurement.mobile &&
        !path.contains('cancel') &&
        (decoded.containsKey('paymentId') || decoded['payment'] is Map)) {
      unawaited(_attachMeasurement(token, decoded));
    }
    return decoded;
  }

  Future<void> recordLaunch({bool signedIn = false, bool? optIn}) async {
    if (!PurchaseMeasurement.mobile) return;
    try {
      final token = signedIn ? await _sessionStore.accessToken() : null;
      if (signedIn && token == null) return;
      if (token != null && optIn != null) {
        final key = await PurchaseMeasurement.key(token);
        if (key == null) return;
        if (defaultTargetPlatform == TargetPlatform.android ||
            !await PurchaseMeasurement.declined(key)) {
          final revoke = !optIn && await PurchaseMeasurement.allowed(key);
          await PurchaseMeasurement.change(key, optIn);
          if (revoke) {
            await _send(
              'POST',
              '/measurement/disable',
              token: token,
            ).timeout(const Duration(seconds: 5));
          }
        }
      }
      final body = token == null
          ? await PurchaseMeasurement.install()
          : await PurchaseMeasurement.installationData(token);
      await _send(
        'POST',
        signedIn ? '/measurement/link' : '/measurement/open',
        token: token,
        body: body,
      ).timeout(const Duration(seconds: 6));
    } catch (_) {
      // Login and startup never depend on attribution.
    }
  }

  Future<void> _attachMeasurement(String token, Map data) async {
    try {
      final body = await PurchaseMeasurement.contextFor(token, data);
      if (body != null) {
        await _send(
          'POST',
          '/measurement/payment',
          token: token,
          body: body,
        ).timeout(const Duration(seconds: 5));
      }
    } catch (_) {
      // Analytics must never interrupt checkout or refresh the login session.
    }
  }

  Future<http.Response> _send(
    String method,
    String path, {
    Map<String, String?>? query,
    Map<String, dynamic>? body,
    String? token,
  }) {
    final headers = <String, String>{
      ...ClientTelemetry.headers,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
    final encodedBody = body == null ? null : jsonEncode(body);
    final uri = _uri(path, query);
    switch (method) {
      case 'GET':
        return _client.get(uri, headers: headers).timeout(
              const Duration(seconds: 20),
              onTimeout: () => throw const BackendApiException(
                code: 'request_timeout',
                message: 'Сервис временно недоступен. Попробуйте позже.',
                statusCode: 503,
              ),
            );
      case 'POST':
        return _client.post(uri, headers: headers, body: encodedBody);
      case 'PATCH':
        return _client.patch(uri, headers: headers, body: encodedBody);
      case 'DELETE':
        return _client.delete(uri, headers: headers, body: encodedBody);
      default:
        throw ArgumentError.value(method, 'method');
    }
  }

  dynamic _decodeResponse(http.Response response) {
    final rawBody = utf8.decode(response.bodyBytes);
    dynamic decoded;
    if (rawBody.trim().isNotEmpty) {
      try {
        decoded = jsonDecode(rawBody);
      } catch (_) {
        decoded = null;
      }
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final raw = decoded is Map ? decoded : const <String, dynamic>{};
      final map = raw['error'] is Map && !raw.containsKey('code')
          ? raw['error'] as Map
          : raw;
      if (map['code'] == 'password_change_required')
        passwordChangeRequired.value = true;
      throw BackendApiException(
        code: (map['code'] ?? 'http_${response.statusCode}').toString(),
        message: _messageFrom(map, fallback: 'Сервис временно недоступен.'),
        statusCode: response.statusCode,
      );
    }

    if (decoded is Map && decoded['ok'] == false) {
      throw BackendApiException(
        code: (decoded['code'] ?? 'backend_error').toString(),
        message: _messageFrom(
          decoded,
          fallback: 'Не удалось выполнить запрос.',
        ),
        statusCode: response.statusCode,
      );
    }

    if (decoded is Map && decoded.containsKey('data')) {
      final data = decoded['data'];
      if (data is Map &&
          (data['password_change_required'] == true ||
              (data['user'] is Map &&
                  data['user']['passwordChangeRequired'] == true)))
        passwordChangeRequired.value = true;
      return data;
    }
    return decoded ?? <String, dynamic>{};
  }

  String _messageFrom(Map<dynamic, dynamic> map, {required String fallback}) {
    for (final key in const ['messageRu', 'message', 'error']) {
      final value = map[key]?.toString().trim();
      if (value != null && value.isNotEmpty) {
        return value;
      }
    }
    return fallback;
  }

  Future<void> _refreshSession() {
    return _refreshInFlight ??= _performRefresh();
  }

  Future<void> _performRefresh() async {
    BackendSession? expected;
    try {
      expected = await _sessionStore.prepareRefresh();
      if (expected == null) {
        throw const BackendApiException(
          code: 'unauthenticated',
          message: 'Войдите в аккаунт заново.',
          statusCode: 401,
        );
      }
      final response = await _send(
        'POST',
        '/auth/refresh',
        body: {
          'refreshToken': expected.refreshToken,
          if (expected.rotationRequestId != null)
            'rotationRequestId': expected.rotationRequestId,
          if (_sessionStore.persistentMobileSession) 'persistentSession': true,
        },
      ).timeout(
        const Duration(seconds: 20),
        onTimeout: () => throw const BackendApiException(
          code: 'request_timeout',
          message: 'Сервис временно недоступен. Попробуйте позже.',
          statusCode: 503,
        ),
      );
      final data = Map<String, dynamic>.from(_decodeResponse(response) as Map);
      final next = _sessionFromAuthData(data);
      if (!await _sessionStore.replaceAfterRefresh(expected, next)) {
        throw const BackendApiException(
          code: 'session_changed',
          message: 'Не удалось выполнить запрос.',
          statusCode: 409,
        );
      }
    } on BackendApiException catch (error) {
      // A proxy HTML 401/403, transport failure or unavailable DB is NOT
      // evidence of revoked credentials. Only explicit auth denial clears.
      if (expected != null &&
          [401, 403].contains(error.statusCode) &&
          [
            'unauthorized',
            'unauthenticated',
            'account_blocked',
            'account_deleted',
            'blocked',
          ].contains(error.code)) {
        await _sessionStore.clearIfCurrent(expected);
      }
      rethrow;
    } finally {
      _refreshInFlight = null;
    }
  }

  Future<Map<String, dynamic>> sendOtp(
    String phone, {
    String role = 'customer',
  }) {
    return postMap(
      '/auth/otp/request',
      body: {'phone': phone, 'role': role},
      authenticated: false,
    );
  }

  Future<Map<String, dynamic>> verifyOtp({
    required String phone,
    required String code,
    required String role,
  }) async {
    final data = await postMap(
      '/auth/otp/verify',
      body: {
        'phone': phone,
        'code': code,
        'role': role,
        if (_sessionStore.persistentMobileSession) 'persistentSession': true,
      },
      authenticated: false,
    );
    await _saveAuthData(data);
    return data;
  }

  Future<Map<String, dynamic>> loginWithPassword({
    required String phone,
    required String password,
  }) async {
    final data = await postMap(
      '/auth/password/login',
      body: {
        'phone': phone,
        'password': password,
        if (_sessionStore.persistentMobileSession) 'persistentSession': true,
      },
      authenticated: false,
    );
    await _saveAuthData(data);
    return data;
  }

  Future<Map<String, dynamic>> me() => getMap('/me');

  Future<void> logout({String? deviceToken}) async {
    await queuePushRevocation(_sessionStore);
    if (_sessionStore.persistentMobileSession) {
      await _sessionStore.logoutLocally();
      await flushSessionRevocations(_sessionStore, client: _client);
      await flushPushRevocation(_sessionStore);
      return;
    }
    // Preserve the existing bounded web/admin session and logout behavior.
    await flushPushRevocation(_sessionStore);
    final refreshToken = await _sessionStore.refreshToken();
    try {
      if (refreshToken != null && refreshToken.isNotEmpty) {
        await postMap('/auth/logout', body: {
          'refreshToken': refreshToken,
          if (deviceToken != null && deviceToken.isNotEmpty)
            'deviceToken': deviceToken
        });
      }
    } finally {
      await _sessionStore.clearBackendSession();
    }
  }

  Future<void> saveDeviceToken({
    required String platform,
    required String token,
    required String role,
  }) async {
    final userId = (await _sessionStore.backendSession())?.userId;
    final result = await postMap(
      '/me/device-tokens',
      body: {'platform': platform, 'token': token, 'role': role},
    );
    if (userId != null) await savePushGrant(result, _sessionStore, userId);
  }

  Future<void> _saveAuthData(Map<String, dynamic> data) =>
      _sessionStore.saveBackendSession(_sessionFromAuthData(data));

  BackendSession _sessionFromAuthData(Map<String, dynamic> data) {
    final user = Map<String, dynamic>.from(data['user'] as Map);
    if (!_sessionStore.acceptsRole(user['role'].toString())) {
      throw const BackendApiException(
        code: 'wrong_application',
        message:
            'Этот аккаунт относится к другой версии DomLY. Войдите в соответствующее приложение.',
        statusCode: 403,
      );
    }
    if ([data['accessToken'], data['refreshToken'], user['id']]
        .any((value) => value is! String || value.isEmpty)) {
      throw const BackendApiException(
          code: 'invalid_refresh_response',
          message: 'Сервис временно недоступен. Попробуйте позже.',
          statusCode: 503);
    }
    return BackendSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      userId: user['id'] as String,
      role: user['role'].toString(),
      phone: user['phone']?.toString(),
      sessionFamilyId: user['sessionFamilyId'] is String
          ? user['sessionFamilyId'] as String
          : null,
      sessionRevocationToken: data['sessionRevocationToken'] is String
          ? data['sessionRevocationToken'] as String
          : null,
    );
  }
}
