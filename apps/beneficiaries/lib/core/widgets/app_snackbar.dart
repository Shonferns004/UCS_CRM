import 'dart:async';

import 'package:flutter/material.dart';
import '../lucide_icons.dart';
import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

OverlayEntry? _activeToast;

/// Compact rounded toast (DESIGN.md section 32) shown at the TOP of the screen
/// so it never covers the bottom tab bar or action buttons. It lives on the
/// root overlay (so it floats above sheets and dialogs too), slides down from
/// the top, then fades out on its own.
void showAppSnackbar(
  BuildContext context,
  String message, {
  bool success = false,
  bool error = false,
  bool warning = false,
  EdgeInsetsGeometry margin = const EdgeInsets.symmetric(horizontal: 16),
}) {
  final Color accent = success
      ? AppColors.successGreen
      : error
          ? AppColors.error
          : warning
              ? AppColors.warning
              : AppColors.primaryBlue;
  final IconData icon = success
      ? LucideIcons.checkCircle
      : error
          ? LucideIcons.alertCircle
          : warning
              ? LucideIcons.alertTriangle
              : Icons.info_outline_rounded;

  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  if (overlay == null) return;

  _activeToast?.remove();
  _activeToast = null;

  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (_) => _TopToast(
      message: message,
      accent: accent,
      icon: icon,
      margin: margin,
      onDismissed: () {
        if (entry.mounted) entry.remove();
        if (_activeToast == entry) _activeToast = null;
      },
    ),
  );
  _activeToast = entry;
  overlay.insert(entry);
}

/// Slide-down, fade-out toast pinned to the top of the screen.
class _TopToast extends StatefulWidget {
  const _TopToast({
    required this.message,
    required this.accent,
    required this.icon,
    required this.margin,
    required this.onDismissed,
  });

  final String message;
  final Color accent;
  final IconData icon;
  final EdgeInsetsGeometry margin;
  final VoidCallback onDismissed;

  @override
  State<_TopToast> createState() => _TopToastState();
}

class _TopToastState extends State<_TopToast>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;
  late final Animation<double> _opacity;
  late final Animation<Offset> _offset;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 260),
      reverseDuration: const Duration(milliseconds: 200),
    );
    final curve = CurvedAnimation(
      parent: _controller,
      curve: Curves.easeOutCubic,
      reverseCurve: Curves.easeInCubic,
    );
    _opacity = curve;
    _offset = Tween<Offset>(
      begin: const Offset(0, -0.45),
      end: Offset.zero,
    ).animate(curve);
    _controller.forward();
    _timer = Timer(const Duration(milliseconds: 2400), _dismiss);
  }

  Future<void> _dismiss() async {
    if (!mounted) return;
    await _controller.reverse();
    if (mounted) widget.onDismissed();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final topInset = MediaQuery.of(context).padding.top;
    return Positioned(
      top: topInset + 10,
      left: 0,
      right: 0,
      child: Padding(
        padding: widget.margin,
        child: Align(
          alignment: Alignment.topCenter,
          child: SlideTransition(
            position: _offset,
            child: FadeTransition(
              opacity: _opacity,
              child: _card(),
            ),
          ),
        ),
      ),
    );
  }

  Widget _card() {
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 420),
      child: Material(
        color: Colors.transparent,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFEDF0F4)),
            boxShadow: const [
              BoxShadow(
                color: Color(0x1F111827),
                blurRadius: 22,
                offset: Offset(0, 8),
                spreadRadius: -6,
              ),
            ],
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 30,
                height: 30,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: widget.accent.withValues(alpha: 0.12),
                  shape: BoxShape.circle,
                ),
                child: Icon(widget.icon, size: 16, color: widget.accent),
              ),
              const SizedBox(width: 10),
              Flexible(
                child: Text(
                  widget.message,
                  style: const TextStyle(
                    fontSize: 13,
                    height: 1.35,
                    fontWeight: FontWeight.w600,
                    color: AppColors.textPrimary,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Success state hint (DESIGN.md section 29).
Widget successHint(BuildContext context, String message) {
  return Container(
    width: double.infinity,
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
    decoration: BoxDecoration(
      color: AppTheme.greenSoft,
      borderRadius: AppTheme.radiusSmall,
    ),
    child: Row(
      children: [
        const Icon(LucideIcons.checkCircle, size: 20, color: AppTheme.success),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            message,
            style:
                const TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: AppColors.successGreen),
          ),
        ),
      ],
    ),
  );
}

/// Error state hint (DESIGN.md section 30).
Widget errorHint(BuildContext context, String message) {
  return Container(
    width: double.infinity,
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
    decoration: BoxDecoration(
      color: AppTheme.errorSoft,
      borderRadius: AppTheme.radiusSmall,
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(LucideIcons.alertCircle, size: 20, color: AppTheme.error),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            message,
            style: const TextStyle(fontSize: 13, height: 1.4, color: AppColors.error),
          ),
        ),
      ],
    ),
  );
}