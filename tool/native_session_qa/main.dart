// A synthetic, alternate debug entry point. Not linked by production main files.
// Real platform storage/plugins; the HTTP transport never uses the network.
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:domly/app/app_env.dart';
import 'package:domly/services/backend_api_service.dart';
import 'package:domly/services/session_store.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
// This QA-only target uses the project's locked transitive plugin.
// ignore: depend_on_referenced_packages
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _phaseKey = 'native_qa_phase';
const _proofKey = 'native_qa_proof_digest';
const _role = 'customer';
const _uid = 'native-qa-user';
const _family = 'native-qa-family';
const _revocation = 'native-qa-revoke-only';
const _legacyAccess = 'native-qa-legacy-access';
const _legacyRefresh = 'native-qa-legacy-refresh';
const _freshAccess = 'native-qa-successor-access';
const _recordKey = 'domly_backend_session_v2_customer';
const _installKey = 'domly_session_install_v2_customer';
const _secure = FlutterSecureStorage(
  aOptions: AndroidOptions(
    encryptedSharedPreferences: true,
    sharedPreferencesName: 'FlutterSecureStorage',
  ),
  iOptions: IOSOptions(
    accessibility: KeychainAccessibility.first_unlock_this_device,
  ),
);

String _freshRefresh() {
  final payload = base64Url.encode(utf8.encode(jsonEncode({
    'sessionFamilyId': _family,
  }))).replaceAll('=', '');
  return 'e30.$payload.synthetic-only';
}

String _digest(String? value) {
  if (value == null || value.isEmpty) throw StateError('MISSING_PROOF');
  return sha256.convert(utf8.encode(value)).toString();
}

void _check(bool condition, String code) {
  if (!condition) throw StateError(code);
}

Future<void> _flush() async {
  if (Platform.isAndroid) {
    final success = await const MethodChannel('domly/session_storage')
        .invokeMethod<bool>('flush');
    _check(success == true, 'NATIVE_BARRIER_FAILED');
  }
}

Future<void> _phase(SharedPreferences prefs, int phase) async {
  _check(await prefs.setInt(_phaseKey, phase), 'PHASE_WRITE_FAILED');
  await _flush();
}

http.Response _response(Object data, int status) =>
    http.Response(jsonEncode(data), status);

BackendSession get _fresh => BackendSession(
      accessToken: _freshAccess,
      refreshToken: _freshRefresh(),
      userId: _uid,
      role: _role,
      sessionFamilyId: _family,
      sessionRevocationToken: _revocation,
    );

Future<void> _noPlaintext(SharedPreferences prefs, BackendSession? session) async {
  await prefs.reload();
  for (final key in [
    'domly_backend_access_token',
    'domly_backend_refresh_token',
    'domly_backend_access_token_customer',
    'domly_backend_refresh_token_customer',
    _recordKey,
  ]) {
    _check(!prefs.containsKey(key), 'PLAINTEXT_PRESENT');
  }
  final seed = session?.rotationSeed;
  final request = session?.rotationRequestId;
  for (final key in prefs.getKeys()) {
    final value = prefs.get(key);
    if (value is String) {
      _check(seed == null || !value.contains(seed), 'SEED_PLAINTEXT');
      _check(request == null || !value.contains(request), 'REQUEST_PLAINTEXT');
    }
  }
}

