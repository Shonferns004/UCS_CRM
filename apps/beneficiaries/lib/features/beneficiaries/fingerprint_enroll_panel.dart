import '../../core/lucide_icons.dart';
import 'package:flutter/material.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/app_skeleton.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../services/api_service.dart';
import '../../services/fingerprint_service.dart';

/// Finger positions the app can enroll (same order as the panel).
const List<String> kFingerPositions = [
  'RIGHT_THUMB',
  'LEFT_THUMB',
  'RIGHT_INDEX',
  'LEFT_INDEX',
  'RIGHT_MIDDLE',
  'LEFT_MIDDLE',
];

/// A single captured fingerprint buffered before the beneficiary exists.
class CapturedFingerprint {
  final String fingerPosition;
  final String rawImage;
  final String template;
  final int width;
  final int height;
  final double dpi;
  final String qualityScore;

  const CapturedFingerprint({
    required this.fingerPosition,
    required this.rawImage,
    required this.template,
    required this.width,
    required this.height,
    required this.dpi,
    required this.qualityScore,
  });

  Map<String, dynamic> toEnrollBody() {
    return {
      'device_type': 'SECUGEN_RAW',
      'device_name': 'SecuGen Hamster Pro 20 (Raw USB)',
      'image_b64': rawImage,
      'template_b64': template,
      'width': width,
      'height': height,
      'dpi': dpi,
      'quality_score': qualityScore,
      'finger_position': fingerPosition,
    };
  }
}

/// Fingerprint enrollment panel.
///
/// Features:
/// - Captures up to [targetFingerprints] fingerprints.
/// - Prevents selecting an already captured finger.
/// - Checks biometric template duplicates locally.
/// - Checks biometric template duplicates against server.
/// - Preserves state while the parent page scrolls/rebuilds.
/// - In collectOnly mode, buffers fingerprints and sends them to parent.
/// - In normal mode, enrolls fingerprints immediately.
class FingerprintEnrollPanel extends StatefulWidget {
  final String? beneficiaryCode;
  final String? beneficiaryName;
  final bool collectOnly;
  final VoidCallback? onDone;
  final ValueChanged<List<CapturedFingerprint>>? onCaptured;

  /// When set, this finger is pre-selected (used by the "add fingerprint"
  /// sheet in the edit modal).
  final String? initialFinger;

  /// Hides the finger picker so only the scan button/status are shown.
  final bool hidePicker;

  /// Called after a fingerprint is saved to the server in normal mode.
  final VoidCallback? onEnrolled;

  /// Finger positions already enrolled for an existing beneficiary.
  final List<String> alreadyEnrolledFingers;

  /// Fingerprint templates already stored on the server, fetched once by the
  /// parent page. Comparing against this cached list keeps registration fast:
  /// the old code downloaded every template on each single scan.
  final List<String> knownTemplates;

  const FingerprintEnrollPanel({
    super.key,
    this.beneficiaryCode,
    this.beneficiaryName,
    this.collectOnly = false,
    this.onDone,
    this.onCaptured,
    this.initialFinger,
    this.hidePicker = false,
    this.onEnrolled,
    this.alreadyEnrolledFingers = const [],
    this.knownTemplates = const [],
  });

  @override
  State<FingerprintEnrollPanel> createState() => _FingerprintEnrollPanelState();
}

