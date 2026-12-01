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
  final day = await showDatePicker(
    context: context,
    initialDate: firstDate,
    firstDate: firstDate,
    lastDate: lastDate,
    selectableDayPredicate: (day) =>
        day != lastDate || lastDateTimes.isNotEmpty,
  );
  if (!context.mounted || day == null) return null;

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
