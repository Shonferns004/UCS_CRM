import db from '../config/db.js';

// Stack membership is unique per (donor, station, NGO), not per station alone.
// Station names repeat across NGOs, so the old (donor, station) index blocked
// an AFLF Monthly donor from joining an AFLF stack merely because the same donor
// was already in a BSCT Monthly stack.
//
// Migrations are not auto-run in this deployment. Apply the same idempotent
// DDL on boot, in one transaction, so a partially migrated database cannot keep
// the old index after the column was added.

const STATEMENTS = [
  `ALTER TABLE public.donor_stack_members ADD COLUMN IF NOT EXISTS ngo_id uuid`,
  `UPDATE public.donor_stack_members m
      SET ngo_id = s.ngo_id
     FROM public.donor_stacks s
    WHERE m.stack_id = s.id
      AND m.ngo_id IS DISTINCT FROM s.ngo_id`,
  `ALTER TABLE public.donor_stack_members ALTER COLUMN ngo_id SET NOT NULL`,
  `DROP INDEX IF EXISTS public.idx_stack_member_unique_donor_station`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_stack_member_unique_donor_station_ngo
     ON public.donor_stack_members (donor_id, station, ngo_id)
     WHERE station IS NOT NULL AND ngo_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_stack_members_ngo_station
     ON public.donor_stack_members (ngo_id, station)`,
  `CREATE OR REPLACE FUNCTION public.set_stack_member_station()
   RETURNS trigger
   LANGUAGE plpgsql
   AS $function$
   BEGIN
     SELECT station, ngo_id INTO NEW.station, NEW.ngo_id
       FROM donor_stacks
      WHERE id = NEW.stack_id;
     RETURN NEW;
   END;
   $function$`,
];

export async function ensureDonorStackMemberNgoSchema() {
  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    for (const sql of STATEMENTS) await client.query(sql);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    // A fresh database may not have the stack tables yet. Never block boot for
    // an optional feature; the next boot retries the idempotent migration.
    console.warn('[donor stack member ngo schema] skipped:', e?.message || String(e));
  } finally {
    client.release();
  }
}
