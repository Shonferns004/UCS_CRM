-- Monthly allocation is routed to a STATION, not a named FRO. The station's
-- current FRO (fro_station_assignments) works the queue, so a staff change on
-- that station automatically hands the same monthly book to the new FRO.

ALTER TABLE public.monthly_allocations
  ALTER COLUMN owner_worker_id DROP NOT NULL;

ALTER TABLE public.monthly_allocations
  ADD COLUMN IF NOT EXISTS owner_station text,
  ADD COLUMN IF NOT EXISTS owner_ngo_id uuid;

ALTER TABLE public.monthly_allocation_events
  ADD COLUMN IF NOT EXISTS from_station text,
  ADD COLUMN IF NOT EXISTS to_station text;

UPDATE public.monthly_allocations
   SET owner_station = station
 WHERE owner_station IS NULL;

UPDATE public.monthly_allocations
   SET owner_ngo_id = ngo_id
 WHERE owner_ngo_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_monthly_alloc_owner_station
  ON public.monthly_allocations (owner_station, status);

CREATE INDEX IF NOT EXISTS idx_monthly_alloc_owner_ngo_station
  ON public.monthly_allocations (owner_ngo_id, owner_station, status);
