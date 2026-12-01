import '../../core/lucide_icons.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/app_skeleton.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/section_header.dart';
import '../../services/api_service.dart';
import '../../core/utils/photo_utils.dart';
import 'package:image_picker/image_picker.dart';

class OperatorSetupPage extends StatefulWidget {
  final VoidCallback onComplete;

  final bool canGoBack;

  /// True when hosted inside a bottom sheet: no AppBar, the sheet header
  /// provides the close button.
  final bool embedded;

  const OperatorSetupPage({
    super.key,
    required this.onComplete,
    this.canGoBack = false,
    this.embedded = false,
  });

  @override
  State<OperatorSetupPage> createState() => _OperatorSetupPageState();
}

class _OperatorSetupPageState extends State<OperatorSetupPage> {
  bool _loading = true;
  bool _saving = false;
  String? _error;

  List<Map<String, dynamic>> _kits = [];

  // Kept only so an existing assignment's location stays on the record. The
  // setup form no longer shows state/city pickers.
  String? _selectedState;
  String? _selectedCity;
  final TextEditingController _eventController = TextEditingController();
  int? _selectedKitId;
  String? _selfieBase64;
  String? _selfieUrl;

  @override
  void initState() {
    super.initState();
    _loadDashboard();
  }

  @override
  void dispose() {
    _eventController.dispose();
    super.dispose();
  }

