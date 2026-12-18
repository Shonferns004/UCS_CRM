import 'dart:async';

import 'package:flutter/material.dart';

import '../services/api_exception.dart';

/// Labels, colours and date maths for the Sevak Library admin surface.
///
/// The web panel is the source of truth (`client/src/panels/sevak-library/meta.js`
/// and `formUtils.js`). Keeping the same labels and status colours here means an
/// application reads the same on the desk and on the phone.

class SevakStatusMeta {
  final String label;
  final String shortLabel;
  final Color color;
  final Color soft;
  final Color text;

  const SevakStatusMeta({
    required this.label,
    required this.shortLabel,
    required this.color,
    required this.soft,
    required this.text,
  });
}

const Map<String, SevakStatusMeta> sevakStatusMetaMap = {
  'SUBMITTED': SevakStatusMeta(
    label: 'Payment pending',
    shortLabel: 'Payment pending',
    color: Color(0xFFf59e0b),
    soft: Color(0xFFfef3c7),
    text: Color(0xFF92400e),
  ),
  'PAYMENT_SUBMITTED': SevakStatusMeta(
    label: 'Awaiting verification',
    shortLabel: 'To verify',
    color: Color(0xFF3b82f6),
    soft: Color(0xFFdbeafe),
    text: Color(0xFF1d4ed8),
  ),
  'VERIFIED': SevakStatusMeta(
    label: 'Verified',
    shortLabel: 'Verified',
    color: Color(0xFF06b6d4),
    soft: Color(0xFFcffafe),
    text: Color(0xFF0e7490),
  ),
  'APPROVED': SevakStatusMeta(
    label: 'Approved',
    shortLabel: 'Approved',
    color: Color(0xFF22c55e),
    soft: Color(0xFFdcfce7),
    text: Color(0xFF15803d),
  ),
  'REJECTED': SevakStatusMeta(
    label: 'Rejected',
    shortLabel: 'Rejected',
    color: Color(0xFFef4444),
    soft: Color(0xFFfee2e2),
    text: Color(0xFFb91c1c),
  ),
};

const SevakStatusMeta sevakUnknownStatus = SevakStatusMeta(
  label: 'Unknown',
  shortLabel: 'Unknown',
  color: Color(0xFF9aa0a6),
  soft: Color(0xFFf1f3f4),
  text: Color(0xFF5f6368),
);

const List<String> sevakStatusOrder = [
  'SUBMITTED',
  'PAYMENT_SUBMITTED',
  'VERIFIED',
  'APPROVED',
  'REJECTED',
];

SevakStatusMeta sevakStatusMeta(String? status) =>
    sevakStatusMetaMap[status] ?? sevakUnknownStatus;

// Membership status derived from the application status and end date. An
// approved membership is Active until its end date and Inactive the moment it
// lapses (no grace window), matching the web library panel.
const SevakStatusMeta sevakMembershipActive = SevakStatusMeta(
  label: 'Active',
  shortLabel: 'Active',
  color: Color(0xFF22c55e),
  soft: Color(0xFFdcfce7),
  text: Color(0xFF15803d),
);

const SevakStatusMeta sevakMembershipInactive = SevakStatusMeta(
  label: 'Inactive',
  shortLabel: 'Inactive',
  color: Color(0xFFef4444),
  soft: Color(0xFFfee2e2),
  text: Color(0xFFb91c1c),
);

const SevakStatusMeta sevakMembershipPending = SevakStatusMeta(
  label: 'Pending',
  shortLabel: 'Pending',
  color: Color(0xFF3b82f6),
  soft: Color(0xFFdbeafe),
  text: Color(0xFF1d4ed8),
);

/// Human plan label with custom duration: "Monthly × 2", "Daily × 5".
String sevakPlanLabel(Map<String, dynamic> row) {
  final plan = row['membership_type']?.toString().trim() ?? '';
  if (plan.isEmpty) return '—';
  final data = row['data'];
  final raw = data is Map ? data['planQuantity'] : row['planQuantity'];
  final qty = raw is num ? raw : num.tryParse(raw?.toString() ?? '');
  final units = qty != null && qty > 1 ? qty.floor() : 1;
  return units > 1 ? '$plan × $units' : plan;
}

