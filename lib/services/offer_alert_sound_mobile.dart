import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const MethodChannel _channel = MethodChannel('domly/offer_alert_sound');

void primeOfferAlertSound() {
  _playback('prime');
}

void startOfferAlertSound({
  bool enabled = true,
  double volume = 1,
  int soundIndex = 0,
}) {
  if (!enabled) {
    stopOfferAlertSound();
    return;
  }
  _playback('start', {
    'volume': volume.clamp(0.0, 1.0),
    'soundIndex': soundIndex.clamp(0, 20),
  });
}

void stopOfferAlertSound() {
  _playback('stop');
}

// The native channel exists only in the Android activity.
Future<void> _playback(String method, [Map<String, Object>? args]) async {
  if (defaultTargetPlatform != TargetPlatform.android) return;
  try {
    await _channel.invokeMethod<void>(method, args);
  } on MissingPluginException {
    // No activity is attached to this engine.
  } on PlatformException catch (error) {
    debugPrint('Offer audio unavailable: ${error.code}');
  }
}
