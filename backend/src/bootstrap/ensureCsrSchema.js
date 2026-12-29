import db from '../config/db.js';

/**
 * CSR Finder schema (UCS CRM).
 *
 * Tables:
 *   csr_profile  - single-row NGO profile (sectors/states) used for ranking
 *   csr_reports  - one row per extracted CSR report PDF (source_url unique)
 *   csr_outreach - generated email/proposal drafts for a report
 *
 * Idempotent; runs on every boot and is also safe to apply by hand.
 */
export async function ensureCsrSchema() {
  await db._pool.query(`CREATE TABLE IF NOT EXISTS csr_profile (
    id          INTEGER PRIMARY KEY DEFAULT 1,
    ngo_name    TEXT NOT NULL DEFAULT '',
    sectors     TEXT[] NOT NULL DEFAULT '{}',
    states      TEXT[] NOT NULL DEFAULT '{}',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT csr_profile_single_row CHECK (id = 1)
  )`);

  await db._pool.query(`INSERT INTO csr_profile (id, ngo_name, sectors, states)
    VALUES (
      1,
      'Being Sevak Charitable Trust',
      ARRAY['education', 'skill development', 'healthcare', 'women empowerment'],
      ARRAY[]::TEXT[]
    )
    ON CONFLICT (id) DO NOTHING`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS csr_reports (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_name            TEXT NOT NULL,
    cin                     TEXT,
    website                 TEXT,
    financial_year          TEXT,
    csr_obligation_inr      NUMERIC,
    csr_spend_inr           NUMERIC,
    csr_spend_as_reported   TEXT,
    sectors                 TEXT[] NOT NULL DEFAULT '{}',
    states                  TEXT[] NOT NULL DEFAULT '{}',
    implementing_agencies   TEXT[] NOT NULL DEFAULT '{}',
    company_emails          TEXT[] NOT NULL DEFAULT '{}',
    email_source            TEXT,
    csr_focus_summary       TEXT,
    evidence_quotes         TEXT[] NOT NULL DEFAULT '{}',
    confidence              INTEGER,
    source_url              TEXT NOT NULL UNIQUE,
    discovered_from         TEXT,
    discovered_via          TEXT,
    result_title            TEXT,
    fetch_mode              TEXT,
    extracted               JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // Columns added after the first version (safe on existing tables).
  await db._pool.query(`ALTER TABLE csr_reports ADD COLUMN IF NOT EXISTS company_emails TEXT[] NOT NULL DEFAULT '{}'`);
  await db._pool.query(`ALTER TABLE csr_reports ADD COLUMN IF NOT EXISTS email_source TEXT`);

  await db._pool.query(`CREATE INDEX IF NOT EXISTS csr_reports_company_idx
    ON csr_reports (lower(company_name))`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS csr_reports_created_idx
    ON csr_reports (created_at DESC)`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS csr_outreach (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id   UUID NOT NULL REFERENCES csr_reports(id) ON DELETE CASCADE,
    type        TEXT NOT NULL CHECK (type IN ('email', 'proposal')),
    subject     TEXT,
    body        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'draft',
    meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`CREATE INDEX IF NOT EXISTS csr_outreach_report_idx
    ON csr_outreach (report_id, created_at DESC)`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS csr_eligible_companies (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_name         TEXT NOT NULL,
    symbol               TEXT,
    screener_url         TEXT NOT NULL UNIQUE,
    tickertape_url       TEXT,
    website              TEXT,
    company_emails       TEXT[] NOT NULL DEFAULT '{}',
    phones               TEXT[] NOT NULL DEFAULT '{}',
    email_source         TEXT,
    email_checked_at     TIMESTAMPTZ,
    financial_year       TEXT,
    turnover_cr          NUMERIC,
    net_profit_cr        NUMERIC,
    net_worth_cr         NUMERIC,
    eligible             BOOLEAN NOT NULL DEFAULT FALSE,
    eligibility_basis    TEXT[] NOT NULL DEFAULT '{}',
    near_eligible        BOOLEAN NOT NULL DEFAULT FALSE,
    near_eligibility_basis TEXT[] NOT NULL DEFAULT '{}',
    years_to_eligibility INTEGER,
    data_stale           BOOLEAN NOT NULL DEFAULT FALSE,
    exclusion_reason     TEXT,
    source               TEXT NOT NULL DEFAULT 'screener.in',
    fetched_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS near_eligible BOOLEAN NOT NULL DEFAULT FALSE`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS near_eligibility_basis TEXT[] NOT NULL DEFAULT '{}'`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS years_to_eligibility INTEGER`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS data_stale BOOLEAN NOT NULL DEFAULT FALSE`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS exclusion_reason TEXT`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS website TEXT`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS company_emails TEXT[] NOT NULL DEFAULT '{}'`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS email_source TEXT`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS email_checked_at TIMESTAMPTZ`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS phones TEXT[] NOT NULL DEFAULT '{}'`);
  await db._pool.query(`ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS tickertape_url TEXT`);
  await db._pool.query(`CREATE TABLE IF NOT EXISTS csr_scan_meta (
    key         TEXT PRIMARY KEY,
    value       TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`CREATE INDEX IF NOT EXISTS csr_eligible_eligible_idx
    ON csr_eligible_companies (eligible, turnover_cr DESC)`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS csr_eligible_near_idx
    ON csr_eligible_companies (near_eligible, years_to_eligibility ASC)`);
}
