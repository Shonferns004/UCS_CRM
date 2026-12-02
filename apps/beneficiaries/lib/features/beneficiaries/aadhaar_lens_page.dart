import 'dart:io';
import 'dart:ui' as ui;

import 'package:camera/camera.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';

import '../../core/lucide_icons.dart';
import '../../core/theme/app_colors.dart';

/// One recognised text line and where it sits on the scanned image.
class AadhaarLensLine {
  final String text;
  final Rect box;

  const AadhaarLensLine({required this.text, required this.box});
}

/// What the Lens page returns: the captured photo, the raw on-device text and
/// the values the operator reviewed/edited.
class AadhaarLensResult {
  final Uint8List imageBytes;
  final String rawText;
  final Map<String, String> values;

  const AadhaarLensResult({
    required this.imageBytes,
    required this.rawText,
    required this.values,
  });
}

class _LensField {
  final String key;
  final String label;
  final int maxLines;
  final TextInputType keyboardType;

  const _LensField({
    required this.key,
    required this.label,
    this.maxLines = 1,
    this.keyboardType = TextInputType.text,
  });
}

/// Opens the camera straight away (like Google Lens). The shutter freezes the
/// photo, the text is recognised on-device, and the highlight boxes + editable
/// panel appear. Everything is offline — no AI/vision call.
Future<AadhaarLensResult?> openAadhaarLens(
  BuildContext context, {
  required bool front,
  required Map<String, String> Function(String rawText) valuesBuilder,
  bool proof = false,
  String title = 'Scan Aadhaar',
}) {
  return Navigator.of(context).push<AadhaarLensResult>(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) => AadhaarLensPage(
        front: front,
        proof: proof,
        valuesBuilder: valuesBuilder,
        title: title,
      ),
    ),
  );
}

class AadhaarLensPage extends StatefulWidget {
  final bool front;
  final bool proof;
  final Map<String, String> Function(String rawText) valuesBuilder;
  final String title;

  const AadhaarLensPage({
    super.key,
    required this.front,
    required this.valuesBuilder,
    this.proof = false,
    this.title = 'Scan Aadhaar',
  });

  @override
  State<AadhaarLensPage> createState() => _AadhaarLensPageState();
}

class _AadhaarLensPageState extends State<AadhaarLensPage> {
  // ---- camera ----
  CameraController? _camera;
  bool _initializing = true;
  bool _capturing = false;
  String? _cameraError;

  // ---- review ----
  final Map<String, TextEditingController> _controllers = {};
  final TransformationController _zoom = TransformationController();
  late final List<_LensField> _fields;

  Uint8List? _bytes;
  bool _review = false;
  bool _processing = false;
  String _rawText = '';
  List<AadhaarLensLine> _lines = const [];
  Size? _imageSize;
  Size? _viewport;
  String _proofType = 'udid';

  List<_LensField> _buildFields() {
    if (widget.proof) {
      return const [
        _LensField(key: 'cert_no', label: 'Certificate / UDID No.'),
        _LensField(key: 'disability_type', label: 'Disability Type'),
        _LensField(
          key: 'disability_pct',
          label: 'Disability Percentage (%)',
          keyboardType: TextInputType.number,
        ),
      ];
    }
    if (!widget.front) {
      return const [
        _LensField(key: 'address', label: 'Address', maxLines: 4),
        _LensField(key: 'state', label: 'State'),
        _LensField(key: 'city', label: 'City'),
        _LensField(
          key: 'pincode',
          label: 'Pincode',
          keyboardType: TextInputType.number,
        ),
      ];
    }
    return const [
      _LensField(key: 'name', label: 'Name'),
      _LensField(key: 'dob', label: 'Date of Birth'),
      _LensField(key: 'gender', label: 'Gender'),
      _LensField(
        key: 'aadhaar',
        label: 'Aadhaar Number',
        keyboardType: TextInputType.number,
      ),
    ];
  }

