import 'package:domly/ui/customer_build_retry.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
      'iPhone startup retries only failed widget, even above MaterialApp',
      (tester) async {
    final old = ErrorWidget.builder;
    try {
      ErrorWidget.builder = (_) => const CustomerBuildRetry();
      var builds = 0;
      await tester.pumpWidget(Builder(builder: (_) {
        if (++builds <= 2) throw StateError('private details');
        return const SizedBox(key: ValueKey('ready'));
      }));
      for (var i = 0; i < 2; i++) {
        expect(tester.takeException(), isA<StateError>());
        expect(find.textContaining('private details'), findsNothing);
        await tester.tap(find.byType(CustomerBuildRetry));
        await tester.pump();
      }
      expect(find.byKey(const ValueKey('ready')), findsOneWidget);
      expect(builds, 3);
    } finally {
      ErrorWidget.builder = old;
    }
  });
}
