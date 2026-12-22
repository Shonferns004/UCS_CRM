import db from '../config/db.js';
import { normalizePhone, DEFAULT_COUNTRY } from './phone.js';
import { buildRowHash } from './hash.js';
import { matchCategory } from './taxonomy.js';
import { kickExtractorAiWorkerNow } from './aiWorker.js';
import { scheduleEmailFinder } from './emailFinder.js';
import { scheduleEmailValidation, validateEmailValue } from './emailValidator.js';
import { scheduleWhatsAppValidation } from './phoneValidator.js';

/**
 * Shared capture ingest used by every writer of `extractor_leads`:
 *  - POST /api/accounts/extractor/captures/batch   (Chrome extension)
 *  - POST /api/accounts/extractor/discover/save    (free OSM discovery)
 *
 * Keeping this in one place is deliberate: the phone rule, the row hash and the
 * batch bookkeeping must be identical no matter where a row came from, or the
 * same business would be stored twice under different keys.
 */

export const MAX_TEXT = 1000;
export const MAX_ROWS_PER_BATCH = 200;
export const WORKSPACE = 'default';

export function text(value, max = MAX_TEXT) {
  if (value === undefined || value === null) return null;
  const s = String(value).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.slice(0, max);
}

/** Batch ids are short, sortable and unique without a DB round trip. */
export function newBatchId(prefix = 'cap') {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${stamp}-${random}`;
}

function mapRow(rawRow, index, batch, result, inputs) {
  if (!rawRow || typeof rawRow !== 'object') {
    result.rejected += 1;
    result.rejections.push({ row: index, reason: 'Row is not an object.' });
    return;
  }

  const name = text(rawRow.name, 400);
  if (!name) {
    result.rejected += 1;
    result.rejections.push({ row: index, reason: 'Missing business name.' });
    return;
  }

  const phoneRaw = text(rawRow.phone, 60);
  const city = text(rawRow.city, 200);
  const state = text(rawRow.state, 200);

  const phone = normalizePhone(phoneRaw, {
    defaultCountry: batch.country,
    addressHint: { state, city },
  });

  // This workspace runs on mobile numbers (WhatsApp outreach), so a listing
  // without a mobile number is reported back instead of stored.
  if (phone.lineType !== 'mobile') {
    result.rejected += 1;
    result.rejections.push({
      row: index,
      reason: !phoneRaw
        ? 'No phone number on this listing.'
        : phone.e164
          ? `Not a mobile number (${phone.lineType}).`
          : 'Phone number could not be read.',
    });
    return;
  }

  const verificationStatus = phone.formatValid ? 'format_valid' : 'needs_review';
  const categoryLabel = text(rawRow.categoryLabel, 200);
  const matched = matchCategory(categoryLabel);

  const lead = {
    workspaceId: WORKSPACE,
    entityType: 'local_business',
    displayName: name,
    category: matched?.id ?? null,
    categoryLabel,
    address: text(rawRow.address, MAX_TEXT),
    phoneE164: phone.e164,
    phoneRaw,
    phoneRegionState: phone.region.state,
    phoneRegionCity: phone.region.city,
    phoneRegionSource: phone.region.source,
    phoneLineType: phone.lineType,
    website: text(rawRow.website, 500),
    email: text(rawRow.email, 320),
    emailValid: null,
    emailValidatedAt: null,
    emailValidationReason: null,
    sourceNames: [batch.sourceName],
    sourceUrl: batch.sourceUrl,
    folderId: batch.folderId || null,
    capturedAt: batch.capturedAt,
    verificationStatus,
    leadStatus: 'new',
    lastFetchedAt: batch.capturedAt,
  };

  inputs.push({
    lead,
    rowHash: buildRowHash({
      sourceUrl: batch.sourceUrl,
      name,
      e164: phone.e164,
      website: lead.website,
      address: lead.address,
    }),
    rowIndex: index,
  });
}

const INGEST_EMAIL_VALIDATION_CONCURRENCY = Math.min(
  16,
  Math.max(1, Number(process.env.EXTRACTOR_INGEST_VALIDATE_CONCURRENCY || 10)),
);

/**
 * Validate every unique email in the batch before the rows are written to the
 * database. Valid emails are stored with email_valid=true; invalid emails are
 * stored with email_valid=false plus the reason, so folder/UI/Bulk Email never
 * treat an unchecked bad address as usable. Runs outside the DB transaction so
 * slow DNS/SMTP checks do not hold the workspace ingest lock.
 */
async function validateInputEmails(inputs) {
  const unique = new Map();
  for (const input of inputs) {
    const email = input.lead.email ? String(input.lead.email).trim() : '';
    if (!email) continue;
    const key = email.toLowerCase();
    if (!unique.has(key)) unique.set(key, { email, result: null });
  }
  const list = [...unique.values()];
  if (!list.length) return;

  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const item = list[cursor];
      cursor += 1;
      try {
        item.result = await validateEmailValue(item.email);
      } catch (error) {
        item.result = { valid: false, reason: 'validation_error' };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(INGEST_EMAIL_VALIDATION_CONCURRENCY, list.length) }, () => worker()),
  );

  const checkedAt = new Date().toISOString();
  const byKey = new Map(list.map((item) => [item.email.toLowerCase(), item.result]));
  for (const input of inputs) {
    const email = input.lead.email ? String(input.lead.email).trim().toLowerCase() : '';
    if (!email) continue;
    const checked = byKey.get(email) || { valid: false, reason: 'validation_error' };
    input.lead.emailValid = checked.valid === true;
    input.lead.emailValidatedAt = checkedAt;
    input.lead.emailValidationReason = checked.reason || (checked.valid ? 'smtp_ok' : 'invalid');
  }
}

/**
 * Upsert one validated capture batch. `batch` must already be normalised:
 *   { batchId, sessionId, sourceUrl, sourceName, capturedAt, country, rows }
 * Returns the same shape the extension has always received.
 */
export async function ingestCaptureBatch({ batch, userId = null }) {
  const result = {
    accepted: 0,
    updated: 0,
    skipped: 0,
    duplicatesIgnored: 0,
    rejected: 0,
    rejections: [],
    batchId: batch.batchId,
  };
  const ownerUserId = userId != null && String(userId).trim() ? String(userId).trim() : null;

  /** @type {Array<{lead: object, rowHash: string, rowIndex: number}>} */
  const inputs = [];
  batch.rows.forEach((rawRow, index) => mapRow(rawRow, index, batch, result, inputs));
  await validateInputEmails(inputs);

  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize capture ingestion for this workspace so two parallel scrapes
    // by different users cannot both pass the duplicate checks and insert the
    // same business at the same time. Phone-number dedupe also has a unique
    // index behind it as a second line of defence.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`extractor_ingest:${WORKSPACE}`],
    );

    await client.query(
      `INSERT INTO extractor_capture_batches
         (batch_id, session_id, workspace_id, source_name, source_url, captured_at, row_count, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (batch_id, workspace_id) DO UPDATE SET
         source_name = EXCLUDED.source_name,
         source_url = EXCLUDED.source_url,
         captured_at = EXCLUDED.captured_at,
         row_count = GREATEST(extractor_capture_batches.row_count, EXCLUDED.row_count)`,
      [
        batch.batchId,
        batch.sessionId,
        WORKSPACE,
        batch.sourceName,
        batch.sourceUrl,
        batch.capturedAt,
        batch.rows.length,
        userId ? String(userId) : null,
      ],
    );

    // The previous batch for each row decides whether a repeat is a duplicate
    // (same batch re-posted) or an update (a later batch re-captured the row).
    // Reading it before the upsert is required: RETURNING already reflects the
    // new `last_batch_id`, so comparing there would report every repeat as a
    // duplicate.
    const hashes = inputs.map((input) => input.rowHash);
    const existingRows = hashes.length
      ? await client.query(
          `SELECT row_hash, last_batch_id, owner_user_id
             FROM extractor_leads
            WHERE row_hash = ANY($1::text[])`,
          [hashes],
        )
      : { rows: [] };
    const previousBatch = new Map(
      existingRows.rows.map((row) => [row.row_hash, row.last_batch_id]),
    );
    const existingOwner = new Map(
      existingRows.rows.map((row) => [row.row_hash, row.owner_user_id]),
    );

    // Same business captured through a different URL/search still has a
    // different row_hash. Match on the mobile number too so parallel runs
    // never store the same business twice.
    const phoneDigits = (value) => String(value || '').replace(/[^0-9]/g, '');
    const phoneKeys = [...new Set(inputs.map((input) => phoneDigits(input.lead.phoneE164)).filter(Boolean))];
    const existingByPhone = new Map();
    if (phoneKeys.length) {
      const phoneRows = await client.query(
        `SELECT regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g') AS digits,
                row_hash, owner_user_id
           FROM extractor_leads
          WHERE workspace_id = $1
            AND regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g') = ANY($2::text[])`,
        [WORKSPACE, phoneKeys],
      );
      for (const row of phoneRows.rows) {
        existingByPhone.set(row.digits, { row_hash: row.row_hash, owner_user_id: row.owner_user_id });
      }
    }

    // A lead belongs to the first extractor. Capturing the same business again
    // under a different owner skips it instead of handing the lead to them.
    const seenPhonesInBatch = new Set();
    const processable = inputs.filter((input) => {
      const owner = existingOwner.get(input.rowHash);
      if (owner && ownerUserId && String(owner) !== ownerUserId) {
        result.skipped += 1;
        return false;
      }
      const digits = phoneDigits(input.lead.phoneE164);
      if (digits) {
        const phoneMatch = existingByPhone.get(digits);
        if (phoneMatch && phoneMatch.row_hash !== input.rowHash) {
          if (ownerUserId && phoneMatch.owner_user_id && String(phoneMatch.owner_user_id) !== ownerUserId) {
            result.skipped += 1;
          } else {
            result.duplicatesIgnored += 1;
          }
          return false;
        }
        if (seenPhonesInBatch.has(digits)) {
          result.duplicatesIgnored += 1;
          return false;
        }
        seenPhonesInBatch.add(digits);
      }
      return true;
    });

    for (const input of processable) {
      const lead = input.lead;
      const upsert = await client.query(
        `INSERT INTO extractor_leads (
           workspace_id, entity_type, display_name, category, category_label, address,
           phone_e164, phone_raw, phone_region_state, phone_region_city,
           phone_region_source, phone_line_type, website, email,
           source_names, source_url, captured_at, verification_status,
           lead_status, last_fetched_at, row_hash, first_batch_id, last_batch_id, folder_id,
           owner_user_id, email_valid, email_validated_at, email_validation_reason
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
           $18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28
         )
         ON CONFLICT (row_hash) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           category = COALESCE(EXCLUDED.category, extractor_leads.category),
           category_label = COALESCE(EXCLUDED.category_label, extractor_leads.category_label),
           address = COALESCE(EXCLUDED.address, extractor_leads.address),
           phone_e164 = COALESCE(EXCLUDED.phone_e164, extractor_leads.phone_e164),
           phone_raw = COALESCE(EXCLUDED.phone_raw, extractor_leads.phone_raw),
           phone_region_state = COALESCE(EXCLUDED.phone_region_state, extractor_leads.phone_region_state),
           phone_region_city = COALESCE(EXCLUDED.phone_region_city, extractor_leads.phone_region_city),
           phone_region_source = COALESCE(EXCLUDED.phone_region_source, extractor_leads.phone_region_source),
           phone_line_type = COALESCE(EXCLUDED.phone_line_type, extractor_leads.phone_line_type),
           website = COALESCE(EXCLUDED.website, extractor_leads.website),
           email = COALESCE(EXCLUDED.email, extractor_leads.email),
           email_valid = CASE WHEN EXCLUDED.email IS NOT NULL THEN EXCLUDED.email_valid ELSE extractor_leads.email_valid END,
           email_validated_at = CASE WHEN EXCLUDED.email IS NOT NULL THEN EXCLUDED.email_validated_at ELSE extractor_leads.email_validated_at END,
           email_validation_reason = CASE WHEN EXCLUDED.email IS NOT NULL THEN EXCLUDED.email_validation_reason ELSE extractor_leads.email_validation_reason END,
           source_names = (
             SELECT array_agg(DISTINCT name)
             FROM unnest(
               COALESCE(extractor_leads.source_names, '{}') || COALESCE(EXCLUDED.source_names, '{}')
             ) AS name
           ),
           source_url = EXCLUDED.source_url,
           last_fetched_at = EXCLUDED.last_fetched_at,
           last_batch_id = EXCLUDED.last_batch_id,
           folder_id = COALESCE(EXCLUDED.folder_id, extractor_leads.folder_id),
           owner_user_id = COALESCE(extractor_leads.owner_user_id, EXCLUDED.owner_user_id),
           updated_at = NOW()
         RETURNING (xmax = 0) AS inserted, last_batch_id`,
        [
          lead.workspaceId,
          lead.entityType,
          lead.displayName,
          lead.category,
          lead.categoryLabel,
          lead.address,
          lead.phoneE164,
          lead.phoneRaw,
          lead.phoneRegionState,
          lead.phoneRegionCity,
          lead.phoneRegionSource,
          lead.phoneLineType,
          lead.website,
          lead.email,
          lead.sourceNames,
          lead.sourceUrl,
          lead.capturedAt,
          lead.verificationStatus,
          lead.leadStatus,
          lead.lastFetchedAt,
          input.rowHash,
          batch.batchId,
          batch.batchId,
          lead.folderId,
          ownerUserId,
          lead.emailValid,
          lead.emailValidatedAt,
          lead.emailValidationReason,
        ],
      );

      const returned = upsert.rows[0];
      if (!returned) continue;
      if (returned.inserted) result.accepted += 1;
      else if (previousBatch.get(input.rowHash) === batch.batchId) result.duplicatesIgnored += 1;
      else result.updated += 1;
    }

    if (processable.length) {
      const values = [];
      const placeholders = [];
      let i = 1;
      for (const input of processable) {
        placeholders.push(`($${i++}, $${i++}, $${i++}, $${i++})`);
        values.push(batch.batchId, input.rowHash, WORKSPACE, input.rowIndex);
      }
      await client.query(
        `INSERT INTO extractor_capture_batch_items (batch_id, row_hash, workspace_id, row_index)
         VALUES ${placeholders.join(', ')}
         ON CONFLICT (batch_id, row_hash) DO UPDATE SET row_index = EXCLUDED.row_index`,
        values,
      );
    }

    await client.query(
      `UPDATE extractor_capture_batches
          SET accepted = $1, updated = $2, duplicates = $3, rejected = $4
        WHERE batch_id = $5 AND workspace_id = $6`,
      [
        result.accepted,
        result.updated,
        result.duplicatesIgnored,
        result.rejected,
        batch.batchId,
        WORKSPACE,
      ],
    );

    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already dead */ }
    throw err;
  } finally {
    client.release();
  }

  // Tagging and website email enrichment run in the background so a slow
  // model or a slow website never delays the capture response.
  if (result.accepted > 0 || result.updated > 0) {
    kickExtractorAiWorkerNow();
    if (String(process.env.EXTRACTOR_AUTO_EMAIL_FINDER || 'true').toLowerCase() !== 'false') {
      scheduleEmailFinder({ delayMs: 6000, limit: 15 });
    }
    scheduleEmailValidation({ delayMs: 8000, limit: 500 });
    scheduleWhatsAppValidation({ delayMs: 9000, limit: 5000 });
  }

  return result;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Eliminate duplicate leads from the workspace after runs land in the database.
 * Two leads are the same business when their mobile digits match; the oldest
 * capture stays (keeping its owner), newer copies are removed along with their
 * capture-batch membership so run counts stay honest.
 */
