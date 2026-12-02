import 'package:flutter/widgets.dart';

/// Flutter equivalent of the silky scroll used on the web with Lenis.
///
/// GSAP/Lenis hijack the browser's wheel/touch stream and smooth it with
/// easing; Flutter owns its own scroll pipeline, so the equivalent is a soft
/// overscroll spring plus bounce at both ends. That removes the hard Android
/// clamp and gives the sheet a weighty, gliding feel.
class SilkyScrollPhysics extends BouncingScrollPhysics {
  const SilkyScrollPhysics({super.parent});

  @override
  SilkyScrollPhysics applyTo(ScrollPhysics? ancestor) {
    return SilkyScrollPhysics(parent: buildParent(ancestor));
  }

  @override
  SpringDescription get spring => const SpringDescription(
        mass: 1.6,
        stiffness: 110,
        damping: 17,
      );
}
