import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../main.dart';
import '../services/api_service.dart';
import '../utils/responsive.dart';
import '../utils/sevak_meta.dart';
import '../widgets/sevak_status_stamp.dart';

const _sevakGreen = Color(0xFF1D7A4F);

/// Full application view, opened from a Library row.
///
/// A quiet header, one membership card with the period, then the records that
/// are not already on screen. Actions stay pinned to the bottom so the desk can
/// verify, approve, reject or renew without scrolling back.
class LibraryApplicationSheet extends StatefulWidget {
  final Map<String, dynamic> application;
  final Future<void> Function()? onChanged;
  final VoidCallback? onSessionExpired;

  /// Injection points used by the preview harness and tests. Production callers
  /// leave these null and the sheet reads the live endpoints.
  final Future<Map<String, dynamic>> Function(String id)? loadApplication;
  final Future<Map<String, String?>> Function(String id)? loadPhotos;

  const LibraryApplicationSheet({
    super.key,
    required this.application,
    this.onChanged,
    this.onSessionExpired,
    this.loadApplication,
    this.loadPhotos,
  });

  @override
  State<LibraryApplicationSheet> createState() =>
      _LibraryApplicationSheetState();
}

class _LibraryApplicationSheetState extends State<LibraryApplicationSheet> {
  late Map<String, dynamic> _row;
  Map<String, String?> _photos = const {};
  bool _loading = true;
  String? _error;
  String? _busyAction;

  @override
  void initState() {
    super.initState();
    _row = Map<String, dynamic>.from(widget.application);
    _loadDetail();
  }

  String? get _id {
    final id = _row['id'];
    if (id == null) return null;
    final value = id.toString().trim();
    return value.isEmpty ? null : value;
  }

  Map<String, dynamic> get _data {
    final raw = _row['data'];
    return raw is Map ? Map<String, dynamic>.from(raw) : const {};
  }

  String get _name {
    final name = _row['full_name']?.toString().trim() ?? '';
    return name.isEmpty ? 'Unnamed applicant' : name;
  }

  String get _plan {
    final plan = _row['membership_type']?.toString().trim() ?? '';
    return plan.isEmpty ? 'No plan' : plan;
  }

  num get _discount {
    final raw = _row['discount_amount'];
    if (raw is num) return raw;
    return num.tryParse(raw?.toString() ?? '') ?? 0;
  }

  num get _fee {
    final raw = _row['membership_fee'];
    if (raw is num) return raw;
    return num.tryParse(raw?.toString() ?? '') ?? 0;
  }

