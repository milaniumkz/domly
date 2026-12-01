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
        child: Align(
          alignment: alongBottom ? Alignment.bottomCenter : Alignment.topCenter,
          child: SizedBox(
            width: double.infinity,
            height: 22,
            child: _WinterPaint(
              period: const Duration(seconds: 12),
              painter: _GarlandPainter.new,
            ),
          ),
        ),
      );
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
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return IgnorePointer(
      child: ExcludeSemantics(
        child: Padding(
          padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
          child: Stack(
            fit: StackFit.expand,
            children: [
              _WinterPaint(
                period: const Duration(seconds: 54),
                painter: (motion) => _SnowPainter(motion, dark: dark),
              ),
              const Positioned(
                left: 10,
                right: 10,
                top: 0,
                height: 22,
                child: NewYearLights(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _WinterPaint extends StatefulWidget {
  const _WinterPaint({required this.period, required this.painter});

  final Duration period;
  final CustomPainter Function(Animation<double>) painter;

  @override
  State<_WinterPaint> createState() => _WinterPaintState();
}

class _WinterPaintState extends State<_WinterPaint>
    with SingleTickerProviderStateMixin {
  late final AnimationController _motion =
      AnimationController(vsync: this, duration: widget.period);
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
          painter: widget.painter(
            _motionAllowed ? _motion : const AlwaysStoppedAnimation(0.0),
          ),
        ),
      );
}

class _GarlandPainter extends CustomPainter {
  _GarlandPainter(this.motion) : super(repaint: motion);

  final Animation<double> motion;

  static const _colors = [
    Color(0xFFEA4B50),
    Color(0xFFFFB13D),
    Color(0xFF278DE5),
    Color(0xFF23AD6F),
    Color(0xFFA65CDF),
  ];
  static const _bulbCount = 14;

  Offset _center(Size size, int index) {
    final fraction = index / (_bulbCount - 1);
    return Offset(
        6 + fraction * (size.width - 12), 5 + math.sin(fraction * math.pi) * 8);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final wire = Path()..moveTo(0, 4);
    for (var i = 0; i < _bulbCount; i++) {
      final center = _center(size, i);
      wire.lineTo(center.dx, center.dy - 2);
    }
    wire.lineTo(size.width, 4);
    canvas.drawPath(
      wire,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = .85
        ..color = const Color(0x66366A57),
    );
    final halo = Paint()
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 3);
    final bulb = Paint();
    final highlight = Paint()..color = const Color(0xFFFEFFF5);
    for (var i = 0; i < _bulbCount; i++) {
      final color = _colors[i % _colors.length];
      final center = _center(size, i);
      final phase = motion.value * (3 + i % 2) * math.pi * 2 + i * 2.4;
      final brightness = (1 + math.sin(phase)) / 2;
      halo.color = color.withValues(alpha: .30 + brightness * .48);
      bulb.color = color.withValues(alpha: .68 + brightness * .32);
      canvas.drawCircle(center, 4.5 + brightness * 1.5, halo);
      canvas.drawCircle(center, 2.4 + brightness * .45, bulb);
      canvas.drawCircle(center.translate(-.6, -.6), .7, highlight);
    }
  }

  @override
  bool shouldRepaint(_GarlandPainter oldDelegate) =>
      oldDelegate.motion != motion;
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
