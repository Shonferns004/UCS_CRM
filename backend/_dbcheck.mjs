import "dotenv/config";
import pg from "pg";

const url = process.env.DATABASE_URL;
console.log("has DATABASE_URL:", Boolean(url), url ? url.replace(/:\/\/[^@]*@/, "://***@") : "");
if (!url) process.exit(1);
const c = new pg.Client({ connectionString: url, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 8000 });
try {
  await c.connect();
  const r = await c.query("select current_database() db, now() ts");
  console.log(r.rows[0]);
  const t = await c.query("select table_name from information_schema.tables where table_schema='public' and table_name in ('receipts','donor_profiles','fro_assignments','fro_targets','workers') order by 1");
  console.log(t.rows.map(x => x.table_name));
} catch (e) {
  console.log("ERR", e.message);
} finally {
  await c.end().catch(() => {});
}
