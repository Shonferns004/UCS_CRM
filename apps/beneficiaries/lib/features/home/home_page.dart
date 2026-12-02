import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_tabler_icons/flutter_tabler_icons.dart';
import '../../core/lucide_icons.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/theme/app_theme.dart';
import '../../core/utils/photo_utils.dart';
import '../../services/api_service.dart';
import '../../services/fingerprint_service.dart';
import '../../services/local_registration_store.dart';
import '../beneficiaries/add_beneficiary_sheet.dart';
import '../beneficiaries/operator_sheet.dart';
import '../beneficiaries/pending_sync_page.dart';
import '../beneficiaries/sync_dialog.dart';
import '../profile/profile_page.dart';
import 'widgets/kits_page.dart';
import 'package:shared_preferences/shared_preferences.dart';

class HomePage extends StatefulWidget {
  final VoidCallback onLogout;
  const HomePage({super.key, required this.onLogout});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  Map<String, dynamic>? _volunteerData;
  StreamSubscription<Map<String, dynamic>>? _deviceEventSub;
  int? _registeredToday;
  int? _kitGivenToday;
  int _pendingCount = 0;
  int _tabIndex = 0;
  List<Map<String, dynamic>> _todayList = const [];

  final ScrollController _homeScroll = ScrollController();
  final ScrollController _profileScroll = ScrollController();
  bool _tabBarCollapsed = false;

  @override
  void initState() {
    super.initState();
    FingerprintService.initialize();
    _homeScroll.addListener(_syncTabBar);
    _profileScroll.addListener(_syncTabBar);
    _loadData();
    _checkDevice();
    _deviceEventSub = FingerprintService.onEvent.listen((event) {
      if (event['type'] == 'device_connected') _checkDevice();
    });
  }

  @override
  void dispose() {
    _deviceEventSub?.cancel();
    _homeScroll.removeListener(_syncTabBar);
    _homeScroll.dispose();
    _profileScroll.removeListener(_syncTabBar);
    _profileScroll.dispose();
    FingerprintService.dispose();
    super.dispose();
  }

  /// Shrinks the floating bar as soon as the visible tab is scrolled, and
  /// restores it when that list is back at the top.
  void _syncTabBar() {
    final controller = _tabIndex == 0 ? _homeScroll : _profileScroll;
    final collapsed = controller.hasClients && controller.offset > 24;
    if (collapsed != _tabBarCollapsed) {
      setState(() => _tabBarCollapsed = collapsed);
    }
  }

