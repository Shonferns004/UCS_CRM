import db from '../config/db.js';

/**
 * Email-verification progress for Maps Scraper jobs.
 *
 * When a Maps job auto-saves into a folder it calls ingestCaptureBatch with
 * sessionId `maps-<jobId>`. Those batches link to the saved extractor_leads
 * rows, which the background email finder + SMTP validator then process.
 * Progress is therefore measured on the leads that belong to each job.
 */
export async function getValidationProgressByJob(jobIds = []) {
  const ids = [...new Set((jobIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const sessions = ids.map((id) => `maps-${id}`);
  const { rows } = await db._pool.query(
    `WITH job_leads AS (
       SELECT DISTINCT b.session_id, l.id, l.phone_e164, l.email, l.email_valid, l.whatsapp_valid
         FROM extractor_capture_batches b
         JOIN extractor_capture_batch_items bi
           ON bi.batch_id = b.batch_id AND bi.workspace_id = b.workspace_id
         JOIN extractor_leads l
           ON l.row_hash = bi.row_hash AND l.workspace_id = bi.workspace_id
        WHERE b.session_id = ANY($1::text[])
     )
     SELECT session_id,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND btrim(phone_e164) <> '')::int AS with_phone,
            COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND btrim(phone_e164) <> '' AND whatsapp_valid IS TRUE)::int AS wa_valid,
            COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND btrim(phone_e164) <> '' AND whatsapp_valid IS FALSE)::int AS wa_invalid,
            COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND btrim(phone_e164) <> '' AND whatsapp_valid IS NULL)::int AS wa_unchecked,
            COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '')::int AS with_email,
            COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '' AND email_valid IS NOT NULL)::int AS checked,
            COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '' AND email_valid IS TRUE)::int AS valid,
            COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND btrim(email) <> '' AND email_valid IS FALSE)::int AS invalid
       FROM job_leads
      GROUP BY session_id`,
    [sessions],
  );
  for (const row of rows) {
    const jobId = String(row.session_id || '').replace(/^maps-/, '');
    if (!jobId || !ids.includes(jobId)) continue;
    const withEmail = Number(row.with_email) || 0;
    const checked = Math.min(withEmail, Number(row.checked) || 0);
    const pending = Math.max(0, withEmail - checked);
    out.set(jobId, {
      total: Number(row.total) || 0,
      withPhone: Number(row.with_phone) || 0,
      whatsappValid: Number(row.wa_valid) || 0,
      whatsappInvalid: Number(row.wa_invalid) || 0,
      whatsappUnchecked: Number(row.wa_unchecked) || 0,
      withEmail,
      checked,
      pending,
      valid: Number(row.valid) || 0,
      invalid: Number(row.invalid) || 0,
      percent: withEmail > 0 ? Math.round((checked / withEmail) * 100) : 0,
    });
  }
  return out;
}