  @override
  void initState() {
    super.initState();
    _fields = _buildFields();
    for (final field in _fields) {
      _controllers[field.key] = TextEditingController();
    }
    _initCamera();
  }

  Future<void> _initCamera() async {
    try {
      await _camera?.dispose();
      _camera = null;

      final cameras = await availableCameras();
      if (!mounted) return;
      final cam = cameras.isEmpty
          ? null
          : cameras.firstWhere(
              (c) => c.lensDirection == CameraLensDirection.back,
              orElse: () => cameras.first,
            );
      if (cam == null) {
        setState(() {
          _initializing = false;
          _cameraError = 'No camera found on this device.';
        });
        return;
      }
      _camera = CameraController(
        cam,
        ResolutionPreset.high,
        enableAudio: false,
      );
      await _camera!.initialize();
      if (!mounted) return;
      setState(() {
        _initializing = false;
        _cameraError = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _initializing = false;
        _cameraError = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  @override
  void dispose() {
    _camera?.dispose();
    for (final controller in _controllers.values) {
      controller.dispose();
    }
    _zoom.dispose();
    super.dispose();
  }

  Future<void> _capture() async {
    final cam = _camera;
    if (cam == null || !cam.value.isInitialized || _capturing) return;

    setState(() => _capturing = true);
    try {
      final shot = await cam.takePicture();
      final bytes = await shot.readAsBytes();
      if (!mounted) return;

      // Free the camera while the review is open: keeps the preview from
      // re-logging/re-rendering and saves battery. Retake re-opens it.
      setState(() {
        _capturing = false;
        _bytes = bytes;
        _review = true;
        _processing = true;
        _lines = const [];
        _rawText = '';
      });
      await WidgetsBinding.instance.endOfFrame;
      try {
        await cam.dispose();
      } catch (_) {}
      if (identical(_camera, cam)) _camera = null;

      await _process(bytes);
    } catch (e) {
      if (!mounted) return;
      setState(() => _capturing = false);
      _snack('Capture failed: ${e.toString().replaceFirst('Exception: ', '')}');
    }
  }

  Future<void> _process(Uint8List bytes) async {
    final size = await _decodeSize(bytes);
    if (!mounted) return;
    if (size != null) setState(() => _imageSize = size);

    var raw = '';
    final lines = <AadhaarLensLine>[];
    final recognizer = TextRecognizer(script: TextRecognitionScript.latin);
    File? tmp;
    try {
      tmp = File(
        '${Directory.systemTemp.path}/aadhaar_lens_'
        '${DateTime.now().microsecondsSinceEpoch}.jpg',
      );
      await tmp.writeAsBytes(bytes, flush: true);

      final result = await recognizer.processImage(
        InputImage.fromFilePath(tmp.path),
      );
      raw = result.text;
      for (final block in result.blocks) {
        for (final line in block.lines) {
          final text = line.text.trim();
          if (text.isEmpty) continue;
          lines.add(AadhaarLensLine(text: text, box: line.boundingBox));
        }
      }
    } catch (e) {
      debugPrint('Aadhaar lens OCR failed: $e');
    } finally {
      await recognizer.close();
      try {
        await tmp?.delete();
      } catch (_) {}
    }

    if (!mounted) return;
    final values = widget.valuesBuilder(raw);
    setState(() {
      _rawText = raw;
      _lines = lines;
      _processing = false;
      for (final entry in values.entries) {
        final controller = _controllers[entry.key];
        if (controller != null && controller.text.trim().isEmpty) {
          controller.text = entry.value;
        }
      }
    });
  }

  Future<Size?> _decodeSize(Uint8List bytes) async {
    try {
      final buffer = await ui.ImmutableBuffer.fromUint8List(bytes);
      final descriptor = await ui.ImageDescriptor.encoded(buffer);
      final size = Size(
        descriptor.width.toDouble(),
        descriptor.height.toDouble(),
      );
      descriptor.dispose();
      buffer.dispose();
      return size;
    } catch (_) {
      return null;
    }
  }

  void _apply() {
    final bytes = _bytes;
    if (bytes == null) return;
    Navigator.of(context).pop(
      AadhaarLensResult(
        imageBytes: bytes,
        rawText: _rawText,
        values: {
          for (final field in _fields)
            field.key: (_controllers[field.key]?.text ?? '').trim(),
          if (widget.proof) 'proof_type': _proofType,
        },
      ),
    );
  }

  void _retake() {
    setState(() {
      _review = false;
      _bytes = null;
      _rawText = '';
      _lines = const [];
      _imageSize = null;
      _processing = false;
      _initializing = true;
      _cameraError = null;
      for (final controller in _controllers.values) {
        controller.clear();
      }
      _zoom.value = Matrix4.identity();
    });
    _initCamera();
  }

  void _snack(String message) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(message),
          behavior: SnackBarBehavior.floating,
        ),
      );
  }

  Future<void> _pickTextFor(String fieldKey) async {
    final texts = [
      for (final line in _lines)
        if (line.text.trim().isNotEmpty) line.text.trim(),
    ];
    if (texts.isEmpty) {
      _snack('No recognised text yet');
      return;
    }

    // Full text in one flow: press a word, drag to the last word you want.
    // Sheet drag/dismiss is disabled so the drag only selects text.
    final selected = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      enableDrag: false,
      isDismissible: false,
      showDragHandle: false,
      backgroundColor: Colors.transparent,
      builder: (_) => _TextSelectSheet(text: texts.join(' ')),
    );
    if (!mounted) return;
    if (selected == null || selected.trim().isEmpty) return;
    _controllers[fieldKey]?.text = selected.trim();
    setState(() {});
    FocusScope.of(context).unfocus();
  }

