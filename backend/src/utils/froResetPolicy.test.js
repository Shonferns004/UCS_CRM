/**
 * Monthly reset policy tests.
 *
 * Locks down the rules agreed after the 2026-11-01 incident:
 *   • every worked lead resets to pending at the month boundary;
 *   • Promise to Pay and Follow Up carry over;
 *   • DND never re-opens;
 *   • refusals (not_interested) also reset on the 1st — no separate cooldown;
 *   • History shows the current month in full and, from older months, only
 *     Promise to Pay / Follow Up.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRESERVED_ASSIGNMENT_STATUSES,
  CARRY_OVER_DISPOSITIONS,
  shouldResetAssignmentStatus,
  isCarryOverDisposition,
  isHistoryVisible,
  isScheduledContactVisible,
} from './froResetPolicy.js';

const DEC_START = Date.parse('2026-11-30T18:30:00Z'); // 2026-12-01 00:00 IST
const NOV_AT = '2026-11-20T10:00:00Z';
const DEC_AT = '2026-12-01T10:00:00Z';

test('promises, DND and pending survive the monthly reset', () => {
  for (const status of PRESERVED_ASSIGNMENT_STATUSES) {
    assert.equal(shouldResetAssignmentStatus(status), false, `${status} must be preserved`);
  }
  assert.ok(PRESERVED_ASSIGNMENT_STATUSES.includes('promise_to_pay'));
  assert.ok(PRESERVED_ASSIGNMENT_STATUSES.includes('follow_up'));
  assert.ok(PRESERVED_ASSIGNMENT_STATUSES.includes('dnd'));
});

test('refusals reset on the month boundary (no separate cooldown)', () => {
  for (const status of ['not_interested', 'not_interested_now', 'NOT_INTERESTED']) {
    assert.equal(shouldResetAssignmentStatus(status), true, `${status} must reset on the 1st`);
  }
});

test('callback, ringing and completed statuses reset to pending', () => {
  for (const status of [
    'callback', 'ringing', 'busy', 'unreachable', 'switched_off',
    'not_connected', 'wrong_number', 'rejected', 'lead_done', 'done',
    'donation_collected', 'already_donated', 'payment_pending', 'others',
  ]) {
    assert.equal(shouldResetAssignmentStatus(status), true, `${status} must reset`);
  }
});

test('Follow Up (stored as scheduled) and its visit variants are preserved', () => {
  for (const status of [
    'scheduled', 'office_visit_scheduled', 'program_visit_scheduled', 'office_program_visit',
  ]) {
    assert.equal(shouldResetAssignmentStatus(status), false, `${status} must be preserved`);
  }
  assert.equal(isCarryOverDisposition('scheduled'), true);
});

test('a null/empty status is already pending and is preserved', () => {
  assert.equal(shouldResetAssignmentStatus(null), false);
  assert.equal(shouldResetAssignmentStatus(''), false);
  assert.equal(shouldResetAssignmentStatus('PENDING'), false);
});

test('carry-over is the Promise and Follow Up family', () => {
  assert.ok(CARRY_OVER_DISPOSITIONS.includes('promise_to_pay'));
  assert.ok(CARRY_OVER_DISPOSITIONS.includes('scheduled'));
  for (const detail of [
    'promise_to_pay', 'promise_pay_wa_email',
    'follow_up', 'scheduled',
    'office_visit_scheduled', 'program_visit_scheduled', 'office_program_visit',
  ]) {
    assert.equal(isCarryOverDisposition(detail), true, `${detail} must carry`);
  }
  assert.equal(isCarryOverDisposition('callback'), false);
  assert.equal(isCarryOverDisposition('dnd'), false);
  assert.equal(isCarryOverDisposition('payment_pending'), false);
  assert.equal(isCarryOverDisposition('whatsapp_sent'), false);
});

test('History keeps the whole current month', () => {
  for (const detail of ['callback', 'dnd', 'ringing', 'lead_done', 'others']) {
    assert.equal(isHistoryVisible(detail, DEC_AT, DEC_START), true, `${detail} is current month`);
  }
});

test('History keeps only Promise/Follow Up from a previous month', () => {
  for (const detail of ['promise_to_pay', 'promise_pay_wa_email', 'follow_up', 'scheduled', 'office_visit_scheduled']) {
    assert.equal(isHistoryVisible(detail, NOV_AT, DEC_START), true, `${detail} must carry`);
  }
  for (const detail of ['callback', 'dnd', 'not_interested', 'lead_done', 'ringing', '', 'whatsapp_sent']) {
    assert.equal(isHistoryVisible(detail, NOV_AT, DEC_START), false, `${detail || '(empty)'} must hide`);
  }
});

test('scheduled contacts behave like dispositions', () => {
  assert.equal(isScheduledContactVisible('callback', DEC_AT, DEC_START), true, 'current-month callback stays');
  assert.equal(isScheduledContactVisible('callback', NOV_AT, DEC_START), false, 'old callback hides');
  assert.equal(isScheduledContactVisible('follow_up', NOV_AT, DEC_START), true, 'old follow-up stays');
  assert.equal(isScheduledContactVisible('promise_to_pay', NOV_AT, DEC_START), true, 'old promise stays');
});
