import 'dart:async';
import 'dart:convert';
import 'package:dropdown_search/dropdown_search.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/lucide_icons.dart';
import '../../core/constants/indian_locations.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/app_skeleton.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/section_header.dart';
import '../../core/utils/photo_utils.dart';
import '../../core/widgets/silky_scroll.dart';
import '../../services/api_service.dart';
import '../../services/local_registration_store.dart';
import '../../services/registration_sync_service.dart';
import 'aadhaar_lens_page.dart';
import 'camera_capture_page.dart';
import 'fingerprint_enroll_panel.dart';

enum _DocType { aadhaar, aadhaarBack, udid, disability }

class _PendingDoc {
  final _DocType type;
  final String label;
  final bool required;
  String? base64;
  String? name;

  String? _cachedB64;
  Uint8List? _cachedBytes;

  /// Decoded image bytes, cached so the preview does not re-decode on every rebuild.
  Uint8List? get bytes {
    final b = base64;
    if (b == null || b.isEmpty) return null;
    if (_cachedB64 != b) {
      try {
        _cachedBytes = base64Decode(b);
        _cachedB64 = b;
      } catch (_) {
        return null;
      }
    }
    return _cachedBytes;
  }

  _PendingDoc({
    required this.type,
    required this.label,
    required this.required,
  });
}

class AddBeneficiaryPage extends StatefulWidget {
  /// True when the form is hosted inside a bottom sheet instead of its own
  /// route: no AppBar, a drag handle, and it closes the sheet on "Done".
  final bool embedded;

  const AddBeneficiaryPage({super.key, this.embedded = false});

  @override
  State<AddBeneficiaryPage> createState() => _AddBeneficiaryPageState();
}

class _AddBeneficiaryPageState extends State<AddBeneficiaryPage> {
  final _formKey = GlobalKey<FormState>();
  final _fullNameController = TextEditingController();
  final _mobileController = TextEditingController();
  final _locationController = TextEditingController();
  final _cityController = TextEditingController();
  final _stateController = TextEditingController();
  final _dobController = TextEditingController();
  final _pincodeController = TextEditingController();
  final _aadhaarController = TextEditingController();
  final _disabilityPctController = TextEditingController();
  final _certNoController = TextEditingController();

  bool _ocrBusyProof = false;

  final List<_PendingDoc> _docs = [
    _PendingDoc(
      type: _DocType.aadhaar,
      label: 'Aadhaar Card (Front)',
      required: true,
    ),
    _PendingDoc(
      type: _DocType.aadhaarBack,
      label: 'Aadhaar Card (Back)',
      required: false,
    ),
    _PendingDoc(type: _DocType.udid, label: 'UDID Card', required: false),
    _PendingDoc(
      type: _DocType.disability,
      label: 'Disability Certificate',
      required: false,
    ),
  ];

  final List<Map<String, dynamic>> _ngos = [];
  String? _selectedNgoId;

  // Session-level caches so a re-opened registration sheet paints its
  // dropdowns immediately instead of waiting for prefs/network.
  static List<Map<String, dynamic>>? _ngoMemoryCache;
  static String? _areaMemoryCache;

  String? _gender;
  DateTime? _dob;
  bool _loading = false;
  Map<String, dynamic>? _created;
  List<CapturedFingerprint> _captured = [];
  bool _fingersReady = false;
  String? _photo;
  String? _photoBase64;
  bool _photoBusy = false;

  String? _selectedState;
  String? _selectedCity;

  // True while OCR is reading that side of the Aadhaar card.
  bool _ocrBusyFront = false;
  bool _ocrBusyBack = false;
  bool? _isLetter;

  // Templates fetched once when the page opens. Fingerprint scans compare
  // against this cache instead of downloading the whole biometric DB per scan.
  List<String> _knownTemplates = const [];

  // Bumped by "Register Next" so the fingerprint panel rebuilds fresh.
  int _formEpoch = 0;

  // 3-step wizard: 0 = Aadhaar + personal, 1 = disability, 2 = photo + fingers.
  int _step = 0;

  // Lets the operator save without fingerprints (scanner unavailable, bad
  // skin condition, or the finger is already registered elsewhere).
  bool _fingerprintBypassed = false;

  static const int requiredFingers = 3;

  static const List<String> _disabilityTypes = [
    'Locomotor / Orthopedic',
    'Visual Impairment',
    'Hearing Impairment',
    'Speech & Language',
    'Intellectual Disability',
    'Mental Illness',
    'Multiple Disabilities',
    'Cerebral Palsy',
    'Autism Spectrum Disorder',
    'Dwarfism',
    'Leprosy Cured',
    'Other',
  ];

  String? _disabilityType;

  // Occupation is a fixed dropdown. The last five options are broad, so the
  // operator can spell out the specifics in a follow-up text box.
  static const List<String> _occupationTypes = [
    'Housewife',
    'Unemployed',
    'PCO Booth',
    'Student',
    'Massage',
    'Business',
    'Professional',
    'Hawkors',
    'Local Small Stall',
    'Service /Job',
    'Retired',
  ];

  static const Set<String> _occupationNeedsDetail = {
    'Business',
    'Professional',
    'Hawkors',
    'Local Small Stall',
    'Service /Job',
  };

  String? _occupation;
  final _occupationDetailController = TextEditingController();

  bool get _showOccupationDetail =>
      _occupation != null && _occupationNeedsDetail.contains(_occupation);

  /// What actually lands in the `occupation` column: the chosen label, with
  /// the operator's specifics appended when they supplied any.
  String get _occupationValue {
    final base = (_occupation ?? '').trim();
    if (base.isEmpty) return '';
    final detail = _occupationDetailController.text.trim();
    return detail.isEmpty ? base : '$base - $detail';
  }

