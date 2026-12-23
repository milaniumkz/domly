import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'session_store.dart';

class PurchaseMeasurement {
  static const _channel = MethodChannel('domly/measurement');
  static bool get mobile =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.android);
  static Future<String?> key([String? token]) async {
    final session = await SessionStore().backendSession();
    if (session == null || (token != null && session.accessToken != token)) {
      return null;
    }
    return 'measurement.v1.${session.userId}';
  }

  static Future<bool> declined(String key) async =>
      (await SharedPreferences.getInstance()).getBool(key) == false;

  static Future<bool> allowed(String key) async =>
      (await SharedPreferences.getInstance()).getBool(key) == true &&
      await _channel.invokeMethod<String>('status') != null;
  static Future<bool> change(String key, bool value) async {
    if (value && await _channel.invokeMethod<String>('request') == null) {
      return false;
    }
    return (await SharedPreferences.getInstance()).setBool(key, value);
  }

  static Future<void> settings() => _channel.invokeMethod<void>('settings');
  static Future<Map<String, dynamic>>? _install;
  static Future<Map<String, dynamic>> install() => _install ??= _loadInstall();
  static Future<Map<String, dynamic>> _loadInstall() async {
    final prefs = await SharedPreferences.getInstance();
    var id = prefs.getString('domly.install.v1');
    if (id == null) {
      final random = Random.secure();
      id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replaceAllMapped(
          RegExp('[xy]'),
          (m) => (m[0] == 'x' ? random.nextInt(16) : 8 + random.nextInt(4))
              .toRadixString(16));
      final fresh = await _channel.invokeMethod<bool>('fresh') ?? false;
      await prefs.setInt('domly.first.v1',DateTime.now().millisecondsSinceEpoch);
      await prefs.setBool('domly.fresh.v1', fresh);
      await prefs.setString('domly.install.v1', id);
    }
    return {
      'installId': id,
      'fresh': prefs.getBool('domly.fresh.v1') == true &&
          DateTime.now().millisecondsSinceEpoch - (prefs.getInt('domly.first.v1') ?? 0) < 604800000,
      'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'i2' : 'a2'
    };
  }

  static Future<Map<String, dynamic>> installationData(String token) async {
    final data = {...await install()};
    final pref = await key(token);
    if (pref == null || !await allowed(pref)) return data;
    final context = await device();
    if (context == null) return data;
    data.addAll(context);
    if (data['platform'] == 'a2' && data['fresh'] == true) {
      final raw = await _channel.invokeMethod<String>('referrer');
      if (raw != null) {
        final parts = Uri.splitQueryString(raw);
        data['tags'] = {
          for (final k in [
            'utm_source',
            'utm_medium',
            'utm_campaign',
            'utm_content'
          ])
            if (RegExp(r'^[a-zA-Z0-9_.-]{1,100}$').hasMatch(parts[k] ?? ''))
              k: parts[k]
        };
      }
    }
    return data;
  }

  static Future<Map<String, dynamic>?> contextFor(
      String token, Map data) async {
    final payment = data['payment'];
    final id = data['paymentId'] ?? (payment is Map ? payment['id'] : null);
    if (id is! String) return null;
    final pref = await key(token);
    if (pref == null || !await allowed(pref)) return null;
    final context = await device();
    if (context == null) return null;
    return {
      ...context,
      'paymentId': id,
      'installId': (await install())['installId']
    };
  }

  static Future<Map<String, dynamic>?> device() async {
    final info = await PackageInfo.fromPlatform();
    final os = await _channel.invokeMethod<String>('status');
    if (os == null || info.packageName != 'com.domly.customer') return null;
    final ui = PlatformDispatcher.instance;
    final view = ui.views.first;
    return {
      'consent': true,
      'extinfo': [
        defaultTargetPlatform == TargetPlatform.iOS ? 'i2' : 'a2',
        info.packageName,
        info.version,
        info.buildNumber,
        os,
        '',
        ui.locale.toString(),
        DateTime.now().timeZoneName,
        '',
        view.physicalSize.width.round().toString(),
        view.physicalSize.height.round().toString(),
        view.devicePixelRatio.toString(),
        '',
        '',
        '',
        ''
      ]
    };
  }
}
