import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';
import 'add_beneficiary_page.dart';

/// Opens the registration form as a rounded bottom sheet instead of a new
/// page. The animation is deliberately slower than the default route so the
/// sheet glides in (the Flutter take on the GSAP/Lenis feel used on the web).
Future<void> showAddBeneficiarySheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: false,
    backgroundColor: Colors.transparent,
    barrierColor: const Color(0x66111827),
    sheetAnimationStyle: const AnimationStyle(
      duration: Duration(milliseconds: 460),
      curve: Curves.easeOutCubic,
      reverseDuration: Duration(milliseconds: 240),
      reverseCurve: Curves.easeInCubic,
    ),
    builder: (ctx) {
      final keyboard = MediaQuery.viewInsetsOf(ctx).bottom;
      return AnimatedPadding(
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOutCubic,
        padding: EdgeInsets.only(bottom: keyboard),
        child: const FractionallySizedBox(
          heightFactor: 0.94,
          child: _SheetSurface(),
        ),
      );
    },
  );
}

class _SheetSurface extends StatelessWidget {
  const _SheetSurface();

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: AppColors.background,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        boxShadow: [
          BoxShadow(
            color: Color(0x26111827),
            blurRadius: 30,
            offset: Offset(0, -8),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: const AddBeneficiaryPage(embedded: true),
    );
  }
}