  void _zoomBy(double factor) {
    final viewport = _viewport;
    if (viewport == null) return;

    final current = _zoom.value;
    final currentScale = current.getMaxScaleOnAxis();
    final target = (currentScale * factor).clamp(1.0, 6.0);
    final actual = target / currentScale;
    if ((actual - 1).abs() < 0.001) return;

    final focal = Offset(viewport.width / 2, viewport.height / 2);
    final zoom = Matrix4.identity()
      ..translateByDouble(focal.dx, focal.dy, 0, 1)
      ..scaleByDouble(actual, actual, 1, 1)
      ..translateByDouble(-focal.dx, -focal.dy, 0, 1);
    _zoom.value = zoom.multiplied(current);
  }

  @override
  Widget build(BuildContext context) {
    if (!_review) return _captureScreen();

    final cleanTheme = Theme.of(context).copyWith(
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: const Color(0xFFF5F6F8),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        labelStyle: const TextStyle(
          fontSize: 12.5,
          color: AppColors.textSecondary,
        ),
        floatingLabelStyle: const TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: AppColors.primaryBlue,
        ),
        hintStyle: const TextStyle(
          fontSize: 13,
          color: AppColors.textTertiary,
        ),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide.none,
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide.none,
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(
            color: AppColors.primaryBlue,
            width: 1.4,
          ),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(
            color: AppColors.error,
            width: 1.2,
          ),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(
            color: AppColors.error,
            width: 1.4,
          ),
        ),
      ),
    );

    return Theme(
      data: cleanTheme,
      child: Scaffold(
        backgroundColor: const Color(0xFF0B1220),
        appBar: AppBar(
          backgroundColor: const Color(0xFF0B1220),
          foregroundColor: Colors.white,
          elevation: 0,
          scrolledUnderElevation: 0,
          title: Text(
            widget.title,
            style: const TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: Colors.white,
            ),
          ),
          actions: [
            IconButton(
              onPressed: _retake,
              tooltip: 'Retake',
              icon: const Icon(LucideIcons.camera, color: Colors.white),
            ),
          ],
        ),
        body: Column(
          children: [
            Expanded(child: _imageArea()),
            _panel(),
          ],
        ),
      ),
    );
  }

  // -------------------------------------------------------------- capture UI

  Widget _captureScreen() {
    final ready = _camera != null && _camera!.value.isInitialized;
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          if (ready)
            Positioned.fill(
              child: ExcludeSemantics(child: CameraPreview(_camera!)),
            )
          else
            Positioned.fill(
              child: Center(
                child: _initializing
                    ? const CircularProgressIndicator(color: Colors.white)
                    : Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _cameraError ?? 'Camera unavailable',
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white70),
                            ),
                            const SizedBox(height: 14),
                            OutlinedButton.icon(
                              onPressed: () {
                                setState(() {
                                  _initializing = true;
                                  _cameraError = null;
                                });
                                _initCamera();
                              },
                              icon: const Icon(LucideIcons.camera, size: 18),
                              label: const Text('Retry'),
                            ),
                          ],
                        ),
                      ),
              ),
            ),

          // Top bar. (Positioned: a non-positioned child would make the whole
          // Stack shrink-wrap to this row's height.)
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Row(
                  children: [
                    IconButton(
                      onPressed: () => Navigator.of(context).pop(),
                      icon: const Icon(
                        LucideIcons.arrowLeft,
                        color: Colors.white,
                      ),
                    ),
                    Expanded(
                      child: Text(
                        widget.title,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(width: 48),
                  ],
                ),
              ),
            ),
          ),

          // Shutter.
          Positioned(
            bottom: 34,
            left: 0,
            right: 0,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                GestureDetector(
                  onTap: ready && !_capturing ? _capture : null,
                  child: Container(
                    width: 72,
                    height: 72,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 4),
                    ),
                    padding: const EdgeInsets.all(5),
                    child: Container(
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: _capturing
                            ? Colors.white54
                            : AppColors.primaryBlue,
                      ),
                      child: _capturing
                          ? const Padding(
                              padding: EdgeInsets.all(18),
                              child: CircularProgressIndicator(
                                strokeWidth: 2.4,
                                color: Colors.white,
                              ),
                            )
                          : null,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Frame the Aadhaar card and tap',
                  style: TextStyle(color: Colors.white70, fontSize: 12),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // --------------------------------------------------------------- review UI

  Widget _imageArea() {
    return LayoutBuilder(
      builder: (context, constraints) {
        _viewport = constraints.biggest;
        final size = _imageSize;
        final bytes = _bytes;
        if (bytes == null) {
          return const Center(child: CircularProgressIndicator());
        }

        final dpr = MediaQuery.devicePixelRatioOf(context);
        final cacheWidth =
            (constraints.maxWidth * dpr).round().clamp(320, 1600);

        if (size == null) {
          return Stack(
            children: [
              Positioned.fill(
                child: Image.memory(
                  bytes,
                  fit: BoxFit.contain,
                  cacheWidth: cacheWidth,
                  filterQuality: FilterQuality.medium,
                ),
              ),
              if (_processing)
                const Center(
                  child: CircularProgressIndicator(color: Colors.white),
                ),
            ],
          );
        }

        final area = (Offset.zero & constraints.biggest).deflate(12);
        final fitted = applyBoxFit(BoxFit.contain, size, area.size);
        final dest = fitted.destination;
        final rect = Alignment.center.inscribe(dest, area);
        final sx = dest.width / size.width;
        final sy = dest.height / size.height;

        return Stack(
          children: [
            Positioned.fill(
              child: InteractiveViewer(
                transformationController: _zoom,
                minScale: 1,
                maxScale: 6,
                boundaryMargin: const EdgeInsets.all(80),
                child: RepaintBoundary(
                  child: SizedBox(
                    width: constraints.maxWidth,
                    height: constraints.maxHeight,
                    child: Stack(
                      children: [
                        Positioned.fromRect(
                          rect: rect,
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(18),
                            child: Image.memory(
                              bytes,
                              fit: BoxFit.fill,
                              gaplessPlayback: true,
                              cacheWidth: cacheWidth,
                              filterQuality: FilterQuality.medium,
                            ),
                          ),
                        ),
                        for (final line in _lines)
                          Positioned(
                            left: rect.left + line.box.left * sx,
                            top: rect.top + line.box.top * sy,
                            width: line.box.width * sx,
                            height: line.box.height * sy,
                            child: IgnorePointer(
                              child: Container(
                                decoration: BoxDecoration(
                                  color: const Color(0x332563EB),
                                  borderRadius: BorderRadius.circular(6),
                                  border: Border.all(
                                    color: const Color(0xFF60A5FA),
                                    width: 1.2,
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            if (_processing)
              const Positioned(
                top: 12,
                left: 0,
                right: 0,
                child: Center(child: _ProcessingChip()),
              ),
            Positioned(right: 12, bottom: 12, child: _zoomControls()),
          ],
        );
      },
    );
  }

  Widget _zoomControls() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        _zoomButton(Icons.add, () => _zoomBy(1.35)),
        const SizedBox(height: 8),
        _zoomButton(Icons.remove, () => _zoomBy(1 / 1.35)),
        const SizedBox(height: 8),
        _zoomButton(Icons.center_focus_strong, () {
          _zoom.value = Matrix4.identity();
        }),
      ],
    );
  }

  Widget _zoomButton(IconData icon, VoidCallback onTap) {
    return Material(
      color: const Color(0xB3111827),
      shape: const CircleBorder(),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: SizedBox(
          width: 40,
          height: 40,
          child: Icon(icon, size: 20, color: Colors.white),
        ),
      ),
    );
  }

  Widget _panel() {
    final maxPanelHeight = MediaQuery.sizeOf(context).height * 0.5;

    return Container(
      width: double.infinity,
      padding: EdgeInsets.fromLTRB(
        20,
        10,
        20,
        14 + MediaQuery.paddingOf(context).bottom,
      ),
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        boxShadow: [
          BoxShadow(
            color: Color(0x33111827),
            blurRadius: 30,
            offset: Offset(0, -10),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration: BoxDecoration(
                color: AppColors.border,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Container(
                width: 32,
                height: 32,
                decoration: BoxDecoration(
                  color: AppColors.primaryBlueSoft,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(
                  LucideIcons.scanLine,
                  size: 17,
                  color: AppColors.primaryBlue,
                ),
              ),
              const SizedBox(width: 10),
              const Expanded(
                child: Text(
                  'Review the details',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
              ),
              _statusChip(),
            ],
          ),
          const SizedBox(height: 12),
          if (widget.proof) ...[
            Row(
              children: [
                Expanded(
                  child: _proofChip('udid', 'UDID Card'),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _proofChip('certificate', 'Disability Certificate'),
                ),
              ],
            ),
            const SizedBox(height: 12),
          ],
          ConstrainedBox(
            constraints: BoxConstraints(maxHeight: maxPanelHeight),
            child: SingleChildScrollView(
              child: Column(
                children: [
                  for (var i = 0; i < _fields.length; i++) ...[
                    if (i > 0) const SizedBox(height: 10),
                    _field(_fields[i]),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: _processing ? null : _apply,
              icon: _processing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white70,
                      ),
                    )
                  : const Icon(LucideIcons.check, size: 18),
              label: Text(
                _processing
                    ? 'Reading text…'
                    : widget.proof
                        ? 'Use Proof'
                        : widget.front
                            ? 'Use Details'
                            : 'Save Address',
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _statusChip() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: _processing
            ? const Color(0xFFFFF7E6)
            : AppColors.successGreenSoft,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_processing) ...[
            const SizedBox(
              width: 10,
              height: 10,
              child: CircularProgressIndicator(strokeWidth: 1.4),
            ),
            const SizedBox(width: 5),
          ],
          Text(
            _processing ? 'Reading' : 'Lens',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              color: _processing
                  ? AppColors.warning
                  : AppColors.successGreen,
            ),
          ),
        ],
      ),
    );
  }

  Widget _proofChip(String value, String label) {
    final selected = _proofType == value;
    return GestureDetector(
      onTap: () => setState(() => _proofType = value),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 6),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: selected ? AppColors.primaryBlueSoft : AppColors.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? AppColors.primaryBlue : AppColors.border,
            width: selected ? 1.4 : 1,
          ),
        ),
        child: Text(
          label,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 12,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            color: selected ? AppColors.primaryBlue : AppColors.textSecondary,
          ),
        ),
      ),
    );
  }

  Widget _field(_LensField field) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Text(
              field.label,
              style: const TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: AppColors.textSecondary,
              ),
            ),
            const Spacer(),
            Material(
              color: AppColors.primaryBlueSoft,
              borderRadius: BorderRadius.circular(10),
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => _pickTextFor(field.key),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        LucideIcons.scanLine,
                        size: 16,
                        color: AppColors.primaryBlue,
                      ),
                      SizedBox(width: 5),
                      Text(
                        'Pick text',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: AppColors.primaryBlue,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 4),
        TextField(
          controller: _controllers[field.key],
          maxLines: field.maxLines,
          minLines: field.maxLines > 1 ? 2 : 1,
          keyboardType: field.keyboardType,
          style: const TextStyle(fontSize: 13.5, height: 1.35),
          decoration: InputDecoration(
            isDense: true,
            contentPadding:
                const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          ),
        ),
      ],
    );
  }
}

