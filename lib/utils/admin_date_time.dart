import 'backend_compat.dart';
import '../ui/domly_ui.dart';

String formatAdminDateTime(dynamic value) {
  if (value is Timestamp) return domlyDateTimeText(value.toDate().toLocal());
  final date = value is DateTime
      ? value
      : DateTime.tryParse((value ?? '').toString());
  return date == null ? '—' : domlyDateTimeText(date.toLocal());
}

String formatAdminDateInput(DateTime date) {
  final day = date.day.toString().padLeft(2, '0');
  final month = date.month.toString().padLeft(2, '0');
  final year = date.year.toString().padLeft(4, '0');
  return '$day.$month.$year';
}

DateTime? parseAdminDate(String input) {
  final match = RegExp(r'^(\d{2})\.(\d{2})\.(\d{4})$').firstMatch(input.trim());
  if (match == null) return null;
  final day = int.parse(match[1]!);
  final month = int.parse(match[2]!);
  final year = int.parse(match[3]!);
  final date = DateTime.utc(year, month, day);
  return year > 0 && date.year == year && date.month == month && date.day == day
      ? date
      : null;
}
