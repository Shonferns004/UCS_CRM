// ─── Monthly FRO reset policy ────────────────────────────────────────────────
// One place that decides what survives a month boundary. Used by the rollover
// job (which statuses reset to 'pending') and by every history reader (which
// previous-month dispositions stay visible).
//
// The rule the business asked for:
//   • every worked lead goes back to 'pending' at the start of a new month, so
//     the FRO gets a fresh list;
//   • a Promise to Pay and a Follow Up are promises made to a donor, so they
//     survive the boundary;
//   • DND is a permanent do-not-contact stop and is never re-opened;
//   • everything else — including a refusal (not_interested / not_interested_now)
//     — resets at the boundary. There is no separate 60-day refusal cooldown:
//     the business asked for one rule, the first of the month.

// Previous-month dispositions that stay visible in History.
// "Follow Up" in the FRO picker is stored as `scheduled` (see
// client/src/panels/fro/dispositions.js), so the scheduled family must carry
// too. `promise_pay_wa_email` is the legacy grouped Promise/WA/Email disposition
// and maps to promise_to_pay; it is a promise, not a callback.
export const CARRY_OVER_DISPOSITIONS = [
  'promise_to_pay', 'promise_pay_wa_email',
  'follow_up', 'scheduled',
  'office_visit_scheduled', 'program_visit_scheduled', 'office_program_visit',
];

// Assignment statuses the monthly reset must not touch.
//   pending / reassigned — already in the target state / not this FRO's work.
//   dnd                  — permanent stop (donor_dnd also blocks the donor).
//   promise_to_pay / follow_up / scheduled — promises that carry into the new
//     month. "Follow Up" is stored as `scheduled`, and office/program visits
//     collapse to the same status.
export const PRESERVED_ASSIGNMENT_STATUSES = [
  'pending', 'reassigned', 'dnd',
  'promise_to_pay', 'promise_pay_wa_email',
  'follow_up', 'scheduled',
  'office_visit_scheduled', 'program_visit_scheduled', 'office_program_visit',
];

const normalise = (value) => String(value ?? '').trim().toLowerCase();

/**
 * Should this assignment status be reset to 'pending' at the month boundary?
 * NULL/empty status already means pending, so it is preserved.
 *
 * Refusals (not_interested / not_interested_now) are NOT special-cased: the
 * monthly boundary is the only reset clock, so a prior-month refusal comes back
 * with every other prior-month disposition.
 */
export function shouldResetAssignmentStatus(status) {
  const s = normalise(status) || 'pending';
  return !PRESERVED_ASSIGNMENT_STATUSES.includes(s);
}

/** Is this disposition one of the promises that carries across months? */
export function isCarryOverDisposition(detail) {
  return CARRY_OVER_DISPOSITIONS.includes(normalise(detail));
}

/**
 * History visibility.
 *
 * A disposition is always visible when it happened in the current month. A
 * previous-month disposition is visible only when it is a Promise to Pay or a
 * Follow Up. Callback, DND and everything else from an earlier month is reset
 * (and therefore hidden from History).
 *
 * @param {string} detail       disposition_detail
 * @param {number|string|Date} createdAt  when the disposition was logged
 * @param {number|string|Date} monthStart start of the current IST month
 */
export function isHistoryVisible(detail, createdAt, monthStart) {
  const at = new Date(createdAt || 0).getTime();
  const start = new Date(monthStart || 0).getTime();
  if (Number.isFinite(at) && Number.isFinite(start) && at >= start) return true;
  return isCarryOverDisposition(detail);
}

/**
 * Follow Up / Overdue visibility for an open scheduled contact.
 *
 * Current-month schedules are always shown. An older contact survives only when
 * the assignment still carries a promise (promise_to_pay / follow_up /
 * scheduled); old callback contacts are hidden, not deleted.
 */
export function isScheduledContactVisible(status, scheduledAt, monthStart) {
  const at = new Date(scheduledAt || 0).getTime();
  const start = new Date(monthStart || 0).getTime();
  if (Number.isFinite(at) && Number.isFinite(start) && at >= start) return true;
  return isCarryOverDisposition(status);
}