class _ProcessingChip extends StatelessWidget {
  const _ProcessingChip();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xCC111827),
        borderRadius: BorderRadius.circular(20),
      ),
      child: const Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 12,
            height: 12,
            child: CircularProgressIndicator(
              strokeWidth: 1.6,
              color: Colors.white,
            ),
          ),
          SizedBox(width: 8),
          Text(
            'Reading text…',
            style: TextStyle(color: Colors.white, fontSize: 12),
          ),
        ],
      ),
    );
  }
}

/// Google-Lens style continuous selection: press a word, drag to another
/// word, and everything in between stays selected until "Use selected text".
/// A magnifier follows the finger so the exact word is always visible.
class _TextSelectSheet extends StatefulWidget {
  final String text;

  const _TextSelectSheet({required this.text});

  @override
  State<_TextSelectSheet> createState() => _TextSelectSheetState();
}

class _TextSelectSheetState extends State<_TextSelectSheet> {
  late final List<String> _words = widget.text
      .split(RegExp(r'\s+'))
      .where((word) => word.isNotEmpty)
      .toList();
  late final List<GlobalKey> _keys =
      List.generate(_words.length, (_) => GlobalKey());
  final GlobalKey _sheetKey = GlobalKey();

  List<Rect> _rects = const [];
  bool _dragging = false;
  bool _moved = false;
  Offset? _downPosition;
  final ValueNotifier<Offset?> _finger = ValueNotifier(null);
  int? _anchor;
  int? _current;

