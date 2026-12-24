import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'session_native_stub.dart' if (dart.library.io) 'session_native_io.dart';

enum SessionSurface { customer, pro, admin }

class SessionStore {
  SessionStore(
      {SessionSurface? surface,
      FlutterSecureStorage? secureStorage,
      Future<void> Function()? durabilityBarrier})
      : _surface = surface,
        _durabilityBarrier = durabilityBarrier ?? _nativeDurabilityBarrier,
        _secureStorage = secureStorage ??
            (nativeMobileSessionStorage ? _mobileStorage : null);

  static const _mobileStorage = FlutterSecureStorage(
    aOptions: AndroidOptions(
        encryptedSharedPreferences: true,
        sharedPreferencesName: 'FlutterSecureStorage'),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );
  final FlutterSecureStorage? _secureStorage;
  final Future<void> Function() _durabilityBarrier;
  final SessionSurface? _surface;
  static SessionSurface activeSurface = SessionSurface.customer;
  static final invalidation = ValueNotifier<int>(0);
  static final Map<SessionSurface, Future<void>> _operations = {};
  static final Map<SessionSurface, int> _generations = {};
  int get generation => _generations[surface] ?? 0;
  void _advanceGeneration() {
    _generations[surface] = generation + 1;
  }

  static int _telemetryEpoch = 0;
  static int _sessionMutations = 0;
  static int get telemetryEpoch => _telemetryEpoch;
  static bool get sessionMutationInProgress => _sessionMutations > 0;
  SessionSurface get surface => _surface ?? activeSurface;
  bool get persistentMobileSession =>
      _secureStorage != null && surface != SessionSurface.admin;
  String storageKey(String key) => '${key}_${surface.name}';
  static String appKey(String key) => '${key}_${activeSurface.name}';
  bool acceptsRole(String role) => switch (surface) {
        SessionSurface.customer => role == 'customer',
        SessionSurface.pro => role == 'cleaner',
        SessionSurface.admin => role == 'admin' || role == 'superadmin',
      };

  static const _authKey = 'domly_auth_ok';
  static const _accessTokenKey = 'domly_backend_access_token';
  static const _refreshTokenKey = 'domly_backend_refresh_token';
  static const _userIdKey = 'domly_backend_user_id';
  static const _userRoleKey = 'domly_backend_user_role';
  static const _userPhoneKey = 'domly_backend_user_phone';
  static const _recordKey = 'domly_backend_session_v2';
  static const _installKey = 'domly_session_install_v2';
  static const _migrationKey = 'domly_legacy_session_checked';
  static const _revocationsKey = 'domly_pending_session_revocations';

  static Future<void> _nativeDurabilityBarrier() async {
    if (!nativeAndroidSessionStorage) return;
    // flutter_secure_storage's Android implementation writes via apply().
    // Flush its private preference file before a retry-dependent network call.
    final persisted = await const MethodChannel('domly/session_storage')
        .invokeMethod<bool>('flush');
    if (persisted != true) throw StateError('Unable to flush session storage');
  }

  String _randomSecret() {
    final random = Random.secure();
    return base64Url
        .encode(List<int>.generate(32, (_) => random.nextInt(256)))
        .replaceAll('=', '');
  }

  BackendSession _seeded(BackendSession session) =>
      !persistentMobileSession || session.rotationSeed != null
          ? session
          : session._withRotation(
              seed: _randomSecret(), requestId: session.rotationRequestId);

  String _rotationId(BackendSession session) {
    final key = base64Url.decode(base64Url.normalize(session.rotationSeed!));
    if (key.length != 32) throw StateError('Invalid private rotation seed');
    return base64Url
        .encode(Hmac(sha256, key)
            .convert(utf8.encode(
                'domly-refresh-request-v1\u0000' + session.refreshToken))
            .bytes)
        .replaceAll('=', '');
  }

  Future<T> _serialized<T>(Future<T> Function() action) async {
    final current = surface;
    final previous = _operations[current];
    final completed = Completer<void>();
    final marker = completed.future;
    _operations[current] = marker;
    try {
      if (previous != null) await previous;
      return await action();
    } finally {
      if (identical(_operations[current], marker)) _operations.remove(current);
      completed.complete();
    }
  }

  Future<bool> isAuthenticated() async => await backendSession() != null;

  Future<void> setAuthenticated(bool value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(storageKey(_authKey), value);
  }

  Future<BackendSession?> backendSession() =>
      _serialized(() async => _read(await SharedPreferences.getInstance()));

