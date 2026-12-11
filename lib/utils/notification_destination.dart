class NotificationDestination {
  const NotificationDestination(this.route, [this.arguments]);
  final String route;
  final Map<String, dynamic>? arguments;
}

/// Resolve backend entity links and older event payloads on either app surface.
NotificationDestination? notificationDestination(Map<String, dynamic> item,
    {required bool cleaner}) {
  final payload = item['payload'] is Map
      ? Map<String, dynamic>.from(item['payload'] as Map)
      : <String, dynamic>{};
  final data = {...payload, ...item};
  String value(String key) => (data[key] ?? '').toString().trim();
  final type = value('targetType').isNotEmpty
      ? value('targetType')
      : value('target_type').isNotEmpty
          ? value('target_type')
          : value('type');
  final id = ['orderId', 'chatId', 'slotId', 'targetId', 'target_id', 'scopeId']
          .map(value)
          .where((id) => id.isNotEmpty)
          .firstOrNull ??
      '';
  if (type == 'gift_certificate_purchased' && !cleaner) {
    return const NotificationDestination('/client/gifts');
  }
  if (type == 'gift_certificate' && !cleaner && id.isNotEmpty) {
    return NotificationDestination('/client/gifts', {'gift': id});
  }
  final orders = cleaner ? '/cleaner/orders' : '/client/orders';
  if (type == 'work_schedule' && cleaner)
    return const NotificationDestination('/cleaner/home');
  if (type.contains('bonus') || type == 'referral_bonus') {
    return NotificationDestination(
        cleaner ? '/cleaner/bonus' : '/client/bonus');
  }
  if (value('videoId').isNotEmpty) {
    return NotificationDestination('/video/detail', {
      'videoId': value('videoId'),
      'audienceType': cleaner ? 'cleaner' : 'client',
    });
  }
  if (type == 'assistant_chat' && id.isNotEmpty) {
    return NotificationDestination('/chat', {'chatId': id});
  }
  if (type == 'chat' || type == 'chat_message') {
    return id.isEmpty
        ? NotificationDestination(cleaner ? '/cleaner/messages' : orders)
        : NotificationDestination('/chat', {'orderId': id});
  }
  if ({'quality_check', 'area_quality_check', 'area_verification'}
      .contains(type)) {
    return NotificationDestination(
        cleaner ? '/cleaner/profile' : '/client/area-confirmation',
        !cleaner && type == 'area_verification' && id.isNotEmpty
            ? {'addressId': id, 'forceTechPlanPrompt': true}
            : null);
  }
  if ({'payment', 'payments', 'area_recalculation_payment'}.contains(type)) {
    return NotificationDestination(
        cleaner ? '/cleaner/earnings' : '/client/payment-history');
  }
  if (cleaner &&
      (type == 'review' || (type == 'user' && id.startsWith('review:')))) {
    return NotificationDestination('/cleaner/rating', {
      'reviewId': id.startsWith('review:') ? id.substring(7) : id,
    });
  }
  if (type == 'profile_photo')
    return NotificationDestination(cleaner ? '/cleaner/profile' : orders);
  if ({'cleaner', 'cleaner_profile', 'verification_status'}.contains(type)) {
    return NotificationDestination(cleaner ? '/cleaner/verification' : orders);
  }
  if ({'user', 'address_request', 'tier_change'}.contains(type)) {
    return NotificationDestination(
        cleaner ? '/cleaner/profile' : '/client/profile');
  }
  if (type == 'addon_request' && !cleaner && id.isNotEmpty) {
    return NotificationDestination(
        orders, {'focusAddonRequestId': id, 'initialTab': 'active'});
  }
  if ({
    'order',
    'order_offer',
    'package',
    'preorder',
    'addon_request',
    'checklist',
    'photo_report',
    'review',
    'complaint',
    'new_order_offer',
    'scheduled_order_offer',
    'cleaner_assigned',
    'order_completed',
    'payment_confirmed',
    'payment_rejected',
    'cleaning_reminder',
    'cleaning_schedule_update',
    'cleaner_schedule_update',
    'schedule_update',
    'cleaning_start_confirmation',
    'cleaning_start_confirmed',
    'cleaning_start_rejected'
  }.contains(type)) {
    return NotificationDestination(
        orders,
        type == 'package' || id.isEmpty
            ? null
            : {'focusOrderId': id, 'orderId': id});
  }
  if (type == 'payout' && cleaner) {
    return const NotificationDestination('/cleaner/earnings');
  }
  return null;
}

String adminNotificationRoute(Map<String, dynamic> payload) {
  final type =
      (payload['targetType'] ?? payload['target_type'] ?? payload['type'] ?? '')
          .toString();
  if ({'quality_check', 'area_quality_check', 'area_verification'}
      .contains(type)) {
    return '/admin/web?section=quality_control';
  }
  final route = (payload['route'] ?? '').toString().trim();
  if (route.startsWith('/admin/web')) return route;
  if (type == 'work_schedule') return '/admin/web?section=work_schedules';
  if (type.contains('payment')) return '/admin/web?section=payments';
  return '/admin/web';
}