  int? get _startIndex {
    final a = _anchor;
    final b = _current;
    if (a == null || b == null) return null;
    return a < b ? a : b;
  }

  int? get _endIndex {
    final a = _anchor;
    final b = _current;
    if (a == null || b == null) return null;
    return a < b ? b : a;
  }

  bool _isSelected(int index) {
    final start = _startIndex;
    final end = _endIndex;
    if (start == null || end == null) return false;
    return index >= start && index <= end;
  }

  Offset? _toLocal(Offset global) {
    final box = _sheetKey.currentContext?.findRenderObject() as RenderBox?;
    if (box == null) return null;
    return box.globalToLocal(global);
  }

  void _onPointerDown(PointerDownEvent event) {
    _dragging = true;
    _moved = false;
    _downPosition = event.position;
    _rects = _computeRects();
    _finger.value = _toLocal(event.position);
    final index = _hitTestExact(event.position);
    if (index == null) {
      setState(() {});
      return;
    }
    setState(() {
      // The start word stays fixed until Clear: later drags extend from it.
      _anchor ??= index;
      _current = index;
    });
  }

  void _onPointerMove(PointerMoveEvent event) {
    if (!_dragging || _anchor == null) return;
    if (!_moved) {
      final down = _downPosition;
      if (down == null || (event.position - down).distance < 4) return;
      _moved = true;
    }
    _finger.value = _toLocal(event.position);
    final index = _hitTestNearest(event.position);
    if (index != null && index != _current) {
      setState(() => _current = index);
    }
  }