Future<Map<String, Object?>> _run() async {
  _check(const bool.fromEnvironment('DOMLY_NATIVE_QA'), 'NOT_QA');
  _check(Platform.isAndroid || Platform.isIOS, 'NOT_NATIVE');
  _check(AppEnv.backendBaseUrl == 'http://127.0.0.1:9', 'NETWORK_GUARD');
  final prefs = await SharedPreferences.getInstance();
  final store = SessionStore(surface: SessionSurface.customer);
  _check(store.persistentMobileSession, 'SECURE_STORAGE_NOT_ENABLED');
  final phase = prefs.getInt(_phaseKey) ?? 0;
  final result = <String, Object?>{
    'phase': phase,
    'platform': Platform.isAndroid ? 'android' : 'ios',
    'pid': pid,
    'checked_at': DateTime.now().toUtc().toIso8601String(),
  };
  switch (phase) {
    case 0:
      final previousKeychain = await _secure.read(key: _recordKey) != null;
      _check(await store.backendSession() == null, 'FRESH_RESTORED_SESSION');
      _check(await _secure.read(key: _recordKey) == null, 'STALE_RECORD_NOT_DELETED');
      // Independent fault injection: even on simulators that erase Keychain on
      // uninstall, prove an orphaned secure session is rejected by new install.
      _check(await prefs.remove(_installKey), 'INSTALL_MARKER_REMOVE_FAILED');
      await _secure.write(
          key: _recordKey, value: jsonEncode(_fresh.toJson()));
      await _flush();
      _check(await _secure.read(key: _recordKey) != null, 'ORPHAN_FIXTURE_MISSING');
      _check(await store.backendSession() == null, 'ORPHAN_ACCEPTED');
      _check(await _secure.read(key: _recordKey) == null, 'ORPHAN_NOT_DELETED');
      // Reproduce the pre-upgrade app's stored credential exactly. Migration
      // happens on the next OS process, not in this fixture setup process.
      for (final entry in <String, String>{
        'domly_backend_access_token_customer': _legacyAccess,
        'domly_backend_refresh_token_customer': _legacyRefresh,
        'domly_backend_user_id_customer': _uid,
        'domly_backend_user_role_customer': _role,
      }.entries) {
        _check(await prefs.setString(entry.key, entry.value), 'LEGACY_WRITE_FAILED');
      }
      _check(await prefs.remove('domly_session_v2_migrated_customer'), 'MIGRATION_RESET_FAILED');
      await _phase(prefs, 1);
      result['status'] = 'fresh_orphan_guard_legacy_seeded';
      result['stale_keychain_observed_before_guard'] = previousKeychain;
    case 1:
      final migrated = await store.backendSession();
      _check(migrated?.refreshToken == _legacyRefresh, 'LEGACY_NOT_MIGRATED');
      _check(migrated?.rotationSeed != null, 'LEGACY_NO_PRIVATE_SEED');
      await _noPlaintext(prefs, migrated);
      var calls = 0;
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          _check(request.url.host == '127.0.0.1', 'UNEXPECTED_HOST');
          _check(request.url.path.endsWith('/auth/refresh'), 'UNEXPECTED_ROUTE');
          calls++;
          final body = jsonDecode(request.body) as Map;
          _check(body['refreshToken'] == _legacyRefresh, 'LEGACY_WRONG_TOKEN');
          _check(body['persistentSession'] == true, 'PERSISTENT_OPT_IN_MISSING');
          final pending = await store.backendSession();
          _check(pending?.rotationRequestId == body['rotationRequestId'],
              'REFRESH_SENT_BEFORE_PERSIST');
          _check(await prefs.setString(_proofKey, _digest(pending?.rotationRequestId)),
              'QA_DIGEST_WRITE_FAILED');
          await _flush();
          return _response({'error': {'code': 'temporarily_unavailable'}}, 503);
        }),
      );
      try {
        await api.getMap('/native-qa');
        throw StateError('OUTAGE_NOT_REPORTED');
      } on BackendApiException catch (e) {
        _check(e.statusCode == 503, 'OUTAGE_WRONG_STATUS');
      }
      _check(calls == 1, 'UNEXPECTED_REFRESH_COUNT');
      final pending = await store.backendSession();
      _check(pending?.refreshToken == _legacyRefresh, 'OUTAGE_LOST_SESSION');
      _check(_digest(pending?.rotationRequestId) == prefs.getString(_proofKey),
          'OUTAGE_LOST_PROOF');
      await _noPlaintext(prefs, pending);
      await _phase(prefs, 2);
      result['status'] = 'legacy_migrated_refresh_outage_preserved';
    case 2:
      final pending = await store.backendSession();
      _check(pending?.refreshToken == _legacyRefresh, 'RESTART_LOST_SESSION');
      _check(_digest(pending?.rotationRequestId) == prefs.getString(_proofKey),
          'RESTART_CHANGED_PROOF');
      var calls = 0;
      final api = BackendApiService.forTesting(
        sessionStore: store,
        client: MockClient((request) async {
          _check(request.url.host == '127.0.0.1', 'UNEXPECTED_HOST');
          if (request.url.path.endsWith('/auth/refresh')) {
            calls++;
            final body = jsonDecode(request.body) as Map;
            _check(body['refreshToken'] == _legacyRefresh, 'RETRY_WRONG_TOKEN');
            _check(body['persistentSession'] == true, 'RETRY_OPT_IN_MISSING');
            _check(_digest(body['rotationRequestId'] as String?) ==
                prefs.getString(_proofKey), 'RETRY_CHANGED_PROOF');
            return _response({
              'data': {
                'accessToken': _freshAccess,
                'refreshToken': _freshRefresh(),
                'sessionRevocationToken': _revocation,
                'user': {'id': _uid, 'role': _role, 'sessionFamilyId': _family},
              },
            }, 200);
          }
          _check(request.url.path.endsWith('/native-qa'), 'UNEXPECTED_ROUTE');
          _check(request.headers['Authorization'] == 'Bearer $_freshAccess',
              'REQUEST_NOT_USING_SUCCESSOR');
          return _response({'data': {'ok': true}}, 200);
        }),
      );
      _check((await api.getMap('/native-qa'))['ok'] == true, 'RETRY_FAILED');
      _check(calls == 1, 'RETRY_REFRESH_COUNT');
      final successor = await store.backendSession();
      _check(successor?.refreshToken == _freshRefresh(), 'SUCCESSOR_MISSING');
      _check(successor?.rotationRequestId == null, 'PENDING_PROOF_NOT_CLEARED');
      _check(successor?.rotationSeed == pending?.rotationSeed, 'SEED_CHANGED');
      await _noPlaintext(prefs, successor);
      await _phase(prefs, 3);
      result['status'] = 'restart_retry_same_proof_rotated';
    case 3:
      _check((await store.backendSession())?.refreshToken == _freshRefresh(),
          'RESTART_LOST_SUCCESSOR');
      await store.logoutLocally();
      _check(await store.backendSession() == null, 'LOGOUT_NOT_CLEARED');
      _check(await _secure.read(key: _recordKey) == null, 'LOGOUT_SECURE_REMAINS');
      _check((await store.pendingSessionRevocations()).length == 1,
          'LOGOUT_PROOF_MISSING');
      await _phase(prefs, 4);
      result['status'] = 'restart_successor_logout_cleared';
    case 4:
      _check(await store.backendSession() == null, 'RESTART_RESTORED_LOGOUT');
      final queued = await store.pendingSessionRevocations();
      _check(queued.length == 1, 'RESTART_LOST_REVOCATION');
      _check(!queued.single.contains(_freshRefresh()), 'RAW_TOKEN_QUEUED');
      await store.acknowledgeSessionRevocation(queued.single);
      await store.saveBackendSession(_fresh);
      _check(await store.isAuthenticated(), 'RESEED_FAILED');
      await _phase(prefs, 5);
      result['status'] = 'logout_persisted_reseeded';
    case 5:
      final active = await store.backendSession();
      _check(active?.refreshToken == _freshRefresh(), 'ACTIVE_FIXTURE_MISSING');
      await _noPlaintext(prefs, active);
      result['status'] = 'active_before_removal';
    default:
      throw StateError('UNKNOWN_PHASE');
  }
  return result;
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  Map<String, Object?> report;
  try {
    report = await _run();
  } catch (e) {
    report = {
      'status': 'FAIL',
      'error_type': e.runtimeType.toString(),
      // The error only contains our fixed assertion codes, not tokens.
      if (e is StateError) 'assertion': e.message,
      'pid': pid,
    };
  }
  final documents = await getApplicationDocumentsDirectory();
  final path = '${documents.path}/domly-native-qa.json';
  await File(path).writeAsString(jsonEncode(report), flush: true);
  debugPrint('DOMLY_NATIVE_QA ${jsonEncode(report)}');
  runApp(MaterialApp(home: Scaffold(body: Center(child: Text(report['status'].toString())))));
}
