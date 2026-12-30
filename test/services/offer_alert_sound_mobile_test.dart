import 'package:domly/services/offer_alert_sound_mobile.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('domly/offer_alert_sound');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    test('offer sound on $platform', () async {
      debugDefaultTargetPlatformOverride = platform;
      final calls = <String>[];
      addTearDown(() {
        debugDefaultTargetPlatformOverride = null;
        messenger.setMockMethodCallHandler(channel, null);
      });
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call.method);
        return null;
      });
      primeOfferAlertSound();
      startOfferAlertSound();
      stopOfferAlertSound();
      await Future<void>.delayed(Duration.zero);
      expect(
          calls,
          platform == TargetPlatform.android
              ? ['prime', 'start', 'stop']
              : isEmpty);
      messenger.setMockMethodCallHandler(channel, null);
      primeOfferAlertSound();
      await Future<void>.delayed(Duration.zero);
    });
  }
}
