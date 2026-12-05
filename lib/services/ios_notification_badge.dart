import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'auth_service.dart';
import 'backend_api_service.dart';

/// Reconciles the Home Screen badge while the app is open, when iOS can
/// suppress badge-only remote notifications.
class IosNotificationBadge {
  static const _channel = MethodChannel('domly/ios_push');
  static int _revision = 0;

  static bool get supported =>
      !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  static String? get _userId =>
      AuthService.temporarySessionUid ?? AuthService.restoredSessionUid;

  static Future<void> refresh({BackendApiService? api}) async {
    if (!supported) return;
    final revision = ++_revision;
    final userId = _userId;
    try {
      int? count = 0;
      if (userId != null) {
        final result = await (api ?? BackendApiService.instance)
            .getMap('/notifications/unread-count');
        final value = result['count'];
        count = value is num ? value.toInt() : int.tryParse('$value');
      }
      if (count != null &&
          count >= 0 &&
          revision == _revision &&
          userId == _userId) {
        await _channel.invokeMethod<void>('setBadgeCount', count);
      }
    } on Exception {
      // Keep the last badge when the count cannot be fetched or applied.
    }
  }
}
