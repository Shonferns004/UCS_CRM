-- Stack memberships are scoped to an NGO as well as a station.
--
-- Station names are reused across NGOs (Monthly is BSCT/AFLF/MANN). The old
-- unique index (donor_id, station) therefore made a donor stacked in BSCT
-- Monthly appear "already stacked" when the admin tried to add the same donor
-- to AFLF Monthly. Membership belongs to the stack's NGO, so the uniqueness
-- key must include ngo_id.

ALTER TABLE public.donor_stack_members
  ADD COLUMN IF NOT EXISTS ngo_id uuid;

UPDATE public.donor_stack_members m
   SET ngo_id = s.ngo_id
  FROM public.donor_stacks s
 WHERE m.stack_id = s.id
   AND m.ngo_id IS DISTINCT FROM s.ngo_id;

ALTER TABLE public.donor_stack_members
  ALTER COLUMN ngo_id SET NOT NULL;

DROP INDEX IF EXISTS public.idx_stack_member_unique_donor_station;

CREATE UNIQUE INDEX IF NOT EXISTS idx_stack_member_unique_donor_station_ngo
  ON public.donor_stack_members (donor_id, station, ngo_id)
  WHERE station IS NOT NULL AND ngo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stack_members_ngo_station
  ON public.donor_stack_members (ngo_id, station);

CREATE OR REPLACE FUNCTION public.set_stack_member_station()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  SELECT station, ngo_id INTO NEW.station, NEW.ngo_id
    FROM donor_stacks
   WHERE id = NEW.stack_id;
  RETURN NEW;
END;
$function$;
