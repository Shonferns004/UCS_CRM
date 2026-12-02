import db from '../config/db.js';

export async function ensureBeneficiarySchema() {
  const tables = [
    'beneficiary_categories', 'beneficiaries', 'beneficiary_category_assignments',
    'beneficiary_disabilities', 'beneficiary_family_members', 'beneficiary_education',
    'beneficiary_employment', 'beneficiary_assistance_requirements', 'beneficiary_documents',
    'beneficiary_source_records', 'import_batches', 'import_rows',
    'beneficiary_cards', 'biometric_credentials', 'bnf_programs',
    'program_volunteer_requirements', 'program_beneficiary_requirements',
    'program_beneficiaries', 'program_service_requirements', 'program_requirements',
    'program_volunteers', 'bnf_volunteers', 'benefits', 'benefit_eligibility_rules',
    'benefit_distributions', 'benefit_distribution_items', 'beneficiary_audit_logs',
    'beneficiary_sequences',
  ];

  for (const t of tables) {
    await db._pool.query(`CREATE TABLE IF NOT EXISTS ${t} (id SERIAL PRIMARY KEY)`).catch(() => {});
  }

await db._pool.query(
    'ALTER TABLE biometric_credentials ADD COLUMN IF NOT EXISTS template_data TEXT'
  ).catch(() => {});

  await db._pool.query(
    "ALTER TABLE biometric_credentials ADD COLUMN IF NOT EXISTS template_format TEXT NOT NULL DEFAULT 'legacy'"
  ).catch(() => {});

  await db._pool.query(
    'ALTER TABLE biometric_credentials ADD COLUMN IF NOT EXISTS template_metadata JSONB'
  ).catch(() => {});

  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_given BOOLEAN NOT NULL DEFAULT FALSE"
  ).catch(() => {});

  // Beneficiaries mobile-app operators previously lived as workers flagged
  // bnf_operator. They now have their own bnf_operators table (created in
  // ensureOperatorSchema) — nothing is added to workers here.

  await db._pool.query(
    "ALTER TABLE workers ADD COLUMN IF NOT EXISTS phone TEXT"
  ).catch(() => {});

  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_given_at TIMESTAMPTZ"
  ).catch(() => {});

  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_given_by TEXT"
  ).catch(() => {});

  // How the beneficiary was identified when the kit was handed out:
  // 'fingerprint' (normal) or 'photo_fallback' (scanner could not read the
  // finger). The proof URL points at the distribution_proof photo in the
  // beneficiary-documents bucket.
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_given_method TEXT"
  ).catch(() => {});
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_given_proof_url TEXT"
  ).catch(() => {});

  // Which event the beneficiary last collected their kit at — mirrors
  // migration 176. Kept on the row so the admin list can show, filter and
  // search it (All Beneficiaries → Event column + event search).
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_event_id INT"
  ).catch(() => {});
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_event_name TEXT"
  ).catch(() => {});
  await db._pool.query(
    `DO $$ BEGIN
       IF NOT EXISTS (
         SELECT 1 FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         WHERE t.relname = 'beneficiaries'
           AND c.conname = 'beneficiaries_kit_event_id_fkey'
       ) THEN
         ALTER TABLE beneficiaries ADD CONSTRAINT beneficiaries_kit_event_id_fkey
           FOREIGN KEY (kit_event_id) REFERENCES operator_events(id) ON DELETE SET NULL;
       END IF;
     END $$`
  ).catch(() => {});
  // One-time backfill from the newest KIT_GIVEN audit entry per beneficiary.
  await db._pool.query(
    `UPDATE beneficiaries b
        SET kit_event_id = x.event_id,
            kit_event_name = x.event_name
       FROM (
         SELECT DISTINCT ON (beneficiary_id)
                beneficiary_id,
                CASE WHEN details->>'event_id' ~ '^[0-9]+$'
                     THEN (details->>'event_id')::INT END AS event_id,
                details->>'event_name' AS event_name
           FROM (
             -- Older audit rows left beneficiary_id NULL and only filled entity_id.
             SELECT COALESCE(beneficiary_id, entity_id) AS beneficiary_id,
                    details, performed_at
               FROM beneficiary_audit_logs
              WHERE action = 'KIT_GIVEN'
                AND entity_type = 'beneficiary'
           ) l
          WHERE beneficiary_id IS NOT NULL
          ORDER BY beneficiary_id, performed_at DESC
       ) x
      WHERE b.id = x.beneficiary_id
        AND b.kit_event_id IS NULL
        AND b.kit_event_name IS NULL
        AND (x.event_id IS NOT NULL OR x.event_name IS NOT NULL)`
  ).catch(() => {});
  await db._pool.query(
    'CREATE INDEX IF NOT EXISTS idx_beneficiaries_kit_event ON beneficiaries (kit_event_id)'
  ).catch(() => {});

  // Which kit was handed out (the operator's kit for the day). Stored on the
  // row at handout time so the admin "Kit Given" list + PDF can report it.
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_id INT"
  ).catch(() => {});
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS kit_name TEXT"
  ).catch(() => {});
  // One-time best-effort backfill for rows given before the column existed:
  // match the beneficiary's operator (by name) to their day's assignment and
  // take that assignment's kit. Guarded so a missing bnf table never breaks boot.
  await db._pool.query(
    `UPDATE beneficiaries b
        SET kit_id = x.kit_id,
            kit_name = x.kit_name
       FROM (
         SELECT DISTINCT ON (b2.id)
                b2.id AS beneficiary_id,
                k.id AS kit_id,
                k.name AS kit_name
           FROM beneficiaries b2
           JOIN bnf_operators op ON op.name = b2.kit_given_by
           JOIN operator_assignments oa
                  ON oa.operator_id = op.id
                 AND (b2.kit_event_id IS NULL OR oa.event_id = b2.kit_event_id)
           JOIN bnf_kits k ON k.id = oa.kit_id
          WHERE b2.kit_given = TRUE
            AND b2.kit_name IS NULL
            AND oa.kit_id IS NOT NULL
          ORDER BY b2.id, oa.assignment_date DESC
       ) x
      WHERE b.id = x.beneficiary_id`
  ).catch(() => {});

  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS aadhaar_number TEXT"
  ).catch(() => {});

  // Idempotency key for the mobile app's offline registration queue. The app
  // generates it on the phone and sends it with the create call, so a retry
  // after a timeout returns the row that already exists instead of creating a
  // duplicate beneficiary.
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS client_sync_id TEXT"
  ).catch(() => {});
  await db._pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_beneficiaries_client_sync_id
       ON beneficiaries(client_sync_id)
       WHERE client_sync_id IS NOT NULL`
  ).catch(() => {});

  // Free-text "what does this beneficiary need" (typed by the operator on the
  // Add Beneficiary screen).
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS needed TEXT"
  ).catch(() => {});

  // 6-digit OTP created when the operator accepts the "Already collected"
  // re-issue prompt — displayed in the accounts panel Beneficiaries section.
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS collection_otp TEXT"
  ).catch(() => {});
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS collection_otp_at TIMESTAMPTZ"
  ).catch(() => {});
  // Set when the OTP is verified; cleared when a fresh OTP is generated.
  await db._pool.query(
    "ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS collection_otp_verified_at TIMESTAMPTZ"
  ).catch(() => {});

  // ensureBeneficiarySchema creates any missing table as a bare "id SERIAL", so
  // on an installation where migration 120 never ran the beneficiary columns
  // only exist if they are added here. Everything the member import and the
  // beneficiary profile read or write is listed, and each ALTER is idempotent.
  const beneficiaryColumns = [
    ['beneficiary_code', 'TEXT'],
    ['full_name', 'TEXT'],
    ['first_name', 'TEXT'],
    ['middle_name', 'TEXT'],
    ['last_name', 'TEXT'],
    ['date_of_birth', 'DATE'],
    ['gender', 'TEXT'],
    ['mobile', 'TEXT'],
    ['alternate_mobile', 'TEXT'],
    ['email', 'TEXT'],
    ['address_line_1', 'TEXT'],
    ['address_line_2', 'TEXT'],
    ['area', 'TEXT'],
    ['city', 'TEXT'],
    ['district', 'TEXT'],
    ['state', 'TEXT'],
    ['pincode', 'TEXT'],
    ['photo', 'TEXT'],
    ['occupation', 'TEXT'],
    ['mother_name', 'TEXT'],
    ['father_name', 'TEXT'],
    ['guardian_name', 'TEXT'],
    ['guardian_occupation', 'TEXT'],
    ['total_family_members', 'INT'],
    ['monthly_family_income', 'NUMERIC'],
    ['income_category', 'TEXT'],
    ['beneficiary_type', 'TEXT'],
    ['bpl_available', 'BOOLEAN DEFAULT false'],
    ['ration_card_available', 'BOOLEAN DEFAULT false'],
    ['fingerprint_status', 'TEXT'],
    ['status', 'TEXT'],
    ['created_by', 'TEXT'],
    ['updated_by', 'TEXT'],
    ['created_at', 'TIMESTAMPTZ'],
    ['updated_at', 'TIMESTAMPTZ'],
  ];
  for (const [column, type] of beneficiaryColumns) {
    await db._pool.query(
      `ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS ${column} ${type}`
    ).catch(() => {});
  }
  await db._pool.query('ALTER TABLE beneficiaries ALTER COLUMN created_at SET DEFAULT NOW()').catch(() => {});
  await db._pool.query('ALTER TABLE beneficiaries ALTER COLUMN updated_at SET DEFAULT NOW()').catch(() => {});
  // ngo_id is added separately below: its type must match the live ngos.id.
  await db._pool.query("UPDATE beneficiaries SET fingerprint_status = 'NOT_REGISTERED' WHERE fingerprint_status IS NULL OR fingerprint_status = ''").catch(() => {});
  await db._pool.query("UPDATE beneficiaries SET status = 'ACTIVE' WHERE status IS NULL OR status = ''").catch(() => {});
  // Lookups by number drive the import's merge-by-phone behaviour.
  await db._pool.query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_mobile ON beneficiaries(mobile)').catch(() => {});
  await db._pool.query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_alt_mobile ON beneficiaries(alternate_mobile)').catch(() => {});

  // ngo_id must exactly match ngos.id's type (int4/int8/uuid) for the FK, so
  // adopt the live column type instead of hardcoding one. The column is added
  // without a constraint on purpose: if ngos does not exist yet (it is created
  // by ensureEventHeadSchema) the FK would fail and the column would be lost.
  const { rows: ngoIdTypeRows } = await db._pool.query(
    `SELECT format_type(a.atttypid, a.atttypmod) AS t
     FROM pg_attribute a
     WHERE a.attrelid = 'ngos'::regclass AND a.attname = 'id'`
  ).catch(() => ({ rows: [] }));
  const ngoIdType = (ngoIdTypeRows[0] && ngoIdTypeRows[0].t) || 'bigint';
  await db._pool.query(
    `ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS ngo_id ${ngoIdType}`
  ).catch(() => {});
  await db._pool.query(
    `ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS registration_date DATE`
  ).catch(() => {});

  // Upgrade guard for installations that still use the old kit_collected*
  // naming: copy the values over and drop the legacy columns.
  await db._pool.query(
    `DO $$ BEGIN
       IF EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'beneficiaries' AND column_name = 'kit_collected_at') THEN
         UPDATE beneficiaries
         SET kit_given = COALESCE(kit_given, kit_collected),
             kit_given_at = COALESCE(kit_given_at, kit_collected_at),
             kit_given_by = COALESCE(kit_given_by, kit_collected_by)
         WHERE kit_given_at IS NULL AND kit_collected_at IS NOT NULL;
         ALTER TABLE beneficiaries DROP COLUMN IF EXISTS kit_collected;
         ALTER TABLE beneficiaries DROP COLUMN IF EXISTS kit_collected_at;
         ALTER TABLE beneficiaries DROP COLUMN IF EXISTS kit_collected_by;
       END IF;
     END $$`
  ).catch(() => {});

  // Beneficiary Categories seed
  const categories = [
    ['Visually Impaired', 'Beneficiaries with visual impairment'],
    ['Children', 'Child beneficiaries under 18'],
    ['Senior Citizens', 'Elderly beneficiaries above 60'],
    ['Women', 'Women beneficiaries'],
    ['Underprivileged Families', 'Families from economically weaker sections'],
    ['Persons with Disabilities', 'Beneficiaries with various disabilities'],
    ['Other', 'Other beneficiaries'],
  ];
  for (const [name, description] of categories) {
    await db._pool.query(
      `INSERT INTO beneficiary_categories (name, description) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM beneficiary_categories WHERE name = $1)`,
      [name, description]
    ).catch(() => {});
  }

  // Benefits seed
  const benefitsList = [
    ['Nutrition Kit', 'Monthly nutrition support kit', 'Food'],
    ['Education Kit', 'School supplies and educational materials', 'Education'],
    ['White Cane', 'White cane for visually impaired', 'Assistive Device'],
    ['Talking Watch', 'Audio-enabled watch for visually impaired', 'Assistive Device'],
    ['Braille Notebook', 'Braille notepad for writing', 'Assistive Device'],
    ['Braille Slate & Stylus', 'Braille writing tools', 'Assistive Device'],
    ['Computer / Laptop', 'Computer or laptop for education/employment', 'Technology'],
    ['Clothing', 'Clothing assistance', 'Essential'],
    ['Accommodation', 'Housing/shelter support', 'Essential'],
    ['Financial Assistance', 'Direct financial support', 'Financial'],
    ['Scholarship', 'Educational scholarship', 'Education'],
    ['Medical Assistance', 'Medical treatment and medicine support', 'Health'],
    ['Travel Assistance', 'Travel fare support', 'Transport'],
    ['Festival Kit', 'Festival celebration kit', 'Essential'],
  ];
  for (const [name, description, category] of benefitsList) {
    await db._pool.query(
      `INSERT INTO benefits (name, description, category) SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM benefits WHERE name = $1)`,
      [name, description, category]
    ).catch(() => {});
  }

  // Sequence table
  await db._pool.query(
    `CREATE TABLE IF NOT EXISTS beneficiary_sequences (id SERIAL PRIMARY KEY, current_value INT DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW())`
  ).catch(() => {});
  await db._pool.query(
    `INSERT INTO beneficiary_sequences (current_value) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM beneficiary_sequences)`
  ).catch(() => {});
}