SevakStatusMeta? sevakMembershipStatusMeta(Map<String, dynamic> row) {
  final status = row['status']?.toString();
  if (status == null || status == 'REJECTED') return null;
  if (status != 'APPROVED') return sevakMembershipPending;
  final d = sevakDaysUntil(row['end_date']);
  if (d == null || d >= 0) return sevakMembershipActive;
  return sevakMembershipInactive;
}

/// Sort order for the library register: pending applications first, then live
/// memberships, then expired ones; rejected rows stay at the bottom.
int sevakMembershipRank(Map<String, dynamic> row) {
  final status = row['status']?.toString();
  if (status == null || status == 'REJECTED') return 3;
  if (status != 'APPROVED') return 0;
  final d = sevakDaysUntil(row['end_date']);
  return d == null || d >= 0 ? 1 : 2;
}

String sevakStatusLabel(String? status) => status == null || status.isEmpty
    ? sevakUnknownStatus.label
    : sevakStatusMeta(status).label;

String sevakStatusShortLabel(String? status) => status == null || status.isEmpty
    ? sevakUnknownStatus.shortLabel
    : sevakStatusMeta(status).shortLabel;

/// Which actions a status allows, mirroring the web row menu.
class SevakActions {
  final bool canVerify;
  final bool canApprove;
  final bool canReject;
  final bool canRenew;

  const SevakActions({
    this.canVerify = false,
    this.canApprove = false,
    this.canReject = false,
    this.canRenew = false,
  });

  bool get hasAny => canVerify || canApprove || canReject || canRenew;
}

SevakActions sevakActionsFor(String? status) {
  switch (status) {
    case 'SUBMITTED':
      return const SevakActions(canReject: true);
    case 'PAYMENT_SUBMITTED':
      return const SevakActions(canVerify: true, canReject: true);
    case 'VERIFIED':
      return const SevakActions(canApprove: true, canReject: true);
    case 'APPROVED':
      return const SevakActions(canRenew: true);
    default:
      return const SevakActions();
  }
}

// ---- Dates -------------------------------------------------------------

const List<String> _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

String? _dateOnly(dynamic value) {
  final raw = value?.toString().trim() ?? '';
  if (raw.isEmpty) return null;
  return raw.length >= 10 ? raw.substring(0, 10) : raw;
}

DateTime? _parseIsoDate(dynamic value) {
  final s = _dateOnly(value);
  if (s == null) return null;
  final parts = s.split('-');
  if (parts.length != 3) return null;
  final y = int.tryParse(parts[0]);
  final m = int.tryParse(parts[1]);
  final d = int.tryParse(parts[2]);
  if (y == null || m == null || d == null) return null;
  return DateTime(y, m, d);
}

String toSevakIsoDate(DateTime d) {
  final m = d.month.toString().padLeft(2, '0');
  final day = d.day.toString().padLeft(2, '0');
  return '${d.year}-$m-$day';
}

String todaySevakIso() => toSevakIsoDate(DateTime.now());

String formatSevakDate(dynamic value) {
  final raw = value?.toString().trim() ?? '';
  if (raw.isEmpty) return '—';
  if (raw.contains('T')) {
    final parsed = DateTime.tryParse(raw);
    if (parsed != null) {
      return '${parsed.day.toString().padLeft(2, '0')} '
          '${_months[parsed.month - 1]} ${parsed.year}';
    }
  }
  final d = _parseIsoDate(raw);
  if (d == null) return '—';
  return '${d.day.toString().padLeft(2, '0')} ${_months[d.month - 1]} ${d.year}';
}