  Future<void> _loadDashboard() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final body = await ApiService.get('/operator/dashboard');
      if (!mounted) return;
      setState(() {
        _kits = ((body['kits'] as List?) ?? [])
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _selectedState = body['state']?.toString();
        _selectedCity = body['city']?.toString();
        final event = body['event'] as Map<String, dynamic>?;
        final savedEvent = event?['title']?.toString() ?? '';
        if (savedEvent.isNotEmpty) _eventController.text = savedEvent;
        _selectedKitId = body['kit_id'] != null
            ? (body['kit_id'] as num).toInt()
            : null;
        _selfieUrl =
            body['selfie_url']?.toString() ?? body['selfie']?.toString();
        _selfieBase64 = null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  // Camera / Gallery chunne ka menu
  Future<void> _showSelfieOptions() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(LucideIcons.camera),
              title: const Text('Take Photo'),
              onTap: () => Navigator.pop(ctx, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Choose from Gallery'),
              onTap: () => Navigator.pop(ctx, ImageSource.gallery),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (source != null) await _pickSelfie(source);
  }

  Future<void> _pickSelfie(ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(
        source: source,
        preferredCameraDevice: CameraDevice.front, // selfie camera
        imageQuality: 75,
        maxWidth: 1080,
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      if (!mounted) return;
      setState(() {
        _selfieBase64 = base64Encode(bytes);
        _selfieUrl = null;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Could not get the photo. Try again.');
    }
  }

  Future<void> _save() async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      String? selfieUrl = _selfieUrl;
      if (_selfieBase64 != null) {
        final up = await ApiService.post(
          '/operator/selfie',
          body: {'selfie_base64': _selfieBase64, 'mime_type': 'image/jpeg'},
        );
        selfieUrl = up['selfie_url']?.toString();
      }
      await ApiService.post(
        '/operator/self-assign',
        body: {
          // State/city are no longer asked for here; keep whatever the
          // operator already had on their assignment.
          'state': _selectedState,
          'city': _selectedCity,
          'event_name': _eventController.text.trim(),
          'kit_id': _selectedKitId,
          'selfie_url': selfieUrl,
        },
      );
      if (!mounted) return;
      widget.onComplete();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final content = _loading
        ? const SizedBox(
            height: 240,
            child: SkeletonList(
              rows: 3,
              padding: EdgeInsets.fromLTRB(24, 16, 24, 16),
            ),
          )
        : Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                            if (_error != null) ...[
                              errorHint(context, _error!),
                              const SizedBox(height: 20),
                            ],

                            TextFormField(
                        controller: _eventController,
                        decoration: const InputDecoration(
                          labelText: 'Event',
                          hintText: 'Type the event name (e.g. Diwali Camp)',
                        ),
                        textInputAction: TextInputAction.next,
                      ),
                      const SizedBox(height: 16),

                      DropdownButtonFormField<int>(
                        initialValue: _selectedKitId,
                        decoration: const InputDecoration(labelText: 'Kit'),
                        hint: const Text('Select kit'),
                        items: _kits
                            .map(
                              (k) => DropdownMenuItem<int>(
                                value: k['id'] != null
                                    ? (k['id'] as num).toInt()
                                    : null,
                                child: Text(
                                  k['name']?.toString() ?? 'Kit',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            )
                            .toList(),
                        isExpanded: true,
                        onChanged: (v) => setState(() => _selectedKitId = v),
                      ),
                      const SizedBox(height: 18),
                      const SectionHeader(title: 'Your photo'),
                      const SizedBox(height: 12),

                      Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          color: AppTheme.surface,
                          borderRadius: AppTheme.radiusCard,
                          boxShadow: AppTheme.cardShadow,
                        ),
                        child: Row(
                          children: [
                            if (_selfieBase64 != null)
                              ClipRRect(
                                borderRadius: BorderRadius.circular(16),
                                child: Image.memory(
                                  base64Decode(_selfieBase64!),
                                  width: 56,
                                  height: 56,
                                  fit: BoxFit.cover,
                                  errorBuilder: (_, _, _) =>
                                      _selfiePlaceholder(),
                                ),
                              )
                            else if (_selfieUrl != null &&
                                _selfieUrl!.isNotEmpty)
                              ClipRRect(
                                borderRadius: BorderRadius.circular(16),
                                child: Image.network(
                                  resolveMediaUrl(_selfieUrl),
                                  width: 56,
                                  height: 56,
                                  fit: BoxFit.cover,
                                  errorBuilder: (_, _, _) =>
                                      _selfiePlaceholder(),
                                ),
                              )
                            else
                              _selfiePlaceholder(),
                            const SizedBox(width: 12),
                            const Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Selfie',
                                    style: TextStyle(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  SizedBox(height: 2),
                                  Text(
                                    'Your photo for today\'s assignment '
                                    '(optional)',
                                    style: TextStyle(
                                      fontSize: 12,
                                      color: AppTheme.textSecondary,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            TextButton.icon(
                              onPressed: _saving ? null : _showSelfieOptions,
                              icon: const Icon(LucideIcons.camera, size: 18),
                              label: Text(
                                _selfieBase64 != null ? 'Change' : 'Add Selfie',
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              _saveBar(),
            ],
          );

    if (widget.embedded) {
      return PopScope(canPop: widget.canGoBack, child: content);
    }

    return PopScope(
      canPop: widget.canGoBack,
      child: Scaffold(
        appBar: widget.canGoBack
            ? AppBar(
                leading: IconButton(
                  icon: const Icon(LucideIcons.arrowLeft),
                  onPressed: () => Navigator.maybePop(context),
                ),
              )
            : null,
        body: SafeArea(child: SizedBox.expand(child: content)),
      ),
    );
  }

  /// Sticky footer: the save button stays visible while the form scrolls.
  Widget _saveBar() {
    return Container(
      decoration: const BoxDecoration(
        color: AppTheme.background,
        border: Border(top: BorderSide(color: AppTheme.divider)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 10),
          child: SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              onPressed: _saving ? null : _save,
              icon: _saving
                  ? const SkeletonBox(
                      width: 18,
                      height: 18,
                      borderRadius: 6,
                      baseColor: Colors.white24,
                      shineColor: Colors.white,
                    )
                  : const Icon(LucideIcons.arrowRight, size: 18),
              label: Text(_saving ? 'Saving...' : 'Save & Continue'),
            ),
          ),
        ),
      ),
    );
  }

  Widget _selfiePlaceholder() {
    return Container(
      width: 56,
      height: 56,
      decoration: BoxDecoration(
        color: AppTheme.surfaceSoft,
        borderRadius: BorderRadius.circular(16),
      ),
      child: const Icon(
        LucideIcons.user,
        color: AppTheme.textSecondary,
        size: 26,
      ),
    );
  }
}
