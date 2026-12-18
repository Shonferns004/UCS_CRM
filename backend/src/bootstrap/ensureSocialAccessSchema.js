import bcrypt from 'bcryptjs';
import db from '../config/db.js';

/**
 * Social/Digital team scoping.
 *
 * Idempotent on every boot:
 *  - workers.is_digital_head (toggleable head flag)
 *  - social_account_assignments (which WhatsApp/email account belongs to whom)
 *  - extractor owner columns + per-owner folder names
 *  - backfill ownership for existing extractor batches/folders
 *  - seed the test head account digital@ufs / 123456
 */
export async function ensureSocialAccessSchema() {
  await db._pool.query(`ALTER TABLE workers ADD COLUMN IF NOT EXISTS is_digital_head BOOLEAN NOT NULL DEFAULT FALSE`);

  await db._pool.query(`CREATE TABLE IF NOT EXISTS social_account_assignments (
    id           BIGSERIAL PRIMARY KEY,
    account_type TEXT NOT NULL,
    account_id   TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    assigned_by  TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (account_type, account_id, user_id)
  )`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS social_account_assignments_user_idx
    ON social_account_assignments (account_type, user_id)`);

  await db._pool.query(`ALTER TABLE extractor_leads ADD COLUMN IF NOT EXISTS owner_user_id TEXT`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS extractor_leads_owner_idx
    ON extractor_leads (workspace_id, owner_user_id)`);

  await db._pool.query(`ALTER TABLE extractor_folders ADD COLUMN IF NOT EXISTS owner_user_id TEXT`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS extractor_folders_owner_idx
    ON extractor_folders (workspace_id, owner_user_id)`);

  // Per-folder access for other Digital team members (granted by owner/head).
  await db._pool.query(`CREATE TABLE IF NOT EXISTS extractor_folder_members (
    folder_id  UUID NOT NULL REFERENCES extractor_folders(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL,
    granted_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (folder_id, user_id)
  )`);
  await db._pool.query(`CREATE INDEX IF NOT EXISTS extractor_folder_members_user_idx
    ON extractor_folder_members (user_id)`);

  // Folder names only need to be unique per owner now that members each have
  // their own folder list. The old workspace-wide index blocked a second member
  // from creating a folder with the same name.
  await db._pool.query(`DROP INDEX IF EXISTS extractor_folders_unique_name_idx`);
  await db._pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS extractor_folders_owner_unique_idx
    ON extractor_folders (workspace_id, COALESCE(owner_user_id, ''), lower(name))`);

  // Backfill lead ownership from the capture batch that first saw the row.
  try {
    await db._pool.query(`
      WITH first_batch AS (
        SELECT DISTINCT ON (bi.row_hash) bi.row_hash, b.user_id
          FROM extractor_capture_batch_items bi
          JOIN extractor_capture_batches b
            ON b.batch_id = bi.batch_id AND b.workspace_id = bi.workspace_id
         WHERE b.user_id IS NOT NULL AND btrim(b.user_id) <> ''
         ORDER BY bi.row_hash, b.captured_at ASC NULLS LAST, b.created_at ASC
      ),
      resolved AS (
        SELECT fb.row_hash,
               COALESCE(
                 (SELECT w.id::text FROM workers w WHERE w.id::text = fb.user_id LIMIT 1),
                 (SELECT u.id::text FROM users u WHERE u.id::text = fb.user_id LIMIT 1),
                 (SELECT w.id::text FROM workers w
                   WHERE lower(COALESCE(w.email, '')) = lower(fb.user_id)
                      OR lower(w.name) = lower(fb.user_id)
                   LIMIT 1)
               ) AS owner_id
          FROM first_batch fb
      )
      UPDATE extractor_leads l
         SET owner_user_id = r.owner_id
        FROM resolved r
       WHERE l.row_hash = r.row_hash
         AND l.owner_user_id IS NULL
         AND r.owner_id IS NOT NULL
    `);
  } catch (error) {
    console.warn('social access: lead ownership backfill skipped:', error?.message || error);
  }

  // Backfill folder ownership from created_by (legacy folders stored email/name).
  try {
    await db._pool.query(`
      UPDATE extractor_folders f
         SET owner_user_id = COALESCE(
           (SELECT w.id::text FROM workers w
             WHERE lower(COALESCE(w.email, '')) = lower(f.created_by)
                OR lower(w.name) = lower(f.created_by)
             LIMIT 1),
           (SELECT u.id::text FROM users u
             WHERE lower(COALESCE(u.email, '')) = lower(f.created_by)
                OR lower(COALESCE(u.name, '')) = lower(f.created_by)
             LIMIT 1)
         )
       WHERE f.owner_user_id IS NULL AND f.created_by IS NOT NULL AND btrim(f.created_by) <> ''
    `);
  } catch (error) {
    console.warn('social access: folder ownership backfill skipped:', error?.message || error);
  }

  // Test head account: digital@ufs / 123456 (flag on, marked as a test worker).
  try {
    const existing = await db._pool.query(
      `SELECT id FROM workers WHERE lower(login_id) = 'digital@ufs' LIMIT 1`,
    );
    if (existing.rows[0]) {
      await db._pool.query(
        `UPDATE workers
            SET is_digital_head = TRUE,
                is_test = TRUE,
                is_active = TRUE,
                employment_status = 'active',
                department = COALESCE(NULLIF(department, ''), 'Digital'),
                updated_at = NOW()
          WHERE id = $1`,
        [existing.rows[0].id],
      );
    } else {
      const hash = await bcrypt.hash('123456', 10);
      await db._pool.query(
        `INSERT INTO workers
           (name, login_id, email, password, department, is_active, employment_status, is_test, is_digital_head)
         VALUES ($1, $2, $3, $4, $5, TRUE, 'active', TRUE, TRUE)`,
        ['Digital Head (Test)', 'digital@ufs', null, hash, 'Digital'],
      );
      console.log('social access: seeded test Digital Head account digital@ufs');
    }
  } catch (error) {
    console.warn('social access: test head seed skipped:', error?.message || error);
  }
}

export default ensureSocialAccessSchema;
