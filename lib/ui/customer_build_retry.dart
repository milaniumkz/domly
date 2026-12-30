import 'package:flutter/widgets.dart';

/// Works even when the failing widget sits above MaterialApp. Never display
/// exception contents or replay a payment, navigation action or form submit.
class CustomerBuildRetry extends StatelessWidget {
  const CustomerBuildRetry({super.key});

  @override
  Widget build(BuildContext context) {
    void retry() {
      context.visitAncestorElements((element) {
        if (element is! ComponentElement) return true;
        element.markNeedsBuild();
        return false;
      });
    }

    return Directionality(
      textDirection: TextDirection.ltr,
      child: Center(
        child: Semantics(
          button: true,
          child: GestureDetector(
            onTap: retry,
            child: const ColoredBox(
              color: Color(0xff235741),
              child: Padding(
                padding: EdgeInsets.all(16),
                child: Text('Не удалось открыть экран.\nПовторить',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        inherit: false,
                        color: Color(0xffffffff),
                        fontSize: 16)),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