  void _selectTab(int index) {
    if (index == _tabIndex) return;
    FocusScope.of(context).unfocus();
    setState(() => _tabIndex = index);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _syncTabBar();
    });
  }

  Future<void> _loadData() async {
    _volunteerData = await ApiService.getVolunteerData();
    final pending = await LocalRegistrationStore.pendingCount();
    if (mounted) {
      setState(() => _pendingCount = pending);
    }
    await _loadTodayList();
    try {
      final data = await ApiService.get('/operator/kits');
      if (!mounted) return;
      setState(() {
        _registeredToday =
            (data['total_registered_today'] as num?)?.toInt() ?? 0;
        _kitGivenToday = (data['kit_given_today'] as num?)?.toInt() ?? 0;
      });
    } catch (_) {}
  }

  /// The list shown under the operator card: this operator's registrations
  /// created today (the server already scopes this to the worker).
  Future<void> _loadTodayList() async {
    final now = DateTime.now();
    final today = '${now.year.toString().padLeft(4, '0')}-'
        '${now.month.toString().padLeft(2, '0')}-'
        '${now.day.toString().padLeft(2, '0')}';
    try {
      final result = await ApiService.get(
        '/beneficiaries',
        queryParams: {
          'page': '1',
          'pageSize': '8',
          'date_from': today,
          'date_to': today,
        },
      );
      final rows = (result['data'] as List?) ?? const [];
      if (!mounted) return;
      setState(() {
        _todayList = rows
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
      });
    } catch (_) {
      // Keep the previous list; the rest of the home page still works.
    }
  }

  Future<bool> _checkDevice() async {
    try {
      return await FingerprintService.ensureConnected();
    } catch (_) {
      return false;
    }
  }

  bool get _canAdd => [
    'super_admin',
    'admin',
    'ngo',
    'accounts',
    'event_head',
    'worker',
  ].contains(_volunteerData?['role']);

  String get _name => (_volunteerData?['name'] ?? 'Volunteer').toString();

  String get _roleLabel {
    final role = (_volunteerData?['role'] ?? '').toString();
    if (role.isEmpty || role == 'worker') return 'Operator';
    return role
        .split('_')
        .map((w) => w.isEmpty ? w : '${w[0].toUpperCase()}${w.substring(1)}')
        .join(' ');
  }

  // Registration -> bottom sheet (stays on Home, no route push).
  Future<void> _openRegistration() async {
    await showAddBeneficiarySheet(context);
    if (mounted) _loadData();
  }

  // Push everything saved on the phone to the server.
  Future<void> _openSync() async {
    await showSyncDialog(context);
    if (mounted) await _loadData();
  }

  Future<void> _openPending() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const PendingSyncPage()),
    );
    if (mounted) await _loadData();
  }

  // Distribution -> Operator Details form -> fingerprint/kit screen
  String get _setupStamp {
    final now = DateTime.now();
    final day =
        '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
    final who = (_volunteerData?['login_id'] ?? _volunteerData?['id'] ?? _name)
        .toString();
    return '$who|$day';
  }

  Future<void> _openDistribution() async {
    final prefs = await SharedPreferences.getInstance();
    if (!mounted) return;
    final stamp = _setupStamp;
    final setupDone = prefs.getString('operator_setup_stamp') == stamp;

    await showOperatorSheet(
      context,
      name: _name,
      setupStamp: stamp,
      setupDone: setupDone,
    );
    if (mounted) _loadData();
  }

  // Kits Given Today -> kit list
  void _openMyDistributions() {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => Scaffold(
          appBar: AppBar(title: const Text('Distributions')),
          body: const SafeArea(
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(24, 8, 24, 32),
              child: KitsPage(),
            ),
          ),
        ),
      ),
    );
  }

  // ---- UI ----

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      body: Stack(
        children: [
          Positioned.fill(
            child: IndexedStack(
              index: _tabIndex,
              children: [
                _homeTab(),
                ProfilePage(
                  bottomPadding: 132,
                  scrollController: _profileScroll,
                  onLogout: widget.onLogout,
                ),
              ],
            ),
          ),
          _floatingTabBar(),
        ],
      ),
    );
  }

  Widget _homeTab() {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        onRefresh: () async {
          await _loadData();
          await _checkDevice();
        },
        child: ListView(
          controller: _homeScroll,
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 140),
          children: [
            _header(),
            const SizedBox(height: 20),

            // Registrations saved on the phone and not yet pushed.
            if (_pendingCount > 0) ...[
              _SyncCard(
                pending: _pendingCount,
                onSync: _openSync,
                onOpen: _openPending,
              ),
              const SizedBox(height: 14),
            ],

            // Compact rounded actions.
            if (_canAdd) ...[
              _CompactAction(
                color: AppColors.primaryBlue,
                icon: LucideIcons.userPlus,
                title: 'Beneficiary Registration',
                subtitle: 'Add a new beneficiary',
                onTap: _openRegistration,
              ),
              const SizedBox(height: 12),
            ],
            _CompactAction(
              color: AppColors.addBeneficiaryText,
              icon: LucideIcons.package,
              title: 'Beneficiary Operator',
              subtitle: 'Deliver materials',
              onTap: _openDistribution,
            ),

            if (_pendingCount > 0) ...[
              const SizedBox(height: 12),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    LucideIcons.alertTriangle,
                    size: 15,
                    color: AppColors.warning,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Sync pehle karo — offline registrations fingerprint '
                      'lookup me tab tak nahi milenge.',
                      style: TextStyle(
                        fontSize: 12,
                        height: 1.4,
                        color: AppColors.warning,
                      ),
                    ),
                  ),
                ],
              ),
            ],

            const SizedBox(height: 24),
            _registeredTodaySection(),
          ],
        ),
      ),
    );
  }

  /// Today's registrations listed under the operator card. The count includes
  /// records still waiting on the phone, so it matches the pill at the top.
  Widget _registeredTodaySection() {
    final count =
        _registeredToday == null ? null : _registeredToday! + _pendingCount;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text('Registered Today', style: AppTextStyles.sectionTitle),
            ),
            if (count != null)
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: AppColors.primaryBlueSoft,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Text(
                  '$count',
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: AppColors.primaryBlue,
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 12),
        if (_todayList.isEmpty)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
            decoration: BoxDecoration(
              color: AppColors.surfaceSoft,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppColors.border),
            ),
            child: Text(
              _pendingCount > 0
                  ? 'Sync karte hi aaj ki registrations yahan dikhengi.'
                  : 'Aaj abhi koi registration nahi hui.',
              style: const TextStyle(
                fontSize: 12.5,
                color: AppColors.textSecondary,
              ),
            ),
          )
        else
          ..._todayList.map(_todayTile),
      ],
    );
  }

  Widget _todayTile(Map<String, dynamic> member) {
    final rawName = member['full_name']?.toString().trim() ?? '';
    final name = rawName.isEmpty ? 'Name not filled' : rawName;
    final mobile = member['mobile']?.toString().trim() ?? '';
    final code = member['beneficiary_code']?.toString().trim() ?? '';
    final photo = member['photo']?.toString();

    final ImageProvider? avatar = isInlinePhoto(photo)
        ? MemoryImage(dataUrlBytes(photo!))
        : (photo != null && photo.trim().isNotEmpty)
            ? NetworkImage(resolveMediaUrl(photo))
            : null;

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.border),
      ),
      child: Row(
        children: [
          CircleAvatar(
            radius: 18,
            backgroundColor: AppColors.primaryBlueSoft,
            backgroundImage: avatar,
            child: avatar != null
                ? null
                : Text(
                    name[0].toUpperCase(),
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppColors.primaryBlue,
                    ),
                  ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: AppColors.textPrimary,
                  ),
                ),
                if (mobile.isNotEmpty)
                  Text(
                    mobile,
                    style: const TextStyle(
                      fontSize: 11.5,
                      color: AppColors.textSecondary,
                    ),
                  ),
              ],
            ),
          ),
          if (code.isNotEmpty)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: AppColors.surfaceSoft,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                code,
                style: const TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.textSecondary,
                ),
              ),
            ),
        ],
      ),
    );
  }

  /// Floating icon bar. Shrinks as soon as the home list is scrolled and
  /// restores at the top. No labels, no active "pill" — only the icon is
  /// highlighted.
  Widget _floatingTabBar() {
    final collapsed = _tabBarCollapsed;
    return Positioned(
      left: 0,
      right: 0,
      bottom: 14,
      child: SafeArea(
        top: false,
        child: Center(
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutCubic,
            width: collapsed ? 148 : 196,
            height: collapsed ? 48 : 60,
            padding: const EdgeInsets.symmetric(horizontal: 6),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(32),
              border: Border.all(color: AppColors.border),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x1A111827),
                  blurRadius: 24,
                  offset: Offset(0, 8),
                ),
              ],
            ),
            child: Row(
              children: [
                _tabItem(0, TablerIcons.home, collapsed),
                _tabItem(1, TablerIcons.user, collapsed),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _tabItem(int index, IconData icon, bool collapsed) {
    final selected = _tabIndex == index;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => _selectTab(index),
        child: Center(
          child: AnimatedScale(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            scale: selected ? 1.12 : 1,
            child: Icon(
              icon,
              size: collapsed ? 21 : 24,
              color: selected ? AppColors.primaryBlue : AppColors.textTertiary,
            ),
          ),
        ),
      ),
    );
  }

  Widget _header() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Namaste 🙏', style: AppTextStyles.pageSubtitle),
              const SizedBox(height: 2),
              Text(_name, style: AppTextStyles.pageTitle),
              const SizedBox(height: 2),
              Text(
                _roleLabel,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: AppColors.primaryBlue,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 12),
        _kitsPill(),
      ],
    );
  }

  /// Kits handed out today, in the corner where the profile avatar used to be.
  Widget _kitsPill() {
    return Material(
      color: AppColors.successGreenSoft,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        borderRadius: BorderRadius.circular(20),
        onTap: _openMyDistributions,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: AppColors.statDonationsBorder),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(
                TablerIcons.package,
                size: 15,
                color: AppColors.successGreen,
              ),
              const SizedBox(width: 6),
              Text(
                '${_kitGivenToday ?? '–'}',
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w700,
                  color: AppColors.successGreen,
                ),
              ),
              const SizedBox(width: 3),
              const Text(
                'kits',
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.successGreen,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CompactAction extends StatelessWidget {
  final Color color;
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  const _CompactAction({
    required this.color,
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: color,
      borderRadius: BorderRadius.circular(20),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: Colors.white.withAlpha(46),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Icon(icon, color: Colors.white, size: 20),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: Colors.white.withAlpha(215),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(
                LucideIcons.chevronRight,
                color: Colors.white.withAlpha(200),
                size: 18,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Yellow reminder that this phone still holds registrations. Tapping the
/// card opens the queue; the button pushes everything now.
class _SyncCard extends StatelessWidget {
  final int pending;
  final VoidCallback onSync;
  final VoidCallback onOpen;

  const _SyncCard({
    required this.pending,
    required this.onSync,
    required this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: const Color(0xFFFFF7E6),
      borderRadius: AppTheme.radiusCard,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onOpen,
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            borderRadius: AppTheme.radiusCard,
            border: Border.all(color: const Color(0xFFF3E3C1)),
          ),
          child: Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: const Color(0xFFFFEBC7),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(
                  LucideIcons.refreshCw,
                  size: 21,
                  color: AppColors.warning,
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Pending Sync · $pending',
                      style: const TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w700,
                        color: AppColors.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 2),
                    const Text(
                      'Registrations phone pe saved hain',
                      style: TextStyle(
                        fontSize: 12.5,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              FilledButton(
                onPressed: onSync,
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.warning,
                  foregroundColor: Colors.white,
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  minimumSize: const Size(0, 40),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
                child: const Text(
                  'Sync Now',
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
