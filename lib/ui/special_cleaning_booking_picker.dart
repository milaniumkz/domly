import 'visit_cancellation.dart';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../localization/translation_controller.dart';
import '../services/backend_api_service.dart';

Future<({String date, String startTime})?> showSpecialCleaningBookingPicker(
  BuildContext context,
  String packageId,
) async {
  final options = await BackendApiService.instance
      .getMap('/packages/${Uri.encodeComponent(packageId)}/booking-options');
  if (!context.mounted) return null;

  final firstDate = DateTime.parse(options['firstDate'] as String);
  final lastDate = DateTime.parse(options['lastDate'] as String);
  final lastDateTimes = (options['lastDateStartTimes'] as List).cast<String>();
  final unavailable = (options['unavailableDates'] as List? ?? const [])
      .whereType<String>()
      .toSet();
  while (context.mounted) {
    final day = await showDatePicker(
      context: context,
      helpText: unavailable.contains('2026-12-26')
          ? '26 декабря — всё занято'.tr()
          : 'Выберите дату уборки'.tr(),
      initialDate: firstDate,
      firstDate: firstDate,
      lastDate: lastDate,
      selectableDayPredicate: (day) =>
          !unavailable.contains(day.toIso8601String().split('T').first) &&
          (day != lastDate || lastDateTimes.isNotEmpty),
    );
    if (!context.mounted || day == null) return null;
    final proceed = await checkBookingDay(
        context, day.toIso8601String().split('T').first,
        oneOff: true);
    if (!context.mounted || proceed == null) return null;
    if (!proceed) continue;

    final times = day == lastDate
        ? lastDateTimes
        : (options['startTimes'] as List).cast<String>();
    final time = await showDialog<String>(
      context: context,
      builder: (dialogContext) => SimpleDialog(
        title: Text('Выбрать время'.tr()),
        children: [
          for (final time in times)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, time),
              child: Text(time),
            ),
        ],
      ),
    );
    if (time == null) return null;
    return (date: day.toIso8601String().split('T').first, startTime: time);
  }
  return null;
}

Future<({String date, String startTime})?> showSingleCleaningBookingPicker(
  BuildContext context, {
  required String packageId,
  String? addressId,
  List<Map<String, dynamic>> addons = const [],
}) async {
  final api = BackendApiService.instance;
  final path = '/packages/${Uri.encodeComponent(packageId)}/booking-options';
  final options = await api.getMap(path);
  if (!context.mounted) return null;
  final first = DateTime.parse(options['firstDate'] as String);
  final last = DateTime.parse(options['lastDate'] as String);
  var selectedDay = first;
  while (context.mounted) {
    final day = await showDatePicker(
      context: context,
      helpText: 'Выберите дату уборки'.tr(),
      initialDate: selectedDay,
      firstDate: first,
      lastDate: last,
    );
    if (!context.mounted || day == null) return null;
    final proceed = await checkBookingDay(
        context, day.toIso8601String().split('T').first,
        oneOff: true);
    if (!context.mounted || proceed == null) return null;
    if (!proceed) continue;
    selectedDay = day;
    final date = day.toIso8601String().split('T').first;
    final result = await api.getMap(path, query: {
      'date': date,
      if (addressId != null && addressId.isNotEmpty) 'addressId': addressId,
      if (addons.isNotEmpty) 'addonsDetailed': jsonEncode(addons),
    });
    if (!context.mounted) return null;
    final slots = (result['slots'] as List? ?? const []).whereType<Map>();
    final time = await showDialog<String>(
      context: context,
      builder: (dialogContext) => SimpleDialog(
        title: Text((slots.isEmpty
                ? 'На эту дату нет свободного времени'
                : 'Выберите время уборки')
            .tr()),
        children: [
          for (final slot in slots)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, slot['startTime']),
              child: Text("${slot['startTime']} – ${slot['endTime']}"),
            ),
          SimpleDialogOption(
            onPressed: () => Navigator.pop(dialogContext, ''),
            child: Text('Выбрать другую дату'.tr()),
          ),
        ],
      ),
    );
    if (time == null) return null;
    if (time.isNotEmpty) return (date: date, startTime: time);
  }
  return null;
}