/// "31 Jan – 31 Jul 2026" when both dates share a year, full years otherwise.
String formatSevakPeriod(dynamic start, dynamic end) {
  final s = _parseIsoDate(start);
  final e = _parseIsoDate(end);
  if (s == null && e == null) return 'Dates not set';
  if (s == null || e == null) {
    return '${formatSevakDate(start)} – ${formatSevakDate(end)}';
  }
  final startLabel = s.year == e.year
      ? '${s.day.toString().padLeft(2, '0')} ${_months[s.month - 1]}'
      : '${s.day.toString().padLeft(2, '0')} ${_months[s.month - 1]} ${s.year}';
  final endLabel =
      '${e.day.toString().padLeft(2, '0')} ${_months[e.month - 1]} ${e.year}';
  return '$startLabel – $endLabel';
}

String formatSevakTime(dynamic value) {
  final parsed = DateTime.tryParse(value?.toString() ?? '');
  if (parsed == null) return '';
  final local = parsed.toLocal();
  final hour = local.hour > 12
      ? local.hour - 12
      : (local.hour == 0 ? 12 : local.hour);
  final minute = local.minute.toString().padLeft(2, '0');
  return '$hour:$minute ${local.hour >= 12 ? 'PM' : 'AM'}';
}

int? sevakDaysUntil(dynamic isoDate) {
  final d = _parseIsoDate(isoDate);
  if (d == null) return null;
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  return d.difference(today).inDays;
}

bool isSevakRenewalDue(Map<String, dynamic> row, {int days = 30}) {
  if (row['status'] != 'APPROVED') return false;
  final d = sevakDaysUntil(row['end_date']);
  return d != null && d <= days;
}

class SevakDaysInfo {
  final int days;
  final String tone; // red | orange | yellow | green
  final String text;

  const SevakDaysInfo(this.days, this.tone, this.text);
}

Color sevakDaysToneColor(String tone) {
  switch (tone) {
    case 'red':
      return const Color(0xFFdc2626);
    case 'orange':
      return const Color(0xFFea580c);
    case 'yellow':
      return const Color(0xFFd97706);
    case 'blue':
      return const Color(0xFF2563eb);
    default:
      return const Color(0xFF15803d);
  }
}

/// Days remaining for an approved membership, with the spec tones:
/// green 15+, yellow 7–14, orange 1–6, red 0/expired.
SevakDaysInfo? sevakDaysRemaining(dynamic endDate) {
  final d = sevakDaysUntil(endDate);
  if (d == null) return null;
  if (d < 0) {
    final n = d.abs();
    return SevakDaysInfo(d, 'red', 'Expired $n day${n == 1 ? '' : 's'} ago');
  }
  if (d == 0) return const SevakDaysInfo(0, 'red', 'Expires today');
  final label = '$d day${d == 1 ? '' : 's'} left';
  if (d <= 6) return SevakDaysInfo(d, 'orange', label);
  if (d <= 14) return SevakDaysInfo(d, 'yellow', label);
  return SevakDaysInfo(d, 'green', label);
}

/// Status-aware days line for the library tile: approved memberships count
/// down to the end date, pending ones count down to the selected start date.
SevakDaysInfo? sevakDaysForRow(Map<String, dynamic> row) {
  final status = row['status']?.toString();
  if (status == null || status == 'REJECTED') return null;
  if (status == 'APPROVED') return sevakDaysRemaining(row['end_date']);
  final d = sevakDaysUntil(row['start_date']);
  if (d == null) return null;
  if (d > 0) {
    return SevakDaysInfo(d, 'blue', 'Starts in $d day${d == 1 ? '' : 's'}');
  }
  if (d == 0) return const SevakDaysInfo(0, 'blue', 'Starts today');
  return SevakDaysInfo(d, 'orange', 'Start overdue');
}

// ---- Money -------------------------------------------------------------

/// Indian digit grouping (1,65,000) without relying on locale data.
String _groupIndianDigits(String digits) {
  if (digits.length <= 3) return digits;
  final last3 = digits.substring(digits.length - 3);
  var rest = digits.substring(0, digits.length - 3);
  final parts = <String>[];
  while (rest.length > 2) {
    parts.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) parts.insert(0, rest);
  return '${parts.join(',')},$last3';
}