export async function dedupeExtractorLeads({ workspaceId = WORKSPACE } = {}) {
  const { rowCount } = await db._pool.query(
    `WITH ranked AS (
       SELECT id, row_hash,
              ROW_NUMBER() OVER (
                PARTITION BY regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g')
                ORDER BY captured_at ASC NULLS LAST, created_at ASC, id ASC
              ) AS rn
         FROM extractor_leads
        WHERE workspace_id = $1
          AND regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g') <> ''
     ),
     dupes AS (
       SELECT id, row_hash FROM ranked WHERE rn > 1
     ),
     del_items AS (
       DELETE FROM extractor_capture_batch_items bi
        USING dupes d
        WHERE bi.row_hash = d.row_hash
     )
     DELETE FROM extractor_leads l
      USING dupes d
      WHERE l.id = d.id`,
    [workspaceId],
  );
  return rowCount ?? 0;
}

/** Normalise a validated batch payload object (used by both callers). */
export function normaliseBatch(body, fallbackName = 'Capture') {
  const capturedAtRaw = text(body?.capturedAt, 40);
  const rawFolderId = text(body?.folderId, 64);
  return {
    batchId: text(body?.batchId, 64),
    sessionId: text(body?.sessionId, 64),
    sourceUrl: text(body?.sourceUrl, 2000),
    sourceName: text(body?.sourceName, 200) || fallbackName,
    folderId: rawFolderId && UUID_RE.test(rawFolderId) ? rawFolderId : null,
    capturedAt:
      capturedAtRaw && !Number.isNaN(Date.parse(capturedAtRaw))
        ? new Date(capturedAtRaw).toISOString()
        : null,
    country: (text(body?.country, 2) || DEFAULT_COUNTRY).toUpperCase(),
    rows: Array.isArray(body?.rows) ? body.rows : [],
  };
}
