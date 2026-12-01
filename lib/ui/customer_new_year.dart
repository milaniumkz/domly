import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../localization/translation_controller.dart';
import '../services/backend_api_service.dart';
import '../services/ui_preferences.dart';
import '../utils/stable_polling_stream.dart';

class CustomerNewYear extends StatefulWidget {
  const CustomerNewYear({required this.child, super.key});

  final Widget child;

  static bool enabledOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_NewYearScope>()?.enabled ??
      false;

  @override
  State<CustomerNewYear> createState() => _CustomerNewYearState();
}

class _CustomerNewYearState extends State<CustomerNewYear> {
  late final Stream<bool> _enabled = stablePollingStream(() async {
    final config = await BackendApiService.instance
        .getMap('/app/seasonal-theme', authenticated: false);
    return config['enabled'] == true;
  }, interval: const Duration(seconds: 30));

  @override
  Widget build(BuildContext context) => StreamBuilder<bool>(
        stream: _enabled,
        builder: (context, snapshot) => _NewYearScope(
          enabled: snapshot.data == true,
          child: widget.child,
        ),
      );
}

class _NewYearScope extends InheritedWidget {
  const _NewYearScope({required this.enabled, required super.child});

  final bool enabled;

  @override
  bool updateShouldNotify(_NewYearScope oldWidget) =>
      oldWidget.enabled != enabled;
}

class NewYearOrnaments extends StatelessWidget {
  const NewYearOrnaments({required this.width, super.key});

  final double width;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: ExcludeSemantics(
          child: Image.asset(
            'assets/seasonal/ornaments.webp',
            width: width,
            fit: BoxFit.contain,
          ),
        ),
      );
}

class NewYearLights extends StatelessWidget {
  const NewYearLights({this.alongBottom = false, super.key});

  final bool alongBottom;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: CustomPaint(painter: _LightsPainter(alongBottom)),
      );
}

class _LightsPainter extends CustomPainter {
  const _LightsPainter(this.alongBottom);

  final bool alongBottom;

  @override
  void paint(Canvas canvas, Size size) {
    final bulb = Paint()..color = const Color(0xFFFFF3CD);
    final glow = Paint()
      ..color = const Color(0x88FFCD72)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 3);
    for (var index = 0; index < 13; index++) {
      final fraction = index / 12;
      final x = 12 + fraction * (size.width - 24);
      final dip = math.sin(fraction * math.pi) * 6;
      final y = (alongBottom ? size.height - 15 : 5) + dip;
      final center = Offset(x, y);
      canvas.drawCircle(center, 3.1, glow);
      canvas.drawCircle(center, index % 3 == 0 ? 1.4 : 1, bulb);
    }
  }

  @override
  bool shouldRepaint(_LightsPainter oldDelegate) =>
      oldDelegate.alongBottom != alongBottom;
}

class NewYearBanner extends StatelessWidget {
  const NewYearBanner({super.key});

  @override
  Widget build(BuildContext context) {
    TranslationScope.watch(context);
    final kazakh = TranslationController.active?.localeCode == 'kk';
    final title = kazakh ? 'Жаңа жылға таза үй' : 'Чистый дом\nк Новому году';
    return Semantics(
      button: true,
      label: title.replaceAll('\n', ' '),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(24),
        child: Material(
          color: const Color(0xFF143725),
          child: InkWell(
            onTap: () => Navigator.pushNamed(context, '/client/packages'),
            child: Stack(
              fit: StackFit.expand,
              children: [
                Image.asset('assets/seasonal/hero.webp', fit: BoxFit.cover),
                const DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      colors: [
                        Color(0xFF112C21),
                        Color(0xEF143725),
                        Color(0x4933281C),
                      ],
                      stops: [0, .48, 1],
                    ),
                  ),
                ),
                const Positioned(
                  top: -8,
                  right: -15,
                  child: NewYearOrnaments(width: 186),
                ),
                const Positioned.fill(child: NewYearLights()),
                const Positioned.fill(child: _FallingSnow()),
                Positioned(
                  left: 17,
                  top: 17,
                  right: 83,
                  bottom: 11,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        kazakh
                            ? '✦  ЖАҢА ЖЫЛ ҚҰТТЫ БОЛСЫН!'
                            : '✦  С НОВЫМ ГОДОМ!',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Color(0xFFFFD78D),
                          fontSize: 10,
                          fontWeight: FontWeight.bold,
                          letterSpacing: 1.2,
                        ),
                      ),
                      const SizedBox(height: 7),
                      Expanded(
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: Text(
                            title,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: Color(0xFFFFF9E9),
                              fontSize: 24,
                              height: 1.03,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _FallingSnow extends StatefulWidget {
  const _FallingSnow();

  @override
  State<_FallingSnow> createState() => _FallingSnowState();
}

class _FallingSnowState extends State<_FallingSnow>
    with SingleTickerProviderStateMixin {
  late final AnimationController _motion = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 14),
  );
  late final AppLifecycleListener _lifecycle =
      AppLifecycleListener(onStateChange: (_) => _syncMotion());

  bool _motionAllowed = false;

  void _syncMotion() {
    final active = WidgetsBinding.instance.lifecycleState;
    final enabled = _motionAllowed &&
        (active == null || active == AppLifecycleState.resumed);
    if (enabled && !_motion.isAnimating) {
      _motion.repeat();
    } else if (!enabled && _motion.isAnimating) {
      _motion.stop();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _motionAllowed = UiPreferences.instance.animations &&
        !MediaQuery.disableAnimationsOf(context) &&
        TickerMode.valuesOf(context).enabled;
    _syncMotion();
    // Initialize the lifecycle listener after dependencies are available.
    _lifecycle;
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: RepaintBoundary(
          child: CustomPaint(painter: _SnowPainter(_motion)),
        ),
      );
}

class _SnowPainter extends CustomPainter {
  _SnowPainter(this.motion) : super(repaint: motion);

  final Animation<double> motion;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = const Color(0xAAFFF4D3);
    for (var i = 0; i < 9; i++) {
      final phase = (motion.value + i / 9) % 1;
      final x =
          size.width * (.32 + i * .076) + math.sin(phase * math.pi * 2 + i) * 6;
      final center = Offset(x, phase * size.height);
      final radius = 1.4 + (i % 3) * .6;
      if (i.isEven) {
        for (var arm = 0; arm < 3; arm++) {
          final angle = arm * math.pi / 3;
          final vector = Offset(math.cos(angle), math.sin(angle)) * radius;
          canvas.drawLine(center - vector, center + vector, paint);
        }
      } else {
        canvas.drawCircle(center, radius * .58, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_SnowPainter oldDelegate) => oldDelegate.motion != motion;
}
