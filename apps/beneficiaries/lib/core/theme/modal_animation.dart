import 'package:flutter/animation.dart';

/// Shared spring-like entrance for every bottom sheet in the app.
///
/// `easeOutBack` gives a small, natural overshoot at the end of the slide, so
/// the sheet settles into place instead of stopping dead. Closing is a plain
/// ease-in so dismissal never feels bouncy.
const AnimationStyle kSpringSheetStyle = AnimationStyle(
  duration: Duration(milliseconds: 560),
  curve: Cubic(0.32, 0.72, 0, 1),
  reverseDuration: Duration(milliseconds: 280),
  reverseCurve: Cubic(0.32, 0.72, 0, 1),
);
