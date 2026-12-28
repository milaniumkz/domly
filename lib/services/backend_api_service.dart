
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
  static final ValueNotifier<bool> passwordChangeRequired =
      ValueNotifier<bool>(false);
  final ValueNotifier<int> dataRevision = ValueNotifier<int>(0);
  BackendApiService._()
      : _client = http.Client(),
        _sessionStore = SessionStore();
  @visibleForTesting
  BackendApiService.forTesting(
      {required http.Client client, required SessionStore sessionStore})
      : _client = client,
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
    final token = await _accessToken();
    var response = await _send('GET', path, token: token);
    if (response.statusCode == 401) {
      await _refreshSession();
      response = await _send('GET', path, token: await _sessionStore.accessToken());
    }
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
      'POST', path, body: body, authenticated: authenticated,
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
    Future<http.Response> send() async {
      final token = await _accessToken();
      final request = http.MultipartRequest('POST', _uri(path));
      request.headers['Accept'] = 'application/json';
      request.headers.addAll(ClientTelemetry.headers);
      if (token != null && token.isNotEmpty) {
        request.headers['Authorization'] = 'Bearer $token';
      }
      request.fields.addAll(fields);
      request.files.add(http.MultipartFile.fromBytes('file', bytes,
          filename: filename, contentType: _mediaType(contentType)));
      return http.Response.fromStream(await _client.send(request));
    }

    var response = await send();
    if (response.statusCode == 401) {
      await _refreshSession();
      response = await send();
    }
    final data = _decodeResponse(response);
    return Map<String, dynamic>.from(data as Map);
  }

  MediaType _mediaType(String contentType) {
    final parts = contentType.split('/');
    if (parts.length != 2) return MediaType('application', 'octet-stream');
    return MediaType(parts[0], parts[1]);
  }

  Future<String?> _accessToken() async {
    final token = await _sessionStore.accessToken();
    if (token == null || token.isEmpty) return token;
    final parts = token.split('.');
    if (parts.length == 3) {
      int? expiry;
      try {
        final payload = jsonDecode(
            utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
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

  Future<dynamic> _request(
    String method,
    String path, {
    Map<String, String?>? query,
    Map<String, dynamic>? body,
    bool authenticated = true,
    bool retryOnUnauthorized = true,
  }) async {
    if(kIsWeb && method=='POST' && body!=null){
      for(final field in ['invoicePhone','kaspiPhone']){
        final value=body?[field];
        if(value is String && value.startsWith('kaspi-web:')){
          final target=value.substring('kaspi-web:'.length);
          body={...?body,field:target=='link'?null:target,'kaspiWebMode':target=='link'?'link':'remote'};
        }
      }
    }
    final token = authenticated ? await _accessToken() : null;
    final response = await _send(
      method,
      path,
      query: query,
      body: body,
      token: token,
    );

    if (response.statusCode == 401 && authenticated && retryOnUnauthorized) {
      final latest = await _sessionStore.accessToken();
      if (latest == null || latest.isEmpty || latest == token) {
        await _refreshSession();
      }
      return _request(
        method,
        path,
        query: query,
        body: body,
        authenticated: authenticated,
        retryOnUnauthorized: false,
      );
    }

    final decoded = _decodeResponse(response);
    if(kIsWeb && body?['kaspiWebMode']!=null && decoded is Map && decoded['alreadyPaid']!=true){
      final payment=decoded['payment'];
      final id=decoded['kaspiWebId']??(payment is Map?payment['kaspiWebId']:null);
      if(id!=null){
        decoded['kaspiWebId']=id;
        decoded['webMode']=body?['kaspiWebMode'];
        try{
          final issued=await postMap('/kaspi-web/$id/issue',body:{});
          decoded['webUrl']=issued['paymentUrl'];
          decoded['bankState']=issued['bankState'];
        }on BackendApiException catch(e){
          if(e.statusCode>=400 && e.statusCode<500 && e.code!='kaspi_paid')rethrow;
          decoded['bankState']='unknown';
        }
      }else if(decoded['payableAmount']!=0){
        throw StateError('Не удалось проверить счёт Kaspi. Проверьте платежи перед повтором.'.tr());
      }
    }

    if (method != 'GET' && !(path.startsWith('/kaspi-web/') && path.endsWith('/status'))) dataRevision.value++;
    if (method == 'POST' && decoded is Map && token != null &&
        PurchaseMeasurement.mobile && !path.contains('cancel') &&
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
            await _send('POST', '/measurement/disable', token: token)
                .timeout(const Duration(seconds: 5));
          }
        }
      }
      final body = token == null ? await PurchaseMeasurement.install()
          : await PurchaseMeasurement.installationData(token);
      await _send('POST', signedIn ? '/measurement/link' : '/measurement/open',
          token: token, body: body).timeout(const Duration(seconds: 6));
    } catch (_) {
      // Login and startup never depend on attribution.
    }
  }

  Future<void> _attachMeasurement(String token, Map data) async {
    try {
      final body = await PurchaseMeasurement.contextFor(token, data);
      if (body != null) {
        await _send('POST', '/measurement/payment', token: token, body: body)
            .timeout(const Duration(seconds: 5));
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
          const Duration(seconds:20),
          onTimeout:()=>throw const BackendApiException(code:'request_timeout',
            message:'Сервис временно недоступен. Попробуйте позже.',statusCode:503));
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
      final map = decoded is Map ? decoded : const <String, dynamic>{};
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
    try {
      final refreshToken = await _sessionStore.refreshToken();
      if (refreshToken == null || refreshToken.isEmpty) {
        await _sessionStore.clearBackendSession();
        throw const BackendApiException(
          code: 'unauthenticated',
          message: 'Войдите в аккаунт заново.',
          statusCode: 401,
        );
      }
      final response = await _send(
        'POST',
        '/auth/refresh',
        body: {'refreshToken': refreshToken},
      );
      final data = Map<String, dynamic>.from(_decodeResponse(response) as Map);
      await _saveAuthData(data);
    } on BackendApiException catch (error) {
      if (error.statusCode == 401 || error.statusCode == 403)
        await _sessionStore.clearBackendSession();
      rethrow;
    } finally {
      _refreshInFlight = null;
    }
  }

  Future<Map<String, dynamic>> sendOtp(String phone, {String role = 'customer'}) {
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
      body: {'phone': phone, 'code': code, 'role': role},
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
      body: {'phone': phone, 'password': password},
      authenticated: false,
    );
    await _saveAuthData(data);
    return data;
  }

  Future<Map<String, dynamic>> me() => getMap('/me');

  Future<void> logout({String? deviceToken}) async {
    await queuePushRevocation(_sessionStore);
    await flushPushRevocation(_sessionStore);
    final refreshToken = await _sessionStore.refreshToken();
    try {
      if (refreshToken != null && refreshToken.isNotEmpty) {
        await postMap(
          '/auth/logout',
          body: {
            'refreshToken': refreshToken,
            if (deviceToken != null && deviceToken.isNotEmpty)
              'deviceToken': deviceToken,
          },
        );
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

  Future<void> _saveAuthData(Map<String, dynamic> data) async {
    final user = Map<String, dynamic>.from(data['user'] as Map);
    if (!_sessionStore.acceptsRole(user['role'].toString())) {
      throw const BackendApiException(
          code: 'wrong_application',
          message:
              'Этот аккаунт относится к другой версии DomLY. Войдите в соответствующее приложение.',
          statusCode: 403);
    }
    await _sessionStore.saveBackendSession(
      BackendSession(
        accessToken: data['accessToken'].toString(),
        refreshToken: data['refreshToken'].toString(),
        userId: user['id'].toString(),
        role: user['role'].toString(),
        phone: user['phone']?.toString(),
      ),
    );
  }
}