  Future<BackendSession?> _read(SharedPreferences prefs) async {
    final secure = _secureStorage;
    if (secure != null && prefs.getBool(storageKey(_installKey)) != true) {
      // iOS keychain may outlive app deletion. A new installation must never
      // inherit that credential. ThisDeviceOnly prevents keychain migration.
      await secure.delete(key: storageKey(_recordKey));
      if (!await prefs.setBool(storageKey(_installKey), true)) {
        throw StateError('Unable to initialize secure session installation');
      }
    }
    if (prefs.getBool(storageKey('domly_session_logged_out')) == true)
      return null;
    final encoded = secure != null
        ? await secure.read(key: storageKey(_recordKey))
        : prefs.getString(storageKey(_recordKey));
    if (encoded != null) {
      final decoded = BackendSession.fromJson(jsonDecode(encoded));
      final record = _seeded(decoded);
      if (!acceptsRole(record.role))
        throw StateError('Invalid session surface');
      // If the process died after the secure write before preference cleanup,
      // remove leftover plaintext on the next successful secure read.
      if (secure != null &&
          (!identical(record, decoded) ||
              prefs.getString(storageKey(_accessTokenKey)) != null ||
              prefs.getString(storageKey(_refreshTokenKey)) != null ||
              prefs.getString(_userRoleKey) == record.role ||
              prefs.getBool(storageKey('domly_session_v2_migrated')) != true)) {
        await _write(prefs, record);
      }
      return record;
    }
    // Existing installs are migrated once. Never restore obsolete plaintext
    // credentials after a successful migration or an explicit logout.
    final migrated =
        prefs.getBool(storageKey('domly_session_v2_migrated')) == true;
    if (migrated) return null;
    String? read(String key) => prefs.getString(storageKey(key));
    var role = read(_userRoleKey);
    var access = read(_accessTokenKey), refresh = read(_refreshTokenKey);
    var uid = read(_userIdKey), phone = read(_userPhoneKey);
    if (role == null && prefs.getBool(storageKey(_migrationKey)) != true) {
      role = prefs.getString(_userRoleKey);
      access = prefs.getString(_accessTokenKey);
      refresh = prefs.getString(_refreshTokenKey);
      uid = prefs.getString(_userIdKey);
      phone = prefs.getString(_userPhoneKey);
    }
    if (role == null ||
        access == null ||
        access.isEmpty ||
        refresh == null ||
        refresh.isEmpty ||
        uid == null ||
        uid.isEmpty ||
        !acceptsRole(role)) {
      return null;
    }
    final session = _seeded(BackendSession(
      accessToken: access,
      refreshToken: refresh,
      userId: uid,
      role: role,
      phone: phone,
    ));
    await _write(prefs, session);
    return session;
  }

  Future<void> _write(SharedPreferences prefs, BackendSession session) async {
    if (!acceptsRole(session.role))
      throw StateError('Account belongs to a different application');
    final secure = _secureStorage;
    if (secure != null) {
      if (prefs.getBool(storageKey(_installKey)) != true) {
        await secure.delete(key: storageKey(_recordKey));
        if (!await prefs.setBool(storageKey(_installKey), true))
          throw StateError('Unable to initialize session');
      }
      // One atomic record for tokens and the pending refresh request ID. No
      // half-written access/refresh pair after termination during rotation.
      final encoded = jsonEncode(session.toJson());
      await secure.write(key: storageKey(_recordKey), value: encoded);
      if (await secure.read(key: storageKey(_recordKey)) != encoded) {
        throw StateError('Secure session storage write could not be verified');
      }
      if (persistentMobileSession) await _durabilityBarrier();
    } else if (!await prefs.setString(
      storageKey(_recordKey),
      jsonEncode(session.toJson()),
    )) {
      throw StateError('Unable to persist session');
    }
    await prefs.setBool(storageKey('domly_session_v2_migrated'), true);
    await prefs.remove(storageKey('domly_session_logged_out'));
    await prefs.setBool(storageKey(_migrationKey), true);
    await prefs.setBool(storageKey(_authKey), true);
    await prefs.setString(storageKey(_userIdKey), session.userId);
    await prefs.setString(storageKey(_userRoleKey), session.role);
    if (session.phone?.isNotEmpty == true) {
      await prefs.setString(storageKey(_userPhoneKey), session.phone!);
    } else {
      await prefs.remove(storageKey(_userPhoneKey));
    }
    // Old web/admin clients remain compatible with their bounded sessions.
    // Native mobile credentials must never remain in plaintext preferences.
    if (secure != null) {
      await prefs.remove(storageKey(_accessTokenKey));
      await prefs.remove(storageKey(_refreshTokenKey));
    } else {
      await prefs.setString(storageKey(_accessTokenKey), session.accessToken);
      await prefs.setString(storageKey(_refreshTokenKey), session.refreshToken);
    }
    if (prefs.getString(_userRoleKey) == session.role) {
      for (final key in [
        _authKey,
        _accessTokenKey,
        _refreshTokenKey,
        _userIdKey,
        _userRoleKey,
        _userPhoneKey,
      ]) {
        await prefs.remove(key);
      }
    }
    if (persistentMobileSession) await _durabilityBarrier();
  }

