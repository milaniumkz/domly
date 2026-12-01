import 'package:flutter/material.dart';
import '../utils/user_error_message.dart';
import 'domly_ui.dart';

class CustomerCleaningStartPrompt extends StatefulWidget {
  const CustomerCleaningStartPrompt(
      {super.key,
      required this.orderLabel,
      required this.address,
      required this.schedule,
      required this.onAnswer});
  final String orderLabel, address, schedule;
  final Future<void> Function(bool confirmed) onAnswer;

  @override
  State<CustomerCleaningStartPrompt> createState() =>
      _CustomerCleaningStartPromptState();
}

class _CustomerCleaningStartPromptState
    extends State<CustomerCleaningStartPrompt> {
  bool _busy = false, _answered = false;
  String? _error;

  Future<void> _answer(bool confirmed) async {
    if (_busy || _answered) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onAnswer(confirmed);
      if (mounted) setState(() => _answered = true);
    } catch (error) {
      if (mounted) setState(() => _error = UserErrorMessage.message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    return DomlyCard(
        child: Material(
            type: MaterialType.transparency,
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('Подтвердите начало уборки'.tr(),
                      style: const TextStyle(
                          fontSize: 19, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  Text(widget.orderLabel),
                  if (widget.address.isNotEmpty) Text(widget.address),
                  if (widget.schedule.isNotEmpty) Text(widget.schedule),
                  const SizedBox(height: 8),
                  Text('Уборщица отправила запрос. Уборка уже началась?'.tr()),
                  if (_error != null) ...[
                    const SizedBox(height: 8),
                    Text(_error!, key: const ValueKey('start-answer-error'))
                  ],
                  const SizedBox(height: 12),
                  if (_answered)
                    Text('Ответ отправлен'.tr())
                  else ...[
                    DomlyPrimaryButton(
                        label: _busy
                            ? 'Отправляем ответ...'
                            : 'Да, уборка началась',
                        onPressed: _busy ? null : () => _answer(true)),
                    const SizedBox(height: 8),
                    DomlySecondaryButton(
                        label: 'Нет, ещё не началась',
                        onPressed: _busy ? null : () => _answer(false)),
                  ],
                ])));
  }
}