class _FingerprintEnrollPanelState extends State<FingerprintEnrollPanel>
    with AutomaticKeepAliveClientMixin {
  static const int targetFingerprints = 3;

  /// SourceAFIS matching threshold.
  static const double matchThreshold = 40;

  /// Minimum acceptable scanner quality.
  static const double qualityThreshold = 55;

  /// Maximum attempts for a poor-quality capture.
  static const int maxCaptureAttempts = 3;

  /// Only these fingers can be selected.
  static const List<String> fingerOptions = [
    'RIGHT_THUMB',
    'LEFT_THUMB',
    'RIGHT_INDEX',
    'LEFT_INDEX',
    'RIGHT_MIDDLE',
    'LEFT_MIDDLE',
  ];

  final List<String> _enrolledFingers = [];
  final List<CapturedFingerprint> _captured = [];

  String? _selectedFinger;

  bool _capturing = false;
  bool _captureComplete = false;

  String? _statusMessage;
  String? _lastError;
  bool _errored = false;

  String? _qualityScore;

  ui.Image? _previewImage;
  String? _previewFinger;

  bool _checkingDuplicate = false;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();

    _enrolledFingers.addAll(
      widget.alreadyEnrolledFingers
          .map((e) => e.trim().toUpperCase())
          .where((e) => e.isNotEmpty),
    );

    _setInitialFinger();

    FingerprintService.initialize();

    _detect();
  }

  void _setInitialFinger() {
    final preferred = widget.initialFinger?.trim().toUpperCase();
    if (preferred != null &&
        preferred.isNotEmpty &&
        !_enrolledFingers.contains(preferred)) {
      _selectedFinger = preferred;
      return;
    }

    final next = fingerOptions.firstWhere(
      (finger) => !_enrolledFingers.contains(finger),
      orElse: () => '',
    );

    _selectedFinger = next.isEmpty ? null : next;
  }

  @override
  void dispose() {
    _previewImage?.dispose();
    FingerprintService.stopCapture();
    FingerprintService.dispose();
    super.dispose();
  }

  // ---------------------------------------------------------------------------
  // DEVICE DETECTION
  // ---------------------------------------------------------------------------

  Future<void> _detect() async {
    try {
      final devices = await FingerprintService.detectDevices();

      if (!mounted) return;

      final available = devices.where((d) => d.isAvailable).toList();

      if (available.isNotEmpty) {
        setState(() {
          _statusMessage = _enrolledFingers.length >= targetFingerprints
              ? 'All fingerprints captured.'
              : 'Scanner ready. Select a finger and scan.';
        });
      } else {
        setState(() {
          _statusMessage =
              'Connect the SecuGen Hamster Pro 20 via USB-C to scan.';
        });
      }
    } catch (e) {
      if (!mounted) return;

      setState(() {
        _errored = true;
        _lastError = 'Unable to detect fingerprint scanner.';
        _statusMessage = 'Scanner detection failed';
      });
    }
  }

  // ---------------------------------------------------------------------------
  // START CAPTURE
  // ---------------------------------------------------------------------------

  Future<void> _startCapture() async {
    if (_capturing) return;

    final finger = _selectedFinger;

    if (finger == null) {
      setState(() {
        _errored = true;
        _lastError = 'Please select a finger before scanning.';
        _statusMessage = 'No finger selected';
      });
      return;
    }

    if (_enrolledFingers.contains(finger)) {
      setState(() {
        _errored = true;
        _lastError =
            '${_fingerLabel(finger)} is already captured. Please select another finger.';
        _statusMessage = 'Finger already captured';
      });
      return;
    }

    if (_enrolledFingers.length >= targetFingerprints) {
      setState(() {
        _errored = true;
        _lastError =
            'All $targetFingerprints fingerprints have already been captured.';
        _statusMessage = 'Enrollment complete';
      });
      return;
    }

    try {
      final devices = await FingerprintService.detectDevices();

      if (!mounted) return;

      final available = devices.where((d) => d.isAvailable).toList();

      if (available.isEmpty) {
        setState(() {
          _errored = true;
          _lastError =
              'SecuGen scanner not connected. Check the USB-C cable and try again.';
          _statusMessage = 'Scanner not detected';
        });
        return;
      }

      await _startCaptureRaw(finger);
    } catch (e) {
      if (!mounted) return;

      setState(() {
        _capturing = false;
        _errored = true;
        _lastError = e.toString().replaceFirst('Exception: ', '').trim();
        _statusMessage = 'Unable to start scanner';
      });
    }
  }

  // ---------------------------------------------------------------------------
  // RAW CAPTURE
  // ---------------------------------------------------------------------------

  Future<void> _startCaptureRaw(String finger) async {
    if (_capturing) return;

    final oldPreview = _previewImage;
    setState(() {
      _capturing = true;
      _captureComplete = false;
      _qualityScore = null;
      _errored = false;
      _lastError = null;
      _previewImage = null;
      _previewFinger = null;
      _statusMessage = 'Place ${_fingerLabel(finger)} on the scanner...';
    });
    WidgetsBinding.instance
        .addPostFrameCallback((_) => oldPreview?.dispose());

    CaptureResult? accepted;

    try {
      for (var attempt = 1; attempt <= maxCaptureAttempts; attempt++) {
        if (!mounted) return;

        if (attempt > 1) {
          setState(() {
            _statusMessage =
                'Quality too low. Keep ${_fingerLabel(finger)} flat and steady '
                '(attempt $attempt of $maxCaptureAttempts)...';
          });
        }

        final result = await FingerprintService.capture(
          deviceType: BiometricDeviceType.secugenHamsterPro20,
        );

        if (!mounted) return;

        if (!result.success) {
          setState(() {
            _capturing = false;
            _errored = true;
            _lastError = result.error ?? 'Fingerprint capture failed.';
            _statusMessage = 'Scan failed';
          });
          return;
        }

        if (!result.isRawCapture) {
          setState(() {
            _capturing = false;
            _errored = true;
            _lastError =
                'No raw fingerprint image returned. '
                'Please check the SecuGen FDx SDK configuration.';
            _statusMessage = 'Raw capture incomplete';
          });
          return;
        }

        final quality = double.tryParse(result.qualityScore) ?? 0;

        if (quality > 0 && quality < qualityThreshold) {
          continue;
        }

        accepted = result;
        break;
      }

      if (accepted == null) {
        if (!mounted) return;

        setState(() {
          _capturing = false;
          _errored = true;
          _lastError =
              'Could not get a clear fingerprint after '
              '$maxCaptureAttempts attempts. '
              'Clean the sensor and place the finger flat and steady.';
          _statusMessage = 'Enrollment failed';
        });

        return;
      }

      // ---------------------------------------------------------------
      // DUPLICATE CHECK
      // ---------------------------------------------------------------

      setState(() {
        _checkingDuplicate = true;
        _statusMessage = 'Checking fingerprint uniqueness...';
      });

      final isDuplicate = await _isDuplicateFingerprint(accepted.template);

      if (!mounted) return;

      setState(() {
        _checkingDuplicate = false;
      });

      if (isDuplicate) {
        setState(() {
          _capturing = false;
          _captureComplete = false;
          _qualityScore = null;
          _errored = true;
          _lastError =
              'This physical fingerprint is already registered. '
              'Please place a different finger.';
          _statusMessage = 'Duplicate fingerprint detected';
        });

        return;
      }

      // ---------------------------------------------------------------
      // ACCEPT CAPTURE
      // ---------------------------------------------------------------

      final acceptedResult = accepted;

      setState(() {
        _capturing = false;
        _captureComplete = true;
        _qualityScore = acceptedResult.qualityScore;
        _errored = false;
        _lastError = null;
        _previewFinger = _fingerLabel(finger);
        _statusMessage = '${_fingerLabel(finger)} captured successfully.';
      });

      _showPreview(acceptedResult);

      await _saveBiometric(acceptedResult, fingerPosition: finger);

      if (!mounted) return;

      _prepareNextFinger();
    } catch (e) {
      if (!mounted) return;

      setState(() {
        _capturing = false;
        _checkingDuplicate = false;
        _errored = true;
        _lastError = e.toString().replaceFirst('Exception: ', '').trim();
        _statusMessage = 'Fingerprint capture failed';
      });
    }
  }

  // ---------------------------------------------------------------------------
  // CANCEL CAPTURE
  // ---------------------------------------------------------------------------

  Future<void> _cancelCapture() async {
    try {
      await FingerprintService.stopCapture();
    } catch (_) {}

    if (!mounted) return;

    setState(() {
      _capturing = false;
      _checkingDuplicate = false;
      _captureComplete = false;
      _errored = false;
      _lastError = null;

      if (_selectedFinger != null) {
        _statusMessage =
            'Scanning cancelled. Ready for ${_fingerLabel(_selectedFinger!)}.';
      } else {
        _statusMessage = 'Scanning cancelled.';
      }
    });
  }

  // ---------------------------------------------------------------------------
  // PREPARE NEXT FINGER
  // ---------------------------------------------------------------------------

  void _prepareNextFinger() {
    if (!mounted) return;

    if (_enrolledFingers.length >= targetFingerprints) {
      setState(() {
        _selectedFinger = null;
        _captureComplete = true;
        _capturing = false;
        _statusMessage =
            'All $targetFingerprints fingerprints captured successfully.';
      });

      return;
    }

    final next = fingerOptions
        .where((finger) => !_enrolledFingers.contains(finger))
        .toList();

    if (next.isEmpty) {
      setState(() {
        _selectedFinger = null;
        _statusMessage = 'No more available fingers.';
      });

      return;
    }

    setState(() {
      _selectedFinger = next.first;
      _capturing = false;
      _captureComplete = false;
      _statusMessage =
          '${_fingerLabel(next.first)} is ready. Tap Scan.';
    });
  }

  // ---------------------------------------------------------------------------
  // PREVIEW
  // ---------------------------------------------------------------------------

  Future<void> _showPreview(CaptureResult result) async {
    final image = await _decodeFingerprintImage(
      result.rawImage,
      result.width,
      result.height,
    );
    if (!mounted || image == null) return;
    final old = _previewImage;
    setState(() => _previewImage = image);
    WidgetsBinding.instance.addPostFrameCallback((_) => old?.dispose());
  }

  /// The scanner returns either an encoded image or raw 8-bit grayscale. Try
  /// the encoded path first, then convert raw bytes to RGBA for display.
  Future<ui.Image?> _decodeFingerprintImage(
    String base64Image,
    int width,
    int height,
  ) async {
    Uint8List bytes;
    try {
      bytes = base64Decode(base64Image);
    } catch (_) {
      return null;
    }

    try {
      final codec = await ui.instantiateImageCodec(bytes);
      final frame = await codec.getNextFrame();
      return frame.image;
    } catch (_) {
      // Not an encoded image — fall through to raw grayscale.
    }

    if (width <= 0 || height <= 0) return null;
    final count = width * height;
    if (bytes.length < count) return null;

    final rgba = Uint8List(count * 4);
    for (var i = 0; i < count; i++) {
      final v = bytes[i];
      final o = i * 4;
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }

    final buffer = await ui.ImmutableBuffer.fromUint8List(rgba);
    final descriptor = ui.ImageDescriptor.raw(
      buffer,
      width: width,
      height: height,
      pixelFormat: ui.PixelFormat.rgba8888,
    );
    final codec = await descriptor.instantiateCodec();
    final frame = await codec.getNextFrame();
    return frame.image;
  }

  // ---------------------------------------------------------------------------
  // SAVE BIOMETRIC
  // ---------------------------------------------------------------------------

  Future<void> _saveBiometric(
    CaptureResult result, {
    required String fingerPosition,
  }) async {
    final savedFinger = fingerPosition;

    // -----------------------------------------------------------------------
    // COLLECT ONLY
    // -----------------------------------------------------------------------

    if (widget.collectOnly) {
      if (!mounted) return;

      setState(() {
        final alreadyCaptured = _captured.any(
          (item) => item.fingerPosition == savedFinger,
        );

        if (!alreadyCaptured) {
          _enrolledFingers.add(savedFinger);

          _captured.add(
            CapturedFingerprint(
              fingerPosition: savedFinger,
              rawImage: result.rawImage,
              template: result.template,
              width: result.width,
              height: result.height,
              dpi: result.dpi,
              qualityScore: result.qualityScore,
            ),
          );
        }
      });

      widget.onCaptured?.call(List.unmodifiable(_captured));

      if (mounted) {
        showAppSnackbar(
          context,
          '${_fingerLabel(savedFinger)} captured successfully.',
          success: true,
        );
      }

      return;
    }

    // -----------------------------------------------------------------------
    // IMMEDIATE API ENROLLMENT
    // -----------------------------------------------------------------------

    try {
      await ApiService.post(
        '/biometrics/enroll',
        body: {
          'beneficiary_code': widget.beneficiaryCode,
          'device_type': 'SECUGEN_RAW',
          'device_name': 'SecuGen Hamster Pro 20 (Raw USB)',
          'image_b64': result.rawImage,
          'template_b64': result.template,
          'width': result.width,
          'height': result.height,
          'dpi': result.dpi,
          'quality_score': result.qualityScore,
          'finger_position': savedFinger,
        },
        timeout: const Duration(minutes: 1),
      );

      if (!mounted) return;

      setState(() {
        if (!_enrolledFingers.contains(savedFinger)) {
          _enrolledFingers.add(savedFinger);
        }

        _statusMessage = _enrolledFingers.length >= targetFingerprints
            ? 'All $targetFingerprints fingerprints saved.'
            : '${_fingerLabel(savedFinger)} saved successfully.';
      });

      showAppSnackbar(
        context,
        '${_fingerLabel(savedFinger)} saved successfully.',
        success: true,
      );
      widget.onEnrolled?.call();
    } catch (e) {
      if (!mounted) return;

      setState(() {
        _errored = true;
        _lastError = e.toString().replaceFirst('Exception: ', '').trim();
        _statusMessage = 'Failed to save fingerprint';
      });

      showAppSnackbar(context, 'Failed to save fingerprint: $e', error: true);
    }
  }

  // ---------------------------------------------------------------------------
  // LOCAL DUPLICATE CHECK
  // ---------------------------------------------------------------------------

  Future<bool> _isLocalDuplicateFingerprint(String template) async {
    if (_captured.isEmpty) {
      return false;
    }

    final existingTemplates = _captured
        .map((fingerprint) => fingerprint.template)
        .where((template) => template.isNotEmpty)
        .toList();

    if (existingTemplates.isEmpty) {
      return false;
    }

    try {
      final result = await FingerprintService.sourceafisIdentify(
        template,
        existingTemplates,
        threshold: matchThreshold,
      );

      final matches = (result['matches'] as List?) ?? [];

      return matches.isNotEmpty;
    } catch (e) {
      debugPrint('Local fingerprint duplicate check failed: $e');

      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // SERVER DUPLICATE CHECK
  // ---------------------------------------------------------------------------

  Future<bool> _isDuplicateFingerprint(String template) async {
    // First check fingerprints already captured during
    // this registration.
    final localDuplicate = await _isLocalDuplicateFingerprint(template);

    if (localDuplicate) {
      return true;
    }

    // Then compare against the template list the parent page fetched once.
    // No network call here: that download used to run on every single scan.
    final candidates = widget.knownTemplates;
    if (candidates.isEmpty) {
      return false;
    }

    try {
      final result = await FingerprintService.sourceafisIdentify(
        template,
        candidates,
        threshold: matchThreshold,
      );

      final matches = (result['matches'] as List?) ?? [];

      return matches.isNotEmpty;
    } catch (e) {
      debugPrint('Cached fingerprint duplicate check failed: $e');

      // The matcher itself failed (not the network). Do not block a capture the
      // operator already made cleanly; the sync step re-checks the batch.
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // FINGER LABEL
  // ---------------------------------------------------------------------------

  String _fingerLabel(String position) {
    return position
        .split('_')
        .map(
          (word) => word.isEmpty
              ? word
              : '${word[0]}${word.substring(1).toLowerCase()}',
        )
        .join(' ');
  }

  // ---------------------------------------------------------------------------
  // BUILD
  // ---------------------------------------------------------------------------

  Widget _fingerButton(String finger) {
    final alreadyDone = _enrolledFingers.contains(finger);
    final selected = _selectedFinger == finger;
    final disabled = alreadyDone || _capturing;

    final Color bg = alreadyDone
        ? AppTheme.success.withAlpha(20)
        : selected
            ? AppColors.primaryBlueSoft
            : const Color(0xFFF5F6F8);
    final Color fg = alreadyDone
        ? AppTheme.success
        : selected
            ? AppColors.primaryBlue
            : AppColors.textPrimary;

    return Material(
      color: bg,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: disabled
            ? null
            : () {
                setState(() {
                  _selectedFinger = finger;
                  _captureComplete = false;
                  _errored = false;
                  _lastError = null;
                  _qualityScore = null;
                });
              },
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (selected || alreadyDone) ...[
                Icon(
                  alreadyDone
                      ? LucideIcons.checkCircle
                      : LucideIcons.fingerprint,
                  size: 16,
                  color: fg,
                ),
                const SizedBox(width: 6),
              ],
              Flexible(
                child: Text(
                  _fingerLabel(finger),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: selected || alreadyDone
                        ? FontWeight.w700
                        : FontWeight.w500,
                    color: fg,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);

    final allCaptured = _enrolledFingers.length >= targetFingerprints;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_errored && _lastError != null) ...[
          Text(
            _lastError!,
            style: const TextStyle(
              fontSize: 12,
              height: 1.35,
              color: AppTheme.error,
            ),
          ),
          const SizedBox(height: 10),
        ],

        if (!widget.hidePicker)
          Column(
            children: [
              for (var row = 0; row < 3; row++) ...[
                if (row > 0) const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: _fingerButton(
                        const [
                          'LEFT_THUMB',
                          'LEFT_INDEX',
                          'LEFT_MIDDLE',
                        ][row],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: _fingerButton(
                        const [
                          'RIGHT_THUMB',
                          'RIGHT_INDEX',
                          'RIGHT_MIDDLE',
                        ][row],
                      ),
                    ),
                  ],
                ),
              ],
            ],
          ),

          if (_previewImage != null) ...[
            const SizedBox(height: 14),
            Center(
              child: Column(
                children: [
                  Container(
                    width: 96,
                    height: 96,
                    padding: const EdgeInsets.all(2),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: AppColors.primaryBlueSoft,
                      border: Border.all(
                        color: AppColors.statMembersBorder,
                        width: 1.5,
                      ),
                    ),
                    child: ClipOval(
                      child: RawImage(
                        image: _previewImage,
                        fit: BoxFit.cover,
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    _previewFinger ?? 'Captured fingerprint',
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 14),

          // -------------------------------------------------------------------
          // FINGER STATUS
          // -------------------------------------------------------------------
          const SizedBox(height: 16),

          // -------------------------------------------------------------------
          // SCAN BUTTON
          // -------------------------------------------------------------------
          if (!allCaptured)
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                onPressed: _capturing || _checkingDuplicate
                    ? null
                    : _startCapture,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primaryBlueSoft,
                  foregroundColor: AppColors.addBeneficiaryText,
                  disabledBackgroundColor: AppColors.primaryBlueSoft.withValues(
                    alpha: 0.5,
                  ),
                  disabledForegroundColor: AppColors.addBeneficiaryText
                      .withValues(alpha: 0.5),
                ),
                icon: _capturing
                    ? const SkeletonBox(
                        width: 16,
                        height: 16,
                        borderRadius: 5,
                        baseColor: Color(0x262563EB),
                        shineColor: Color(0xFF2563EB),
                      )
                    : _checkingDuplicate
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(LucideIcons.fingerprint, size: 20),
                label: Text(
                  _capturing
                      ? (_statusMessage ?? 'Scanning...')
                      : _checkingDuplicate
                      ? 'Checking Fingerprint...'
                      : _captureComplete
                      ? (_qualityScore != null
                          ? 'Captured · $_qualityScore%'
                          : 'Captured — select next finger')
                      : 'Scan',
                ),
              ),
            ),

          // -------------------------------------------------------------------
          // CANCEL
          // -------------------------------------------------------------------
          if (_capturing) ...[
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                onPressed: _cancelCapture,
                icon: const Icon(LucideIcons.xCircle, size: 18),
                label: const Text('Cancel Scanning'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppTheme.error,
                  side: const BorderSide(color: AppTheme.error),
                ),
              ),
            ),
          ],

          // -------------------------------------------------------------------
          // COMPLETE MESSAGE
          // -------------------------------------------------------------------
          if (allCaptured) ...[
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppTheme.success.withAlpha(15),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppTheme.success),
              ),
              child: Row(
                children: [
                  const Icon(
                    LucideIcons.checkCircle,
                    color: AppTheme.success,
                    size: 22,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'All $targetFingerprints fingerprints captured successfully.',
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: AppTheme.success,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],

          // -------------------------------------------------------------------
          // DONE BUTTON
          // -------------------------------------------------------------------
          if (!widget.collectOnly && _enrolledFingers.isNotEmpty) ...[
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: allCaptured ? widget.onDone : null,
                style: FilledButton.styleFrom(
                  backgroundColor: allCaptured
                      ? AppTheme.success
                      : AppTheme.secondary,
                ),
                icon: const Icon(LucideIcons.check, size: 18),
                label: Text(
                  allCaptured
                      ? 'Done & Register'
                      : 'Done & Register '
                            '(${_enrolledFingers.length}/$targetFingerprints)',
                ),
              ),
            ),
          ],
        ],
    );
  }
}