  Future<String?> accessToken() async => (await backendSession())?.accessToken;
  Future<String?> refreshToken() async =>
      (await backendSession())?.refreshToken;

  // Background push workers never rotate credentials. Legacy installs may
  // have a push refresh token and identity but no complete session record.
  Future<String?> refreshTokenForPush() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    if (prefs.getBool(storageKey('domly_session_logged_out')) == true)
      return null;
    final secure = _secureStorage;
    final raw = secure == null
        ? prefs.getString(storageKey(_recordKey))
        : prefs.getBool(storageKey(_installKey)) == true
            ? await secure.read(key: storageKey(_recordKey))
            : null;
    if (raw != null) {
      final session = BackendSession.fromJson(jsonDecode(raw));
      return acceptsRole(session.role) ? session.refreshToken : null;
    }
    // Read only, no migration/write in a background isolate.
    if (prefs.getBool(storageKey('domly_session_v2_migrated')) == true)
      return null;
    return prefs.getString(storageKey(_refreshTokenKey));
  }

  Future<BackendSession?> prepareRefresh() => _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        final current = await _read(prefs);
        if (current == null || !persistentMobileSession) return current;
        if (current.rotationRequestId != null) {
          await _durabilityBarrier();
          return current;
        }
        // The seed was generated independently, and persisted with the
        // credential at login/migration. A lost pending-write can reconstruct
        // exactly the same request ID. Possession of a refresh token alone is
        // insufficient to derive the replay proof.
        final prepared = current._withRotation(
            seed: current.rotationSeed!, requestId: _rotationId(current));
        await _mutation(() => _write(prefs, prepared));
        return prepared;
      });

  bool _same(BackendSession? a, BackendSession b) =>
      a?.userId == b.userId &&
      a?.refreshToken == b.refreshToken &&
      a?.rotationSeed == b.rotationSeed &&
      a?.rotationRequestId == b.rotationRequestId;

  Future<bool> replaceAfterRefresh(
    BackendSession expected,
    BackendSession next,
  ) =>
      _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        if (!_same(await _read(prefs), expected)) return false;
        if (next.userId != expected.userId || next.role != expected.role)
          throw StateError('Refresh identity changed');
        final replacement = expected.rotationSeed != null
            ? next._withRotation(seed: expected.rotationSeed!, requestId: null)
            : next;
        await _mutation(() => _write(prefs, replacement));
        return true;
      });

  Future<void> saveBackendSession(BackendSession session) => _serialized(
        () async => _mutation(() async {
          _advanceGeneration();
          await _write(await SharedPreferences.getInstance(), _seeded(session));
        }),
      );

  Future<void> _mutation(Future<void> Function() action) async {
    _telemetryEpoch++;
    _sessionMutations++;
    try {
      await action();
    } finally {
      _sessionMutations--;
      _telemetryEpoch++;
    }
  }

  Future<void> clearIfCurrent(BackendSession expected) => _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        if (_same(await _read(prefs), expected))
          await _mutation(() => _clear(prefs));
      });

  Future<void> clearBackendSession() => _serialized(
        () async => _mutation(
            () async => _clear(await SharedPreferences.getInstance())),
      );

  Future<void> _clear(SharedPreferences prefs) async {
    _advanceGeneration();
    await prefs.setBool(storageKey('domly_session_logged_out'), true);
    await prefs.setBool(storageKey(_migrationKey), true);
    await prefs.setBool(storageKey('domly_session_v2_migrated'), true);
    // Prevent background push workers reading old metadata while tokens are removed.
    await prefs.remove(storageKey(_userIdKey));
    if (_secureStorage != null) {
      await _secureStorage!.delete(key: storageKey(_recordKey));
    }
    await prefs.remove(storageKey(_recordKey));
    for (final key in [
      _authKey,
      _accessTokenKey,
      _refreshTokenKey,
      _userRoleKey,
      _userPhoneKey,
      'domly_push_registration',
      'domly_authenticated_session',
      'domly_authenticated_session_uid',
      'domly_authenticated_session_secret',
    ]) {
      await prefs.remove(storageKey(key));
    }
    try {
      if (persistentMobileSession) await _durabilityBarrier();
    } finally {
      if (surface == activeSurface) invalidation.value++;
    }
  }

  /// Stable family proof (or a legacy one-way token hash) grants revoke only.
  /// Keep it queued across offline logout, never the raw credential.
  Future<BackendSession?> logoutLocally() => _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        final current = await _read(prefs);
        if (current != null && persistentMobileSession) {
          final family = current.sessionFamilyId;
          final stable = current.sessionRevocationToken;
          final hasStable = family != null && stable != null;
          final proof = hasStable
              ? stable
              : sha256.convert(utf8.encode(current.refreshToken)).toString();
          final entry = jsonEncode({
            'userId': current.userId,
            'sessionRevocationToken': proof,
            if (hasStable) 'sessionFamilyId': family
          });
          if (!await prefs.setString(
            '${storageKey(_revocationsKey)}_$proof',
            entry,
          )) {
            // Even if the OS cannot write a queued proof, local logout must win.
            await _mutation(() => _clear(prefs));
            throw StateError('Unable to persist pending session revocation');
          }
        }
        await _mutation(() => _clear(prefs));
        return current;
      });

  Future<List<String>> pendingSessionRevocations() => _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        await prefs.reload();
        final prefix = '${storageKey(_revocationsKey)}_';
        return prefs
            .getKeys()
            .where((key) => key.startsWith(prefix))
            .map(prefs.getString)
            .whereType<String>()
            .toList();
      });
  Future<void> acknowledgeSessionRevocation(String entry) =>
      _serialized(() async {
        final prefs = await SharedPreferences.getInstance();
        await prefs.reload();
        final data = jsonDecode(entry) as Map;
        final proof = data['sessionRevocationToken'];
        final key = '${storageKey(_revocationsKey)}_$proof';
        if (prefs.getString(key) == entry) await prefs.remove(key);
      });
}

