import db from '../config/db.js';

// Master Lead Database for the Social team: one canonical row per business /
// contact, with source links back to every scraper/import row and a normalized
// category taxonomy (category-wise views in the Social Panel).
export async function ensureMasterLeadsSchema() {
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS master_categories (
      id BIGSERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      parent_id BIGINT REFERENCES master_categories(id) ON DELETE SET NULL,
      color TEXT,
      sort_order INT NOT NULL DEFAULT 100,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS master_category_aliases (
      id BIGSERIAL PRIMARY KEY,
      raw_label TEXT NOT NULL,
      category_id BIGINT NOT NULL REFERENCES master_categories(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (raw_label)
    );
  `);
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS master_leads (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      entity_type TEXT,
      category_id BIGINT REFERENCES master_categories(id) ON DELETE SET NULL,
      category_label TEXT,
      primary_phone TEXT,
      phones JSONB NOT NULL DEFAULT '[]'::jsonb,
      primary_email TEXT,
      emails JSONB NOT NULL DEFAULT '[]'::jsonb,
      website TEXT,
      website_domain TEXT,
      address TEXT,
      city TEXT,
      state TEXT,
      pincode TEXT,
      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,
      google_place_id TEXT,
      google_data_id TEXT,
      instagram TEXT,
      facebook TEXT,
      linkedin TEXT,
      youtube TEXT,
      twitter_x TEXT,
      tiktok TEXT,
      socials JSONB NOT NULL DEFAULT '{}'::jsonb,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      ai_score INT,
      email_valid BOOLEAN,
      whatsapp_valid BOOLEAN,
      lead_status TEXT,
      verification_status TEXT,
      source_type TEXT,
      source_url TEXT,
      owner_user_id TEXT,
      extracted_by_name TEXT,
      folder_id TEXT,
      outreach_status TEXT,
      last_contacted_at TIMESTAMPTZ,
      first_seen_at TIMESTAMPTZ,
      last_seen_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS master_lead_sources (
      id BIGSERIAL PRIMARY KEY,
      master_lead_id BIGINT NOT NULL REFERENCES master_leads(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL,
      source_ref TEXT NOT NULL,
      source_url TEXT,
      captured_at TIMESTAMPTZ,
      captured_by TEXT,
      raw JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source_type, source_ref)
    );
  `);
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS master_sync_runs (
      id BIGSERIAL PRIMARY KEY,
      source_type TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      scanned INT NOT NULL DEFAULT 0,
      created_count INT NOT NULL DEFAULT 0,
      updated_count INT NOT NULL DEFAULT 0,
      skipped_count INT NOT NULL DEFAULT 0,
      error TEXT
    );
  `);

  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_phone ON master_leads(primary_phone);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_email ON master_leads(primary_email);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_domain ON master_leads(website_domain);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_place ON master_leads(google_place_id);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_category ON master_leads(category_id);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_city ON master_leads(city);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_name ON master_leads(lower(name));`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_last_seen ON master_leads(last_seen_at DESC NULLS LAST, id DESC);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_first_seen ON master_leads(first_seen_at ASC NULLS LAST);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_phones_gin ON master_leads USING gin (phones);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_emails_gin ON master_leads USING gin (emails);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_owner ON master_leads(owner_user_id);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_status ON master_leads(lead_status);`);
  // Trigram indexes make the master database's free-text search (name, email,
  // city, website, address) fast even with '%keyword%' matching.
  try {
    await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_name_trgm ON master_leads USING gin (name gin_trgm_ops);`);
    await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_email_trgm ON master_leads USING gin (primary_email gin_trgm_ops);`);
    await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_city_trgm ON master_leads USING gin (city gin_trgm_ops);`);
    await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_website_trgm ON master_leads USING gin (website gin_trgm_ops);`);
    await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_leads_address_trgm ON master_leads USING gin (address gin_trgm_ops);`);
  } catch (err) {
    console.warn('master_leads trigram indexes skipped:', err?.message || err);
  }
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_sources_lead ON master_lead_sources(master_lead_id);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_sources_lead_type ON master_lead_sources(master_lead_id, source_type);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_sources_type ON master_lead_sources(source_type);`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS idx_master_sources_url ON master_lead_sources(source_url);`);
}

export default ensureMasterLeadsSchema;
