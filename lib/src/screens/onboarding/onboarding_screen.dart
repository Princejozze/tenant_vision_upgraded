import 'package:flutter/material.dart';
import '../../services/language_service.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../theme/app_theme.dart';

/// What a landlord sees the very first time they open the app.
///
/// The shape is the one most consumer apps use and people already know how to
/// read: a full-bleed photograph, then a card lifted over its bottom edge
/// carrying the promise and a single button. Nothing to decide, nothing to
/// type — three statements and a way in.
///
/// The slides are the web landing page's own argument, in its order: what you
/// can see, what you can record, and the quiet month at the end. Using
/// different words here would make the site and the app sound like two
/// products to the same person.
///
/// Shown once. [seen] records that in shared preferences so it never
/// interrupts a landlord who is coming back.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key, required this.onDone});

  final VoidCallback onDone;

  static const prefsKey = 'tv_seen_intro';

  static Future<bool> seen() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      return prefs.getBool(prefsKey) ?? false;
    } catch (_) {
      // A device that will not hand over preferences is no reason to lock
      // someone out of their app. Showing the intro twice is the cheaper
      // failure than showing a broken screen.
      return false;
    }
  }

  static Future<void> markSeen() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(prefsKey, true);
    } catch (_) {/* see above */}
  }

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _Slide {
  const _Slide({required this.image, required this.title, required this.body});
  final String image;
  final String title;
  final String body;
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  final _pages = PageController();
  int _index = 0;

  /// A getter rather than a const list, so the copy is looked up in the
  /// language chosen on the first screen instead of at class-load time.
  static List<_Slide> get _slides => <_Slide>[
    _Slide(
      image: 'assets/images/house-dusk.jpg',
      title: tr('Every house,\nevery room.'),
      body: tr('Each property and every room in one place, so you can see who is '
          'in and what is empty without opening a notebook.'),
    ),
    _Slide(
      image: 'assets/images/house-day.jpg',
      title: tr('Know who\nhas paid.'),
      body: tr('Record rent the moment it arrives and hand over a receipt. The '
          'balance updates itself, so there is nothing to add up later.'),
    ),
    _Slide(
      image: 'assets/images/house-dusk.jpg',
      title: tr('Your next rent day\ncan be quiet.'),
      body: tr('A nudge goes out before rent is late, so the month closes clean '
          'and you are not the one chasing.'),
    ),
  ];

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  bool get _isLast => _index == _slides.length - 1;

  Future<void> _finish() async {
    await OnboardingScreen.markSeen();
    if (mounted) widget.onDone();
  }

  void _next() {
    if (_isLast) {
      _finish();
      return;
    }
    _pages.nextPage(
      duration: const Duration(milliseconds: 280),
      curve: Curves.easeOutCubic,
    );
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    return Scaffold(
      backgroundColor: AppColors.white,
      body: SizedBox.expand(
        child: Stack(
          children: [
          Positioned.fill(
            child: PageView.builder(
              controller: _pages,
              itemCount: _slides.length,
              onPageChanged: (i) => setState(() => _index = i),
              itemBuilder: (context, i) => Stack(
                fit: StackFit.expand,
                children: [
                  Image.asset(_slides[i].image, fit: BoxFit.cover),
                  // Darkened towards the bottom so the white card meets the
                  // photo's deepest part instead of fighting a bright edge.
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Color(0x1A062A2A), Color(0xE6062A2A)],
                        stops: [0.25, 0.92],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),

          Positioned(
            top: media.padding.top + 4,
            right: AppSpace.s2,
            child: TextButton(
              onPressed: _finish,
              style: TextButton.styleFrom(foregroundColor: AppColors.white),
              child: Text(tr('Skip')),
            ),
          ),

          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: Container(
              padding: EdgeInsets.fromLTRB(
                AppSpace.s6,
                AppSpace.s8,
                AppSpace.s6,
                AppSpace.s6 + media.padding.bottom,
              ),
              decoration: const BoxDecoration(
                color: AppColors.white,
                borderRadius: BorderRadius.vertical(
                  top: Radius.circular(AppRadius.xl + 8),
                ),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _slides[_index].title,
                    style: GoogleFonts.inter(
                      fontSize: 29,
                      height: 1.15,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.8,
                      color: AppColors.text,
                    ),
                  ),
                  const SizedBox(height: AppSpace.s3),
                  Text(
                    _slides[_index].body,
                    style: GoogleFonts.inter(
                      fontSize: 14.5,
                      height: 1.55,
                      color: AppColors.text2,
                    ),
                  ),
                  const SizedBox(height: AppSpace.s6),
                  Row(
                    children: [
                      for (var i = 0; i < _slides.length; i++) ...[
                        if (i > 0) const SizedBox(width: 6),
                        AnimatedContainer(
                          duration: const Duration(milliseconds: 220),
                          height: 6,
                          width: i == _index ? 22 : 6,
                          decoration: BoxDecoration(
                            color: i == _index
                                ? AppColors.green700
                                : AppColors.border,
                            borderRadius: BorderRadius.circular(AppRadius.pill),
                          ),
                        ),
                      ],
                      const Spacer(),
                      _PillButton(
                        label: _isLast ? 'Get started' : 'Next',
                        onTap: _next,
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          ],
        ),
      ),
    );
  }
}

/// A pill with its label and a trailing arrow in its own disc.
class _PillButton extends StatelessWidget {
  const _PillButton({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.green700,
      borderRadius: BorderRadius.circular(AppRadius.pill),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.pill),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpace.s5,
            AppSpace.s2 + 2,
            AppSpace.s2 + 2,
            AppSpace.s2 + 2,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                label,
                style: GoogleFonts.inter(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.white,
                ),
              ),
              const SizedBox(width: AppSpace.s3),
              Container(
                width: 32,
                height: 32,
                decoration: const BoxDecoration(
                  color: AppColors.white,
                  shape: BoxShape.circle,
                ),
                child: const Icon(
                  Icons.arrow_forward_rounded,
                  size: 17,
                  color: AppColors.green700,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