class BackendSession {
  const BackendSession({
    required this.accessToken,
    required this.refreshToken,
    required this.userId,
    required this.role,
    this.phone,
    this.rotationRequestId,
    this.sessionFamilyId,
    this.sessionRevocationToken,
    this.rotationSeed,
  });
  final String accessToken, refreshToken, userId, role;
  final String? phone,
      rotationRequestId,
      sessionFamilyId,
      sessionRevocationToken,
      rotationSeed;
  BackendSession _withRotation(
          {required String seed, required String? requestId}) =>
      BackendSession(
          accessToken: accessToken,
          refreshToken: refreshToken,
          userId: userId,
          role: role,
          phone: phone,
          rotationRequestId: requestId,
          sessionFamilyId: sessionFamilyId,
          sessionRevocationToken: sessionRevocationToken,
          rotationSeed: seed);
  Map<String, dynamic> toJson() => {
        'accessToken': accessToken,
        'refreshToken': refreshToken,
        'userId': userId,
        'role': role,
        'phone': phone,
        'rotationRequestId': rotationRequestId,
        'sessionFamilyId': sessionFamilyId,
        'sessionRevocationToken': sessionRevocationToken,
        'rotationSeed': rotationSeed,
      };
  factory BackendSession.fromJson(dynamic data) {
    if (data is! Map ||
        [
          data['accessToken'],
          data['refreshToken'],
          data['userId'],
          data['role'],
        ].any((value) => value is! String || value.isEmpty)) {
      throw StateError('Invalid persisted session');
    }
    return BackendSession(
      accessToken: data['accessToken'] as String,
      refreshToken: data['refreshToken'] as String,
      userId: data['userId'] as String,
      role: data['role'] as String,
      phone: data['phone'] as String?,
      rotationRequestId: data['rotationRequestId'] as String?,
      sessionFamilyId: data['sessionFamilyId'] as String?,
      sessionRevocationToken: data['sessionRevocationToken'] as String?,
      rotationSeed: data['rotationSeed'] as String?,
    );
  }
}
