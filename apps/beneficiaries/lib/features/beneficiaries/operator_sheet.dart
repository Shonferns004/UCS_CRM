import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/lucide_icons.dart';
import '../../core/theme/app_colors.dart';
import '../auth/operator_setup_page.dart';
import 'fingerprint_lookup_page.dart';

/// Opens the distribution flow (operator setup → fingerprint lookup) as a
/// bottom sheet, matching the registration sheet instead of pushing a page.
Future<void> showOperatorSheet(
  BuildContext context, {
  required String name,
  required String setupStamp,
  required bool setupDone,
}) {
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
    builder: (_) => _OperatorSheet(
      name: name,
      setupStamp: setupStamp,
      setupDone: setupDone,
    ),
  );
}

class _OperatorSheet extends StatefulWidget {
  final String name;
  final String setupStamp;
  final bool setupDone;

  const _OperatorSheet({
    required this.name,
    required this.setupStamp,
    required this.setupDone,
  });

  @override
  State<_OperatorSheet> createState() => _OperatorSheetState();
}

class _OperatorSheetState extends State<_OperatorSheet> {
  late bool _ready = widget.setupDone;

  Future<void> _completeSetup() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('operator_setup_stamp', widget.setupStamp);
    if (!mounted) return;
    setState(() => _ready = true);
  }

  @override
  Widget build(BuildContext context) {
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    final screenHeight = MediaQuery.sizeOf(context).height;
    final maxHeight = screenHeight * 0.86;
    // The setup form is short, so the sheet hugs its content. The fingerprint
    // reader needs room for the scan circle, so it gets a fixed height.
    final lookupHeight = (screenHeight * 0.68).clamp(400.0, 540.0);

    return AnimatedPadding(
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOutCubic,
      padding: EdgeInsets.only(bottom: keyboard),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxHeight),
        child: AnimatedSize(
          duration: const Duration(milliseconds: 260),
          curve: Curves.easeOutCubic,
          alignment: Alignment.bottomCenter,
          child: _ready
              ? SizedBox(
                  height: lookupHeight,
                  child: _surface(
                    context,
                    FingerprintLookupPage(
                      name: widget.name,
                      canAdd: false,
                      embedded: true,
                    ),
                  ),
                )
              : _surface(
                  context,
                  OperatorSetupPage(
                    canGoBack: true,
                    embedded: true,
                    onComplete: _completeSetup,
                  ),
                ),
        ),
      ),
    );
  }

  Widget _surface(BuildContext context, Widget child) {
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
      child: Material(
        color: Colors.transparent,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _header(context),
            Flexible(child: child),
          ],
        ),
      ),
    );
  }

  Widget _header(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 6, 8, 2),
      child: Column(
        children: [
          Container(
            width: 38,
            height: 4,
            decoration: BoxDecoration(
              color: AppColors.border,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Beneficiary Operator',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
              ),
              IconButton(
                onPressed: () => Navigator.of(context).maybePop(),
                tooltip: 'Close',
                icon: const Icon(LucideIcons.x, size: 20),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
