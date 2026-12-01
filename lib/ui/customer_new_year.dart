import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../localization/translation_controller.dart';
import '../services/backend_api_service.dart';
import '../services/ui_preferences.dart';
import '../utils/stable_polling_stream.dart';
import 'customer_favicon_stub.dart'
    if (dart.library.html) 'customer_favicon_web.dart';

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
    final enabled = config['enabled'] == true;
    if (mounted) setCustomerFavicon(enabled);
    return enabled;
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
    final title = 'Чистый дом к Новому году'.tr();
    return Semantics(
      button: true,
      label: title,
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
                Positioned(
                  left: 17,
                  top: 17,
                  right: 83,
                  bottom: 11,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '✦ С НОВЫМ ГОДОМ!'.tr(),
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

class NewYearPageDecoration extends StatelessWidget {
  const NewYearPageDecoration({super.key});

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: ExcludeSemantics(
          child: Padding(
            padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
            child: Stack(
              fit: StackFit.expand,
              children: [
                const Positioned(
                  left: 10,
                  right: 10,
                  top: 0,
                  height: 16,
                  child: NewYearLights(),
                ),
                const _FallingSnow(),
              ],
            ),
          ),
        ),
      );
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
    duration: const Duration(seconds: 54),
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
    _lifecycle;
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
        child: CustomPaint(
          painter: _SnowPainter(
            _motion,
            dark: Theme.of(context).brightness == Brightness.dark,
          ),
        ),
      );
}

class _SnowPainter extends CustomPainter {
  _SnowPainter(this.motion, {required this.dark}) : super(repaint: motion);

  static final _flakes = _createFlakes();

  final Animation<double> motion;
  final bool dark;

  static List<_Snowflake> _createFlakes() {
    final random = math.Random(2027);
    return List.generate(
      32,
      (_) => _Snowflake(
        lane: random.nextDouble(),
        initialProgress: random.nextDouble(),
        cycles: 3 + random.nextInt(6),
        drift: 6 + random.nextDouble() * 20,
        phase: random.nextDouble() * math.pi * 2,
        radius: 2.3 + random.nextDouble() * 2.8,
      ),
      growable: false,
    );
  }

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 1.3;
    final baseColor = dark ? const Color(0xFFEBFFF9) : const Color(0xFF418D83);
    for (final flake in _flakes) {
      final progress =
          (motion.value * flake.cycles + flake.initialProgress) % 1;
      final x = flake.lane * size.width +
          math.sin(progress * math.pi * 2 + flake.phase) * flake.drift;
      final center = Offset(x, progress * size.height);
      final fade = math.min(1.0, math.min(progress, 1 - progress) * 14);
      paint.color =
          baseColor.withValues(alpha: (.58 + flake.radius * .05) * fade);

      for (var arm = 0; arm < 3; arm++) {
        final angle = arm * math.pi / 3;
        final vector = Offset(math.cos(angle), math.sin(angle)) * flake.radius;
        canvas.drawLine(center - vector, center + vector, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_SnowPainter oldDelegate) =>
      oldDelegate.motion != motion || oldDelegate.dark != dark;
}

class _Snowflake {
  const _Snowflake({
    required this.lane,
    required this.initialProgress,
    required this.cycles,
    required this.drift,
    required this.phase,
    required this.radius,
  });

  final double lane;
  final double initialProgress;
  final int cycles;
  final double drift;
  final double phase;
  final double radius;
}
