import 'dart:convert';
import 'package:firebase_app_installations/firebase_app_installations.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../app/app_env.dart';
import 'session_store.dart';

const pushGrantKey = 'domly_push_registration';
const pushRevocationKey = 'domly_push_registration_revoke';
Future<String> currentPushInstallationId() =>
    FirebaseInstallations.instance.getId().timeout(const Duration(seconds: 5));

Map<String, dynamic>? readPushGrant(
  SharedPreferences prefs,
  SessionStore store,
) {
  try {
    final value = prefs.getString(store.storageKey(pushGrantKey));
    if (value == null) return null;
    final data = Map<String, dynamic>.from(jsonDecode(value));
    return data['userId'] is String &&
            data['installationId'] is String &&
            data['registrationId'] is String &&
            data['registrationSecret'] is String
        ? data
        : null;
  } catch (_) {
    return null;
  }
}

Future<void> savePushGrant(
  Map<String, dynamic> data,
  SessionStore store,
  String userId, {
  String? installationId,
}) async {
  if (data['registrationId'] is! String ||
      data['registrationSecret'] is! String) return;
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  if (prefs.getString(store.storageKey('domly_backend_user_id')) != userId)
    return;
  final identity = installationId ?? await currentPushInstallationId();
  await prefs.reload();
  if (prefs.getString(store.storageKey('domly_backend_user_id')) != userId)
    return;
  await prefs.setString(
    store.storageKey(pushGrantKey),
    jsonEncode({
      'userId': userId,
      'installationId': identity,
      'registrationId': data['registrationId'],
      'registrationSecret': data['registrationSecret'],
    }),
  );
}

Future<void> queuePushRevocation(SessionStore store) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  final grant = readPushGrant(prefs, store);
  if (grant != null) {
    await prefs.setString(
      store.storageKey(pushRevocationKey),
      jsonEncode(grant),
    );
  }
}

/// The revoke permission is push-only, so logout works even after login expiry.
/// Keep an offline revoke queued across logout for the next background/network run.
Future<bool> flushPushRevocation(
  SessionStore store, {
  http.Client? client,
  String? installationId,
}) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  final key = store.storageKey(pushRevocationKey);
  final pending = prefs.getString(key);
  if (pending == null) return true;
  final transport = client ?? http.Client();
  try {
    final identity = installationId ?? await currentPushInstallationId();
    if (jsonDecode(pending)['installationId'] != identity) {
      // A restored backup must not revoke the original phone's registration.
      await prefs.remove(key);
      return true;
    }
    final base = AppEnv.backendBaseUrl.replaceFirst(RegExp(r'/+$'), '');
    final response = await transport
        .post(
          Uri.parse('$base/push/device-token/revoke'),
          headers: {'Content-Type': 'application/json'},
          body: pending,
        )
        .timeout(const Duration(seconds: 8));
    if ((response.statusCode >= 200 && response.statusCode < 300) ||
        [401, 403, 404].contains(response.statusCode)) {
      await prefs.reload();
      if (prefs.getString(key) == pending) await prefs.remove(key);
      return true;
    }
    return false;
  } catch (_) {
    return false;
  } finally {
    if (client == null) transport.close();
  }
}

/// Pending proofs cannot authenticate. Retry on background/connectivity sync
/// after offline logout; server responds identically for already revoked rows.
Future<bool> flushSessionRevocations(
  SessionStore store, {
  http.Client? client,
}) async {
  final pending = await store.pendingSessionRevocations();
  if (pending.isEmpty) return true;
  final transport = client ?? http.Client();
  try {
    final base = AppEnv.backendBaseUrl.replaceFirst(RegExp(r'/+$'), '');
    for (final entry in pending) {
      try {
        final response = await transport
            .post(
              Uri.parse('$base/auth/session/revoke'),
              headers: {'Content-Type': 'application/json'},
              body: entry,
            )
            .timeout(const Duration(seconds: 8));
        if (response.statusCode < 200 || response.statusCode >= 300)
          return false;
        final decoded = jsonDecode(response.body);
        if (decoded is! Map ||
            decoded['data'] is! Map ||
            decoded['data']['loggedOut'] != true) return false;
        await store.acknowledgeSessionRevocation(entry);
      } catch (_) {
        return false;
      }
    }
    return true;
  } finally {
    if (client == null) transport.close();
  }
}
