import db from '../config/db.js';
import { extractorOwnerScope, assignedSenderIdsFor, leadVisibilitySql } from '../utils/socialAccess.js';

const WORKSPACE = 'default';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dateRange(from, to) {
  const end = DATE_RE.test(String(to || '')) ? String(to) : new Date().toISOString().slice(0, 10);
  const start = DATE_RE.test(String(from || ''))
    ? String(from)
    : `${end.slice(0, 7)}-01`;
  return { from: start, to: end };
}

function number(value) {
  return Number(value) || 0;
}

export const extractorReport = async (req, res) => {
  const { from, to } = dateRange(req.query.from, req.query.to);
  const ownerScope = await extractorOwnerScope(req.user);
  const senderIds = await assignedSenderIdsFor(req.user);

  const runParams = [from, to, WORKSPACE];
  let runOwnerClause = '';
  if (ownerScope) { runParams.push(ownerScope); runOwnerClause = ' AND requested_by = $4'; }
  const runsResult = await db._pool.query(
    `SELECT id, status, site, region, raw, total_jobs, done_jobs,
            rows_captured, phones_captured, created_at, started_at, finished_at, message
       FROM extractor_capture_runs
      WHERE workspace_id = $3
        AND created_at::date BETWEEN $1::date AND $2::date${runOwnerClause}
      ORDER BY created_at DESC
      LIMIT 200`,
    runParams,
  );
  const runs = runsResult.rows;

  const runIds = runs.map((run) => run.id);
  let jobs = [];
  if (runIds.length > 0) {
    const jobsResult = await db._pool.query(
      `SELECT run_id, position, label, status, rows, phones
         FROM extractor_capture_run_jobs
        WHERE run_id = ANY($1::text[])
        ORDER BY run_id, position`,
      [runIds],
    );
    jobs = jobsResult.rows;
  }

  const jobsByRun = new Map();
  for (const job of jobs) {
    const list = jobsByRun.get(job.run_id) || [];
    list.push(job);
    jobsByRun.set(job.run_id, list);
  }

  const leadParams = [from, to, WORKSPACE];
  let leadOwnerClause = '';
  if (ownerScope) { leadParams.push(ownerScope); leadOwnerClause = ` AND ${leadVisibilitySql('', '$4')}`; }
  const leadTotals = await db._pool.query(
    `SELECT COUNT(*)::int AS leads,
            COUNT(DISTINCT phone_e164)::int AS unique_phones,
            COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS unique_emails
       FROM extractor_leads
      WHERE workspace_id = $3
        AND captured_at::date BETWEEN $1::date AND $2::date${leadOwnerClause}`,
    leadParams,
  );

  let emailTotals = { rows: [{ sends: 0, unique_emails: 0, last_sent_at: null }] };
  if (!ownerScope || (senderIds && senderIds.length > 0)) {
    const emailParams = [from, to];
    let senderClause = '';
    if (ownerScope) { emailParams.push(senderIds); senderClause = ' AND l.sender_id = ANY($3::bigint[])'; }
    emailTotals = await db._pool.query(
      `SELECT COUNT(*)::int AS sends,
              COUNT(DISTINCT lower(rec.value->>'email'))::int AS unique_emails,
              MAX(l.created_at) AS last_sent_at
         FROM bulk_email_logs l
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(l.recipients) = 'array' THEN l.recipients ELSE '[]'::jsonb END
         ) AS rec(value)
        WHERE l.source = 'extractor'
          AND COALESCE(rec.value->>'ok', 'false') = 'true'
          AND l.created_at::date BETWEEN $1::date AND $2::date${senderClause}`,
      emailParams,
    );
  }

  const keywordRows = await db._pool.query(
    `SELECT label, COUNT(*)::int AS runs,
            COALESCE(SUM(rows), 0)::int AS rows,
            COALESCE(SUM(phones), 0)::int AS phones
       FROM extractor_capture_run_jobs
      WHERE run_id = ANY($1::text[])
      GROUP BY label
      ORDER BY rows DESC, label
      LIMIT 200`,
    [runIds],
  );

  const runTotals = {
    runs: runs.length,
    done: runs.filter((run) => run.status === 'done').length,
    failed: runs.filter((run) => run.status === 'failed').length,
    stopped: runs.filter((run) => run.status === 'stopped').length,
    searches: jobs.length,
    rows: runs.reduce((sum, run) => sum + number(run.rows_captured), 0),
    phones: runs.reduce((sum, run) => sum + number(run.phones_captured), 0),
  };

  return res.json({
    period: { from, to },
    totals: {
      ...runTotals,
      leads: number(leadTotals.rows[0]?.leads),
      uniquePhones: number(leadTotals.rows[0]?.unique_phones),
      uniqueEmails: number(leadTotals.rows[0]?.unique_emails),
      emailsSent: number(emailTotals.rows[0]?.sends),
      uniqueEmailsSent: number(emailTotals.rows[0]?.unique_emails),
      lastEmailSentAt: emailTotals.rows[0]?.last_sent_at || null,
    },
    runs: runs.map((run) => ({
      id: run.id,
      status: run.status,
      site: run.site,
      region: run.region,
      createdAt: run.created_at,
      startedAt: run.started_at,
      finishedAt: run.finished_at,
      message: run.message,
      totalJobs: number(run.total_jobs),
      doneJobs: number(run.done_jobs),
      rows: number(run.rows_captured),
      phones: number(run.phones_captured),
      searches: (jobsByRun.get(run.id) || []).map((job) => ({
        label: job.label,
        status: job.status,
        rows: number(job.rows),
        phones: number(job.phones),
      })),
    })),
    keywords: keywordRows.rows.map((row) => ({
      label: row.label,
      runs: number(row.runs),
      rows: number(row.rows),
      phones: number(row.phones),
    })),
  });
};
