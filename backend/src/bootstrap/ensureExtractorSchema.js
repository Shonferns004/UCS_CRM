import db from '../config/db.js';

/**
 * Schema for the UCS Extractor module, created in the `ucs_crm` database.
 *
 * Shape mirrors the standalone extractor's Postgres schema column-for-column
 * (plus `category_label`), so a later clone from Supabase is a straight
 * `INSERT ... SELECT` with no mapping. Everything is prefixed `extractor_` so
 * it cannot collide with CRM tables (`leads`, `business_finder_*`, ...).
 *
 * Every statement is idempotent. This runs on every boot, and a failure is
 * logged by the caller instead of stopping the server.
 */

async function ensureExtension() {
  // gen_random_uuid() is built into PG13+, but the reference schema used
  // pgcrypto. Creating it is harmless; a role without CREATE EXTENSION rights
  // still boots, because PG13+ has the function anyway.
  try {
    await db._pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  } catch (err) {
    console.warn('extractor: pgcrypto extension unavailable:', err?.message || err);
  }
}

async function ensureTables() {
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_folders (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  TEXT NOT NULL DEFAULT 'default',
    name          TEXT NOT NULL,
    created_by    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_leads (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id          TEXT NOT NULL DEFAULT 'default',
    entity_type           TEXT NOT NULL DEFAULT 'local_business',
    display_name          TEXT NOT NULL,
    category              TEXT,
    category_label        TEXT,
    address               TEXT,
    phone_e164            TEXT,
    phone_raw             TEXT,
    phone_region_state    TEXT,
    phone_region_city     TEXT,
    phone_region_source   TEXT,
    phone_line_type       TEXT,
    website               TEXT,
    email                 TEXT,
    cin                   TEXT,
    source_names          TEXT[] NOT NULL DEFAULT '{}',
    source_url            TEXT,
    captured_at           TIMESTAMPTZ,
    verification_status   TEXT NOT NULL DEFAULT 'unverified',
    lead_status           TEXT NOT NULL DEFAULT 'new',
    owner_name            TEXT,
    tags                  TEXT[] NOT NULL DEFAULT '{}',
    last_fetched_at       TIMESTAMPTZ,
    ai_tags               TEXT[] NOT NULL DEFAULT '{}',
    ai_score              INTEGER,
    ai_reason             TEXT,
    ai_status             TEXT NOT NULL DEFAULT 'pending',
    ai_model              TEXT,
    ai_processed_at       TIMESTAMPTZ,
    ai_attempts           INTEGER NOT NULL DEFAULT 0,
    email_status          TEXT NOT NULL DEFAULT 'pending',
    email_checked_at      TIMESTAMPTZ,
    email_attempts        INTEGER NOT NULL DEFAULT 0,
    email_reason          TEXT,
    email_valid           BOOLEAN,
    email_validated_at    TIMESTAMPTZ,
    email_validation_reason TEXT,
    row_hash              TEXT NOT NULL,
    folder_id             UUID REFERENCES extractor_folders(id) ON DELETE SET NULL,
    first_batch_id        TEXT,
    last_batch_id         TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_capture_batches (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id      TEXT NOT NULL,
    session_id    TEXT NOT NULL DEFAULT 'import',
    workspace_id  TEXT NOT NULL DEFAULT 'default',
    source_name   TEXT NOT NULL DEFAULT 'Capture',
    source_url    TEXT NOT NULL DEFAULT '',
    captured_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    row_count     INTEGER NOT NULL DEFAULT 0,
    accepted      INTEGER NOT NULL DEFAULT 0,
    updated       INTEGER NOT NULL DEFAULT 0,
    duplicates    INTEGER NOT NULL DEFAULT 0,
    rejected      INTEGER NOT NULL DEFAULT 0,
    user_id       TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // Exact batch membership. Keyed by (batch_id, row_hash) exactly like the
  // source schema, so a lead that is re-captured later still belongs to every
  // batch it was seen in.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_capture_batch_items (
    batch_id      TEXT NOT NULL,
    row_hash      TEXT NOT NULL,
    workspace_id  TEXT NOT NULL DEFAULT 'default',
    row_index     INTEGER,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (batch_id, row_hash)
  )`);

  // The only vocabulary the AI tagger is allowed to use. The panel filters by
  // these exact strings, so the model can never invent a tag nobody can find.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_ai_keywords (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  TEXT NOT NULL DEFAULT 'default',
    keyword       TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // Global bulk-send usage: one row per phone that has actually been messaged.
  // The key is the phone, not the lead, because WhatsApp identity is the number
  // and the same number can appear under two captured rows.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_lead_outreach (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_e164    TEXT NOT NULL UNIQUE,
    lead_id       UUID REFERENCES extractor_leads(id) ON DELETE SET NULL,
    campaign_id   UUID,
    ngo_id        TEXT,
    status        TEXT NOT NULL DEFAULT 'sent',
    sent_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // Capture runs queued from the CRM and executed by the Chrome extension.
  // The extension needs a real tab, but the operator should not have to leave
  // the panel to start one.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_capture_runs (
    id                TEXT PRIMARY KEY,
    workspace_id      TEXT NOT NULL DEFAULT 'default',
    requested_by      TEXT,
    requested_by_name TEXT,
    status            TEXT NOT NULL DEFAULT 'queued',
    raw               TEXT NOT NULL DEFAULT '',
    site              TEXT NOT NULL DEFAULT 'google_maps',
    region            TEXT NOT NULL DEFAULT '',
    folder_id         UUID REFERENCES extractor_folders(id) ON DELETE SET NULL,
    settings          JSONB NOT NULL DEFAULT '{}'::jsonb,
    device_id         TEXT,
    claimed_at        TIMESTAMPTZ,
    heartbeat_at      TIMESTAMPTZ,
    cancel_requested  BOOLEAN NOT NULL DEFAULT FALSE,
    total_jobs        INTEGER NOT NULL DEFAULT 0,
    done_jobs         INTEGER NOT NULL DEFAULT 0,
    rows_captured     INTEGER NOT NULL DEFAULT 0,
    phones_captured   INTEGER NOT NULL DEFAULT 0,
    emails_captured   INTEGER NOT NULL DEFAULT 0,
    message           TEXT,
    error             TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at        TIMESTAMPTZ,
    finished_at       TIMESTAMPTZ
  )`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_capture_run_jobs (
    run_id       TEXT NOT NULL REFERENCES extractor_capture_runs(id) ON DELETE CASCADE,
    position     INTEGER NOT NULL,
    site         TEXT NOT NULL DEFAULT 'google_maps',
    label        TEXT NOT NULL DEFAULT '',
    url          TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending',
    rows         INTEGER NOT NULL DEFAULT 0,
    phones       INTEGER NOT NULL DEFAULT 0,
    emails       INTEGER NOT NULL DEFAULT 0,
    duplicates   INTEGER NOT NULL DEFAULT 0,
    batch_ids    TEXT[] NOT NULL DEFAULT '{}',
    error        TEXT,
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ,
    PRIMARY KEY (run_id, position)
  )`);

  // One row per installed extension copy; last_seen_at is how the panel knows
  // whether a run will start now or only after Chrome is opened.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_extension_devices (
    device_id     TEXT PRIMARY KEY,
    user_id       TEXT,
    user_agent    TEXT,
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // Cached geocodes / Overpass responses for the free OSM discovery tab.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_discover_cache (
    cache_key   TEXT PRIMARY KEY,
    payload     JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}

/**
 * Columns that may be missing on a database where an earlier version of this
 * module created the table. ADD COLUMN IF NOT EXISTS makes the repair safe to
 * run on every boot.
 */
const LEAD_COLUMNS = [
  ['workspace_id', "TEXT NOT NULL DEFAULT 'default'"],
  ['entity_type', "TEXT NOT NULL DEFAULT 'local_business'"],
  ['category_label', 'TEXT'],
  ['phone_region_source', 'TEXT'],
  ['cin', 'TEXT'],
  ['source_names', "TEXT[] NOT NULL DEFAULT '{}'"],
  ['captured_at', 'TIMESTAMPTZ'],
  ['owner_name', 'TEXT'],
  ['tags', "TEXT[] NOT NULL DEFAULT '{}'"],
  ['last_fetched_at', 'TIMESTAMPTZ'],
  ['ai_tags', "TEXT[] NOT NULL DEFAULT '{}'"],
  ['ai_score', 'INTEGER'],
  ['ai_reason', 'TEXT'],
  ['ai_status', "TEXT NOT NULL DEFAULT 'pending'"],
  ['ai_model', 'TEXT'],
  ['ai_processed_at', 'TIMESTAMPTZ'],
  ['ai_attempts', 'INTEGER NOT NULL DEFAULT 0'],
  ['email_status', "TEXT NOT NULL DEFAULT 'pending'"],
  ['email_checked_at', 'TIMESTAMPTZ'],
  ['email_attempts', 'INTEGER NOT NULL DEFAULT 0'],
  ['email_reason', 'TEXT'],
  ['email_valid', 'BOOLEAN'],
  ['email_validated_at', 'TIMESTAMPTZ'],
  ['email_validation_reason', 'TEXT'],
  ['whatsapp_valid', 'BOOLEAN'],
  ['whatsapp_checked_at', 'TIMESTAMPTZ'],
  ['updated_at', 'TIMESTAMPTZ NOT NULL DEFAULT NOW()'],
];

async function ensureColumns() {
  for (const [name, type] of LEAD_COLUMNS) {
    await db._pool.query(`ALTER TABLE extractor_leads ADD COLUMN IF NOT EXISTS ${name} ${type}`);
  }
  await db._pool.query(
    `ALTER TABLE extractor_leads ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES extractor_folders(id) ON DELETE SET NULL`,
  );
  await db._pool.query('ALTER TABLE extractor_leads ADD COLUMN IF NOT EXISTS owner_user_id TEXT');
  await db._pool.query('ALTER TABLE extractor_folders ADD COLUMN IF NOT EXISTS owner_user_id TEXT');
  await db._pool.query(
    `ALTER TABLE extractor_capture_runs ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES extractor_folders(id) ON DELETE SET NULL`,
  );
  await db._pool.query(
    `ALTER TABLE extractor_capture_batches ADD COLUMN IF NOT EXISTS user_id TEXT`,
  );
  await db._pool.query(
    `ALTER TABLE extractor_capture_runs ADD COLUMN IF NOT EXISTS emails_captured INTEGER NOT NULL DEFAULT 0`,
  );
  await db._pool.query(
    `ALTER TABLE extractor_capture_run_jobs ADD COLUMN IF NOT EXISTS emails INTEGER NOT NULL DEFAULT 0`,
  );
}

async function ensureIndexes() {
  // The upsert key. A unique index rather than a constraint so an import from
  // a source that already has the same rows can be re-run safely.
  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS extractor_leads_row_hash_idx
      ON extractor_leads (row_hash)
  `);
  await db._pool.query(`DROP INDEX IF EXISTS extractor_leads_workspace_phone_unique_idx`);
  // Remove any legacy duplicate phone rows (keeping the oldest lead) before
  // enforcing phone uniqueness at the database level.
  await db._pool.query(`
    WITH ranked AS (
      SELECT id, row_hash,
             ROW_NUMBER() OVER (
               PARTITION BY workspace_id, regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g')
               ORDER BY captured_at ASC NULLS LAST, created_at ASC, id ASC
             ) AS rn
        FROM extractor_leads
       WHERE regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g') <> ''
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
     WHERE l.id = d.id
  `);
  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS extractor_leads_workspace_phone_unique_idx
      ON extractor_leads (workspace_id, regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g'))
      WHERE regexp_replace(COALESCE(phone_e164, ''), '[^0-9]', '', 'g') <> ''
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_workspace_created_idx
      ON extractor_leads (workspace_id, created_at DESC)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_captured_idx
      ON extractor_leads (captured_at DESC)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_phone_idx
      ON extractor_leads (phone_e164) WHERE phone_e164 IS NOT NULL
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_region_idx
      ON extractor_leads (phone_region_state) WHERE phone_region_state IS NOT NULL
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_status_idx
      ON extractor_leads (workspace_id, lead_status)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_name_idx
      ON extractor_leads (lower(display_name))
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_ai_status_idx
      ON extractor_leads (workspace_id, ai_status, created_at)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_email_status_idx
      ON extractor_leads (workspace_id, email_status) WHERE email IS NULL
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_email_valid_idx
      ON extractor_leads (workspace_id, email_valid)
      WHERE email IS NOT NULL AND email <> ''
  `);

  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS extractor_capture_batches_unique_idx
      ON extractor_capture_batches (batch_id, workspace_id)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_batches_session_idx
      ON extractor_capture_batches (session_id, captured_at DESC)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_batches_created_idx
      ON extractor_capture_batches (created_at DESC)
  `);

  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_batch_items_row_idx
      ON extractor_capture_batch_items (row_hash, batch_id)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_batch_items_workspace_idx
      ON extractor_capture_batch_items (workspace_id, batch_id)
  `);

  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS extractor_ai_keywords_unique_idx
      ON extractor_ai_keywords (workspace_id, lower(keyword))
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_ai_keywords_workspace_idx
      ON extractor_ai_keywords (workspace_id, created_at)
  `);

  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_lead_outreach_ngo_idx
      ON extractor_lead_outreach (ngo_id)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_lead_outreach_campaign_idx
      ON extractor_lead_outreach (campaign_id)
  `);

  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_runs_status_idx
      ON extractor_capture_runs (status, created_at)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_runs_heartbeat_idx
      ON extractor_capture_runs (heartbeat_at)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_runs_created_idx
      ON extractor_capture_runs (created_at DESC)
  `);

  await db._pool.query(`DROP INDEX IF EXISTS extractor_folders_unique_name_idx`);
  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS extractor_folders_owner_unique_idx
      ON extractor_folders (workspace_id, COALESCE(owner_user_id, ''), lower(name))
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_leads_folder_idx
      ON extractor_leads (workspace_id, folder_id)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS extractor_capture_runs_folder_idx
      ON extractor_capture_runs (folder_id)
  `);
}

export const ensureExtractorSchema = async () => {
  await ensureExtension();
  await ensureTables();
  await ensureColumns();
  await ensureIndexes();
};
