import 'package:flutter/material.dart';

import '../../core/theme/modal_animation.dart';
import 'add_beneficiary_page.dart';

/// Opens the registration form as a rounded bottom sheet instead of a new
/// page. The sheet slides up from the bottom edge like an iOS modal; no fade
/// or scale is layered on top, so the travel is clearly visible.
Future<void> showAddBeneficiarySheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: false,
    backgroundColor: Colors.transparent,
    barrierColor: const Color(0x66111827),
    sheetAnimationStyle: kSpringSheetStyle,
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

class _SheetSurface extends StatefulWidget {
  const _SheetSurface();

  @override
  State<_SheetSurface> createState() => _SheetSurfaceState();
}

class _SheetSurfaceState extends State<_SheetSurface> {
  bool _pageReady = false;

  @override
  void initState() {
    super.initState();
    // Keep the first frame light: the big form mounts on the next frame so the
    // sheet starts sliding without a heavy build blocking the animation.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) setState(() => _pageReady = true);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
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
      child: _pageReady
          ? const AddBeneficiaryPage(embedded: true)
          : const SizedBox.expand(),
    );
  }
}