  void _onPointerUp(PointerUpEvent event) {
    // Selection is intentionally kept after the finger lifts.
    if (!_moved) {
      final index = _hitTestExact(event.position);
      if (index != null) {
        setState(() {
          _anchor ??= index;
          _current = index;
        });
      }
    }
    setState(() => _dragging = false);
    _finger.value = null;
  }

  void _onPointerCancel(PointerCancelEvent event) {
    setState(() => _dragging = false);
    _finger.value = null;
  }

  void _clearSelection() {
    setState(() {
      _anchor = null;
      _current = null;
    });
  }

  @override
  void dispose() {
    _finger.dispose();
    super.dispose();
  }

  List<Rect> _computeRects() {
    final rects = <Rect>[];
    for (final key in _keys) {
      final box = key.currentContext?.findRenderObject() as RenderBox?;
      if (box == null) {
        rects.add(Rect.zero);
        continue;
      }
      rects.add(box.localToGlobal(Offset.zero) & box.size);
    }
    return rects;
  }

  int? _hitTestExact(Offset position) {
    for (var i = 0; i < _rects.length; i++) {
      if (_rects[i].inflate(2).contains(position)) return i;
    }
    return null;
  }

  /// During a drag the finger can drift outside the text block. In that case
  /// snap to the closest word so the selection keeps extending instead of
  /// stopping.
  int? _hitTestNearest(Offset position) {
    final exact = _hitTestExact(position);
    if (exact != null) return exact;

    int? nearest;
    var best = double.infinity;
    for (var i = 0; i < _rects.length; i++) {
      final rect = _rects[i];
      if (rect == Rect.zero) continue;
      final dx = position.dx - rect.center.dx;
      final dy = position.dy - rect.center.dy;
      final distance = dx * dx + dy * dy;
      if (distance < best) {
        best = distance;
        nearest = i;
      }
    }
    return nearest;
  }

