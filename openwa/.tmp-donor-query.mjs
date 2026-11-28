import 'dotenv/config';
import pg from 'pg';

const client = new pg.Client({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT || 5432),
  user: process.env.DATABASE_USERNAME,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
await client.connect();
const donor = await client.query(`
  SELECT dp.mobile_number, fa.ngo_id, fa.station
    FROM public.fro_assignments fa
    JOIN public.donor_profiles dp ON dp.id = fa.donor_id
   WHERE (fa.status IS NULL OR fa.status <> 'reassigned')
     AND COALESCE(NULLIF(fa.station, ''), NULLIF(dp.station, '')) IS NOT NULL
     AND dp.mobile_number IS NOT NULL
   ORDER BY COALESCE(fa.updated_at, fa.assigned_at) DESC NULLS LAST
   LIMIT 1
`);
const row = donor.rows[0];
if (!row) {
  console.log('no active donor assignment found');
  await client.end();
  process.exit(0);
}
const digits = String(row.mobile_number).replace(/\D/g, '');
const variants = [digits];
if (digits.length === 10) variants.push(`91${digits}`);
if (digits.length === 12 && digits.startsWith('91')) variants.push(digits.slice(2));
const matched = await client.query(
  `SELECT fa.ngo_id,
          COALESCE(NULLIF(fa.station, ''), NULLIF(dp.station, '')) AS station
     FROM public.fro_assignments fa
     JOIN public.donor_profiles dp ON dp.id = fa.donor_id
    WHERE (fa.status IS NULL OR fa.status <> 'reassigned')
      AND COALESCE(NULLIF(fa.station, ''), NULLIF(dp.station, '')) IS NOT NULL
      AND (
            regexp_replace(dp.mobile_number, '\\D', '', 'g') = ANY($1::text[])
         OR regexp_replace(COALESCE(dp.mobile_2, ''), '\\D', '', 'g') = ANY($1::text[])
      )
    ORDER BY COALESCE(fa.updated_at, fa.assigned_at) DESC NULLS LAST
    LIMIT 5`,
  [variants],
);
console.log(`donor=${digits} matched=${matched.rows.length}`);
console.log(JSON.stringify(matched.rows));
await client.end();