/// Counts in the same grouping as the rest of the app.
String formatSevakCount(dynamic value) {
  final raw = value is num ? value : num.tryParse(value?.toString() ?? '');
  if (raw == null || raw.isNaN) return '—';
  final n = raw.round();
  return '${n < 0 ? '-' : ''}${_groupIndianDigits(n.abs().toString())}';
}

String formatSevakInr(dynamic value) {
  final raw = value is num ? value : num.tryParse(value?.toString() ?? '');
  if (raw == null || raw.isNaN) return '—';
  final n = raw.round();
  return '${n < 0 ? '-' : ''}₹${_groupIndianDigits(n.abs().toString())}';
}

// ---- Plans and renewals ------------------------------------------------

class _PlanRule {
  final int? days;
  final int? months;
  const _PlanRule({this.days, this.months});
}

const Map<String, _PlanRule> _planRules = {
  'Daily': _PlanRule(days: 1),
  'Monthly': _PlanRule(months: 1),
  'Quarterly': _PlanRule(months: 3),
  'Half-Yearly': _PlanRule(months: 6),
  'Annual': _PlanRule(months: 12),
  'Yearly': _PlanRule(months: 12),
};

List<String> get sevakPlans => _planRules.keys.toList(growable: false);

/// Same month-end clamping as the web form and the backend.
DateTime? computeSevakEndDate(DateTime? start, String? plan) {
  if (start == null) return null;
  final rule = _planRules[plan];
  if (rule == null) return null;
  if (rule.days != null) {
    return DateTime(start.year, start.month, start.day + rule.days!);
  }
  final day = start.day;
  final firstOfMonth = DateTime(start.year, start.month, 1);
  final target = DateTime(
    firstOfMonth.year,
    firstOfMonth.month + rule.months!,
    1,
  );
  final lastDay = DateTime(target.year, target.month + 1, 0).day;
  return DateTime(target.year, target.month, day > lastDay ? lastDay : day);
}

class SevakRenewalPreview {
  final String from;
  final String to;
  final bool keepsRemaining;

  const SevakRenewalPreview({
    required this.from,
    required this.to,
    required this.keepsRemaining,
  });
}

/// Extends from the current end date while it is still ahead, else from today.
/// Mirrors `renewalPreview` in the web panel and the backend base-date rule.
SevakRenewalPreview? sevakRenewalPreview(Map<String, dynamic> row) {
  final plan = row['membership_type']?.toString();
  if (plan == null || plan.isEmpty) return null;
  final today = DateTime.now();
  final todayIso = toSevakIsoDate(today);
  final endIso = _dateOnly(row['end_date']);
  final keeps = endIso != null && endIso.compareTo(todayIso) >= 0;
  final base = _parseIsoDate(keeps ? endIso : todayIso);
  final end = computeSevakEndDate(base, plan);
  if (end == null) return null;
  return SevakRenewalPreview(
    from: keeps ? endIso : todayIso,
    to: toSevakIsoDate(end),
    keepsRemaining: keeps,
  );
}

// ---- Small helpers -----------------------------------------------------

String sevakErrorMessage(Object error) {
  if (error is ApiException) return error.message;
  if (error is TimeoutException) {
    return 'Request timed out. Check your connection and retry.';
  }
  return error.toString().replaceFirst('Exception: ', '');
}

bool isSevakAuthError(Object error) =>
    error is ApiException && error.statusCode == 401;

String sevakInitials(String? name) {
  final parts = (name ?? '')
      .trim()
      .split(RegExp(r'\s+'))
      .where((p) => p.isNotEmpty)
      .toList();
  if (parts.isEmpty) return '?';
  String firstLetter(String value) =>
      value.isEmpty ? '' : value.substring(0, 1).toUpperCase();
  if (parts.length == 1) return firstLetter(parts.first);
  return '${firstLetter(parts.first)}${firstLetter(parts.last)}';
}
