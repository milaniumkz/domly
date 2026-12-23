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

  static Future<bool> available() async =>
      mobile && await _channel.invokeMethod<String>('status') != null;

  static Future<bool> allowed(String key) async =>
      (await SharedPreferences.getInstance()).getBool(key) == true &&
      await _channel.invokeMethod<String>('status') != null;
  static Future<bool> change(String key, bool value) async {
    if (value && await _channel.invokeMethod<String>('status') == null) {
      return false;
    }
    return (await SharedPreferences.getInstance()).setBool(key, value);
  }

  static Future<Map<String, dynamic>?> contextFor(
      String token, Map data) async {
    final payment = data['payment'];
    final id = data['paymentId'] ?? (payment is Map ? payment['id'] : null);
    if (id is! String) return null;
    final pref = await key(token);
    if (pref == null || !await allowed(pref)) return null;
    final info = await PackageInfo.fromPlatform();
    final os = await _channel.invokeMethod<String>('status');
    if (os == null || info.packageName != 'com.domly.customer') return null;
    final ui = PlatformDispatcher.instance;
    final view = ui.views.first;
    return {
      'paymentId': id,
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
