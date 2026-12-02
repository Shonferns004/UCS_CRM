import db from '../config/db.js';

// Boot-time schema for the Monthly Allocation feature. Mirrors
// backend/src/migrations/201_monthly_allocation.sql so a fresh deploy works
// without running the migration manually.
export async function ensureMonthlyAllocationSchema() {
  try {
    await db._pool.query(`
      CREATE TABLE IF NOT EXISTS public.monthly_runs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        month text NOT NULL,
        ngo_id uuid NOT NULL REFERENCES public.ngos(id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'GENERATED',
        rule jsonb,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (month, ngo_id)
      );

      CREATE TABLE IF NOT EXISTS public.monthly_snapshot (
        id bigserial PRIMARY KEY,
        run_id uuid NOT NULL REFERENCES public.monthly_runs(id) ON DELETE CASCADE,
        donor_id integer NOT NULL,
        assignment_id integer,
        ngo_id uuid NOT NULL,
        station text,
        original_owner_worker_id uuid,
        receipt_count integer NOT NULL DEFAULT 0,
        total_amount numeric(14,2) NOT NULL DEFAULT 0,
        avg_amount numeric(14,2) NOT NULL DEFAULT 0,
        gap_months numeric(6,2),
        frequency_label text,
        category text NOT NULL DEFAULT 'below',
        active boolean NOT NULL DEFAULT true,
        dnd boolean NOT NULL DEFAULT false,
        station_overlap boolean NOT NULL DEFAULT false,
        last_receipt_date date,
        UNIQUE (run_id, donor_id)
      );

      CREATE TABLE IF NOT EXISTS public.monthly_allocations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        run_id uuid NOT NULL REFERENCES public.monthly_runs(id) ON DELETE CASCADE,
        donor_id integer NOT NULL,
        assignment_id integer,
        ngo_id uuid NOT NULL,
        station text,
        category text,
        owner_worker_id uuid REFERENCES public.workers(id),
        owner_station text,
        owner_ngo_id uuid,
        original_owner_worker_id uuid,
        assigned_by uuid,
        assigned_at timestamptz NOT NULL DEFAULT now(),
        status text NOT NULL DEFAULT 'ACTIVE',
        revoked_at timestamptz,
        revoked_by uuid,
        revoke_reason text,
        UNIQUE (run_id, donor_id)
      );

      CREATE TABLE IF NOT EXISTS public.monthly_allocation_events (
        id bigserial PRIMARY KEY,
        allocation_id uuid,
        run_id uuid,
        event text NOT NULL,
        donor_id integer,
        ngo_id uuid,
        from_owner uuid,
        to_owner uuid,
        actor uuid,
        note text,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS idx_monthly_snapshot_run ON public.monthly_snapshot(run_id);
      CREATE INDEX IF NOT EXISTS idx_monthly_snapshot_lookup ON public.monthly_snapshot(ngo_id, donor_id);
      CREATE INDEX IF NOT EXISTS idx_monthly_alloc_run ON public.monthly_allocations(run_id, status);
      CREATE INDEX IF NOT EXISTS idx_monthly_alloc_owner ON public.monthly_allocations(owner_worker_id, status);
      CREATE INDEX IF NOT EXISTS idx_monthly_alloc_donor ON public.monthly_allocations(ngo_id, donor_id, status);
      CREATE INDEX IF NOT EXISTS idx_monthly_runs_month ON public.monthly_runs(month, ngo_id);

      -- Station-routing upgrade (idempotent for existing installs).
      ALTER TABLE public.monthly_allocations ALTER COLUMN owner_worker_id DROP NOT NULL;
      ALTER TABLE public.monthly_allocations ADD COLUMN IF NOT EXISTS owner_station text;
      ALTER TABLE public.monthly_allocations ADD COLUMN IF NOT EXISTS owner_ngo_id uuid;
      ALTER TABLE public.monthly_allocation_events ADD COLUMN IF NOT EXISTS from_station text;
      ALTER TABLE public.monthly_allocation_events ADD COLUMN IF NOT EXISTS to_station text;
      UPDATE public.monthly_allocations SET owner_station = station WHERE owner_station IS NULL;
      UPDATE public.monthly_allocations SET owner_ngo_id = ngo_id WHERE owner_ngo_id IS NULL;
      CREATE INDEX IF NOT EXISTS idx_monthly_alloc_owner_station ON public.monthly_allocations (owner_station, status);
      CREATE INDEX IF NOT EXISTS idx_monthly_alloc_owner_ngo_station ON public.monthly_allocations (owner_ngo_id, owner_station, status);
    `);
    console.log('[monthly-allocation] schema ready');
  } catch (e) {
    console.error('[monthly-allocation] schema ensure failed:', e?.message || String(e));
  }
}
