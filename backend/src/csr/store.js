import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '../config/db.js';
import { formatInr, scoreReport } from './ranking.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_FILE = path.resolve(__dirname, '../../scripts/csr-proof/output/index.json');

function asText(value) {
  if (value == null) return null;
  const s = String(value).trim();
  return s || null;
}

function asTextArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v ?? '').trim()).filter(Boolean);
}

function asNumber(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function getProfile() {
  const { rows } = await db._pool.query('SELECT * FROM csr_profile WHERE id = 1');
  const row = rows[0];
  if (!row) return { ngo_name: '', sectors: [], states: [] };
  return {
    ngo_name: row.ngo_name || '',
    sectors: row.sectors || [],
    states: row.states || [],
    updated_at: row.updated_at,
  };
}

export async function updateProfile({ ngo_name, sectors, states }) {
  const { rows } = await db._pool.query(
    `UPDATE csr_profile
        SET ngo_name = $1, sectors = $2, states = $3, updated_at = NOW()
      WHERE id = 1
      RETURNING *`,
    [asText(ngo_name) || '', asTextArray(sectors), asTextArray(states)],
  );
  const row = rows[0];
  return { ngo_name: row.ngo_name, sectors: row.sectors, states: row.states, updated_at: row.updated_at };
}

/**
 * Copy records from scripts/csr-proof/output/index.json into csr_reports.
 * Upserts by source_url, so re-running discovery or syncing is safe.
 */
export async function syncIndexToDb() {
  let index = [];
  try {
    const raw = await fs.readFile(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    index = Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err?.code === 'ENOENT') return { synced: 0, total: 0, message: 'No index file yet — run discovery first.' };
    throw err;
  }

  let synced = 0;
  for (const record of index) {
    const e = record?.extracted;
    if (!e || !asText(e.company_name) || !asText(record?.sourceUrl)) continue;
    const confidence = asNumber(e.confidence);
    await db._pool.query(
      `INSERT INTO csr_reports (
         company_name, cin, website, financial_year, csr_obligation_inr, csr_spend_inr,
         csr_spend_as_reported, sectors, states, implementing_agencies, company_emails, email_source, csr_focus_summary,
         evidence_quotes, confidence, source_url, discovered_from, discovered_via,
         result_title, fetch_mode, extracted, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,NOW()
       )
       ON CONFLICT (source_url) DO UPDATE SET
         company_name = EXCLUDED.company_name,
         cin = EXCLUDED.cin,
         website = EXCLUDED.website,
         financial_year = EXCLUDED.financial_year,
         csr_obligation_inr = EXCLUDED.csr_obligation_inr,
         csr_spend_inr = EXCLUDED.csr_spend_inr,
         csr_spend_as_reported = EXCLUDED.csr_spend_as_reported,
         sectors = EXCLUDED.sectors,
         states = EXCLUDED.states,
         implementing_agencies = EXCLUDED.implementing_agencies,
         company_emails = CASE WHEN cardinality(EXCLUDED.company_emails) > 0 THEN EXCLUDED.company_emails ELSE csr_reports.company_emails END,
         email_source = CASE WHEN EXCLUDED.email_source IS NOT NULL THEN EXCLUDED.email_source ELSE csr_reports.email_source END,
         csr_focus_summary = EXCLUDED.csr_focus_summary,
         evidence_quotes = EXCLUDED.evidence_quotes,
         confidence = EXCLUDED.confidence,
         discovered_from = EXCLUDED.discovered_from,
         discovered_via = EXCLUDED.discovered_via,
         result_title = EXCLUDED.result_title,
         fetch_mode = EXCLUDED.fetch_mode,
         extracted = EXCLUDED.extracted,
         updated_at = NOW()`,
      [
        asText(e.company_name),
        asText(e.cin),
        asText(e.website),
        asText(e.financial_year),
        asNumber(e.csr_obligation_inr),
        asNumber(e.csr_spend_inr),
        asText(e.csr_spend_as_reported),
        asTextArray(e.sectors),
        asTextArray(e.states),
        asTextArray(e.implementing_agencies),
        asTextArray(e.company_emails),
        asText(e.email_source),
        asText(e.csr_focus_summary),
        asTextArray(e.evidence_quotes),
        confidence == null ? null : Math.max(0, Math.min(100, Math.round(confidence))),
        asText(record.sourceUrl),
        asText(record.discoveredFrom),
        asText(record.discoveredVia),
        asText(record.resultTitle),
        asText(record.fetchMode),
        JSON.stringify(e),
      ],
    );
    synced += 1;
  }
  const { rows } = await db._pool.query('SELECT COUNT(*)::int AS total FROM csr_reports');
  return { synced, total: rows[0]?.total || 0 };
}

export function mapReportRow(row, profile) {
  const { score, reasons, matchedSectors, matchedStates } = scoreReport(row, profile);
  return {
    id: row.id,
    company_name: row.company_name,
    cin: row.cin,
    website: row.website,
    financial_year: row.financial_year,
    csr_obligation_inr: row.csr_obligation_inr,
    csr_spend_inr: row.csr_spend_inr,
    csr_spend_as_reported: row.csr_spend_as_reported,
    csr_spend: formatInr(row.csr_spend_inr),
    sectors: row.sectors || [],
    states: row.states || [],
    implementing_agencies: row.implementing_agencies || [],
    company_emails: row.company_emails || [],
    email_source: row.email_source || null,
    csr_focus_summary: row.csr_focus_summary,
    evidence_quotes: row.evidence_quotes || [],
    confidence: row.confidence,
    source_url: row.source_url,
    discovered_from: row.discovered_from,
    discovered_via: row.discovered_via,
    result_title: row.result_title,
    created_at: row.created_at,
    updated_at: row.updated_at,
    score,
    matched_sectors: matchedSectors,
    matched_states: matchedStates,
    reasons,
  };
}

export async function listRankedReports() {
  const profile = await getProfile();
  const { rows } = await db._pool.query('SELECT * FROM csr_reports ORDER BY created_at DESC');
  const ranked = rows
    .map((row) => mapReportRow(row, profile))
    .sort((a, b) => b.score - a.score || String(b.financial_year || '').localeCompare(String(a.financial_year || '')));
  return { profile, ranked };
}

export async function getReportWithDrafts(id) {
  const profile = await getProfile();
  const { rows } = await db._pool.query('SELECT * FROM csr_reports WHERE id = $1', [id]);
  const row = rows[0];
  if (!row) return null;
  const drafts = await db._pool.query(
    'SELECT * FROM csr_outreach WHERE report_id = $1 ORDER BY created_at DESC',
    [id],
  );
  return {
    report: mapReportRow(row, profile),
    drafts: drafts.rows,
  };
}

export async function getReportById(id) {
  const { rows } = await db._pool.query('SELECT * FROM csr_reports WHERE id = $1', [id]);
  return rows[0] || null;
}

/** All generated drafts (emails + proposals) across companies, newest first. */
export async function listAllDrafts() {
  const { rows } = await db._pool.query(
    `SELECT d.*, r.company_name, r.financial_year, r.source_url, r.csr_spend_inr, r.company_emails
       FROM csr_outreach d
       JOIN csr_reports r ON r.id = d.report_id
      ORDER BY d.created_at DESC`,
  );
  return rows;
}

export async function createDraft({ report_id, type, subject, body, meta }) {
  const { rows } = await db._pool.query(
    `INSERT INTO csr_outreach (report_id, type, subject, body, meta)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     RETURNING *`,
    [report_id, type, asText(subject), String(body || ''), JSON.stringify(meta || {})],
  );
  return rows[0];
}

export async function updateDraft(id, { subject, body, status }) {
  const fields = [];
  const params = [];
  if (subject !== undefined) {
    params.push(asText(subject));
    fields.push(`subject = $${params.length}`);
  }
  if (body !== undefined) {
    params.push(String(body || ''));
    fields.push(`body = $${params.length}`);
  }
  if (status !== undefined) {
    params.push(asText(status) || 'draft');
    fields.push(`status = $${params.length}`);
  }
  if (!fields.length) return null;
  params.push(id);
  const { rows } = await db._pool.query(
    `UPDATE csr_outreach SET ${fields.join(', ')}, updated_at = NOW()
      WHERE id = $${params.length} RETURNING *`,
    params,
  );
  return rows[0] || null;
}

export async function deleteDraft(id) {
  const { rowCount } = await db._pool.query('DELETE FROM csr_outreach WHERE id = $1', [id]);
  return rowCount > 0;
}