  @override
  void initState() {
    super.initState();
    // Paint whatever we already have from this session before the first frame.
    final cachedNgos = _ngoMemoryCache;
    if (cachedNgos != null && cachedNgos.isNotEmpty) {
      _ngos.addAll(cachedNgos);
    }
    final cachedArea = _areaMemoryCache;
    if (cachedArea != null && cachedArea.isNotEmpty) {
      _applyArea(cachedArea);
    }
    // Load after the sheet's entrance animation so no rebuild lands mid-slide.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      Future<void>.delayed(const Duration(milliseconds: 780), () {
        if (!mounted) return;
        _loadNgos();
        _prefillArea();
        _loadKnownTemplates();
      });
    });
  }

  /// One background fetch per app session (cached by the sync service).
  /// Without this the fingerprint panel used to fetch every enrolled template
  /// on each single scan.
  Future<void> _loadKnownTemplates() async {
    final templates = await RegistrationSyncService.cachedTemplates();
    if (!mounted || templates.isEmpty) return;
    setState(() => _knownTemplates = templates);
  }

  /// City/state default to the operator's own area, chosen on the Operator
  /// Details screen, so a registration only has to change them when the
  /// beneficiary lives somewhere else. The last known area is cached so this
  /// still works when the dashboard call fails.
  Future<void> _prefillArea() async {
    final prefs = await SharedPreferences.getInstance();
    _applyArea(prefs.getString('cached_operator_area'));

    final area = await ApiService.getOperatorArea();
    if (area == null) return;
    final json = jsonEncode({'city': area.city, 'state': area.state});
    await prefs.setString('cached_operator_area', json);
    _applyArea(json);
  }

  void _applyArea(String? raw) {
    if (raw == null || raw.isEmpty || !mounted) return;
    try {
      final map = jsonDecode(raw);
      if (map is! Map) return;
      _areaMemoryCache = raw;
      final city = (map['city'] ?? '').toString().trim();
      final state = (map['state'] ?? '').toString().trim();
      if (city.isEmpty && state.isEmpty) return;
      setState(() {
        if ((_selectedState == null || _selectedState!.isEmpty) &&
            state.isNotEmpty) {
          _selectedState = _matchState(state);
          _stateController.text = _selectedState ?? '';
        }
        if ((_selectedCity == null || _selectedCity!.isEmpty) &&
            city.isNotEmpty) {
          _selectedCity = _matchCity(_selectedState, city);
          _cityController.text = _selectedCity ?? '';
        }
      });
    } catch (_) {}
  }

  static String _normPlace(String value) => value
      .toLowerCase()
      .replaceAll('&', 'and')
      .replaceAll(RegExp(r'[^a-z0-9]'), '');

  static const Map<String, String> _stateAliases = {
    'orissa': 'Odisha',
    'pondicherry': 'Puducherry',
    'uttaranchal': 'Uttarakhand',
    'nctofdelhi': 'Delhi',
    'newdelhi': 'Delhi',
    'jammukashmir': 'Jammu and Kashmir',
    'dadranagarhavelianddamananddiu':
        'Dadra and Nagar Haveli and Daman and Diu',
    'dadranagarhaveli': 'Dadra and Nagar Haveli and Daman and Diu',
    'damananddiu': 'Dadra and Nagar Haveli and Daman and Diu',
    'andamannicobarislands': 'Andaman and Nicobar Islands',
  };

  String? _matchState(String? value) {
    if (value == null || value.trim().isEmpty) return null;
    final v = _normPlace(value);
    if (v.isEmpty) return null;

    final alias = _stateAliases[v];
    if (alias != null) return alias;

    for (final s in indianStates) {
      if (_normPlace(s) == v) return s;
    }

    // "Maharashtra State" / "Pune, Maharashtra" — accept a unique containment
    // instead of leaving the dropdown blank.
    final hits = indianStates.where((s) {
      final k = _normPlace(s);
      return k.length >= 4 &&
          v.length >= 4 &&
          (k.contains(v) || v.contains(k));
    }).toList();
    return hits.length == 1 ? hits.first : null;
  }

  /// Normalizes a city/town name for matching, dropping the suffixes the
  /// Aadhaar VTC row and the offline district list spell differently.
  static String _cityKey(String value) {
    var v = _normPlace(value);
    for (final suffix in const [
      'municipalcorporation',
      'municipalcouncil',
      'city',
      'nagar',
      'urban',
      'rural',
    ]) {
      if (v.length > suffix.length && v.endsWith(suffix)) {
        v = v.substring(0, v.length - suffix.length);
      }
    }
    return v;
  }

  String? _matchCity(String? state, String? value) {
    if (value == null || value.trim().isEmpty) return null;
    final list = state == null || state.trim().isEmpty
        ? indianCities
        : citiesForState(state);
    final q = _cityKey(value);
    if (q.isEmpty) return null;

    for (final c in list) {
      if (_cityKey(c) == q) return c;
    }

    // "Pune City" ↔ "Pune", "Kothrud" ↔ "Kothrud" — only when unambiguous.
    final hits = list.where((c) {
      final k = _cityKey(c);
      return k.length >= 4 &&
          q.length >= 4 &&
          (k.contains(q) || q.contains(k));
    }).toList();
    return hits.length == 1 ? hits.first : null;
  }

  /// Captures the beneficiary's photo with the plain camera (no document scan
  /// effect) and stores it small enough to keep in the record's `photo` column.
  Future<void> _pickPhoto() async {
    final bytes = await Navigator.push<Uint8List>(
      context,
      MaterialPageRoute(
        builder: (_) => const CameraCapturePage(
          hint: 'Frame the face and capture',
          captureLabel: 'Capture Photo',
        ),
      ),
    );
    if (bytes == null || bytes.isEmpty || !mounted) return;
    setState(() => _photoBusy = true);
    try {
      final dataUrl = await compute(photoDataUrl, bytes);
      if (!mounted) return;
      final comma = dataUrl.indexOf(',');
      setState(() {
        _photo = dataUrl;
        _photoBase64 = comma == -1 ? dataUrl : dataUrl.substring(comma + 1);
      });
    } catch (e) {
      if (!mounted) return;
      showAppSnackbar(context, 'Could not use that photo: $e', error: true);
    } finally {
      if (mounted) setState(() => _photoBusy = false);
    }
  }

  Widget _photoSection() {
    final has = _photo != null && _photo!.isNotEmpty;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F8FA),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          GestureDetector(
            onTap: (_created != null) || _photoBusy ? null : _pickPhoto,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(16),
                  child: has
                      ? Image.memory(
                          dataUrlBytes(_photo!),
                          width: 84,
                          height: 84,
                          fit: BoxFit.cover,
                          gaplessPlayback: true,
                          errorBuilder: (_, _, _) =>
                              const PhotoPlaceholder(size: 84),
                        )
                      : const PhotoPlaceholder(size: 84),
                ),
                Positioned(
                  right: -4,
                  bottom: -4,
                  child: Container(
                    width: 26,
                    height: 26,
                    decoration: BoxDecoration(
                      color: AppColors.primaryBlue,
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 2),
                    ),
                    child: const Icon(
                      LucideIcons.camera,
                      size: 13,
                      color: Colors.white,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  has ? 'Photo added' : 'Add a photo',
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 2),
                const Text(
                  'Optional · helps identify the beneficiary',
                  style: TextStyle(
                    fontSize: 11.5,
                    color: AppColors.textSecondary,
                  ),
                ),
                const SizedBox(height: 8),
                ElevatedButton.icon(
                  onPressed: (_created != null) || _photoBusy
                      ? null
                      : _pickPhoto,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primaryBlueSoft,
                    foregroundColor: AppColors.addBeneficiaryText,
                    disabledBackgroundColor:
                        AppColors.primaryBlueSoft.withValues(alpha: 0.5),
                    disabledForegroundColor:
                        AppColors.addBeneficiaryText.withValues(alpha: 0.5),
                    minimumSize: const Size(0, 36),
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  icon: _photoBusy
                      ? const SkeletonBox(
                          width: 14,
                          height: 14,
                          borderRadius: 7,
                          baseColor: Color(0x262563EB),
                          shineColor: Color(0xFF2563EB),
                        )
                      : Icon(
                          has ? LucideIcons.camera : LucideIcons.userCircle,
                          size: 16,
                        ),
                  label: Text(
                    has ? 'Replace Photo' : 'Add Photo',
                    style: const TextStyle(fontSize: 12.5),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  void dispose() {
    _fullNameController.dispose();
    _mobileController.dispose();
    _occupationDetailController.dispose();
    _locationController.dispose();
    _cityController.dispose();
    _stateController.dispose();
    _dobController.dispose();
    _pincodeController.dispose();
    _aadhaarController.dispose();
    _disabilityPctController.dispose();
    _certNoController.dispose();
    super.dispose();
  }

  // NGOs for the dropdown. The operator picks which organization the new
  // member belongs to. The last list is cached so the dropdown still works
  // when the server is slow or unreachable — registration must never block on
  // it. Maps each element so a raw List<dynamic> from the server never trips a
  // List<Map<String, dynamic>> cast.
  Future<void> _loadNgos() async {
    final prefs = await SharedPreferences.getInstance();
    final cached = prefs.getString('cached_ngo_options');
    if (cached != null && cached.isNotEmpty) {
      try {
        final decoded = jsonDecode(cached);
        if (decoded is List && decoded.isNotEmpty && mounted) {
          final mapped = decoded
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
          _ngoMemoryCache = mapped;
          if (!_sameNgos(_ngos, mapped)) {
            setState(() {
              _ngos
                ..clear()
                ..addAll(mapped);
            });
          }
        }
      } catch (_) {}
    }

    try {
      final list = await ApiService.getList('/ngos/options');
      if (!mounted) return;
      final mapped =
          list.map((e) => Map<String, dynamic>.from(e)).toList();
      _ngoMemoryCache = mapped;
      if (!_sameNgos(_ngos, mapped)) {
        setState(() {
          _ngos
            ..clear()
            ..addAll(mapped);
        });
      }
      await prefs.setString('cached_ngo_options', jsonEncode(mapped));
    } catch (_) {
      // Dropdown falls back to the cached list (or stays empty offline).
    }
  }

  bool _sameNgos(List<Map<String, dynamic>> a, List<Map<String, dynamic>> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i]['id']?.toString() != b[i]['id']?.toString() ||
          a[i]['name']?.toString() != b[i]['name']?.toString()) {
        return false;
      }
    }
    return true;
  }

  // Dropdown items. ngos.id is a UUID string (never an int), so the value is
  // kept as text and de-duplicated so the dropdown never sees a duplicate value.
  List<String> _ngoItems() {
    final seen = <String>{};

    for (final n in _ngos) {
      final id = n['id']?.toString().trim() ?? '';
      final name = n['name']?.toString().trim() ?? '';

      if (id.isEmpty || name.isEmpty) continue;

      seen.add(id);
    }

    return seen.toList();
  }

  Set<String> _ngoIdSet() => {
    for (final n in _ngos)
      if ((n['id']?.toString() ?? '') case final String id when id.isNotEmpty)
        id,
  };

  String _ngoName(String id) {
    for (final ngo in _ngos) {
      if (ngo['id']?.toString() == id) {
        return ngo['name']?.toString() ?? id;
      }
    }
    return id;
  }

  /// Clean, searchable bottom-sheet picker used by every dropdown.
  PopupProps<String> _stringSheet(String title) {
    return PopupProps<String>.modalBottomSheet(
      showSearchBox: true,
      title: Text(title),
      searchFieldProps: const TextFieldProps(
        decoration: InputDecoration(hintText: 'Search'),
      ),
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(context).height * 0.6,
      ),
    );
  }

  static String _formatDob(DateTime d) =>
      '${d.day.toString().padLeft(2, '0')}/${d.month.toString().padLeft(2, '0')}/${d.year}';

  DateTime? _parseOcrDob(String value) {
    final match = RegExp(
      r'^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$',
    ).firstMatch(value.trim());

    if (match == null) return null;

    final day = int.tryParse(match.group(1)!);
    final month = int.tryParse(match.group(2)!);
    final year = int.tryParse(match.group(3)!);

    if (day == null || month == null || year == null) {
      return null;
    }

    final date = DateTime(year, month, day);

    // Reject invalid dates (e.g. 31/02/2000 rolling over to March).
    if (date.year != year || date.month != month || date.day != day) {
      return null;
    }

    return date;
  }

  /// The vision model returns DOB as YYYY-MM-DD; accept that next to the
  /// DD/MM/YYYY the on-device parser produces.
  DateTime? _parseAiDob(String value) {
    final match = RegExp(
      r'^(\d{4})-(\d{1,2})-(\d{1,2})',
    ).firstMatch(value.trim());
    if (match == null) return null;

    final year = int.tryParse(match.group(1)!);
    final month = int.tryParse(match.group(2)!);
    final day = int.tryParse(match.group(3)!);
    if (year == null || month == null || day == null) return null;

    final date = DateTime(year, month, day);
    if (date.year != year || date.month != month || date.day != day) {
      return null;
    }
    return date;
  }

  Future<void> _pickDob() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _dob ?? DateTime(now.year - 30),
      firstDate: DateTime(1900),
      lastDate: now,
    );
    if (picked != null) {
      setState(() {
        _dob = picked;
        _dobController.text = _formatDob(picked);
      });
    }
  }

  _PendingDoc _doc(_DocType t) => _docs.firstWhere((d) => d.type == t);

  String? _normalizeGender(String raw) {
    switch (raw.trim().toLowerCase()) {
      case 'male':
      case 'm':
        return 'Male';
      case 'female':
      case 'f':
        return 'Female';
      case 'transgender':
        return 'Transgender';
      case 'other':
        return 'Other';
    }
    return null;
  }

  // ------------------------------------------------------------
  // AADHAAR: CAPTURE + OCR (all on this page)
  // ------------------------------------------------------------

  /// Opens the Lens-style camera + review for one side. The page captures the
  /// photo, reads it on-device, shows the highlight boxes / editable fields and
  /// returns the reviewed values.
  Future<void> _captureAadhaarSide({required bool front}) async {
    if (!mounted) return;

    setState(() {
      if (front) {
        _ocrBusyFront = true;
      } else {
        _ocrBusyBack = true;
      }
    });

    AadhaarLensResult? result;
    try {
      result = await openAadhaarLens(
        context,
        front: front,
        title: front ? 'Scan Aadhaar (front)' : 'Scan Aadhaar (back)',
        valuesBuilder: (rawText) {
          if (front) {
            return {
              'name': _extractName(rawText) ?? '',
              'dob': _extractDob(rawText) ?? '',
              'gender': _extractGender(rawText) ?? '',
              'aadhaar': _extractAadhaar(rawText) ?? '',
            };
          }
          final cityState = _extractCityState(rawText);
          return {
            'address': _extractAddress(rawText) ?? '',
            'state': cityState.state ?? '',
            'city': cityState.city ?? '',
            'pincode': RegExp(r'\b\d{6}\b').firstMatch(rawText)?.group(0) ??
                '',
          };
        },
      );
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _ocrBusyFront = false;
        _ocrBusyBack = false;
      });
      showAppSnackbar(
        context,
        'Could not open the Aadhaar scanner: ${e.toString().replaceFirst('Exception: ', '')}',
        error: true,
      );
      return;
    }

    if (!mounted) return;

    if (result == null) {
      setState(() {
        _ocrBusyFront = false;
        _ocrBusyBack = false;
      });
      return;
    }

    final reviewed = result;

    setState(() {
      final doc = _doc(front ? _DocType.aadhaar : _DocType.aadhaarBack);
      doc.base64 = base64Encode(reviewed.imageBytes);
      doc.name = front ? 'aadhaar_front.jpg' : 'aadhaar_back.jpg';
      if (front) _isLetter = null;
      _ocrBusyFront = false;
      _ocrBusyBack = false;
    });

    if (front) {
      final letter = _extractLetterAddress(reviewed.rawText);
      _applyFrontFields(
        name: _extractName(reviewed.rawText),
        dobText: _extractDob(reviewed.rawText),
        gender: _extractGender(reviewed.rawText),
        aadhaar: _extractAadhaar(reviewed.rawText),
        letter: letter,
        ai: null,
      );
      if (!mounted) return;

      setState(() {
        final nameText = (reviewed.values['name'] ?? '').trim();
        if (nameText.isNotEmpty) _fullNameController.text = nameText;

        final dobValue = (reviewed.values['dob'] ?? '').trim();
        final dobDate = dobValue.isEmpty
            ? null
            : (_parseOcrDob(dobValue) ?? _parseAiDob(dobValue));
        if (dobDate != null) {
          _dob = dobDate;
          _dobController.text = _formatDob(dobDate);
        }

        final genderValue = _normalizeGender(reviewed.values['gender'] ?? '');
        if (genderValue != null) _gender = genderValue;

        final number =
            (reviewed.values['aadhaar'] ?? '').replaceAll(RegExp(r'\D'), '');
        if (number.length == 12 && _isValidAadhaarNumber(number)) {
          _aadhaarController.text = number;
        }
      });

      showAppSnackbar(
        context,
        letter != null
            ? 'Details captured. Back side not needed.'
            : 'Details captured. Please verify them.',
        success: true,
      );
    } else {
      final address = (reviewed.values['address'] ?? '').trim();
      final state = (reviewed.values['state'] ?? '').trim();
      final city = (reviewed.values['city'] ?? '').trim();
      final pincode = (reviewed.values['pincode'] ?? '').trim();

      _applyBackFields(
        address: address.isEmpty ? null : address,
        cityState: (
          city: city.isEmpty ? null : city,
          state: state.isEmpty ? null : state,
        ),
        pincode: pincode.isEmpty ? null : pincode,
        ai: null,
      );

      showAppSnackbar(
        context,
        'Address captured. Please verify it.',
        success: true,
      );
    }
  }

  /// Fills the personal fields from the local read, overriding with AI values
  /// when the vision model was asked and returned something.
  void _applyFrontFields({
    required String? name,
    required String? dobText,
    required String? gender,
    required String? aadhaar,
    required ({
      String address,
      String? city,
      String? state,
      String? pin,
      String? mobile
    })? letter,
    required Map<String, dynamic>? ai,
  }) {
    String? aiStr(String key) {
      final v = ai?[key]?.toString().trim();
      return (v == null || v.isEmpty) ? null : v;
    }

    final finalName = aiStr('name') ?? name;
    final finalGender = aiStr('gender') ?? gender;
    final finalAadhaar =
        (aiStr('aadhaar_number') ?? aadhaar)?.replaceAll(RegExp(r'\D'), '');

    final aiDob = aiStr('dob');
    final dobDate = aiDob != null
        ? (_parseAiDob(aiDob) ?? _parseOcrDob(aiDob))
        : (dobText != null ? _parseOcrDob(dobText) : null);

    final aiAddress = aiStr('address_line_1');
    final address = aiAddress ?? letter?.address;
    final cityState =
        address == null ? null : _extractCityState(address);
    final pin = aiStr('pincode') ??
        letter?.pin ??
        (address == null
            ? null
            : RegExp(r'\b\d{6}\b').firstMatch(address)?.group(0));
    // The printed VTC / District rows are far more reliable than guessing the
    // city from the address text.
    final city =
        aiStr('vtc') ?? aiStr('district') ?? letter?.city ?? cityState?.city;
    final state = aiStr('state') ?? letter?.state ?? cityState?.state;

    setState(() {
      _ocrBusyFront = false;
      _isLetter = letter != null || aiAddress != null;

      // A letter carries the address, so the back side is not needed.
      if (_isLetter == true) {
        final back = _doc(_DocType.aadhaarBack);
        back.base64 = null;
        back.name = null;
      }

      if (finalName != null && finalName.isNotEmpty) {
        _fullNameController.text = finalName;
      }
      if (dobDate != null) {
        _dob = dobDate;
        _dobController.text = _formatDob(dobDate);
      }
      if (finalGender != null) {
        final g = _normalizeGender(finalGender);
        if (g != null) _gender = g;
      }
      if (finalAadhaar != null &&
          finalAadhaar.length == 12 &&
          _isValidAadhaarNumber(finalAadhaar)) {
        _aadhaarController.text = finalAadhaar;
      }
      if (address != null && address.isNotEmpty) {
        _locationController.text = address;
      }
      if (city != null) {
        final match = _matchCity(state, city) ??
            _matchCity(state, aiStr('district')) ??
            _matchCity(state, cityState?.city);
        if (match != null) {
          _selectedCity = match;
          _cityController.text = match;
        }
      }
      final stateMatch = _matchState(state);
      if (stateMatch != null) {
        _selectedState = stateMatch;
        _stateController.text = stateMatch;
      }
      if (pin != null && pin.isNotEmpty) {
        _pincodeController.text = pin;
      }
      if (letter?.mobile != null &&
          _mobileController.text.trim().isEmpty) {
        _mobileController.text = letter!.mobile!;
      }
    });
  }

  /// Fills the address block from the local read, overriding with AI values
  /// when the vision model was asked and returned something.
  void _applyBackFields({
    required String? address,
    required ({String? city, String? state})? cityState,
    required Map<String, dynamic>? ai,
    String? pincode,
  }) {
    String? aiStr(String key) {
      final v = ai?[key]?.toString().trim();
      return (v == null || v.isEmpty) ? null : v;
    }

    final aiAddress = aiStr('address_line_1');
    final finalAddress = aiAddress ?? address;
    final parsed = finalAddress == null
        ? null
        : _extractCityState(finalAddress);
    // Explicit picks from the lens panel win over text parsing.
    final city = aiStr('vtc') ??
        aiStr('district') ??
        cityState?.city ??
        parsed?.city;
    final state = aiStr('state') ?? cityState?.state ?? parsed?.state;
    final pin = aiStr('pincode') ??
        ((pincode ?? '').trim().isNotEmpty
            ? pincode!.trim()
            : (finalAddress == null
                ? null
                : RegExp(r'\b\d{6}\b')
                    .firstMatch(finalAddress)
                    ?.group(0)));

    setState(() {
      _ocrBusyBack = false;
      if (finalAddress != null && finalAddress.isNotEmpty) {
        _locationController.text = finalAddress;
      }
      if (pin != null &&
          pin.isNotEmpty &&
          _pincodeController.text.trim().isEmpty) {
        _pincodeController.text = pin;
      }
      if (city != null) {
        final match = _matchCity(state, city) ??
            _matchCity(state, aiStr('district')) ??
            _matchCity(state, parsed?.city);
        if (match != null) {
          _selectedCity = match;
          _cityController.text = match;
        }
      }
      final stateMatch = _matchState(state);
      if (stateMatch != null) {
        _selectedState = stateMatch;
        _stateController.text = stateMatch;
      }
    });
  }

  // ---------------- OCR text parsing ----------------
  bool _isValidAadhaarNumber(String number) {
    if (number.length != 12) return false;

    // VID generally starts with 1 and is also 16 digits,
    // so 12 digit requirement itself removes most VID cases.

    // Reject obviously invalid repeated numbers
    if (RegExp(r'^(\d)\1{11}$').hasMatch(number)) {
      return false;
    }

    // Aadhaar cannot start with 0 or 1
    if (number.startsWith('0') || number.startsWith('1')) {
      return false;
    }

    return true;
  }

  List<String> _lines(String text) =>
      text.split('\n').map((e) => e.trim()).where((e) => e.isNotEmpty).toList();

  /// 12-digit Aadhaar number, returned as digits only.
  /// 12-digit Aadhaar number, returned as digits only.
  String? _extractAadhaar(String text) {
    final lines = _lines(text);

    // VID wali lines (aur uske aas-paas ke 16-digit numbers) hata do.
    final vidLabel = RegExp(r'\bvid\b', caseSensitive: false);
    final candidates = lines.where((l) => !vidLabel.hasMatch(l)).toList();

    // 4-4-4 format, lekin uske aage/peeche aur 4-digit group nahi hona chahiye.
    final grouped = RegExp(r'(?<![\d])(\d{4})\s(\d{4})\s(\d{4})(?!\s?\d)');

    final found = <String, int>{};

    for (final line in candidates) {
      final normalized = line
          .replaceAll(RegExp(r'[^0-9 ]'), ' ')
          .replaceAll(RegExp(r'\s+'), ' ')
          .trim();

      for (final m in grouped.allMatches(normalized)) {
        final number = '${m.group(1)}${m.group(2)}${m.group(3)}';
        if (_isValidAadhaarNumber(number)) {
          found[number] = (found[number] ?? 0) + 1;
        }
      }
    }

    if (found.isNotEmpty) {
      final sorted = found.entries.toList()
        ..sort((a, b) => b.value.compareTo(a.value));
      return sorted.first.key;
    }

    for (final line in candidates) {
      for (final m in RegExp(r'(?<!\d)\d{12}(?!\d)').allMatches(line)) {
        final number = m.group(0)!;
        if (_isValidAadhaarNumber(number)) return number;
      }
    }

    return null;
  }

  String? _extractDob(String text) {
    final loose = RegExp(
      r'[\dOoIl]{1,2}\s*[\/\-.]\s*[\dOoIl]{1,2}\s*[\/\-.]\s*[\dOoIl]{4}',
    );
    final fixed = text.replaceAllMapped(loose, (m) {
      return m
          .group(0)!
          .replaceAll(RegExp(r'\s+'), '')
          .replaceAll(RegExp(r'[Oo]'), '0')
          .replaceAll(RegExp(r'[Il]'), '1');
    });
    final lines = _lines(fixed);
    final dateRegex = RegExp(
      r'(?<!\d)(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](19|20)\d{2}(?!\d)',
    );

    final dobLabel = RegExp(
      r'(d[o0]b|d\.o\.b|birth|year\s*of)',
      caseSensitive: false,
    );
    final excludeLabel = RegExp(
      r'(issued|details\s*as\s*on|enrol|generated|printed|download)',
      caseSensitive: false,
    );

    bool valid(String s) {
      final d = _parseOcrDob(s);
      if (d == null) return false;
      final now = DateTime.now();
      return d.isBefore(now) && now.year - d.year <= 120;
    }

    // 1. DOB label wali line par date (excludeLabel ignore, label pakka hai).
    for (final line in lines) {
      if (!dobLabel.hasMatch(line)) continue;
      for (final m in dateRegex.allMatches(line)) {
        if (valid(m.group(0)!)) return m.group(0);
      }
    }

    for (var i = 0; i < lines.length; i++) {
      if (!dobLabel.hasMatch(lines[i])) continue;
      for (var j = i + 1; j <= i + 2 && j < lines.length; j++) {
        if (excludeLabel.hasMatch(lines[j])) continue;
        final m = dateRegex.firstMatch(lines[j]);
        if (m != null && valid(m.group(0)!)) return m.group(0);
      }
    }

    // 3. Label nahi mila: Male/Female line ke aas-paas (upar 3 lines) ki date.
    final genderIdx = lines.indexWhere(
      (l) => RegExp(
        r'\b(male|female|transgender)\b',
        caseSensitive: false,
      ).hasMatch(l),
    );
    if (genderIdx != -1) {
      final from = genderIdx - 3 < 0 ? 0 : genderIdx - 3;
      for (var i = genderIdx; i >= from; i--) {
        if (excludeLabel.hasMatch(lines[i])) continue;
        final m = dateRegex.firstMatch(lines[i]);
        if (m != null && valid(m.group(0)!)) return m.group(0);
      }
    }

    final found = <DateTime, String>{};
    for (final line in lines) {
      if (excludeLabel.hasMatch(line)) continue;
      for (final m in dateRegex.allMatches(line)) {
        final s = m.group(0)!;
        if (!valid(s)) continue;
        found[_parseOcrDob(s)!] = s;
      }
    }
    if (found.isEmpty) {
      final yob = RegExp(
        r'(?:year\s*of\s*birth|yob)\s*[:\-]?\s*((?:19|20)\d{2})',
        caseSensitive: false,
      ).firstMatch(text);
      if (yob != null) return '01/01/${yob.group(1)}';
      return null;
    }
    final oldest = found.keys.reduce((a, b) => a.isBefore(b) ? a : b);
    return found[oldest];
  }

  String? _extractGender(String text) {
    final lower = text.toLowerCase();
    if (lower.contains('transgender')) return 'Transgender';
    if (lower.contains('female')) return 'Female';
    if (lower.contains('male')) return 'Male';
    return null;
  }

  String _titleCase(String s) => s
      .split(RegExp(r'\s+'))
      .map(
        (w) =>
            w.isEmpty ? w : w[0].toUpperCase() + w.substring(1).toLowerCase(),
      )
      .join(' ');

  String? _extractName(String text) {
    final lines = _lines(text);

    final ignored = RegExp(
      r'\b(government|india|unique|identification|authority|aadhaar|aadhar|'
      r'uidai|male|female|transgender|dob|birth|year|aam|aadmi|adhikar|mera|'
      r'meri|pehchaan|help|www|vid|enrolment|enrollment|download|address|'
      r'signature|issue|issued|father|mother|husband)\b',
      caseSensitive: false,
    );
    final relation = RegExp(r'^\s*[sdwc]\s*[\/.]\s*o\b', caseSensitive: false);
    final wordOk = RegExp(r"^[A-Za-z][A-Za-z.'-]*$");

    bool looksLikeName(String line, {int minWords = 1}) {
      if (line.length < 3) return false;
      if (RegExp(r'\d').hasMatch(line)) return false;
      if (ignored.hasMatch(line) || relation.hasMatch(line)) return false;
      final words = line.split(RegExp(r'\s+'));
      if (words.length < minWords || words.length > 6) return false;
      return words.every(wordOk.hasMatch);
    }

    String tidy(String s) => s == s.toUpperCase() ? _titleCase(s) : s;

    // 1. Anchor on the DOB line, else the gender line.
    var anchor = lines.indexWhere(
      (l) => RegExp(
        r'(date\s*of\s*birth|dob|d\.o\.b|year\s*of\s*birth)',
        caseSensitive: false,
      ).hasMatch(l),
    );
    if (anchor == -1) {
      anchor = lines.indexWhere(
        (l) => RegExp(
          r'\b(male|female|transgender)\b',
          caseSensitive: false,
        ).hasMatch(l),
      );
    }
    if (anchor > 0) {
      for (var i = anchor - 1; i >= 0 && i >= anchor - 3; i--) {
        if (looksLikeName(lines[i])) return tidy(lines[i]);
      }
    }

    // 2. Fallback: first clean line with at least two words.
    for (final line in lines) {
      if (looksLikeName(line, minWords: 2)) return tidy(line);
    }
    return null;
  }

  String _cleanAddress(String raw) {
    var s = raw.replaceAll(RegExp(r'\s+'), ' ').trim();

    s = s.replaceFirst(
      RegExp(r'^address\s*[:\-]?\s*', caseSensitive: false),
      '',
    );
    final withoutRelation = s.replaceFirst(
      RegExp(
        r'^[sdwc]\s*[\/\\|Il.]\s*[o0]\b\.?\s*[:\-]?\s*[^,]{0,40},\s*',
        caseSensitive: false,
      ),
      '',
    );
    // Keep the stripped version only if enough address is left.
    if (withoutRelation.length >= 10) s = withoutRelation;

    return s.replaceAll(RegExp(r'^[,\s]+|[,\s]+$'), '');
  }

  String? _extractAddress(String text) {
    final allLines = _lines(text);

    if (allLines.isEmpty) return null;

    final junk = RegExp(
      r'uidai|www\.|help@|\bvid\b|'
      r'\d{4}\s*\d{4}\s*\d{4}|'
      r'toll\s*free|\b1947\b|'
      r'unique identification authority|'
      r'government of india',
      caseSensitive: false,
    );

    final lines = allLines.where((l) => !junk.hasMatch(l)).toList();

    if (lines.isEmpty) return null;

    // Only use "Address" as the starting point.
    int start = -1;

    for (var i = 0; i < lines.length; i++) {
      final lower = lines[i].toLowerCase().trim();

      if (lower == 'address' ||
          lower.startsWith('address:') ||
          lower.startsWith('address -') ||
          lower.startsWith('address ')) {
        start = i;
        break;
      }
    }

    // Address label nahi mila to guess mat karo.
    if (start == -1) return null;

    final addressLines = <String>[];

    for (var i = start + 1; i < lines.length; i++) {
      var line = lines[i].trim();

      if (line.isEmpty) continue;

      final lower = line.toLowerCase();

      // S/O, D/O, W/O, C/O ko completely ignore karo.
      if (RegExp(
        r'^\s*(s/o|d/o|w/o|c/o)\b',
        caseSensitive: false,
      ).hasMatch(line)) {
        continue;
      }

      // Agar same line me S/O hai, usko remove karo.
      line = line
          .replaceFirst(
            RegExp(
              r'^\s*(s/o|d/o|w/o|c/o)\s+[^,]+[,]?\s*',
              caseSensitive: false,
            ),
            '',
          )
          .trim();

      if (line.isEmpty) continue;

      // Footer text
      if (lower.contains('uidai') ||
          lower.contains('unique identification') ||
          lower.contains('toll free') ||
          lower.contains('help@') ||
          lower.contains('www.')) {
        break;
      }

      // Aadhaar / VID number ko address me mat lo.
      if (RegExp(
        r'\bvid\b|\b\d{4}\s*\d{4}\s*\d{4}\b',
        caseSensitive: false,
      ).hasMatch(line)) {
        continue;
      }

      addressLines.add(line);

      // Pincode mil gaya = address complete.
      if (RegExp(r'\b\d{6}\b').hasMatch(line)) {
        break;
      }

      // Maximum address lines
      if (addressLines.length >= 6) {
        break;
      }
    }

    if (addressLines.isEmpty) return null;

    final raw = addressLines.join(' ');
    final cleaned = _cleanAddress(raw);

    return cleaned.isNotEmpty ? cleaned : raw.trim();
  }

  static const List<String> _indianStates = [
    'Andhra Pradesh',
    'Arunachal Pradesh',
    'Assam',
    'Bihar',
    'Chhattisgarh',
    'Goa',
    'Gujarat',
    'Haryana',
    'Himachal Pradesh',
    'Jharkhand',
    'Karnataka',
    'Kerala',
    'Madhya Pradesh',
    'Maharashtra',
    'Manipur',
    'Meghalaya',
    'Mizoram',
    'Nagaland',
    'Odisha',
    'Orissa',
    'Punjab',
    'Rajasthan',
    'Sikkim',
    'Tamil Nadu',
    'Telangana',
    'Tripura',
    'Uttar Pradesh',
    'Uttarakhand',
    'West Bengal',
    'Delhi',
    'Jammu and Kashmir',
    'Jammu & Kashmir',
    'Ladakh',
    'Puducherry',
    'Chandigarh',
    'Andaman and Nicobar Islands',
    'Dadra and Nagar Haveli',
    'Daman and Diu',
    'Lakshadweep',
  ];

  /// Back side ke poore text se city aur state nikalta hai.
  /// Pehle "VTC / District / State:" labels, warna state ke naam se.
  ({String? city, String? state}) _extractCityState(String text) {
    final flat = text.replaceAll(RegExp(r'\s+'), ' ');

    String? byLabel(String pattern) {
      final m = RegExp(
        '(?:$pattern)\\s*[:\\-]\\s*([A-Za-z][A-Za-z .]*?)\\s*'
        '(?:,|\$|\\d|\\b(?:PIN|State|District|Dist|VTC|PO)\\b)',
        caseSensitive: false,
      ).firstMatch(flat);
      final v = m?.group(1)?.trim();
      return (v == null || v.isEmpty) ? null : v;
    }

    // State
    String? state = byLabel(r'state');
    if (state == null) {
      final sorted = [..._indianStates]
        ..sort((a, b) => b.length.compareTo(a.length));
      for (final s in sorted) {
        if (RegExp(
          '\\b${RegExp.escape(s)}\\b',
          caseSensitive: false,
        ).hasMatch(flat)) {
          state = s;
          break;
        }
      }
    }

    // City
    String? city =
        byLabel(r'vtc') ?? byLabel(r'(?<!sub )(?<!sub-)district|(?<!sub )dist');

    // Labels nahi mile: state se just pehle wala comma-part city maano.
    if (city == null && state != null) {
      final idx = flat.toLowerCase().lastIndexOf(state.toLowerCase());
      if (idx > 0) {
        final before = flat
            .substring(0, idx)
            .replaceAll(RegExp(r'[\s,\-:]+$'), '')
            .replaceAll(RegExp(r'\s*state$', caseSensitive: false), '');
        final last = before
            .split(',')
            .last
            .replaceAll(RegExp(r'[^A-Za-z .]'), ' ')
            .replaceAll(RegExp(r'\s+'), ' ')
            .trim();
        if (last.length >= 3) city = last;
      }
    }

    return (city: city, state: state);
  }

  ({String address, String? city, String? state, String? pin, String? mobile})?
  _extractLetterAddress(String text) {
    final lines = _lines(text);

    final toIdx = lines.indexWhere(
      (l) => RegExp(r'^to\s*:?$', caseSensitive: false).hasMatch(l),
    );
    if (toIdx == -1) return null;

    String? grab(String l, String label) => RegExp(
      '$label\\s*:\\s*(.+)',
      caseSensitive: false,
    ).firstMatch(l)?.group(1)?.trim().replaceAll(RegExp(r'[,\s]+$'), '');

    final parts = <String>[];
    String? vtc, district, state, pin, mobile;

    // toIdx + 1 = naam, isliye address toIdx + 2 se shuru hota hai.
    for (var i = toIdx + 2; i < lines.length; i++) {
      final l = lines[i];

      final v = grab(l, 'vtc');
      final d = grab(l, 'district');
      final s = grab(l, 'state');
      final p = RegExp(
        r'pin\s*code\s*:?\s*(\d{6})',
        caseSensitive: false,
      ).firstMatch(l)?.group(1);
      final m = RegExp(
        r'mobile\s*:?\s*(\d{10})',
        caseSensitive: false,
      ).firstMatch(l)?.group(1);

      if (v != null) {
        vtc = v;
        continue;
      }
      if (d != null) {
        district = d;
        continue;
      }
      if (s != null) {
        state = s;
        continue;
      }
      if (p != null) {
        pin = p;
        continue;
      }
      if (m != null) {
        mobile = m;
        break;
      }

      if (RegExp(
        r'uidai|\bvid\b|\d{4}\s\d{4}\s\d{4}',
        caseSensitive: false,
      ).hasMatch(l)) {
        break;
      }

      // S/O, D/O, W/O, C/O hata do
      final cleaned = l
          .replaceFirst(
            RegExp(r'^\s*(s/o|d/o|w/o|c/o)\s+[^,]*,?\s*', caseSensitive: false),
            '',
          )
          .trim();
      if (cleaned.isNotEmpty) parts.add(cleaned);
    }

    // Address ya pincode, kuch bhi nahi mila to ye letter nahi hai.
    if (parts.isEmpty && pin == null) return null;

    final address = parts
        .join(' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .replaceAll(RegExp(r'^[,\s]+|[,\s]+$'), '');

    return (
      address: address,
      city: vtc ?? district,
      state: state,
      pin: pin,
      mobile: mobile,
    );
  }

  /// Certificate / UDID number: by label first, then by the UDID pattern.
  String? _extractCertNo(String text) {
    // Keeps the first token plus any following digit-only groups
    // ("MH12 3456 7890" -> "MH1234567890"), drops trailing words.
    String idToken(String v) {
      final parts = v.trim().split(RegExp(r'\s+'));
      final out = <String>[parts.first];
      for (final p in parts.skip(1)) {
        if (RegExp(r'^\d+$').hasMatch(p)) {
          out.add(p);
        } else {
          break;
        }
      }
      return out.join('');
    }

    final labelled = RegExp(
      r'(?:udid\s*(?:card\s*)?(?:no|number|#)|'
      r'unique\s*disability\s*id(?:\s*(?:no|number))?|'
      r'certificate\s*(?:no|number|#)|cert\.?\s*(?:no|number)|'
      r'registration\s*(?:no|number)|reg\.?\s*no|serial\s*no|ref\.?\s*no)'
      r'\s*\.?\s*[:\-#]?\s*([A-Za-z0-9][A-Za-z0-9\/\- ]{4,30})',
      caseSensitive: false,
    );
    for (final m in labelled.allMatches(text)) {
      final v = idToken(m.group(1)!);
      if (v.length >= 5 && RegExp(r'\d').hasMatch(v)) return v;
    }

    // UDID format: 2 letters + 14-18 digits (spaces allowed between digits).
    final udid = RegExp(r'\b[A-Z]{2}(?:\s?\d){14,18}\b').firstMatch(text);
    if (udid != null) return udid.group(0)!.replaceAll(RegExp(r'\s'), '');

    return null;
  }

  /// Disability percentage (1-100). Prefers a number written with "%".
  int? _extractDisabilityPercent(String text) {
    bool ok(int? n) => n != null && n >= 1 && n <= 100;

    final withSign = RegExp(
      r'\b(\d{1,3})(?:\.\d+)?\s*(?:%|per\s*cent|percent)',
      caseSensitive: false,
    );
    for (final m in withSign.allMatches(text)) {
      final n = int.tryParse(m.group(1)!);
      if (ok(n)) return n;
    }

    final labelled = RegExp(
      r'(?:disability|impairment|percentage)[^\d\n]{0,40}\b(\d{1,3})\b',
      caseSensitive: false,
    ).firstMatch(text);
    final n = int.tryParse(labelled?.group(1) ?? '');
    return ok(n) ? n : null;
  }

  /// Maps certificate wording to one of the dropdown values.
  String? _extractDisabilityType(String text) {
    final lower = text.toLowerCase();
    bool has(List<String> words) => words.any((w) => lower.contains(w));

    // Specific types win over the general ones.
    if (has(['multiple disabilit'])) return 'Multiple Disabilities';
    if (has(['cerebral palsy'])) return 'Cerebral Palsy';
    if (has(['autism'])) return 'Autism Spectrum Disorder';
    if (has(['dwarf'])) return 'Dwarfism';
    if (has(['leprosy'])) return 'Leprosy Cured';

    final hits = <String>[
      if (has(['mental illness', 'psychosocial'])) 'Mental Illness',
      if (has(['intellectual', 'mental retardation', 'learning disab']))
        'Intellectual Disability',
      if (has(['hearing', 'deaf'])) 'Hearing Impairment',
      if (has(['speech'])) 'Speech & Language',
      if (has(['visual', 'blind', 'low vision'])) 'Visual Impairment',
      if (has(['locomotor', 'orthop', 'amputat', 'limb', 'physical']))
        'Locomotor / Orthopedic',
    ];
    return hits.length == 1 ? hits.first : null;
  }

  // -----------------------------------------------------------
  // DOCUMENTS UI
  // ------------------------------------------------------------

  /// Small square preview of the scanned image.
  Widget _thumb(_PendingDoc doc) {
    final bytes = doc.bytes;
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: SizedBox(
        width: 52,
        height: 52,
        child: bytes == null
            ? Container(
                color: AppColors.primaryBlueSoft,
                child: const Icon(
                  Icons.description_outlined,
                  color: AppColors.primaryBlue,
                ),
              )
            : Image.memory(
                bytes,
                fit: BoxFit.cover,
                cacheWidth: 160,
                gaplessPlayback: true,
              ),
      ),
    );
  }

  /// Dotted, tappable tile shown while a document is still missing.
  Widget _emptyTile({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback? onTap,
    String? badge,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: CustomPaint(
        foregroundPainter: const _DottedRoundedRectPainter(
          color: AppColors.dashedBorder,
        ),
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(16),
          ),
          child: Row(
            children: [
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: AppColors.primaryBlueSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, color: AppColors.primaryBlue),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            title,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w700,
                              color: AppColors.textPrimary,
                            ),
                          ),
                        ),
                        if (badge != null) ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 7,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.primaryBlueSoft,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              badge,
                              style: const TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: AppColors.primaryBlue,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(
                      subtitle,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 6),
              const Icon(
                Icons.upload_rounded,
                size: 22,
                color: AppColors.primaryBlue,
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Green card shown once a document is attached: preview, name, replace, delete.
  Widget _attachedCard({
    required _PendingDoc doc,
    required String title,
    required String subtitle,
    required bool locked,
    required VoidCallback onReplace,
    required VoidCallback onRemove,
  }) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.successGreen, width: 1.5),
      ),
      child: Row(
        children: [
          _thumb(doc),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 3),
                Row(
                  children: [
                    const Icon(
                      Icons.check_circle,
                      size: 14,
                      color: AppColors.successGreen,
                    ),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        subtitle,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: AppColors.successGreen,
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: locked ? null : onReplace,
            tooltip: 'Replace',
            visualDensity: VisualDensity.compact,
            icon: const Icon(
              Icons.refresh_rounded,
              size: 22,
              color: AppColors.primaryBlue,
            ),
          ),
          IconButton(
            onPressed: locked ? null : onRemove,
            tooltip: 'Remove',
            visualDensity: VisualDensity.compact,
            icon: const Icon(
              Icons.delete_outline,
              size: 22,
              color: AppColors.textTertiary,
            ),
          ),
        ],
      ),
    );
  }

  /// Header line with "x/2 uploaded" counter and a progress bar.
  Widget _docsProgress({required bool showAadhaar, required bool showProof}) {
    final aadhaarDone = _doc(_DocType.aadhaar).base64 != null;
    final proofDone =
        _doc(_DocType.udid).base64 != null ||
        _doc(_DocType.disability).base64 != null;
    final total = (showAadhaar ? 1 : 0) + (showProof ? 1 : 0);
    final done = (showAadhaar && aadhaarDone ? 1 : 0) +
        (showProof && proofDone ? 1 : 0);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                'Upload $total document${total == 1 ? '' : 's'} to continue',
                style: const TextStyle(
                  fontSize: 12.5,
                  color: AppColors.textSecondary,
                ),
              ),
            ),
            Text(
              '$done/$total uploaded',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w700,
                color: done == total
                    ? AppColors.successGreen
                    : AppColors.primaryBlue,
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(
            value: total == 0 ? 0 : done / total,
            minHeight: 6,
            backgroundColor: AppColors.primaryBlueSoft,
            color: done == total ? AppColors.successGreen : AppColors.primaryBlue,
          ),
        ),
      ],
    );
  }

  /// One side (front or back) of the Aadhaar card.
  Widget _aadhaarSideTile({required bool front, required bool locked}) {
    final doc = _doc(front ? _DocType.aadhaar : _DocType.aadhaarBack);
    final busy = front ? _ocrBusyFront : _ocrBusyBack;
    final title = front
        ? (_isLetter == true ? 'Aadhaar Letter' : 'Front side')
        : 'Back side';
    final hint = front ? 'Name, DOB, number' : 'Address';
    final bytes = doc.bytes;
    final disabled = locked || busy;
    final boxHeight = (front && _isLetter == true) ? 180.0 : 140.0;
    // Nothing attached yet: dotted "scan" tile.
    if (bytes == null) {
      return InkWell(
        onTap: disabled ? null : () => _captureAadhaarSide(front: front),
        borderRadius: BorderRadius.circular(16),
        child: CustomPaint(
          foregroundPainter: const _DottedRoundedRectPainter(
            color: AppColors.dashedBorder,
          ),
          child: Container(
            height: 140,
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: AppColors.primaryBlueSoft,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Icon(
                    Icons.camera_alt_outlined,
                    color: AppColors.primaryBlue,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  hint,
                  style: const TextStyle(
                    fontSize: 11.5,
                    color: AppColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    // Image attached: preview with check badge and small action buttons.
    Widget action(IconData icon, String tip, VoidCallback onTap) {
      return Tooltip(
        message: tip,
        child: InkWell(
          onTap: disabled ? null : onTap,
          customBorder: const CircleBorder(),
          child: Container(
            width: 30,
            height: 30,
            decoration: const BoxDecoration(
              color: Colors.white,
              shape: BoxShape.circle,
            ),
            child: Icon(icon, size: 17, color: AppColors.primaryBlue),
          ),
        ),
      );
    }

    return Container(
      height: 140,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.successGreen, width: 1.5),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(14.5),
        child: Stack(
          fit: StackFit.expand,
          children: [
            Image.memory(
              bytes,
              fit: BoxFit.cover,
              cacheWidth: 500,
              gaplessPlayback: true,
            ),
            // Bottom label bar
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 6,
                ),
                color: Colors.black54,
                child: Row(
                  children: [
                    const Icon(
                      Icons.check_circle,
                      size: 14,
                      color: Colors.white,
                    ),
                    const SizedBox(width: 5),
                    Text(
                      title,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            // Replace + remove
            Positioned(
              top: 6,
              right: 6,
              child: Row(
                children: [
                  action(
                    Icons.refresh_rounded,
                    'Replace',
                    () => _captureAadhaarSide(front: front),
                  ),
                  const SizedBox(width: 6),
                  action(Icons.delete_outline, 'Remove', () {
                    setState(() {
                      doc.base64 = null;
                      doc.name = null;
                      if (front) _isLetter = null;
                    });
                  }),
                ],
              ),
            ),
            // OCR in progress
            if (busy)
              Container(
                color: Colors.black45,
                alignment: Alignment.center,
                child: const Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.5,
                        color: Colors.white,
                      ),
                    ),
                    SizedBox(height: 8),
                    Text(
                      'Reading...',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// Document 1: Aadhaar card, front and back, captured right here.
  Widget _aadhaarSlot(bool locked) {
    final frontTile = _aadhaarSideTile(front: true, locked: locked);

    // Scan se pehle ya bada letter: sirf ek box.
    if (_isLetter != false) return frontTile;

    // Chhota card: front + back dono.
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(child: frontTile),
        const SizedBox(width: 12),
        Expanded(child: _aadhaarSideTile(front: false, locked: locked)),
      ],
    );
  }

  Future<void> _pickDisabilityProof() async {
    if (!mounted) return;

    setState(() => _ocrBusyProof = true);

    AadhaarLensResult? result;
    try {
      result = await openAadhaarLens(
        context,
        front: false,
        proof: true,
        title: 'Scan disability proof',
        valuesBuilder: (text) => {
          'cert_no': _extractCertNo(text) ?? '',
          'disability_type': _extractDisabilityType(text) ?? '',
          'disability_pct':
              (_extractDisabilityPercent(text) ?? '').toString(),
        },
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _ocrBusyProof = false);
      showAppSnackbar(
        context,
        'Could not open the proof scanner: ${e.toString().replaceFirst('Exception: ', '')}',
        error: true,
      );
      return;
    }

    if (!mounted) return;
    if (result == null) {
      setState(() => _ocrBusyProof = false);
      return;
    }

    final reviewed = result;
    final isCertificate = reviewed.values['proof_type'] == 'certificate';
    final type = isCertificate ? _DocType.disability : _DocType.udid;
    final other = isCertificate ? _DocType.udid : _DocType.disability;

    setState(() {
      final doc = _doc(type);
      doc.base64 = base64Encode(reviewed.imageBytes);
      doc.name = isCertificate
          ? 'disability_certificate.jpg'
          : 'udid_card.jpg';

      final otherDoc = _doc(other);
      otherDoc.base64 = null;
      otherDoc.name = null;

      final certNo = (reviewed.values['cert_no'] ?? '').trim();
      if (certNo.isNotEmpty) _certNoController.text = certNo;

      final pct = int.tryParse(reviewed.values['disability_pct'] ?? '');
      if (pct != null && pct >= 1 && pct <= 100) {
        _disabilityPctController.text = pct.toString();
      }

      final typeValue = (reviewed.values['disability_type'] ?? '').trim();
      if (_disabilityTypes.contains(typeValue)) {
        _disabilityType = typeValue;
      }

      _ocrBusyProof = false;
    });

    showAppSnackbar(
      context,
      'Disability proof captured. Please verify the details.',
      success: true,
    );
  }

  /// Document 2: one upload section for UDID card OR Disability certificate.
  Widget _disabilityProofSlot(bool locked) {
    final udid = _doc(_DocType.udid);
    final cert = _doc(_DocType.disability);
    final attached = udid.base64 != null
        ? udid
        : (cert.base64 != null ? cert : null);

    if (attached != null) {
      return _attachedCard(
        doc: attached,
        title: attached.label,
        subtitle: _ocrBusyProof ? 'Reading details...' : 'Attached',
        locked: locked,
        onReplace: () => _pickDisabilityProof(),
        onRemove: () => setState(() {
          attached.base64 = null;
          attached.name = null;
        }),
      );
    }

    return _emptyTile(
      icon: LucideIcons.camera,
      title: 'Disability Proof',
      badge: 'Required',
      subtitle: 'Upload UDID Card or Disability Certificate (any one)',
      onTap: locked ? null : _pickDisabilityProof,
    );
  }

  String? _requiredText(String? value, String fieldName) {
    final v = (value ?? '').trim();

    if (v.isEmpty) {
      return '$fieldName is required';
    }

    if (v.length < 2) {
      return 'Enter a valid $fieldName';
    }

    return null;
  }

  String? _validateMobile(String? value) {
    final v = (value ?? '').trim();

    if (v.isEmpty) {
      return 'Mobile number is required';
    }

    if (!RegExp(r'^[6-9][0-9]{9}$').hasMatch(v)) {
      return 'Enter a valid 10-digit mobile number';
    }

    return null;
  }

  String? _validatePincode(String? value) {
    final v = (value ?? '').trim();

    if (v.isEmpty) {
      return 'Pincode is required';
    }

    if (!RegExp(r'^\d{6}$').hasMatch(v)) {
      return 'Enter a valid 6-digit pincode';
    }

    return null;
  }

  String? _validateAadhaar(String? value) {
    final v = (value ?? '').replaceAll(RegExp(r'\D'), '');

    if (v.isEmpty) {
      return 'Aadhaar number is required';
    }

    if (v.length != 12) {
      return 'Aadhaar number must be 12 digits';
    }

    return null;
  }

  String? _validatePercentage(String? value) {
    final v = (value ?? '').trim();

    if (v.isEmpty) {
      return 'Disability percentage is required';
    }

    final n = int.tryParse(v);

    if (n == null || n < 1 || n > 100) {
      return 'Enter percentage between 1-100';
    }

    return null;
  }

  String? _validateDob(String? value) {
    if ((value ?? '').trim().isEmpty) {
      return 'Date of birth is required';
    }

    return null;
  }
  // ------------------------------------------------------------
  // SUBMIT
  // ------------------------------------------------------------

  Future<void> _submit() async {
    // ------------------------------------------------------------
    // DOCUMENT VALIDATION
    // ------------------------------------------------------------

    final aadhaar = _doc(_DocType.aadhaar);
    final udid = _doc(_DocType.udid);
    final disability = _doc(_DocType.disability);
    final certNo = _certNoController.text.trim();

    if (_mobileController.text.trim().isEmpty) {
      showAppSnackbar(context, 'Mobile number is required', error: true);
      return;
    }

    if (_occupationValue.isEmpty) {
      showAppSnackbar(context, 'Occupation is required', error: true);
      return;
    }

    if (certNo.isEmpty) {
      showAppSnackbar(
        context,
        'Certificate / UDID No. is required.',
        warning: true,
      );
      return;
    }
    final disabilityPercentage = int.tryParse(
      _disabilityPctController.text.trim(),
    );

    if (_disabilityType == null || _disabilityType!.isEmpty) {
      showAppSnackbar(context, 'Disability type is required.', warning: true);
      return;
    }

    if (disabilityPercentage == null ||
        disabilityPercentage < 1 ||
        disabilityPercentage > 100) {
      showAppSnackbar(
        context,
        'Enter valid disability percentage between 1-100.',
        warning: true,
      );
      return;
    }
    if (aadhaar.base64 == null || aadhaar.base64!.isEmpty) {
      showAppSnackbar(
        context,
        'Aadhaar Card Front is required.',
        warning: true,
      );
      return;
    }

    final hasProof =
        (udid.base64 != null && udid.base64!.isNotEmpty) ||
        (disability.base64 != null && disability.base64!.isNotEmpty);

    if (!hasProof) {
      showAppSnackbar(
        context,
        'UDID Card or Disability Certificate is required.',
        warning: true,
      );
      return;
    }

    // ------------------------------------------------------------
    // FORM VALIDATION
    // ------------------------------------------------------------

    if (!_formKey.currentState!.validate()) {
      showAppSnackbar(
        context,
        'Please correct the highlighted fields.',
        warning: true,
      );
      return;
    }

    // ------------------------------------------------------------
    // NGO VALIDATION
    // ------------------------------------------------------------

    if (_selectedNgoId == null || _selectedNgoId!.trim().isEmpty) {
      showAppSnackbar(context, 'Please select an NGO.', warning: true);
      return;
    }

    // ------------------------------------------------------------
    // FINGERPRINT VALIDATION
    // ------------------------------------------------------------

    if (!_fingerprintBypassed &&
        (!_fingersReady || _captured.length < requiredFingers)) {
      showAppSnackbar(
        context,
        'Scan 3 fingerprints or turn on the bypass.',
        warning: true,
      );
      return;
    }

    setState(() {
      _loading = true;
      _created = null;
    });

    try {
      final fullName = _fullNameController.text.trim();
      final mobile = _mobileController.text.trim();
      final occupation = _occupationValue;
      final address = _locationController.text.trim();
      final city = (_selectedCity ?? _cityController.text).trim();
      final state = (_selectedState ?? _stateController.text).trim();
      if (city.isEmpty || state.isEmpty) {
        if (mounted) {
          showAppSnackbar(context, 'City aur State select karein, phir submit karein', error: true);
        }
        setState(() => _loading = false);
        return;
      }
      final pincode = _pincodeController.text.trim();
      final aadhaarNumber = _aadhaarController.text.replaceAll(
        RegExp(r'\D'),
        '',
      );
      final certNo = _certNoController.text.trim();
      final disabilityPercentage = int.tryParse(
        _disabilityPctController.text.trim(),
      );

      // ------------------------------------------------------------
      // API BODY
      // ------------------------------------------------------------

      final body = <String, dynamic>{
        'full_name': fullName,
        'ngo_id': _selectedNgoId,

        if (mobile.isNotEmpty) 'mobile': mobile,

        if (_dob != null)
          'date_of_birth':
              '${_dob!.year.toString().padLeft(4, '0')}-'
              '${_dob!.month.toString().padLeft(2, '0')}-'
              '${_dob!.day.toString().padLeft(2, '0')}',

        if (_gender != null && _gender!.isNotEmpty) 'gender': _gender,

        if (occupation.isNotEmpty) 'occupation': occupation,

        if (address.isNotEmpty) 'address_line_1': address,

        if (city.isNotEmpty) 'city': city,

        if (state.isNotEmpty) 'state': state,

        if (pincode.isNotEmpty) 'pincode': pincode,

        if (aadhaarNumber.isNotEmpty) 'aadhaar_number': aadhaarNumber,

        // Photo and documents are attached to the queued record below and
        // uploaded by the sync step.

        // Disability API parameters
        'disabilities': [
          {
            'disability_type': _disabilityType!,
            'disability_percentage': disabilityPercentage!,
            'certificate_available': true,
            'certificate_number': certNo,
          },
        ],
      };

      debugPrint('BENEFICIARY API BODY: ${jsonEncode(body)}');

      // ------------------------------------------------------------
      // SAVE ON DEVICE
      // ------------------------------------------------------------
      // Nothing goes to the server here. The registration is written to the
      // phone and the "Sync Now" button pushes it later, so an operator can
      // register a whole camp without waiting on the network.

      final localId = LocalRegistrationStore.newId();

      final docs = <PendingDocData>[
        for (final doc in _docs)
          if (doc.base64 != null && doc.base64!.isNotEmpty)
            PendingDocData(
              documentType: _docTypeId(doc.type),
              fileBase64: doc.base64!,
              mimeType: 'image/jpeg',
              fileName: doc.name ?? 'scanned_document.jpg',
              key: _docKey(doc.type),
            ),
      ];

      final record = PendingRegistration(
        localId: localId,
        createdAt: DateTime.now().toIso8601String(),
        body: {...body, 'client_sync_id': localId},
        photoBase64: _photoBase64,
        docs: docs,
        fingerprints: [
          for (final fingerprint in _captured) fingerprint.toEnrollBody(),
        ],
        fullName: fullName,
        mobile: mobile,
      );

      await LocalRegistrationStore.save(record);

      if (!mounted) return;

      final pending = await LocalRegistrationStore.pendingCount();

      setState(() {
        _loading = false;
        _created = {'id': localId, 'local': true};
      });

      final registerNext = await _showSavedDialog(fullName, pending);

      if (!mounted) return;

      if (registerNext) {
        _resetForm();
      } else if (widget.embedded) {
        Navigator.of(context).maybePop();
      } else {
        Navigator.of(context).popUntil((route) => route.isFirst);
      }
    } catch (e) {
      if (!mounted) return;

      setState(() => _loading = false);

      showAppSnackbar(
        context,
        e.toString().replaceFirst('Exception: ', ''),
        error: true,
      );
    }
  }

  String _docTypeId(_DocType type) {
    switch (type) {
      case _DocType.aadhaar:
      case _DocType.aadhaarBack:
        return 'aadhaar_card';
      case _DocType.udid:
        return 'udid_card';
      case _DocType.disability:
        return 'handicap_certificate';
    }
  }

  /// Local key for the upload queue. Aadhaar front and back both go to the
  /// server as `aadhaar_card`, so the sync needs a finer key to avoid skipping
  /// the second side.
  String _docKey(_DocType type) {
    switch (type) {
      case _DocType.aadhaar:
        return 'aadhaar_front';
      case _DocType.aadhaarBack:
        return 'aadhaar_back';
      case _DocType.udid:
        return 'udid_card';
      case _DocType.disability:
        return 'disability_certificate';
    }
  }

  Future<bool> _showSavedDialog(String name, int pending) async {
    final result = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Row(
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: const BoxDecoration(
                color: AppColors.successGreenSoft,
                shape: BoxShape.circle,
              ),
              child: const Icon(
                LucideIcons.checkCircle,
                size: 20,
                color: AppColors.successGreen,
              ),
            ),
            const SizedBox(width: 10),
            const Expanded(child: Text('Saved on device')),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              name.trim().isEmpty
                  ? 'Registration phone pe save ho gaya.'
                  : '$name phone pe save ho gaya.',
              style: const TextStyle(
                fontSize: 13.5,
                height: 1.4,
                color: AppColors.textPrimary,
              ),
            ),
            const SizedBox(height: 8),
            const Text(
              'Server pe bhejne ke liye Home se "Sync Now" dabayein. '
              'Network na ho to bhi data safe hai.',
              style: TextStyle(
                fontSize: 12.5,
                height: 1.45,
                color: AppColors.textSecondary,
              ),
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.primaryBlueSoft,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(
                    LucideIcons.refreshCw,
                    size: 15,
                    color: AppColors.primaryBlue,
                  ),
                  const SizedBox(width: 8),
                  Text(
                    '$pending pending sync',
                    style: const TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: AppColors.primaryBlue,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Done'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Register Next'),
          ),
        ],
      ),
    );
    return result == true;
  }

  /// Clears everything that belongs to the person just saved so the next
  /// registration can start immediately. NGO + area are kept because a camp is
  /// usually one organisation and one locality.
  void _resetForm() {
    _formKey.currentState?.reset();

    _fullNameController.clear();
    _mobileController.clear();
    _locationController.clear();
    _pincodeController.clear();
    _aadhaarController.clear();
    _dobController.clear();
    _certNoController.clear();
    _disabilityPctController.clear();
    _occupationDetailController.clear();

    for (final doc in _docs) {
      doc.base64 = null;
      doc.name = null;
    }

    setState(() {
      _formEpoch++;
      _step = 0;
      _fingerprintBypassed = false;
      _gender = null;
      _dob = null;
      _occupation = null;
      _disabilityType = null;
      _photo = null;
      _photoBase64 = null;
      _photoBusy = false;
      _captured = [];
      _fingersReady = false;
      _ocrBusyFront = false;
      _ocrBusyBack = false;
      _ocrBusyProof = false;
      _isLetter = null;
      _created = null;
      _loading = false;
      _selectedState = null;
      _selectedCity = null;
      _stateController.clear();
      _cityController.clear();
    });

    _prefillArea();
  }

  // ------------------------------------------------------------
  // BUILD
  // ------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final created = _created;

    // Clean, flat field style scoped to this sheet: filled soft fields, no
    // outlines at rest, one blue focus ring.
    final cleanTheme = Theme.of(context).copyWith(
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: const Color(0xFFF5F6F8),
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        labelStyle: const TextStyle(
          fontSize: 13,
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
          borderSide: BorderSide.none,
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

    final form = Form(
      key: _formKey,
      child: ListView(
        key: ValueKey('step-list-$_step'),
        physics: widget.embedded
            ? const SilkyScrollPhysics(parent: AlwaysScrollableScrollPhysics())
            : null,
        padding: EdgeInsets.fromLTRB(24, widget.embedded ? 4 : 8, 24, 32),
        children: [
            if (_step == 0) ...[
            // ============================================================
            // STEP 1 — AADHAAR
            // ============================================================
            const SectionHeader(title: 'Aadhaar Card'),
            const SizedBox(height: 8),

            _docsProgress(showAadhaar: true, showProof: false),
            const SizedBox(height: 14),

            const Text(
              'Scan the Aadhaar card. Details are filled in automatically.',
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
            ),

            const SizedBox(height: 10),

            _aadhaarSlot(_loading || created != null),

            const SizedBox(height: 24),

            // ============================================================
            // PERSONAL INFORMATION
            // ============================================================
            const SectionHeader(title: 'Personal Information'),
            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // NGO
            // ------------------------------------------------------------
            DropdownSearch<String>(
              selectedItem: _ngoIdSet().contains(_selectedNgoId)
                  ? _selectedNgoId
                  : null,
              items: _ngoItems(),
              itemAsString: _ngoName,
              dropdownDecoratorProps: const DropDownDecoratorProps(
                dropdownSearchDecoration: InputDecoration(labelText: 'NGO *'),
              ),
              popupProps: _stringSheet('Select NGO'),
              enabled: !(_loading || created != null),
              onChanged: (value) => setState(() => _selectedNgoId = value),
              validator: (value) {
                if (value == null || value.isEmpty) {
                  return 'Please select an NGO';
                }
                return null;
              },
            ),
            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // FULL NAME
            // ------------------------------------------------------------
            TextFormField(
              controller: _fullNameController,
              style: const TextStyle(
                fontSize: 13,
                color: AppColors.textPrimary,
              ),
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Full Name',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              textCapitalization: TextCapitalization.words,
              validator: (v) {
                if (v == null || v.trim().isEmpty) {
                  return 'Full name is required';
                }

                if (v.trim().length < 2) {
                  return 'Enter a valid full name';
                }

                return null;
              },
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // GENDER + DATE OF BIRTH
            // ------------------------------------------------------------
            LayoutBuilder(
              builder: (context, box) {
                final genderField = DropdownSearch<String>(
                  selectedItem: _gender,
                  items: const ['Male', 'Female', 'Other', 'Transgender'],
                  dropdownDecoratorProps: const DropDownDecoratorProps(
                dropdownSearchDecoration: InputDecoration(labelText: 'Gender *'),
                  ),
                  popupProps: _stringSheet('Select gender'),
                  enabled: created == null,
                  onChanged: (value) => setState(() => _gender = value),
                  validator: (value) {
                    if (value == null || value.isEmpty) {
                      return 'Gender is required';
                    }
                    return null;
                  },
                );

                final dobField = GestureDetector(
                  onTap: created == null ? _pickDob : null,
                  child: AbsorbPointer(
                    child: TextFormField(
                      controller: _dobController,
                      readOnly: true,
                      decoration: InputDecoration(
                        label: Text.rich(
                          TextSpan(
                            children: [
                              const TextSpan(
                                text: 'Date of Birth',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: AppColors.textSecondary,
                                ),
                              ),
                              const TextSpan(
                                text: ' *',
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: Colors.red,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ),
                        hintText: 'Select date',
                        suffixIcon: const Icon(LucideIcons.calendar, size: 18),
                      ),
                      validator: _validateDob,
                    ),
                  ),
                );

                if (box.maxWidth < 320) {
                  return Column(
                    children: [
                      genderField,
                      const SizedBox(height: 16),
                      dobField,
                    ],
                  );
                }

                return Row(
                  children: [
                    Expanded(child: genderField),
                    const SizedBox(width: 12),
                    Expanded(child: dobField),
                  ],
                );
              },
            ),

            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // AADHAAR NUMBER
            // ------------------------------------------------------------
            TextFormField(
              controller: _aadhaarController,
              style: const TextStyle(fontSize: 13),
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Aadhaar Number',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                counterText: '',
              ),
              keyboardType: TextInputType.number,
              maxLength: 12,
              validator: _validateAadhaar,
              enabled: !_loading && created == null,
            ),
            const SizedBox(height: 16),
            // ------------------------------------------------------------
            // LOCATION
            // ------------------------------------------------------------
            TextFormField(
              controller: _locationController,
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Location',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              textCapitalization: TextCapitalization.words,
              maxLines: 3,
              validator: (v) => _requiredText(v, 'Location'),
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // CITY + STATE
            // ------------------------------------------------------------
            Row(
              children: [
                Expanded(
                  child: DropdownSearch<String>(
                    selectedItem: _selectedState,
                    items: indianStates,
                    dropdownDecoratorProps: const DropDownDecoratorProps(
                dropdownSearchDecoration: InputDecoration(labelText: 'State *'),
                    ),
                    popupProps: _stringSheet('Select state'),
                    enabled: !_loading && created == null,
                    onChanged: (value) {
                      setState(() {
                        _selectedState = value;
                        _stateController.text = value ?? '';
                        // Reset city if it doesn't belong to the new state.
                        if (_selectedCity != null &&
                            !citiesForState(value).contains(_selectedCity)) {
                          _selectedCity = null;
                          _cityController.clear();
                        }
                      });
                    },
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: DropdownSearch<String>(
                    selectedItem: _selectedCity,
                    items: _selectedState == null || _selectedState!.isEmpty
                            ? indianCities
                            : citiesForState(_selectedState),
                    dropdownDecoratorProps: const DropDownDecoratorProps(
                dropdownSearchDecoration: InputDecoration(labelText: 'City *'),
                    ),
                    popupProps: _stringSheet('Select city'),
                    enabled: !_loading && created == null,
                    onChanged: (value) {
                      setState(() {
                        _selectedCity = value;
                        _cityController.text = value ?? '';
                      });
                    },
                  ),
                ),
              ],
            ),

            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // PINCODE
            // ------------------------------------------------------------
            TextFormField(
              controller: _pincodeController,
              style: const TextStyle(fontSize: 13),
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Pincode',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                counterText: '',
              ),
              keyboardType: TextInputType.number,
              maxLength: 6,
              validator: _validatePincode,
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 16),
            // ------------------------------------------------------------
            // MOBILE NUMBER
            // ------------------------------------------------------------
            TextFormField(
              controller: _mobileController,
              style: const TextStyle(
                fontSize: 13,
                color: AppColors.textPrimary,
              ),
              keyboardType: TextInputType.phone,
              maxLength: 10,
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Mobile Number',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                counterText: '',
              ),
              validator: _validateMobile,
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 16),
            // ------------------------------------------------------------
            // OCCUPATION
            // ------------------------------------------------------------
            _DeferredMount(
              child: DropdownSearch<String>(
                selectedItem: _occupation,
                items: _occupationTypes,
                dropdownDecoratorProps: const DropDownDecoratorProps(
                  dropdownSearchDecoration:
                      InputDecoration(labelText: 'Occupation *'),
                ),
                popupProps: _stringSheet('Select occupation'),
                enabled: created == null,
                onChanged: (value) => setState(() {
                  _occupation = value;
                  // A fresh selection should not keep the previous option's
                  // specifics around.
                  _occupationDetailController.clear();
                }),
                validator: (value) {
                  if (value == null || value.isEmpty) {
                    return 'Occupation is required';
                  }
                  return null;
                },
              ),
            ),

            // The last five options are broad, so the operator can spell out
            // the specifics (e.g. "Business" → "Kirana shop, Andheri").
            if (_showOccupationDetail) ...[
              const SizedBox(height: 16),
              TextFormField(
                controller: _occupationDetailController,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(
                  labelText: 'Occupation Details',
                  hintText: 'e.g. Kirana shop, Auto driver',
                ),
                enabled: !_loading && created == null,
              ),
            ],

            const SizedBox(height: 16),

            _stepActions(),

            ],
            if (_step == 1) ...[
            // ============================================================
            // STEP 2 — DISABILITY
            // ============================================================
            const SectionHeader(title: 'Disability Proof'),
            const SizedBox(height: 8),

            _docsProgress(showAadhaar: false, showProof: true),
            const SizedBox(height: 14),

            const Text(
              'Scan the UDID card or disability certificate. Details are filled in automatically.',
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
            ),

            const SizedBox(height: 10),

            _disabilityProofSlot(_loading || created != null),

            const SizedBox(height: 24),

            const SectionHeader(title: 'Disability Details'),
            const SizedBox(height: 16),

            TextFormField(
              controller: _certNoController,
              style: const TextStyle(fontSize: 13),
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Certificate / UDID No.',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              textCapitalization: TextCapitalization.characters,
              validator: (v) => _requiredText(v, 'Certificate / UDID No.'),
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 24),
            // ------------------------------------------------------------
            // DISABILITY TYPE
            // ------------------------------------------------------------
            _DeferredMount(
              child: DropdownSearch<String>(
                selectedItem: _disabilityType,
                items: _disabilityTypes,
                dropdownDecoratorProps: const DropDownDecoratorProps(
                  dropdownSearchDecoration:
                      InputDecoration(labelText: 'Disability Type *'),
                ),
                popupProps: _stringSheet('Select disability type'),
                enabled: !(_loading || created != null),
                onChanged: (value) =>
                    setState(() => _disabilityType = value),
                validator: (value) =>
                    value == null ? 'Select disability type' : null,
              ),
            ),

            const SizedBox(height: 16),

            // ------------------------------------------------------------
            // DISABILITY PERCENTAGE
            // ------------------------------------------------------------
            TextFormField(
              controller: _disabilityPctController,
              style: const TextStyle(fontSize: 13),
              decoration: InputDecoration(
                label: Text.rich(
                  TextSpan(
                    children: [
                      const TextSpan(
                        text: 'Disability Percentage (%)',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: AppColors.textSecondary,
                        ),
                      ),
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: Colors.red,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
                counterText: '',
              ),
              keyboardType: TextInputType.number,
              maxLength: 3,
              validator: _validatePercentage,
              enabled: !_loading && created == null,
            ),

            const SizedBox(height: 12),

            _stepActions(),

            ],
            if (_step == 2) ...[
            // ============================================================
            // STEP 3 — PHOTO + FINGERPRINTS
            // ============================================================
            _photoSection(),

            const SizedBox(height: 24),

            const SectionHeader(title: 'Fingerprints'),
            const SizedBox(height: 8),

            const Text(
              'Scan 3 fingerprints or use bypass.',
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
            ),

            const SizedBox(height: 14),

            FingerprintEnrollPanel(
              key: ValueKey('fingerprint-panel-$_formEpoch'),
              collectOnly: true,
              knownTemplates: _knownTemplates,
              onCaptured: (list) => setState(() {
                _captured = list;
                _fingersReady = list.length >= requiredFingers;
              }),
            ),

            const SizedBox(height: 16),

            _fingerprintBypassCard(),

            const SizedBox(height: 16),

            _stepActions(),
            ],
            if (_step == 3) ...[
              _reviewStep(),
            ],
          ],
        ),
      );

    if (!widget.embedded) {
      return Theme(
        data: cleanTheme,
        child: Scaffold(
          appBar: AppBar(title: const Text('Add Beneficiary')),
          body: Column(
            children: [
              _stepHeader(),
              Expanded(child: form),
            ],
          ),
        ),
      );
    }

    return Theme(
      data: cleanTheme,
      child: Scaffold(
        backgroundColor: Colors.transparent,
        // The sheet wrapper already lifts the surface above the keyboard, so
        // the inner Scaffold must not shrink a second time.
        resizeToAvoidBottomInset: false,
        body: Column(
          children: [
            _sheetHeader(context),
            _stepHeader(),
            Expanded(child: form),
          ],
        ),
      ),
    );
  }

  /// Drag handle + title shown when the form is opened as a bottom sheet.
  Widget _sheetHeader(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 10, 4),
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
                  'Add Beneficiary',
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

  // ------------------------------------------------------------
  // WIZARD
  // ------------------------------------------------------------

  /// Clean stepper: numbered dots joined by a progress line, completed steps
  /// show a check.
  Widget _stepHeader() {
    const labels = ['Aadhaar', 'Disability', 'Photo', 'Review'];
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < labels.length; i++)
            Expanded(
              child: Column(
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Container(
                          height: 2,
                          color: i == 0
                              ? Colors.transparent
                              : (i <= _step
                                  ? AppColors.primaryBlue
                                  : AppColors.border),
                        ),
                      ),
                      AnimatedContainer(
                        duration: const Duration(milliseconds: 240),
                        curve: Curves.easeOutCubic,
                        width: 26,
                        height: 26,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: i <= _step
                              ? AppColors.primaryBlue
                              : const Color(0xFFF1F3F6),
                        ),
                        child: i < _step
                            ? const Icon(
                                LucideIcons.check,
                                size: 14,
                                color: Colors.white,
                              )
                            : Text(
                                '${i + 1}',
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: i == _step
                                      ? Colors.white
                                      : AppColors.textTertiary,
                                ),
                              ),
                      ),
                      Expanded(
                        child: Container(
                          height: 2,
                          color: i == labels.length - 1
                              ? Colors.transparent
                              : (i < _step
                                  ? AppColors.primaryBlue
                                  : AppColors.border),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    labels[i],
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight:
                          i == _step ? FontWeight.w700 : FontWeight.w500,
                      color: i <= _step
                          ? AppColors.primaryBlue
                          : AppColors.textTertiary,
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  /// Inline Back / Next block, placed at the end of each step's content so the
  /// primary action sits below the fields (page 1: right under Occupation).
  Widget _stepActions() {
    final isReview = _step == 2;
    final isLast = _step == 3;
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 4),
      child: Row(
        children: [
          if (_step > 0) ...[
            Expanded(
              child: OutlinedButton(
                onPressed: _loading
                    ? null
                    : () {
                        FocusScope.of(context).unfocus();
                        setState(() => _step -= 1);
                      },
                child: const Text('Back'),
              ),
            ),
            const SizedBox(width: 12),
          ],
          Expanded(
            flex: 2,
            child: ElevatedButton.icon(
              onPressed: _loading ? null : (isLast ? _submit : _nextStep),
              icon: _loading
                  ? const SkeletonBox(
                      width: 16,
                      height: 16,
                      borderRadius: 5,
                      baseColor: Color(0x262563EB),
                      shineColor: Color(0xFF2563EB),
                    )
                  : Icon(
                      isLast ? LucideIcons.check : LucideIcons.arrowRight,
                      size: 18,
                    ),
              label: Text(
                _loading
                    ? 'Saving...'
                    : isLast
                        ? 'Register Beneficiary'
                        : isReview
                            ? 'Review Details'
                            : 'Next',
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Step 4: a plain-language summary of everything captured. "Edit" jumps
  /// back to the step that owns those fields.
  Widget _reviewStep() {
    var ngoName = '';
    for (final ngo in _ngos) {
      if (ngo['id']?.toString() == _selectedNgoId) {
        ngoName = ngo['name']?.toString() ?? '';
        break;
      }
    }

    final proof = _doc(_DocType.udid).base64 != null
        ? 'UDID Card'
        : _doc(_DocType.disability).base64 != null
            ? 'Disability Certificate'
            : 'Not attached';

    final fingerprints = _fingerprintBypassed
        ? 'Bypassed'
        : '${_captured.length} of $requiredFingers scanned';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SectionHeader(title: 'Verify Details'),
        const SizedBox(height: 6),
        const Text(
          'Saari details check karo. Sahi ho to neeche Register Beneficiary dabao.',
          style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
        ),
        const SizedBox(height: 16),
        _reviewSection('Personal Details', 0, [
          _reviewRow('Name', _fullNameController.text),
          _reviewRow('Mobile', _mobileController.text),
          _reviewRow('Gender', _gender ?? ''),
          _reviewRow('Date of Birth', _dobController.text),
          _reviewRow('Aadhaar No.', _aadhaarController.text),
          _reviewRow('NGO', ngoName),
          _reviewRow('Occupation', _occupationValue),
        ]),
        _reviewSection('Address', 0, [
          _reviewRow('Location', _locationController.text),
          _reviewRow('City', _selectedCity ?? _cityController.text),
          _reviewRow('State', _selectedState ?? _stateController.text),
          _reviewRow('Pincode', _pincodeController.text),
        ]),
        _reviewSection('Disability', 1, [
          _reviewRow('Certificate / UDID No.', _certNoController.text),
          _reviewRow('Type', _disabilityType ?? ''),
          _reviewRow(
            'Percentage',
            _disabilityPctController.text.trim().isEmpty
                ? ''
                : '${_disabilityPctController.text.trim()}%',
          ),
          _reviewRow('Proof', proof),
        ]),
        _reviewSection('Documents & Biometrics', 2, [
          _reviewRow(
            'Aadhaar',
            _doc(_DocType.aadhaar).base64 != null
                ? (_doc(_DocType.aadhaarBack).base64 != null
                    ? 'Front + back attached'
                    : 'Front attached')
                : 'Not attached',
          ),
          _reviewRow(
            'Photo',
            (_photoBase64 ?? '').isNotEmpty ? 'Attached' : 'Not attached',
          ),
          _reviewRow('Fingerprints', fingerprints),
        ]),
        _stepActions(),
      ],
    );
  }

  Widget _reviewSection(String title, int editStep, List<Widget> rows) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
      decoration: BoxDecoration(
        color: const Color(0xFFF7F8FA),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
              ),
              TextButton(
                onPressed: () => setState(() => _step = editStep),
                style: TextButton.styleFrom(
                  minimumSize: const Size(0, 30),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                ),
                child: const Text('Edit', style: TextStyle(fontSize: 12)),
              ),
            ],
          ),
          ...rows,
        ],
      ),
    );
  }

  Widget _reviewRow(String label, String value) {
    final text = value.trim();
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 118,
            child: Text(
              label,
              style: const TextStyle(
                fontSize: 12,
                color: AppColors.textSecondary,
              ),
            ),
          ),
          Expanded(
            child: Text(
              text.isEmpty ? '—' : text,
              style: const TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: AppColors.textPrimary,
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _nextStep() {
    final error = _validateStep(_step);
    if (error != null) {
      showAppSnackbar(context, error, warning: true);
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _step = (_step + 1).clamp(0, 3));
  }

  /// Validates only what belongs to [step]. The Form key covers just the
  /// mounted step's fields, so `validate()` never reports fields from another
  /// page.
  String? _validateStep(int step) {
    final formOk = _formKey.currentState?.validate() ?? false;

    switch (step) {
      case 0:
        final aadhaar = _doc(_DocType.aadhaar);
        if (aadhaar.base64 == null || aadhaar.base64!.isEmpty) {
          return 'Aadhaar Card Front is required.';
        }
        final city = (_selectedCity ?? _cityController.text).trim();
        final state = (_selectedState ?? _stateController.text).trim();
        if (city.isEmpty || state.isEmpty) {
          return 'City aur State select karein.';
        }
        if (!formOk) return 'Please correct the highlighted fields.';
        return null;

      case 1:
        final udid = _doc(_DocType.udid);
        final disability = _doc(_DocType.disability);
        final hasProof = (udid.base64?.isNotEmpty ?? false) ||
            (disability.base64?.isNotEmpty ?? false);
        if (!hasProof) {
          return 'UDID Card or Disability Certificate is required.';
        }
        if (_certNoController.text.trim().isEmpty) {
          return 'Certificate / UDID No. is required.';
        }
        if (_disabilityType == null || _disabilityType!.isEmpty) {
          return 'Disability type is required.';
        }
        final pct = int.tryParse(_disabilityPctController.text.trim());
        if (pct == null || pct < 1 || pct > 100) {
          return 'Enter valid disability percentage between 1-100.';
        }
        if (!formOk) return 'Please correct the highlighted fields.';
        return null;

      case 2:
        if (!_fingersReady && !_fingerprintBypassed) {
          return 'Scan 3 fingerprints or turn on the bypass.';
        }
        return null;

      case 3:
        // Review page: everything was validated on the previous steps.
        return null;
    }
    return null;
  }

  /// Bypass switch shown on the fingerprint step.
  Widget _fingerprintBypassCard() {
    final active = _fingerprintBypassed;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
      padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
      decoration: BoxDecoration(
        color: active ? const Color(0xFFFFF7E6) : const Color(0xFFF7F8FA),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            width: 34,
            height: 34,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: active ? const Color(0xFFFDEBC8) : Colors.white,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(
              LucideIcons.alertTriangle,
              size: 17,
              color: active ? AppColors.warning : AppColors.textTertiary,
            ),
          ),
          const SizedBox(width: 12),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Fingerprint bypass',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: AppColors.textPrimary,
                  ),
                ),
                SizedBox(height: 2),
                Text(
                  'Save without fingerprints',
                  style: TextStyle(
                    fontSize: 11.5,
                    color: AppColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          Switch(
            value: active,
            activeThumbColor: AppColors.warning,
            onChanged: (_loading || _created != null)
                ? null
                : (value) => setState(() => _fingerprintBypassed = value),
          ),
        ],
      ),
    );
  }
}

class _DottedRoundedRectPainter extends CustomPainter {
  final Color color;

  const _DottedRoundedRectPainter({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    const dotRadius = 2.2;
    const gap = 5.0;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill;
    final path = Path()
      ..addRRect(
        RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(16)),
      );
    for (final metric in path.computeMetrics()) {
      var dist = 0.0;
      while (dist < metric.length) {
        final tangent = metric.getTangentForOffset(dist);
        if (tangent != null) {
          canvas.drawCircle(tangent.position, dotRadius, paint);
        }
        dist += dotRadius * 2 + gap;
      }
    }
  }

  @override
  bool shouldRepaint(covariant _DottedRoundedRectPainter oldDelegate) =>
      oldDelegate.color != color;
}

/// Reserves a field's space now and builds the heavy widget a moment later,
/// after the sheet entrance has finished. Keeps the first frames light.
class _DeferredMount extends StatefulWidget {
  final Widget child;
  final double placeholderHeight;

  const _DeferredMount({
    required this.child,
    this.placeholderHeight = 52,
  });

  @override
  State<_DeferredMount> createState() => _DeferredMountState();
}

class _DeferredMountState extends State<_DeferredMount> {
  bool _ready = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer(const Duration(milliseconds: 800), () {
      if (mounted) setState(() => _ready = true);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_ready) return widget.child;
    return SizedBox(height: widget.placeholderHeight);
  }
}
