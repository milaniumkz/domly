import 'package:domly/screens/client/gift_certificates_screen.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const formatter = GiftRecipientPhoneFormatter();
  const empty = TextEditingValue();

  test('keeps the first digit during manual input', () {
    const typed = TextEditingValue(
      text: '7',
      selection: TextSelection.collapsed(offset: 1),
    );
    expect(formatter.formatEditUpdate(empty, typed), typed);
  });

  test('accepts pasted local and eleven-digit recipient numbers', () {
    for (final number in [
      '700 123 45 67',
      '+7 (700) 123-45-67',
      '8 700 123 45 67',
    ]) {
      final result = formatter.formatEditUpdate(
        empty,
        TextEditingValue(text: number),
      );
      expect(result.text, '7001234567', reason: number);
    }
  });

  test('preserves the field when another country prefix is pasted', () {
    const current = TextEditingValue(text: '700');
    expect(
      formatter.formatEditUpdate(
        current,
        const TextEditingValue(text: '+1 234 567 8901'),
      ),
      current,
    );
  });
}
