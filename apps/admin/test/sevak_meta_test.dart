import 'package:flutter_test/flutter_test.dart';
import 'package:ucs_admin/utils/sevak_meta.dart';

void main() {
  group('status metadata', () {
    test('labels match the web panel', () {
      expect(sevakStatusLabel('SUBMITTED'), 'Payment pending');
      expect(sevakStatusLabel('PAYMENT_SUBMITTED'), 'Awaiting verification');
      expect(sevakStatusLabel('VERIFIED'), 'Verified');
      expect(sevakStatusLabel('APPROVED'), 'Approved');
      expect(sevakStatusLabel('REJECTED'), 'Rejected');
      expect(sevakStatusShortLabel('PAYMENT_SUBMITTED'), 'To verify');
      expect(sevakStatusShortLabel('APPROVED'), 'Approved');
    });

    test('unknown statuses fall back quietly', () {
      expect(sevakStatusLabel(null), 'Unknown');
      expect(sevakStatusLabel('SOMETHING'), 'Unknown');
      expect(sevakStatusMeta('SOMETHING').label, 'Unknown');
    });
  });

  group('available actions', () {
    test('follow the web row menu', () {
      final pending = sevakActionsFor('SUBMITTED');
      expect(pending.canReject, isTrue);
      expect(pending.canVerify, isFalse);
      expect(pending.canApprove, isFalse);

      final awaiting = sevakActionsFor('PAYMENT_SUBMITTED');
      expect(awaiting.canVerify, isTrue);
      expect(awaiting.canReject, isTrue);
      expect(awaiting.canApprove, isFalse);

      final verified = sevakActionsFor('VERIFIED');
      expect(verified.canApprove, isTrue);
      expect(verified.canReject, isTrue);

      final approved = sevakActionsFor('APPROVED');
      expect(approved.canRenew, isTrue);
      expect(approved.canReject, isFalse);

      expect(sevakActionsFor('REJECTED').hasAny, isFalse);
    });
  });

  group('dates', () {
    test('format without exposing ISO', () {
      expect(formatSevakDate('2026-10-03'), '03 Oct 2026');
      expect(formatSevakDate('2026-10-03T10:42:00.000Z'), isNot(contains('T')));
      expect(formatSevakDate(null), '—');
      expect(formatSevakDate('not-a-date'), '—');
    });

    test('period drops the repeated year', () {
      expect(
        formatSevakPeriod('2026-01-31', '2026-07-31'),
        '31 Jan – 31 Jul 2026',
      );
      expect(
        formatSevakPeriod('2026-12-10', '2027-12-10'),
        '10 Dec 2026 – 10 Dec 2027',
      );
      expect(formatSevakPeriod(null, null), 'Dates not set');
    });

    test('days remaining tones', () {
      String isoIn(int days) =>
          toSevakIsoDate(DateTime.now().add(Duration(days: days)));

      expect(sevakDaysRemaining(isoIn(20))!.tone, 'green');
      expect(sevakDaysRemaining(isoIn(10))!.tone, 'yellow');
      expect(sevakDaysRemaining(isoIn(3))!.tone, 'orange');
      expect(sevakDaysRemaining(isoIn(0))!.tone, 'red');
      expect(sevakDaysRemaining(isoIn(-4))!.text, 'Expired 4 days ago');
    });
  });

  group('renewal preview', () {
    test('keeps the remaining days when the period is still live', () {
      final end = DateTime.now().add(const Duration(days: 10));
      final endIso = toSevakIsoDate(end);
      final preview = sevakRenewalPreview({
        'status': 'APPROVED',
        'membership_type': 'Monthly',
        'end_date': endIso,
      });

      expect(preview, isNotNull);
      expect(preview!.keepsRemaining, isTrue);
      expect(preview.from, endIso);
      expect(preview.to, toSevakIsoDate(computeSevakEndDate(end, 'Monthly')!));
    });

    test('starts from today once the period has ended', () {
      final preview = sevakRenewalPreview({
        'status': 'APPROVED',
        'membership_type': 'Monthly',
        'end_date': '2020-01-01',
      });

      expect(preview, isNotNull);
      expect(preview!.keepsRemaining, isFalse);
      expect(preview.from, todaySevakIso());
    });

    test('month-end clamping matches the web form', () {
      expect(
        computeSevakEndDate(DateTime(2026, 1, 31), 'Monthly'),
        DateTime(2026, 2, 28),
      );
      expect(
        computeSevakEndDate(DateTime(2024, 1, 31), 'Monthly'),
        DateTime(2024, 2, 29),
      );
      expect(
        computeSevakEndDate(DateTime(2026, 1, 31), 'Quarterly'),
        DateTime(2026, 4, 30),
      );
      expect(
        computeSevakEndDate(DateTime(2026, 1, 1), 'Annual'),
        DateTime(2027, 1, 1),
      );
      expect(computeSevakEndDate(DateTime(2026, 1, 1), 'Unknown'), isNull);
    });
  });

  group('money and names', () {
    test('uses Indian digit grouping', () {
      expect(formatSevakCount(1234), '1,234');
      expect(formatSevakCount(165000), '1,65,000');
      expect(formatSevakCount(null), '—');
      expect(formatSevakInr(1650), '₹1,650');
      expect(formatSevakInr(19800), '₹19,800');
      expect(formatSevakInr(165000), '₹1,65,000');
      expect(formatSevakInr(null), '—');
      expect(formatSevakInr(-500), '-₹500');
    });

    test('initials never leak an empty row', () {
      expect(sevakInitials('Riya Sharma'), 'RS');
      expect(sevakInitials('Sharma'), 'S');
      expect(sevakInitials(''), '?');
      expect(sevakInitials(null), '?');
    });
  });
}
