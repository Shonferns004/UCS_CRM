import db from '../config/db.js';

/**
 * Schema for Social > AI Scrapper jobs. Idempotent and safe on every boot.
 */
export async function ensureAiScraperSchema() {
  await db._pool.query(`CREATE TABLE IF NOT EXISTS ai_scrape_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         TEXT,
    user_name       TEXT,
    business_type   TEXT NOT NULL,
    keyword         TEXT NOT NULL,
    state           TEXT,
    district        TEXT,
    city            TEXT NOT NULL,
    target_count    INTEGER NOT NULL DEFAULT 10,
    folder_id       UUID,
    saved_folder_id UUID,
    status          TEXT NOT NULL DEFAULT 'pending',
    stage           TEXT NOT NULL DEFAULT 'queued',
    progress        JSONB NOT NULL DEFAULT '{}'::jsonb,
    results         JSONB NOT NULL DEFAULT '[]'::jsonb,
    saved_count     INTEGER NOT NULL DEFAULT 0,
    found_count     INTEGER NOT NULL DEFAULT 0,
    error           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
  )`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS ai_scrape_jobs_created_idx ON ai_scrape_jobs (created_at DESC)`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS ai_scrape_jobs_user_idx ON ai_scrape_jobs (user_id, created_at DESC)`);
  // Per-user Gemini API keys for AI Scrapper. Users can save multiple named
  // keys and pick one per scrape; keys are only ever returned masked.
  await db._pool.query(`CREATE TABLE IF NOT EXISTS ai_scrape_gemini_keys (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        TEXT NOT NULL,
    name           TEXT NOT NULL,
    gemini_api_key TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS ai_scrape_gemini_keys_user_idx ON ai_scrape_gemini_keys (user_id, created_at ASC)`);
  await db._pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ai_scrape_gemini_keys_user_name_idx ON ai_scrape_gemini_keys (user_id, lower(name))`);
  await db._pool.query(`ALTER TABLE ai_scrape_jobs ADD COLUMN IF NOT EXISTS gemini_key_id UUID`);
  await db._pool.query(`ALTER TABLE ai_scrape_jobs ADD COLUMN IF NOT EXISTS use_system_gemini BOOLEAN NOT NULL DEFAULT FALSE`);
  // Carry forward a key saved by the earlier single-key version, if any.
  await db._pool.query(`DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='ai_scrape_user_keys') THEN
        INSERT INTO ai_scrape_gemini_keys (user_id, name, gemini_api_key)
        SELECT k.user_id, 'My Gemini key', k.gemini_api_key
          FROM ai_scrape_user_keys k
         WHERE k.gemini_api_key IS NOT NULL AND btrim(k.gemini_api_key) <> ''
           AND NOT EXISTS (SELECT 1 FROM ai_scrape_gemini_keys g WHERE g.user_id = k.user_id);
      END IF;
    END $$`);
}
