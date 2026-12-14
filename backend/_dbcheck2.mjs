import fs from "node:fs";
import pg from "pg";

const env = fs.readFileSync(new URL(".env", import.meta.url), "utf8");
const m = env.match(/^DATABASE_URL=(.*)$/m);
const url = m[1].trim().replace(/^["']|["']$/g, "");

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s, p) => (await c.query(s, p)).rows;

console.log("fro_targets months:", await q("select month::text, count(*) n, sum(target_amount)::bigint amt from fro_targets group by 1 order by 1"));

for (const t of ["donor_profiles", "receipts", "fro_assignments", "fro_targets", "workers", "stations", "ngos"]) {
  try {
    const cols = await q(
      "select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position",
      [t]
    );
    console.log("---", t, "|", cols.length, "cols");
    console.log(cols.map((r) => r.column_name + ":" + r.data_type).join(", "));
  } catch (e) {
    console.log("---", t, "ERR", e.message);
  }
}

const tables = await q("select table_name from information_schema.tables where table_schema='public' order by 1");
console.log("TABLES:", tables.map((r) => r.table_name).join(", "));

await c.end();
