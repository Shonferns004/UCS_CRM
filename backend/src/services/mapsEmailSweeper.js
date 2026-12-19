/**
 * Background safety net for Maps Scraper rows: if any row still has emails but
 * no validation status (for example processed by an older worker or interrupted
 * mid-enrichment), validate those emails with the built-in SMTP verifier and
 * fill email_status/email_valid/email_host.
 */
import db from '../config/db.js';
import { validateEmailList } from './emailSmtpVerifier.js';

let running = false;

export async function sweepMapsEmailStatuses({ limit = 120, concurrency = 6 } = {}) {
  if (running) return { skipped: true, updated: 0 };
  running = true;
  let updated = 0;
  try {
    const { rows } = await db._pool.query(
      `SELECT r.id, r.emails
         FROM maps_scrape_job_rows r
         JOIN maps_scrape_jobs j ON j.id = r.job_id
        WHERE r.emails IS NOT NULL AND btrim(r.emails) <> ''
          AND (
            r.email_status IS NULL
            OR (r.email_status = 'unverified' AND COALESCE(j.params->>'verifyEmails', 'true') <> 'false')
          )
        ORDER BY r.id LIMIT $1`,
      [limit],
    );
    if (!rows.length) return { updated: 0, total: 0 };
    let index = 0;
    const workers = Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
      while (index < rows.length) {
        const row = rows[index];
        index += 1;
        try {
          const result = await validateEmailList(row.emails);
          await db._pool.query(
            `UPDATE maps_scrape_job_rows
                SET emails = $2, email_host = $3, email_valid = $4, email_status = $5
              WHERE id = $1`,
            [row.id, result.emails, result.emailHost || '', result.emailValid, result.emailStatus],
          );
          updated += 1;
        } catch (error) {
          console.warn('[maps-email-sweeper] row failed:', row.id, error?.message || error);
        }
      }
    });
    await Promise.all(workers);
    if (updated > 0) console.log(`[maps-email-sweeper] validated ${updated} row(s)`);
    return { updated, total: rows.length };
  } finally {
    running = false;
  }
}

export function startMapsEmailSweeper() {
  if (globalThis.__ucsMapsEmailSweeperStarted) return;
  globalThis.__ucsMapsEmailSweeperStarted = true;
  const tick = () => {
    sweepMapsEmailStatuses().catch((error) => console.warn('[maps-email-sweeper] tick failed:', error?.message || error));
  };
  const first = setTimeout(tick, 4000);
  if (first.unref) first.unref();
  const timer = setInterval(tick, 20000);
  if (timer.unref) timer.unref();
}