  String get _result {
    final start = _startIndex;
    final end = _endIndex;
    if (start == null || end == null) return '';
    return _words.sublist(start, end + 1).join(' ');
  }

  @override
  Widget build(BuildContext context) {
    final start = _startIndex;
    final end = _endIndex;
    final count = (start == null || end == null) ? 0 : end - start + 1;

    return FractionallySizedBox(
      heightFactor: 0.82,
      child: LayoutBuilder(
        builder: (context, constraints) {
          return Stack(
            key: _sheetKey,
            children: [
              Positioned.fill(
                child: Container(
                  padding: EdgeInsets.fromLTRB(
                    20,
                    10,
                    20,
                    14 + MediaQuery.paddingOf(context).bottom,
                  ),
                  decoration: const BoxDecoration(
                    color: Colors.white,
                    borderRadius:
                        BorderRadius.vertical(top: Radius.circular(28)),
                  ),
                  child: Column(
                    children: [
                      Center(
                        child: Container(
                          width: 38,
                          height: 4,
                          decoration: BoxDecoration(
                            color: AppColors.border,
                            borderRadius: BorderRadius.circular(2),
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          const Icon(
                            LucideIcons.scanLine,
                            size: 18,
                            color: AppColors.primaryBlue,
                          ),
                          const SizedBox(width: 8),
                          const Expanded(
                            child: Text(
                              'Select text',
                              style: TextStyle(
                                fontSize: 15,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ),
                          if (count > 0)
                            TextButton(
                              onPressed: _clearSelection,
                              style: TextButton.styleFrom(
                                foregroundColor: AppColors.error,
                                minimumSize: const Size(0, 34),
                                padding:
                                    const EdgeInsets.symmetric(horizontal: 8),
                              ),
                              child: const Text(
                                'Clear',
                                style: TextStyle(fontSize: 12.5),
                              ),
                            ),
                          IconButton(
                            onPressed: () => Navigator.of(context).pop(),
                            icon: const Icon(LucideIcons.x, size: 20),
                          ),
                        ],
                      ),
                      const Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Start word se selection shuru hoti hai aur Clear '
                          'dabane tak wahi start rehta hai. Drag karke end '
                          'word tak lao; magnifier finger ke saath chalta hai.',
                          style: TextStyle(
                            fontSize: 12,
                            height: 1.4,
                            color: AppColors.textSecondary,
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Expanded(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.topLeft,
                          child: SizedBox(
                            width: constraints.maxWidth - 40,
                            child: Listener(
                              behavior: HitTestBehavior.opaque,
                              onPointerDown: _onPointerDown,
                              onPointerMove: _onPointerMove,
                              onPointerUp: _onPointerUp,
                              onPointerCancel: _onPointerCancel,
                              child: Wrap(
                                spacing: 0,
                                runSpacing: 2,
                                children: [
                                  for (var i = 0; i < _words.length; i++)
                                    Container(
                                      key: _keys[i],
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 2,
                                        vertical: 2,
                                      ),
                                      decoration: BoxDecoration(
                                        color: _isSelected(i)
                                            ? const Color(0x332563EB)
                                            : Colors.transparent,
                                      ),
                                      child: Text(
                                        _words[i],
                                        style: TextStyle(
                                          fontSize: 15,
                                          height: 1.5,
                                          color: _isSelected(i)
                                              ? AppColors.primaryBlue
                                              : AppColors.textPrimary,
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton(
                          onPressed: count == 0
                              ? null
                              : () => Navigator.of(context).pop(_result),
                          child: Text(
                            count == 0
                                ? 'Drag to select'
                                : 'Use selected text ($count)',
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (_dragging)
                ValueListenableBuilder<Offset?>(
                  valueListenable: _finger,
                  builder: (context, local, _) {
                    if (local == null) return const SizedBox.shrink();
                    return _magnifier(constraints.biggest, local);
                  },
                ),
            ],
          );
        },
      ),
    );
  }

  Widget _magnifier(Size bounds, Offset local) {
    const width = 112.0;
    const height = 72.0;
    const gap = 26.0;

    final left = (local.dx - width / 2)
        .clamp(6.0, (bounds.width - width - 6).clamp(6.0, double.infinity))
        .toDouble();
    final top = (local.dy - height - gap)
        .clamp(6.0, (bounds.height - height - 6).clamp(6.0, double.infinity))
        .toDouble();
    final center = Offset(left + width / 2, top + height / 2);

    return Positioned(
      left: left,
      top: top,
      child: IgnorePointer(
        child: RawMagnifier(
          size: const Size(width, height),
          magnificationScale: 1.9,
          focalPointOffset: local - center,
          clipBehavior: Clip.hardEdge,
          decoration: MagnifierDecoration(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
              side: const BorderSide(color: Colors.white, width: 2),
            ),
            shadows: const [
              BoxShadow(
                color: Color(0x40000000),
                blurRadius: 12,
                offset: Offset(0, 4),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
