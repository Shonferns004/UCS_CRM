import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/lucide_icons.dart';
import '../../core/theme/app_colors.dart';
import '../../services/registration_sync_service.dart';

/// Runs a sync and shows live progress in a modal. Returns the final result,
/// or null when the operator closed the dialog before anything ran.
Future<SyncResult?> showSyncDialog(
  BuildContext context, {
  List<String>? onlyIds,
}) {
  return showDialog<SyncResult>(
    context: context,
    barrierDismissible: false,
    builder: (_) => SyncDialog(onlyIds: onlyIds),
  );
}

class SyncDialog extends StatefulWidget {
  final List<String>? onlyIds;

  const SyncDialog({super.key, this.onlyIds});

  @override
  State<SyncDialog> createState() => _SyncDialogState();
}

class _SyncDialogState extends State<SyncDialog> {
  SyncProgress? _progress;
  SyncResult? _result;
  bool _cancelled = false;
  bool _running = true;

  @override
  void initState() {
    super.initState();
    _run();
  }

  Future<void> _run() async {
    SyncResult result;
    try {
      result = await RegistrationSyncService.syncAll(
        onlyIds: widget.onlyIds,
        isCancelled: () => _cancelled,
        onProgress: (progress) {
          if (!mounted) return;
          setState(() => _progress = progress);
        },
      );
    } catch (e) {
      result = SyncResult(
        aborted: true,
        abortReason: e.toString().replaceFirst('Exception: ', ''),
      );
    }
    if (!mounted) return;
    setState(() {
      _result = result;
      _running = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    return PopScope(
      canPop: !_running,
      child: AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Text(_running ? 'Syncing…' : _title(result)),
        content: SizedBox(
          width: 340,
          child: _running ? _progressBody() : _resultBody(result),
        ),
        actions: _running
            ? [
                TextButton(
                  onPressed: _cancelled
                      ? null
                      : () => setState(() => _cancelled = true),
                  child: Text(
                    _cancelled ? 'Stopping after this record…' : 'Cancel',
                  ),
                ),
              ]
            : [
                TextButton(
                  onPressed: () => Navigator.of(context).pop(result),
                  child: const Text('Done'),
                ),
              ],
      ),
    );
  }

  String _title(SyncResult? result) {
    if (result == null) return 'Sync';
    if (result.aborted) return 'Sync stopped';
    if (result.ok) return 'All synced';
    return 'Sync finished';
  }

  Widget _progressBody() {
    final progress = _progress;
    final current = progress?.current ?? 0;
    final total = progress?.total ?? 0;
    final value = total == 0 ? null : current / total;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: LinearProgressIndicator(
            value: value,
            minHeight: 8,
            backgroundColor: AppColors.primaryBlueSoft,
            valueColor: const AlwaysStoppedAnimation(AppColors.primaryBlue),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          total == 0
              ? 'Starting…'
              : '$current / $total  ·  ${progress?.name ?? ''}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            color: AppColors.textPrimary,
          ),
        ),
        const SizedBox(height: 6),
        const Text(
          'Records phone pe safe hain. App band ho jaye to bhi next sync wahin se shuru hoga.',
          style: TextStyle(
            fontSize: 12,
            height: 1.4,
            color: AppColors.textSecondary,
          ),
        ),
      ],
    );
  }

  Widget _resultBody(SyncResult? result) {
    if (result == null) {
      return const Text('Kuch sync nahi hua.');
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _row(
          LucideIcons.checkCircle,
          AppColors.successGreen,
          '${result.synced} synced',
        ),
        if (result.failed > 0)
          _row(LucideIcons.alertCircle, AppColors.error, '${result.failed} failed'),
        if (result.skipped > 0)
          _row(
            LucideIcons.alertTriangle,
            AppColors.warning,
            '${result.skipped} skipped (duplicate fingerprint)',
          ),
        if (result.abortReason != null) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: AppColors.errorSoft,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              result.abortReason!,
              style: const TextStyle(
                fontSize: 12.5,
                height: 1.4,
                color: AppColors.error,
              ),
            ),
          ),
        ],
        if (result.errors.isNotEmpty) ...[
          const SizedBox(height: 12),
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 180),
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final error in result.errors)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Text(
                        '• $error',
                        style: const TextStyle(
                          fontSize: 12,
                          height: 1.4,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _row(IconData icon, Color color, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          Icon(icon, size: 18, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w600,
                color: color,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