  Future<void> _loadDetail() async {
    final id = _id;
    if (id == null) {
      setState(() => _loading = false);
      return;
    }
    if (!_loading) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final loadApplication =
          widget.loadApplication ?? ApiService.getSevakApplication;
      final loadPhotos = widget.loadPhotos ?? ApiService.getSevakPhotoUrls;
      final results = await Future.wait<dynamic>([
        loadApplication(id),
        loadPhotos(id).catchError((Object _) => <String, String?>{}),
      ]).timeout(const Duration(seconds: 60));
      if (!mounted) return;
      final detail = results[0] as Map<String, dynamic>;
      setState(() {
        _row = {..._row, ...detail};
        _photos = results[1] as Map<String, String?>;
        _loading = false;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = sevakErrorMessage(error);
      });
    }
  }

  void _merge(Map<String, dynamic> updated) {
    if (updated.isEmpty || !mounted) return;
    setState(() => _row = {..._row, ...updated});
  }

  void _snack(String message, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        behavior: SnackBarBehavior.floating,
        backgroundColor: error ? const Color(0xFFba1a1a) : _sevakGreen,
      ),
    );
  }

  void _handleAuthError(Object error) {
    if (isSevakAuthError(error)) {
      _snack('Session expired. Sign in again.', error: true);
      widget.onSessionExpired?.call();
    } else {
      _snack(sevakErrorMessage(error), error: true);
    }
  }

  Future<bool> _perform(
    String key,
    Future<Map<String, dynamic>> Function() action,
    String Function(Map<String, dynamic> updated) successMessage,
  ) async {
    if (_busyAction != null) return false;
    setState(() => _busyAction = key);
    try {
      final updated = await action();
      if (!mounted) return false;
      _merge(updated);
      await widget.onChanged?.call();
      if (!mounted) return false;
      _snack(successMessage(updated));
      return true;
    } catch (error) {
      if (!mounted) return false;
      _handleAuthError(error);
      return false;
    } finally {
      if (mounted) setState(() => _busyAction = null);
    }
  }

  // ---- Actions ---------------------------------------------------------

  Future<void> _verify() async {
    final actual = _fee;
    final controller = TextEditingController(
      text: actual == actual.roundToDouble()
          ? actual.round().toString()
          : actual.toString(),
    );
    String? error;
    num collect = actual;

    final amount = await showDialog<num>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          final discount = (actual - collect).clamp(0, actual).toDouble();
          return AlertDialog(
            title: const Text('Verify payment'),
            content: SizedBox(
              width: 360,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Expanded(child: Text('Actual amount')),
                      Text(
                        formatSevakInr(actual),
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: controller,
                    autofocus: true,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: InputDecoration(
                      labelText: 'Amount to collect (₹)',
                      errorText: error,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    onChanged: (value) {
                      final parsed = num.tryParse(value.trim());
                      setDialogState(() {
                        collect = parsed ?? 0;
                        error = parsed == null || parsed < 0 || parsed > actual
                            ? 'Enter an amount up to ${formatSevakInr(actual)}'
                            : null;
                      });
                    },
                  ),
                  if (discount > 0) ...[
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Expanded(child: Text('Discount')),
                        Text(
                          formatSevakInr(discount),
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF15803d),
                            fontFeatures: [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancel'),
              ),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: _sevakGreen,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                onPressed: () {
                  final parsed = num.tryParse(controller.text.trim());
                  if (parsed == null || parsed < 0 || parsed > actual) {
                    setDialogState(
                      () => error =
                          'Enter an amount up to ${formatSevakInr(actual)}',
                    );
                    return;
                  }
                  Navigator.pop(ctx, parsed);
                },
                child: Text('Verify ${formatSevakInr(collect)}'),
              ),
            ],
          );
        },
      ),
    );
    controller.dispose();
    if (amount == null) return;

    final id = _id;
    if (id == null) return;
    final discount = (actual - amount).clamp(0, actual).toDouble();
    await _perform(
      'verify',
      () => ApiService.verifySevakApplication(id, discountAmount: discount),
      (_) => discount > 0
          ? 'Payment verified · ${formatSevakInr(discount)} discount'
          : 'Payment verified · membership approved',
    );
  }

  Future<void> _reject() async {
    final scheme = Theme.of(context).colorScheme;
    final controller = TextEditingController();
    String? validation;
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('Reject application?'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '$_name will see this reason, so write something the applicant '
                'can act on.',
                style: Theme.of(ctx).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: controller,
                autofocus: true,
                maxLines: 3,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: 'Reason',
                  errorText: validation,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: scheme.error,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              onPressed: () {
                final value = controller.text.trim();
                if (value.isEmpty) {
                  setDialogState(() => validation = 'Enter a reason');
                  return;
                }
                Navigator.pop(ctx, value);
              },
              child: const Text('Reject'),
            ),
          ],
        ),
      ),
    );
    controller.dispose();
    if (reason == null || reason.isEmpty) return;
    final id = _id;
    if (id == null) return;
    await _perform(
      'reject',
      () => ApiService.rejectSevakApplication(id, reason),
      (_) => 'Application rejected',
    );
  }

  Future<void> _renew() async {
    final preview = sevakRenewalPreview(_row);
    if (preview == null) {
      _snack('This application has no membership plan to renew.', error: true);
      return;
    }
    final request = await showDialog<_RenewRequest>(
      context: context,
      builder: (_) => _RenewMembershipDialog(row: _row, preview: preview),
    );
    if (request == null) return;
    final id = _id;
    if (id == null) return;
    await _perform(
      'renew',
      () => ApiService.renewSevakApplication(
        id,
        fee: request.fee,
        discountAmount: request.discount,
        membershipType: request.plan,
        transactionId: request.transactionId,
        startDate: request.startDate,
      ),
      (updated) => 'Renewed until ${formatSevakDate(updated['end_date'])}',
    );
  }

  // ---- UI --------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final colors = Theme.of(context).extension<AppColors>()!;
    final status = _row['status']?.toString();
    final actions = sevakActionsFor(status);

    return DraggableScrollableSheet(
      initialChildSize: 0.84,
      minChildSize: 0.5,
      maxChildSize: 0.95,
      expand: false,
      builder: (ctx, scrollController) => Container(
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(20)),
        ),
        child: Column(
          children: [
            Center(
              child: Container(
                width: 36,
                height: 4,
                margin: const EdgeInsets.only(top: 8),
                decoration: BoxDecoration(
                  color: colors.outlineVariant,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
            _buildHeader(scheme, textTheme),
            if (_loading)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: LinearProgressIndicator(
                  minHeight: 2,
                  color: scheme.secondary,
                  backgroundColor: colors.surfaceContainerHigh,
                ),
              )
            else
              const SizedBox(height: 6),
            Expanded(
              child: ListView(
                controller: scrollController,
                padding: EdgeInsets.fromLTRB(
                  Responsive.pad(context, 16),
                  Responsive.pad(context, 4),
                  Responsive.pad(context, 16),
                  Responsive.pad(context, 24),
                ),
                children: [
                  if (_error != null) ...[
                    _InlineWarning(
                      message: _error!,
                      onRetry: _loadDetail,
                      scheme: scheme,
                      textTheme: textTheme,
                      colors: colors,
                    ),
                    const SizedBox(height: 10),
                  ],
                  if (status == 'REJECTED') ...[
                    _RejectionNote(
                      reason: _row['reject_reason']?.toString() ?? '',
                      scheme: scheme,
                      textTheme: textTheme,
                    ),
                    const SizedBox(height: 10),
                  ],
                  if (status == 'SUBMITTED') ...[
                    _PaymentPendingNote(scheme: scheme, textTheme: textTheme),
                    const SizedBox(height: 10),
                  ],
                  _buildHeroCard(scheme, textTheme, colors, status),
                  const SizedBox(height: 12),
                  _buildPaymentsSection(colors, scheme, textTheme),
                  const SizedBox(height: 10),
                  _buildApplicantSection(colors, scheme, textTheme),
                  const SizedBox(height: 10),
                  _buildContactSection(colors, scheme, textTheme),
                  const SizedBox(height: 10),
                  _buildIdentitySection(colors, scheme, textTheme),
                  const SizedBox(height: 10),
                  _buildDocumentsSection(colors, scheme, textTheme),
                  if (_renewalPayments.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    _buildRenewalHistory(colors, scheme, textTheme),
                  ],
                  const SizedBox(height: 12),
                  Text(
                    'Applied ${formatSevakDate(_row['created_at'])}'
                    '${formatSevakTime(_row['created_at']).isEmpty ? '' : ' · ${formatSevakTime(_row['created_at'])}'}'
                    ' · ${_row['ref'] ?? ''}',
                    style: textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant.withValues(alpha: 0.8),
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
            ),
            if (actions.hasAny || (status == 'APPROVED' && _plan == 'No plan'))
              _buildActionBar(scheme, textTheme, colors, actions),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader(ColorScheme scheme, TextTheme textTheme) {
    final status = _row['status']?.toString();
    final stampMeta = status == 'APPROVED'
        ? (sevakMembershipStatusMeta(_row) ?? sevakStatusMeta(status))
        : sevakStatusMeta(status);
    final membershipId = _row['membership_id']?.toString().trim() ?? '';
    final ref = _row['ref']?.toString().trim() ?? '';

    return Padding(
      padding: EdgeInsets.fromLTRB(
        Responsive.pad(context, 16),
        Responsive.pad(context, 8),
        Responsive.pad(context, 8),
        0,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                    color: scheme.onSurface,
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    SevakStatusStamp(
                      meta: stampMeta,
                      fontSize: 11,
                    ),
                    if (ref.isNotEmpty)
                      Text(
                        'Ref $ref',
                        style: textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                          fontWeight: FontWeight.w500,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                    if (membershipId.isNotEmpty)
                      Text(
                        'Member $membershipId',
                        style: textTheme.labelSmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                          fontWeight: FontWeight.w500,
                          fontFeatures: const [FontFeature.tabularFigures()],
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
          IconButton(
            onPressed: () => Navigator.of(context).pop(),
            tooltip: 'Close',
            icon: const Icon(LucideIcons.x, size: 20),
          ),
        ],
      ),
    );
  }

  Widget _buildHeroCard(
    ColorScheme scheme,
    TextTheme textTheme,
    AppColors colors,
    String? status,
  ) {
    final approved = status == 'APPROVED';
    final days = sevakDaysRemaining(_row['end_date']);
    final fraction = _periodFraction(_row['start_date'], _row['end_date']);
    final accent = approved && days != null
        ? sevakDaysToneColor(days.tone)
        : scheme.secondary;

    return Container(
      padding: EdgeInsets.all(Responsive.pad(context, 14)),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Membership',
                      style: textTheme.labelSmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      _plan,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: scheme.onSurface,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    formatSevakInr(_row['membership_fee']),
                    style: textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      color: scheme.onSurface,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                  if (_discount > 0)
                    Text(
                      '${formatSevakInr(_discount)} off',
                      style: textTheme.labelSmall?.copyWith(
                        color: const Color(0xFF15803d),
                        fontWeight: FontWeight.w700,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                ],
              ),
            ],
          ),
          SizedBox(height: Responsive.pad(context, 12)),
          if (approved && fraction != null) ...[
            ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: LinearProgressIndicator(
                value: fraction,
                minHeight: Responsive.pad(context, 6),
                color: accent,
                backgroundColor: colors.surfaceContainerHigh,
              ),
            ),
            SizedBox(height: Responsive.pad(context, 8)),
            Row(
              children: [
                Text(
                  days?.text ?? '—',
                  maxLines: 1,
                  style: textTheme.labelSmall?.copyWith(
                    color: accent,
                    fontWeight: FontWeight.w700,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    formatSevakPeriod(_row['start_date'], _row['end_date']),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.right,
                    style: textTheme.labelSmall?.copyWith(
                      color: scheme.onSurfaceVariant,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ],
            ),
          ] else ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: _heroMeta(
                    'Start',
                    formatSevakDate(_row['start_date']),
                    scheme,
                    textTheme,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: _heroMeta(
                    'End',
                    formatSevakDate(_row['end_date']),
                    scheme,
                    textTheme,
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _heroMeta(
    String label,
    String value,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: textTheme.labelSmall?.copyWith(
            color: scheme.onSurfaceVariant,
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          value,
          style: textTheme.bodySmall?.copyWith(
            color: scheme.onSurface,
            fontWeight: FontWeight.w600,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }

  Widget _buildPaymentsSection(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return _DetailSection(
      title: 'Payments and renewals',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: _grid([
        _GridItem('Renewals', formatSevakCount(_row['renewal_count'])),
        _GridItem('Renewal fees', formatSevakInr(_row['renewal_fees'])),
        _GridItem('Last renewed', formatSevakDate(_row['last_renewed_at'])),
        _GridItem(
          'Transaction ID',
          _text(_row['transaction_id']),
          fullWidth: true,
        ),
      ]),
    );
  }

  Widget _buildApplicantSection(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return _DetailSection(
      title: 'Applicant',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: _grid([
        _GridItem('Guardian', _text(_data['guardianName']), fullWidth: true),
        _GridItem('Date of birth', formatSevakDate(_data['dateOfBirth'])),
        _GridItem('Gender', _text(_data['gender'])),
        _GridItem('Category', _text(_data['category'])),
        _GridItem('Occupation', _text(_data['occupation'])),
        _GridItem('Qualification', _text(_data['educationalQualification'])),
      ]),
    );
  }

  Widget _buildContactSection(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return _DetailSection(
      title: 'Contact and address',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: _grid([
        _GridItem('Mobile', _text(_row['mobile'])),
        _GridItem('Alternate', _text(_data['alternateMobileNumber'])),
        _GridItem('Email', _text(_row['email']), fullWidth: true),
        _GridItem('Address', _text(_data['currentAddress']), fullWidth: true),
        _GridItem('City', _text(_data['city'])),
        _GridItem('State', _text(_data['state'])),
        _GridItem('PIN code', _text(_data['pinCode'])),
      ]),
    );
  }

  Widget _buildIdentitySection(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return _DetailSection(
      title: 'Identity',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: _grid([
        _GridItem(
          'Document',
          _text(_row['identity_proof_type'] ?? _data['identityProofType']),
        ),
        _GridItem(
          'Number',
          _text(_row['identity_number'] ?? _data['identityNumber']),
          fullWidth: true,
        ),
      ]),
    );
  }

  Widget _buildDocumentsSection(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    final entries = [
      ('Passport photo', _photos['passport']),
      ('Identity proof', _photos['identity']),
      ('Signature', _photos['signature']),
    ];
    final hasAny = entries.any(
      (entry) => entry.$2 != null && entry.$2!.isNotEmpty,
    );

    return _DetailSection(
      title: 'Documents',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: hasAny
          ? Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (var i = 0; i < entries.length; i++) ...[
                  if (i > 0) const SizedBox(width: 8),
                  Expanded(
                    child: _DocumentTile(
                      label: entries[i].$1,
                      url: entries[i].$2,
                      scheme: scheme,
                      textTheme: textTheme,
                      onOpen: (url) => _openDocument(entries[i].$1, url),
                    ),
                  ),
                ],
              ],
            )
          : Row(
              children: [
                Icon(
                  LucideIcons.imageOff,
                  size: Responsive.sp(context, 17),
                  color: scheme.onSurfaceVariant,
                ),
                const SizedBox(width: 8),
                Text(
                  'No documents uploaded',
                  style: textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
    );
  }

  Widget _buildRenewalHistory(
    AppColors colors,
    ColorScheme scheme,
    TextTheme textTheme,
  ) {
    return _DetailSection(
      title: 'Renewal history',
      colors: colors,
      textTheme: textTheme,
      scheme: scheme,
      child: Column(
        children: [
          for (var i = 0; i < _renewalPayments.length; i++)
            _RenewalEntry(
              entry: _renewalPayments[i],
              isLast: i == _renewalPayments.length - 1,
              scheme: scheme,
              textTheme: textTheme,
            ),
        ],
      ),
    );
  }

  List<Map<String, dynamic>> get _renewalPayments {
    final raw = _row['renewal_payments'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map((entry) => Map<String, dynamic>.from(entry))
        .toList();
  }

  Widget _grid(List<_GridItem> items) {
    return LayoutBuilder(
      builder: (context, constraints) {
        const gap = 12.0;
        final half = (constraints.maxWidth - gap) / 2;
        return Wrap(
          spacing: gap,
          runSpacing: 12,
          children: [
            for (final item in items)
              SizedBox(
                width: item.fullWidth ? constraints.maxWidth : half,
                child: _InfoCell(item: item),
              ),
          ],
        );
      },
    );
  }

  String _text(dynamic value) {
    final text = value?.toString().trim() ?? '';
    return text.isEmpty ? '—' : text;
  }

  DateTime? _asDate(dynamic value) {
    final raw = value?.toString().trim() ?? '';
    if (raw.isEmpty) return null;
    final iso = raw.length >= 10 ? raw.substring(0, 10) : raw;
    return DateTime.tryParse(iso);
  }

  double? _periodFraction(dynamic start, dynamic end) {
    final s = _asDate(start);
    final e = _asDate(end);
    if (s == null || e == null || !e.isAfter(s)) return null;
    final total = e.difference(s).inMinutes;
    if (total <= 0) return null;
    final elapsed = DateTime.now().difference(s).inMinutes;
    return (elapsed / total).clamp(0.0, 1.0);
  }

  Widget _buildActionBar(
    ColorScheme scheme,
    TextTheme textTheme,
    AppColors colors,
    SevakActions actions,
  ) {
    final canRenew = actions.canRenew && _plan != 'No plan';
    Widget? primary;
    if (actions.canVerify) {
      primary = _primaryButton(
        key: 'verify',
        label: 'Verify payment',
        icon: LucideIcons.shieldCheck,
        color: scheme.secondary,
        onPressed: _verify,
        scheme: scheme,
      );
    } else if (canRenew) {
      primary = _primaryButton(
        key: 'renew',
        label: 'Renew membership',
        icon: LucideIcons.refreshCw,
        color: scheme.secondary,
        onPressed: _renew,
        scheme: scheme,
      );
    }

    Widget content;
    if (primary != null && actions.canReject) {
      content = Row(
        children: [
          Expanded(
            child: _rejectButton(
              key: 'reject',
              scheme: scheme,
              textTheme: textTheme,
              onPressed: _reject,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(flex: 2, child: primary),
        ],
      );
    } else if (primary != null) {
      content = primary;
    } else if (actions.canReject) {
      content = _rejectButton(
        key: 'reject',
        scheme: scheme,
        textTheme: textTheme,
        onPressed: _reject,
      );
    } else {
      content = Text(
        'No action is available for this status.',
        textAlign: TextAlign.center,
        style: textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
      );
    }

    return Container(
      decoration: BoxDecoration(
        color: colors.surfaceContainerLowest,
        border: Border(
          top: BorderSide(color: colors.outlineVariant.withValues(alpha: 0.55)),
        ),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: EdgeInsets.fromLTRB(
            Responsive.pad(context, 16),
            Responsive.pad(context, 10),
            Responsive.pad(context, 16),
            Responsive.pad(context, 10),
          ),
          child: content,
        ),
      ),
    );
  }

  Widget _primaryButton({
    required String key,
    required String label,
    required IconData icon,
    required Color color,
    required VoidCallback onPressed,
    required ColorScheme scheme,
  }) {
    final busy = _busyAction == key;
    final disabled = _busyAction != null;
    return SizedBox(
      width: double.infinity,
      child: FilledButton.icon(
        onPressed: disabled ? null : onPressed,
        style: FilledButton.styleFrom(
          backgroundColor: color,
          foregroundColor: Colors.white,
          padding: EdgeInsets.symmetric(vertical: Responsive.pad(context, 12)),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        ),
        icon: busy
            ? SizedBox(
                width: Responsive.sp(context, 16),
                height: Responsive.sp(context, 16),
                child: const CircularProgressIndicator(
                  strokeWidth: 2,
                  color: Colors.white,
                ),
              )
            : Icon(icon, size: Responsive.sp(context, 18)),
        label: Text(busy ? 'Working…' : label),
      ),
    );
  }

  Widget _rejectButton({
    required String key,
    required ColorScheme scheme,
    required TextTheme textTheme,
    required VoidCallback onPressed,
  }) {
    final busy = _busyAction == key;
    final disabled = _busyAction != null;
    return OutlinedButton.icon(
      onPressed: disabled ? null : onPressed,
      style: OutlinedButton.styleFrom(
        foregroundColor: scheme.error,
        padding: EdgeInsets.symmetric(vertical: Responsive.pad(context, 12)),
        side: BorderSide(color: scheme.error.withValues(alpha: 0.45)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      icon: busy
          ? SizedBox(
              width: Responsive.sp(context, 16),
              height: Responsive.sp(context, 16),
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: scheme.error,
              ),
            )
          : Icon(LucideIcons.ban, size: Responsive.sp(context, 17)),
      label: const Text('Reject'),
    );
  }

  void _openDocument(String label, String url) {
    showDialog<void>(
      context: context,
      barrierColor: Colors.black.withValues(alpha: 0.9),
      builder: (ctx) => Dialog(
        insetPadding: const EdgeInsets.all(12),
        backgroundColor: Colors.transparent,
        child: SizedBox(
          height: MediaQuery.sizeOf(ctx).height * 0.78,
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      label,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 15,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.pop(ctx),
                    tooltip: 'Close',
                    icon: const Icon(LucideIcons.x, color: Colors.white),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: ColoredBox(
                    color: Colors.white,
                    child: InteractiveViewer(
                      minScale: 0.8,
                      maxScale: 4,
                      child: Center(
                        child: Image.network(
                          url,
                          fit: BoxFit.contain,
                          errorBuilder: (_, _, _) => const Center(
                            child: Text(
                              'Could not load this document',
                              style: TextStyle(color: Color(0xFF5f6368)),
                            ),
                          ),
                        ),
                      ),
                    ),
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

// ---- Small shared pieces ----------------------------------------------

class _DetailSection extends StatelessWidget {
  final String title;
  final Widget child;
  final AppColors colors;
  final ColorScheme scheme;
  final TextTheme textTheme;

  const _DetailSection({
    required this.title,
    required this.child,
    required this.colors,
    required this.scheme,
    required this.textTheme,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(Responsive.pad(context, 14)),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLowest,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: colors.outlineVariant.withValues(alpha: 0.55),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: textTheme.labelMedium?.copyWith(
              fontWeight: FontWeight.w700,
              color: scheme.onSurface,
            ),
          ),
          const SizedBox(height: 10),
          child,
        ],
      ),
    );
  }
}

class _GridItem {
  final String label;
  final String value;
  final bool fullWidth;

  const _GridItem(this.label, this.value, {this.fullWidth = false});
}

class _InfoCell extends StatelessWidget {
  final _GridItem item;

  const _InfoCell({required this.item});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          item.label,
          style: textTheme.labelSmall?.copyWith(
            color: scheme.onSurfaceVariant,
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          item.value,
          style: textTheme.bodySmall?.copyWith(
            color: scheme.onSurface,
            fontWeight: FontWeight.w600,
            height: 1.35,
          ),
        ),
      ],
    );
  }
}

class _DocumentTile extends StatelessWidget {
  final String label;
  final String? url;
  final ColorScheme scheme;
  final TextTheme textTheme;
  final void Function(String url) onOpen;

  const _DocumentTile({
    required this.label,
    required this.url,
    required this.scheme,
    required this.textTheme,
    required this.onOpen,
  });

  @override
  Widget build(BuildContext context) {
    final link = url;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        AspectRatio(
          aspectRatio: 1,
          child: Material(
            color: Colors.white,
            borderRadius: BorderRadius.circular(10),
            clipBehavior: Clip.antiAlias,
            child: Container(
              decoration: BoxDecoration(
                border: Border.all(
                  color: scheme.outlineVariant.withValues(alpha: 0.6),
                ),
                borderRadius: BorderRadius.circular(10),
              ),
              child: link == null || link.isEmpty
                  ? Center(
                      child: Icon(
                        LucideIcons.imageOff,
                        size: Responsive.sp(context, 19),
                        color: scheme.onSurfaceVariant,
                      ),
                    )
                  : InkWell(
                      onTap: () => onOpen(link),
                      child: Image.network(
                        link,
                        fit: BoxFit.contain,
                        cacheWidth: 320,
                        loadingBuilder: (context, child, progress) {
                          if (progress == null) return child;
                          return Center(
                            child: SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: scheme.secondary,
                              ),
                            ),
                          );
                        },
                        errorBuilder: (_, _, _) => Center(
                          child: Icon(
                            LucideIcons.imageOff,
                            size: Responsive.sp(context, 19),
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ),
                    ),
            ),
          ),
        ),
        const SizedBox(height: 5),
        Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: textTheme.labelSmall?.copyWith(
            color: scheme.onSurfaceVariant,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    );
  }
}

class _RenewalEntry extends StatelessWidget {
  final Map<String, dynamic> entry;
  final bool isLast;
  final ColorScheme scheme;
  final TextTheme textTheme;

  const _RenewalEntry({
    required this.entry,
    required this.isLast,
    required this.scheme,
    required this.textTheme,
  });

  @override
  Widget build(BuildContext context) {
    final txn = entry['txn']?.toString().trim() ?? '';
    final start = formatSevakDate(entry['start_date']);
    final end = formatSevakDate(entry['end_date']);
    final rawDiscount = entry['discount'];
    final discount = rawDiscount is num
        ? rawDiscount.toDouble()
        : double.tryParse(rawDiscount?.toString() ?? '') ?? 0;
    return Padding(
      padding: EdgeInsets.only(bottom: isLast ? 0 : 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Renewed ${formatSevakDate(entry['date'])}',
                  style: textTheme.bodySmall?.copyWith(
                    color: scheme.onSurface,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              Text(
                formatSevakInr(entry['amount']),
                style: textTheme.bodySmall?.copyWith(
                  color: scheme.onSurface,
                  fontWeight: FontWeight.w700,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
          const SizedBox(height: 1),
          Text(
            '$start – $end'
            '${discount > 0 ? ' · ${formatSevakInr(discount)} off' : ''}'
            '${txn.isEmpty ? '' : ' · UTR $txn'}',
            style: textTheme.labelSmall?.copyWith(
              color: scheme.onSurfaceVariant,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          if (!isLast)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Divider(
                height: 1,
                color: scheme.outlineVariant.withValues(alpha: 0.45),
              ),
            ),
        ],
      ),
    );
  }
}

class _RejectionNote extends StatelessWidget {
  final String reason;
  final ColorScheme scheme;
  final TextTheme textTheme;

  const _RejectionNote({
    required this.reason,
    required this.scheme,
    required this.textTheme,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: scheme.errorContainer.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(LucideIcons.ban, size: 16, color: scheme.error),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Rejected',
                  style: textTheme.labelMedium?.copyWith(
                    color: scheme.onErrorContainer,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  reason.isEmpty ? 'No reason was recorded.' : reason,
                  style: textTheme.bodySmall?.copyWith(
                    color: scheme.onErrorContainer,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PaymentPendingNote extends StatelessWidget {
  final ColorScheme scheme;
  final TextTheme textTheme;

  const _PaymentPendingNote({required this.scheme, required this.textTheme});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: sevakStatusMeta('SUBMITTED').soft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            LucideIcons.clock,
            size: 16,
            color: sevakStatusMeta('SUBMITTED').color,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Awaiting applicant payment',
                  style: textTheme.labelMedium?.copyWith(
                    color: sevakStatusMeta('SUBMITTED').text,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  'Verify the payment here once it is recorded.',
                  style: textTheme.bodySmall?.copyWith(
                    color: sevakStatusMeta('SUBMITTED').text,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _InlineWarning extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;
  final ColorScheme scheme;
  final TextTheme textTheme;
  final AppColors colors;

  const _InlineWarning({
    required this.message,
    required this.onRetry,
    required this.scheme,
    required this.textTheme,
    required this.colors,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      decoration: BoxDecoration(
        color: colors.surfaceContainerLow,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Icon(LucideIcons.cloudOff, size: 16, color: scheme.onSurfaceVariant),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ),
          TextButton(onPressed: onRetry, child: const Text('Retry')),
        ],
      ),
    );
  }
}

// ---- Renewal dialog ----------------------------------------------------

class _RenewRequest {
  final num fee;
  final num discount;
  final String plan;
  final String transactionId;
  final String startDate;

  const _RenewRequest({
    required this.fee,
    this.discount = 0,
    required this.plan,
    required this.transactionId,
    required this.startDate,
  });
}

class _RenewMembershipDialog extends StatefulWidget {
  final Map<String, dynamic> row;
  final SevakRenewalPreview preview;

  const _RenewMembershipDialog({required this.row, required this.preview});

  @override
  State<_RenewMembershipDialog> createState() => _RenewMembershipDialogState();
}

class _RenewMembershipDialogState extends State<_RenewMembershipDialog> {
  static const Map<String, num> _defaultPlanFees = {
    'Daily': 250,
    'Half Monthly': 500,
    'Monthly': 1650,
    'Quarterly': 4950,
    'Half-Yearly': 9900,
    'Annual': 19800,
    'Yearly': 19800,
  };

  late final TextEditingController _feeController;
  final TextEditingController _txnController = TextEditingController();
  late DateTime _start;
  late String _plan;
  List<String> _plans = sevakPlans;
  Map<String, num> _planFees = Map<String, num>.from(_defaultPlanFees);
  String? _feeError;
  String? _txnError;

  num _rowFee() {
    final fee = widget.row['membership_fee'];
    if (fee is num) return fee;
    return num.tryParse(fee?.toString() ?? '') ?? 0;
  }

  num get _actualFee {
    final price = _planFees[_plan];
    if (price != null && price >= 0) return price;
    return _rowFee();
  }

  num get _discount {
    final entered = num.tryParse(_feeController.text.trim());
    if (entered == null || entered < 0 || entered > _actualFee) return 0;
    return _actualFee - entered;
  }

  @override
  void initState() {
    super.initState();
    _plan = widget.row['membership_type']?.toString() ?? 'Monthly';
    if (!_planFees.containsKey(_plan)) _planFees[_plan] = _rowFee();
    final initialFee = _planFees[_plan] ?? _rowFee();
    _feeController = TextEditingController(
      text: initialFee == initialFee.roundToDouble()
          ? initialFee.round().toString()
          : initialFee.toString(),
    );
    _start = DateTime.tryParse(widget.preview.from) ?? DateTime.now();
    _loadPlans();
  }

  Future<void> _loadPlans() async {
    try {
      final rows = await ApiService.getSevakPlans();
      if (!mounted || rows.isEmpty) return;
      final fees = Map<String, num>.from(_planFees);
      final names = <String>[];
      for (final row in rows) {
        final name = row['name']?.toString().trim() ?? '';
        final rawFee = row['fee'];
        final fee = rawFee is num ? rawFee : num.tryParse(rawFee?.toString() ?? '');
        if (name.isEmpty || fee == null) continue;
        names.add(name);
        fees[name] = fee;
      }
      if (names.isEmpty) return;
      setState(() {
        _planFees = fees;
        if (!names.contains(_plan)) names.add(_plan);
        _plans = names;
        final price = _planFees[_plan];
        if (price != null) {
          _feeController.text = price == price.roundToDouble()
              ? price.round().toString()
              : price.toString();
        }
      });
    } catch (_) {
      // Keep the bundled fallback rates if the plans endpoint is unavailable.
    }
  }

  @override
  void dispose() {
    _feeController.dispose();
    _txnController.dispose();
    super.dispose();
  }

  DateTime? get _newEnd =>
      computeSevakEndDate(_start, _plan.isEmpty ? null : _plan);

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _start,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked != null && mounted) setState(() => _start = picked);
  }

  void _submit() {
    final fee = num.tryParse(_feeController.text.trim());
    final txn = _txnController.text.trim();
    setState(() {
      _feeError = fee == null || fee < 0 || fee > _actualFee
          ? 'Enter an amount up to ${formatSevakInr(_actualFee)}'
          : null;
      _txnError = txn.isEmpty
          ? 'Enter the transaction / UTR id'
          : (txn.length > 64 ? 'Use 64 characters or fewer' : null);
    });
    if (_feeError != null || _txnError != null) return;
    Navigator.pop(
      context,
      _RenewRequest(
        fee: fee!,
        discount: _actualFee - fee,
        plan: _plan,
        transactionId: txn,
        startDate: toSevakIsoDate(_start),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final end = _newEnd;

    return AlertDialog(
      title: const Text('Renew membership'),
      content: SizedBox(
        width: 360,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      initialValue: _plans.contains(_plan) ? _plan : null,
                      decoration: InputDecoration(
                        labelText: 'Membership plan',
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                        isDense: true,
                      ),
                      items: [
                        for (final plan in _plans)
                          DropdownMenuItem(
                            value: plan,
                            child: Text(plan),
                          ),
                      ],
                      onChanged: (plan) {
                        if (plan == null) return;
                        final price = _planFees[plan];
                        setState(() {
                          _plan = plan;
                          _feeError = null;
                          if (price != null) {
                            _feeController.text = price == price.roundToDouble()
                                ? price.round().toString()
                                : price.toString();
                          }
                        });
                      },
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerRight,
                child: Text(
                  widget.preview.keepsRemaining
                      ? 'Keeps remaining days'
                      : 'Starts today',
                  style: textTheme.labelSmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              InkWell(
                onTap: _pickDate,
                borderRadius: BorderRadius.circular(8),
                child: InputDecorator(
                  decoration: InputDecoration(
                    labelText: 'Renewal start date',
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                    suffixIcon: const Icon(LucideIcons.calendarDays, size: 18),
                  ),
                  child: Text(formatSevakDate(toSevakIsoDate(_start))),
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Actual fee',
                      style: textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ),
                  Text(
                    formatSevakInr(_actualFee),
                    style: textTheme.bodyMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _feeController,
                onChanged: (_) => setState(() {}),
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: 'Amount to collect (₹)',
                  errorText: _feeError,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
              ),
              if (_discount > 0) ...[
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        'Discount',
                        style: textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                    ),
                    Text(
                      formatSevakInr(_discount),
                      style: textTheme.bodyMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                        color: const Color(0xFF15803d),
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: _txnController,
                textCapitalization: TextCapitalization.characters,
                decoration: InputDecoration(
                  labelText: 'Transaction / UTR id',
                  errorText: _txnError,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: scheme.secondary.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(
                  children: [
                    Icon(
                      LucideIcons.calendarCheck2,
                      size: 16,
                      color: scheme.secondary,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        end == null
                            ? 'Choose a start date to see the new end date.'
                            : 'New end date ${formatSevakDate(toSevakIsoDate(end))}',
                        style: textTheme.labelMedium?.copyWith(
                          color: scheme.secondary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: scheme.secondary,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
          ),
          onPressed: _submit,
          child: const Text('Renew'),
        ),
      ],
    );
  }
}
