import 'package:flutter_test/flutter_test.dart';
import 'package:domly/utils/notification_destination.dart';

void main() {
  test('gift push and inbox open the paid certificate on customer surfaces',
      () {
    for (final payload in [
      {'targetType': 'gift_certificate', 'targetId': 'gift-1'},
      {'target_type': 'gift_certificate', 'target_id': 'gift-1'},
    ]) {
      final link = notificationDestination(payload, cleaner: false);
      expect(link?.route, '/client/gifts');
      expect(link?.arguments, {'gift': 'gift-1'});
      expect(notificationDestination(payload, cleaner: true), isNull);
    }
  });

  test('bot push opens a chat by its chat ID, without creating an order', () {
    final link = notificationDestination(
        {'targetType': 'assistant_chat', 'targetId': 'chat-1'},
        cleaner: false)!;
    expect(link.route, '/chat');
    expect(link.arguments, {'chatId': 'chat-1'});
  });

  test(
      'cleaner proposal notification opens approval details rather than order actions',
      () {
    final link = notificationDestination(
        {'target_type': 'addon_request', 'target_id': 'order-1'},
        cleaner: false)!;
    expect(link.route, '/client/orders');
    expect(link.arguments?['focusAddonRequestId'], 'order-1');
    expect(link.arguments?.containsKey('focusOrderId'), false);
  });

  test('backend order notification opens and focuses its customer order', () {
    final link = notificationDestination(
        {'type': 'order', 'targetId': 'order-1'},
        cleaner: false)!;
    expect(link.route, '/client/orders');
    expect(link.arguments?['focusOrderId'], 'order-1');
  });
  test('backend area, payment, package and bonus links use customer sections',
      () {
    for (final entry in {
      'quality_check': '/client/area-confirmation',
      'payments': '/client/payment-history',
      'package': '/client/orders',
      'bonuses': '/client/bonus'
    }.entries) {
      expect(
          notificationDestination({'targetType': entry.key, 'targetId': 'id'},
                  cleaner: false)
              ?.route,
          entry.value);
    }
  });
  test('push snake case metadata and legacy payload retain linked order', () {
    final push = notificationDestination(
        {'target_type': 'order', 'target_id': 'order-2'},
        cleaner: false)!;
    final legacy = notificationDestination({
      'type': 'cleaner_assigned',
      'payload': {'orderId': 'order-2'}
    }, cleaner: false)!;
    expect(push.arguments, legacy.arguments);
    expect(push.route, legacy.route);
  });
  test(
      'cleaner links remain on cleaner surface and unknown messages have no fabricated route',
      () {
    expect(
        notificationDestination({'type': 'order_offer', 'targetId': 'order-3'},
                cleaner: true)
            ?.route,
        '/cleaner/orders');
    expect(
        notificationDestination({'type': 'quality_check'}, cleaner: true)
            ?.route,
        '/cleaner/profile');
    expect(notificationDestination({'type': 'payments'}, cleaner: true)?.route,
        '/cleaner/earnings');
    expect(
        notificationDestination(
            {'type': 'external', 'route': 'https://example.com'},
            cleaner: false),
        isNull);
    expect(
        notificationDestination({'type': 'chat', 'targetId': 'order-4'},
                cleaner: true)
            ?.arguments,
        {'orderId': 'order-4'});
  });
  test(
      'received cleaner reviews open rating, keeping review IDs out of order links',
      () {
    for (final payload in [
      {'targetType': 'review', 'targetId': 'review-1'},
      {'targetType': 'user', 'targetId': 'review:review-1'},
    ]) {
      final link = notificationDestination(payload, cleaner: true)!;
      expect(link.route, '/cleaner/rating');
      expect(link.arguments, {'reviewId': 'review-1'});
      expect(link.arguments?.containsKey('orderId'), false);
    }
    expect(
        notificationDestination({'targetType': 'user', 'targetId': 'user-1'},
                cleaner: true)
            ?.route,
        '/cleaner/profile');
  });
}
