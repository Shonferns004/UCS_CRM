import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/modal_animation.dart';
import '../auth/operator_setup_page.dart';
import 'fingerprint_lookup_page.dart';

/// Opens the distribution flow. Setup stays in a bottom sheet; once the setup
/// is done the fingerprint lookup opens as a full page.
Future<void> showOperatorSheet(
  BuildContext context, {
  required String name,
  required String setupStamp,
  required bool setupDone,
}) async {
  if (setupDone) {
    await _openLookup(context, name);
    return;
  }

  final completed = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: false,
    backgroundColor: Colors.transparent,
    barrierColor: const Color(0x66111827),
    sheetAnimationStyle: kSpringSheetStyle,
    builder: (_) => _OperatorSheet(
      name: name,
      setupStamp: setupStamp,
    ),
  );

  if (completed == true && context.mounted) {
    await _openLookup(context, name);
  }
}

Future<void> _openLookup(BuildContext context, String name) {
  return Navigator.push(
    context,
    MaterialPageRoute(
      builder: (_) => FingerprintLookupPage(
        name: name,
        canAdd: false,
      ),
    ),
  );
}

class _OperatorSheet extends StatefulWidget {
  final String name;
  final String setupStamp;

  const _OperatorSheet({
    required this.name,
    required this.setupStamp,
  });

  @override
  State<_OperatorSheet> createState() => _OperatorSheetState();
}

class _OperatorSheetState extends State<_OperatorSheet> {
  Future<void> _completeSetup() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('operator_setup_stamp', widget.setupStamp);
    if (!mounted) return;
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    final maxHeight = MediaQuery.sizeOf(context).height * 0.86;

    return AnimatedPadding(
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOutCubic,
      padding: EdgeInsets.only(bottom: keyboard),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: maxHeight),
        child: _surface(
          context,
          OperatorSetupPage(
            canGoBack: true,
            embedded: true,
            onComplete: _completeSetup,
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
            children: const [
              Expanded(
                child: Text(
                  'Beneficiary Operator',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
