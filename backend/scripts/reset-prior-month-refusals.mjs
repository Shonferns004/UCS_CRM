/**
 * One-time cleanup after the refusal cooldown was removed.
 *
 * Before this change, not_interested / not_interested_now sat on a 60-day
 * rolling cooldown and did NOT reset at the month boundary. The December 2026
 * rollover therefore left every prior-month refusal in place. This script
 * resets those prior-month dispositions to pending so the FROs get them back
 * now, without waiting for January.
 *
 * Rules (same as the monthly rollover):
 *   • only activity BEFORE the current IST month start is touched;
 *   • current-month dispositions are left alone;
 *   • pending / reassigned / dnd / follow-up / promise statuses are preserved;
 *   • next_follow_up and fro_scheduled_contacts are never touched;
 *   • batched by id (5k) and idempotent — a reset row becomes pending, so a
 *     re-run finds nothing.
 *
 * Usage:
 *   node scripts/reset-prior-month-refusals.mjs            # dry run
 *   node scripts/reset-prior-month-refusals.mjs --apply    # perform
 *   node scripts/reset-prior-month-refusals.mjs --apply --before=2026-12-01
 */
import db from '../src/config/db.js';
import { istMonthKey, istMonthStartUtc } from '../src/utils/ist.js';
import { PRESERVED_ASSIGNMENT_STATUSES } from '../src/utils/froResetPolicy.js';

const APPLY = process.argv.includes('--apply');
const beforeArg = process.argv.find(a => a.startsWith('--before='));
const before = beforeArg ? String(beforeArg.split('=')[1]) : null;
const cutoff = before
  ? new Date(`${before}T00:00:00+05:30`)
  : istMonthStartUtc();

if (Number.isNaN(cutoff.getTime())) {
  console.error('Invalid --before date. Use YYYY-MM-DD.');
  process.exit(1);
}

const BATCH_SIZE = 5000;
const ELIGIBLE_WHERE = `
  status IS NOT NULL
  AND status <> ALL($2::text[])
  AND COALESCE(last_contacted_at, updated_at, assigned_at, to_timestamp(0)) < $3`;

async function countByStatus() {
  const { rows } = await db._pool.query(
    `SELECT status, count(*)::int AS n
       FROM public.fro_assignments
      WHERE id > $1 AND ${ELIGIBLE_WHERE}
      GROUP BY status ORDER BY n DESC`,
    [0, PRESERVED_ASSIGNMENT_STATUSES, cutoff]
  );
  return rows;
}

async function run() {
  console.log(`Cutoff (IST month start): ${cutoff.toISOString()}`);
  console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}`);
  console.log('Preserved:', PRESERVED_ASSIGNMENT_STATUSES.join(', '));

  const beforeCounts = await countByStatus();
  const total = beforeCounts.reduce((s, r) => s + Number(r.n), 0);
  console.log('Eligible prior-month dispositions:', total);
  for (const r of beforeCounts) console.log(`  ${r.status}: ${r.n}`);

  if (!APPLY) {
    console.log('\nDry run only. Re-run with --apply to reset these to pending.');
    return;
  }
  if (total === 0) {
    console.log('Nothing to reset.');
    return;
  }

  let cursor = 0;
  let rowsReset = 0;
  const detail = {};
  for (;;) {
    const { rows } = await db._pool.query(
      `SELECT id, status
         FROM public.fro_assignments
        WHERE id > $1 AND ${ELIGIBLE_WHERE}
        ORDER BY id
        LIMIT $4`,
      [cursor, PRESERVED_ASSIGNMENT_STATUSES, cutoff, BATCH_SIZE]
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    const ids = rows.map(r => r.id);

    await db._pool.query(
      `UPDATE public.fro_assignments
          SET status = 'pending',
              rollover_from_status = status,
              rollover_at = now()
        WHERE id = ANY($1::int[])`,
      [ids]
    );

    rowsReset += ids.length;
    for (const r of rows) {
      const from = String(r.status || 'null');
      detail[`reset:${from}`] = (detail[`reset:${from}`] || 0) + 1;
    }
    console.log(`  reset ${rowsReset}/${total}…`);
  }

  await db._pool.query(
    `INSERT INTO public.fro_month_rollover_log
       (month_key, mode, rows_reset, detail, finished_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (month_key) DO UPDATE
        SET mode = EXCLUDED.mode,
            rows_reset = EXCLUDED.rows_reset,
            detail = EXCLUDED.detail,
            finished_at = now()`,
    [
      `${istMonthKey()}-cleanup-refusals`,
      'cooldown_removed_cleanup',
      rowsReset,
      JSON.stringify({ cutoff: cutoff.toISOString(), ...detail }),
    ]
  );

  console.log(`\nDone. Reset ${rowsReset} prior-month dispositions to pending.`);
  for (const [k, v] of Object.entries(detail)) console.log(`  ${k}: ${v}`);
}

run()
  .catch((err) => {
    console.error('FAILED:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => db._pool.end().catch(() => {}));
