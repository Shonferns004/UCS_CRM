import db from '../config/db.js';

/**
 * Schema for the Social Panel's Google Maps Scraper (in-process, no external engine).
 * Idempotent: runs on every boot alongside the other ensure*Schema helpers.
 */
export const ensureMapsScraperSchema = async () => {
  await db._pool.query(`CREATE TABLE IF NOT EXISTS maps_scrape_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         TEXT,
    user_name       TEXT,
    keyword         TEXT NOT NULL,
    business_type   TEXT,
    city            TEXT,
    lat             TEXT,
    lon             TEXT,
    params          JSONB NOT NULL DEFAULT '{}'::jsonb,
    status          TEXT NOT NULL DEFAULT 'pending',
    stage           TEXT NOT NULL DEFAULT 'queued',
    progress        JSONB NOT NULL DEFAULT '{}'::jsonb,
    error           TEXT,
    row_count       INTEGER NOT NULL DEFAULT 0,
    saved_folder_id UUID,
    target_folder_id UUID,
    saved_at        TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
  )`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS maps_scrape_job_rows (
    id                 BIGSERIAL PRIMARY KEY,
    job_id             UUID NOT NULL REFERENCES maps_scrape_jobs(id) ON DELETE CASCADE,
    position           INTEGER NOT NULL DEFAULT 0,
    input_id           TEXT,
    title              TEXT,
    phone              TEXT,
    emails             TEXT,
    website            TEXT,
    category           TEXT,
    address            TEXT,
    review_rating      TEXT,
    review_count       TEXT,
    instagram          TEXT,
    facebook           TEXT,
    linkedin           TEXT,
    tiktok             TEXT,
    youtube            TEXT,
    x                  TEXT,
    fb_pixel           TEXT,
    google_ads_tag     TEXT,
    analytics          TEXT,
    bing_ads           TEXT,
    linkedin_insight   TEXT,
    tiktok_pixel       TEXT,
    cms                TEXT,
    mobile_friendly    TEXT,
    intent_score       INTEGER,
    email_host         TEXT,
    latitude           TEXT,
    longitude          TEXT,
    place_id           TEXT,
    data_id            TEXT,
    link               TEXT,
    plus_code          TEXT,
    categories         TEXT,
    complete_address   TEXT,
    open_hours         TEXT,
    status             TEXT,
    website_fetch_status TEXT,
    filtered_out       BOOLEAN NOT NULL DEFAULT FALSE,
    raw                JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await db._pool.query(`CREATE INDEX IF NOT EXISTS maps_scrape_jobs_status_idx ON maps_scrape_jobs (status, created_at)`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS maps_scrape_jobs_created_idx ON maps_scrape_jobs (created_at DESC)`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS maps_scrape_job_rows_job_idx ON maps_scrape_job_rows (job_id, position)`);

  // Keep the extra progress/stage columns safe if the table pre-dates this build.
  const columns = [
    ['stage', "TEXT NOT NULL DEFAULT 'queued'"],
    ['progress', "JSONB NOT NULL DEFAULT '{}'::jsonb"],
    ['row_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['saved_folder_id', 'UUID'],
    ['target_folder_id', 'UUID'],
    ['saved_at', 'TIMESTAMPTZ'],
    ['started_at', 'TIMESTAMPTZ'],
    ['finished_at', 'TIMESTAMPTZ'],
    ['user_name', 'TEXT'],
  ];
  for (const [name, type] of columns) {
    await db._pool.query(`ALTER TABLE maps_scrape_jobs ADD COLUMN IF NOT EXISTS ${name} ${type}`);
  }
  const rowColumns = [
    ['categories', 'TEXT'],
    ['complete_address', 'TEXT'],
    ['open_hours', 'TEXT'],
    ['status', 'TEXT'],
    ['website_fetch_status', 'TEXT'],
    ['filtered_out', 'BOOLEAN NOT NULL DEFAULT FALSE'],
    ['intent_score', 'INTEGER'],
    ['email_host', 'TEXT'],
    ['email_valid', 'BOOLEAN'],
    ['email_status', 'TEXT'],
  ];
  for (const [name, type] of rowColumns) {
    await db._pool.query(`ALTER TABLE maps_scrape_job_rows ADD COLUMN IF NOT EXISTS ${name} ${type}`);
  }
  // Leads captured before email validation existed still carry their emails;
  // label them Unverified (a later validation pass can upgrade them to Valid).
  await db._pool.query(
    `UPDATE maps_scrape_job_rows
        SET email_status = 'unverified'
      WHERE email_status IS NULL AND emails IS NOT NULL AND btrim(emails) <> ''`,
  ).catch(() => {});
};
