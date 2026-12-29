-- CSR Finder module (also applied idempotently at boot by
-- backend/src/bootstrap/ensureCsrSchema.js).

CREATE TABLE IF NOT EXISTS csr_profile (
  id          INTEGER PRIMARY KEY DEFAULT 1,
  ngo_name    TEXT NOT NULL DEFAULT '',
  sectors     TEXT[] NOT NULL DEFAULT '{}',
  states      TEXT[] NOT NULL DEFAULT '{}',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT csr_profile_single_row CHECK (id = 1)
);

INSERT INTO csr_profile (id, ngo_name, sectors, states)
VALUES (
  1,
  'Being Sevak Charitable Trust',
  ARRAY['education', 'skill development', 'healthcare', 'women empowerment'],
  ARRAY[]::TEXT[]
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS csr_reports (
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
);

CREATE INDEX IF NOT EXISTS csr_reports_company_idx ON csr_reports (lower(company_name));
CREATE INDEX IF NOT EXISTS csr_reports_created_idx ON csr_reports (created_at DESC);

CREATE TABLE IF NOT EXISTS csr_outreach (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   UUID NOT NULL REFERENCES csr_reports(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('email', 'proposal')),
  subject     TEXT,
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft',
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS csr_outreach_report_idx ON csr_outreach (report_id, created_at DESC);

-- Added later: company contact emails (public addresses only).
ALTER TABLE csr_reports ADD COLUMN IF NOT EXISTS company_emails TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE csr_reports ADD COLUMN IF NOT EXISTS email_source TEXT;

-- Screener.in eligibility scrape results (Section 135 CSR-eligible companies).
CREATE TABLE IF NOT EXISTS csr_eligible_companies (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name         TEXT NOT NULL,
  symbol               TEXT,
  screener_url         TEXT NOT NULL UNIQUE,
  financial_year       TEXT,
  turnover_cr          NUMERIC,
  net_profit_cr        NUMERIC,
  net_worth_cr         NUMERIC,
  eligible             BOOLEAN NOT NULL DEFAULT FALSE,
  eligibility_basis    TEXT[] NOT NULL DEFAULT '{}',
  source               TEXT NOT NULL DEFAULT 'screener.in',
  fetched_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Soon-eligible (near threshold) tracking, added after the first version.
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS near_eligible BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS near_eligibility_basis TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS years_to_eligibility INTEGER;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS data_stale BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS exclusion_reason TEXT;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS website TEXT;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS company_emails TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS email_source TEXT;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS email_checked_at TIMESTAMPTZ;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS phones TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS tickertape_url TEXT;

-- Cursor/state for the combined Screener + Tickertape scan.
CREATE TABLE IF NOT EXISTS csr_scan_meta (
  key         TEXT PRIMARY KEY,
  value       TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS csr_eligible_eligible_idx
  ON csr_eligible_companies (eligible, turnover_cr DESC);
CREATE INDEX IF NOT EXISTS csr_eligible_near_idx
  ON csr_eligible_companies (near_eligible, years_to_eligibility ASC);

-- Per-user scraper pools: owner_user_id scopes every scraped company to the
-- user who scraped it. folder_id / folder_saved_at mark companies moved into a
-- folder so they disappear from the scraped list. screener_url is unique per
-- owner (not globally). The legacy backfill lives in ensureCsrSchema.js.
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS folder_id UUID;
ALTER TABLE csr_eligible_companies ADD COLUMN IF NOT EXISTS folder_saved_at TIMESTAMPTZ;
ALTER TABLE csr_eligible_companies DROP CONSTRAINT IF EXISTS csr_eligible_companies_screener_url_key;
CREATE UNIQUE INDEX IF NOT EXISTS csr_eligible_owner_url_uidx
  ON csr_eligible_companies (owner_user_id, screener_url);
CREATE INDEX IF NOT EXISTS csr_eligible_owner_idx
  ON csr_eligible_companies (owner_user_id, folder_id, eligible, near_eligible);
