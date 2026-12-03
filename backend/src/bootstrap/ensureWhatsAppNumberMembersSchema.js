import db from '../config/db.js';

// Direct access for one WhatsApp number, outside the team roster:
//   - FRO: one or several FROs for a specific NGO
//   - other departments: one, several, or all members of a department
//
// Team access stays in whatsapp_number_teams; this table is the additive
// per-worker grant. All statements are idempotent: this runs on every boot.
export async function ensureWhatsAppNumberMembersSchema() {
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_number_members (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      worker_id uuid NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
      ngo_id uuid NULL REFERENCES ngos(id) ON DELETE CASCADE,
      department text NULL,
      mode text NOT NULL DEFAULT 'single',
      created_by uuid NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_number_members_worker
      ON whatsapp_number_members (worker_id)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_number_members_number
      ON whatsapp_number_members (number_id)
  `);
  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_number_members_scope
      ON whatsapp_number_members (
        number_id,
        worker_id,
        COALESCE(ngo_id, '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE(department, '')
      )
  `);
}
