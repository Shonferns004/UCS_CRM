// FRO monthly target workbook generator.
//
// Rebuilds the 4-sheet workbook ("FRO Target Summary", "Station-wise Detail",
// "Monthly Donors", "Method & Definitions") from live CRM data using the same
// rules as the original planning sheet:
//   • donor base = live fro_assignments joined to station FRO ownership
//     (fro_station_assignments); donor stack ownership (donor_stacks /
//     donor_stack_members) takes precedence and its members are removed from
//     the station slice.
//   • receipts are scoped to the slice's NGO (receipts.project_id = ngo code),
//     positive + non-void.
//   • monthly donor = >=2 receipts and average gap rounds to 1 month
//     (gap <= 1.5 months, same as the app's frequency rule), sub-monthly included.
//   • active = last receipt within the last 12 completed calendar months.
//   • last 3M collection = last 3 completed calendar months.
//
// Usage (from backend/):
//   node scripts/froTargetsWorkbook.mjs [YYYY-MM] [output-path]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.resolve(__dirname, "..", ".env");
  if (fs.existsSync(envPath)) {
    const env = fs.readFileSync(envPath, "utf8");
    const m = env.match(/^DATABASE_URL=(.*)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("DATABASE_URL not found");
}

function currentIstMonth() {
  const now = new Date(Date.now() + 5.5 * 3600 * 1000);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

const PLAN = /^\d{4}-\d{2}$/.test(process.argv[2] || "") ? process.argv[2] : currentIstMonth();
const OUT = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.join(rootDir, `fro targets updated.xlsx`);

const [py, pm] = PLAN.split("-").map(Number);
if (pm < 1 || pm > 12) throw new Error(`Invalid plan month ${PLAN}`);
const iso = (d) => d.toISOString().slice(0, 10);
const monthStart = new Date(Date.UTC(py, pm - 1, 1)); // exclusive end of completed windows
const m3Start = new Date(Date.UTC(py, pm - 4, 1)); // last 3 completed months
const m12Start = new Date(Date.UTC(py, pm - 13, 1)); // last 12 completed months (active cutoff)
const planDate = iso(monthStart);

const monthName = (y, m) =>
  new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
const planLabel = `${monthName(py, pm)} ${py}`;
const spanLabel = (start, endExcl) => {
  const end = new Date(endExcl.getTime() - 1);
  const sy = start.getUTCFullYear();
  const ey = end.getUTCFullYear();
  const sm = monthName(sy, start.getUTCMonth() + 1);
  const em = monthName(ey, end.getUTCMonth() + 1);
  return sy === ey ? `${sm}–${em} ${ey}` : `${sm} ${sy}–${em} ${ey}`;
};
const label3M = spanLabel(m3Start, monthStart);
const label12M = spanLabel(m12Start, monthStart);

const client = new pg.Client({ connectionString: loadDatabaseUrl() });
await client.connect();
const q = async (sql, params) => (await client.query(sql, params)).rows;

const live = await q(`
  SELECT a.donor_id, a.ngo_id, n.code AS ngo, COALESCE(a.station, '') AS station
  FROM fro_assignments a
  JOIN ngos n ON n.id = a.ngo_id
  WHERE a.status IS NULL OR a.status <> 'reassigned'
  GROUP BY 1, 2, 3, 4
`);
const stacks = await q(`
  SELECT m.donor_id, COALESCE(m.ngo_id, s.ngo_id) AS ngo_id, n.code AS ngo,
         COALESCE(m.station, s.station, '') AS station,
         s.name AS stack, s.fro_worker_id
  FROM donor_stack_members m
  JOIN donor_stacks s ON s.id = m.stack_id
  LEFT JOIN ngos n ON n.id = COALESCE(m.ngo_id, s.ngo_id)
`);
const recs = await q(`
  SELECT r.donor_id, lower(r.project_id) AS ngo,
         count(*)::int AS cnt, sum(r.amount)::float8 AS total,
         min(r.receipt_date)::text AS first_date, max(r.receipt_date)::text AS last_date,
         coalesce(sum(r.amount) FILTER (WHERE r.receipt_date >= $1 AND r.receipt_date < $2), 0)::float8 AS last3m,
         coalesce(sum(r.amount) FILTER (WHERE r.receipt_date >= $3 AND r.receipt_date < $2), 0)::float8 AS last12m
  FROM receipts r
  WHERE r.voided_at IS NULL AND r.amount > 0 AND r.donor_id IS NOT NULL
  GROUP BY 1, 2
`, [iso(m3Start), planDate, iso(m12Start)]);
const owners = await q(`
  SELECT f.ngo_id, f.station, f.fro_worker_id, w.name
  FROM fro_station_assignments f
  JOIN workers w ON w.id = f.fro_worker_id
`);
const workers = await q(`SELECT id, name FROM workers`);
const targetRows = await q(`
  SELECT t.fro_worker_id, COALESCE(t.ngo_id::text, 'none') AS ngo_key,
         to_char(t.month, 'YYYY-MM') AS month, t.target_amount::float8 AS amount, t.id
  FROM fro_monthly_targets t
  WHERE t.month < $1
  ORDER BY t.month ASC, t.id ASC
`, [planDate]);

const ownerMap = new Map(owners.map((o) => [`${o.ngo_id}|${o.station}`, o]));
const stackKey = new Map(stacks.map((s) => [`${s.donor_id}|${s.ngo_id}`, s]));
const recMap = new Map(recs.map((r) => [`${r.donor_id}|${r.ngo}`, r]));
const nameById = new Map(workers.map((w) => [w.id, w.name]));

// ── Build donor slices ───────────────────────────────────────────────────────
const slices = [];
for (const l of live) {
  if (stackKey.has(`${l.donor_id}|${l.ngo_id}`)) continue; // stack ownership overrides station slice
  const o = ownerMap.get(`${l.ngo_id}|${l.station}`) || null;
  slices.push({
    donor_id: l.donor_id, ngo_id: l.ngo_id, ngo: l.ngo, station: l.station, stack: "",
    owner_id: o ? o.fro_worker_id : null, owner: o ? o.name : "Unassigned",
  });
}
for (const s of stacks) {
  if (!s.ngo) continue;
  slices.push({
    donor_id: s.donor_id, ngo_id: s.ngo_id, ngo: s.ngo, station: s.station, stack: s.stack,
    owner_id: s.fro_worker_id || null,
    owner: s.fro_worker_id ? nameById.get(s.fro_worker_id) || "Unassigned" : "Unassigned",
  });
}

const DAY = 86400000;
const cutoffTs = m12Start.getTime();
const m3StartStr = iso(m3Start);
const planDateStr = planDate;

const enriched = slices.map((sl) => {
  const r = recMap.get(`${sl.donor_id}|${String(sl.ngo).toLowerCase()}`);
  const cnt = r ? Number(r.cnt) || 0 : 0;
  const total = r ? Number(r.total) || 0 : 0;
  const last3m = r ? Number(r.last3m) || 0 : 0;
  const last12m = r ? Number(r.last12m) || 0 : 0;
  const firstStr = r?.first_date || null;
  const lastStr = r?.last_date || null;
  let monthly = false;
  if (cnt >= 2 && firstStr && lastStr) {
    const first = new Date(`${firstStr}T00:00:00Z`).getTime();
    const last = new Date(`${lastStr}T00:00:00Z`).getTime();
    const gap = last === first ? 0 : (last - first) / DAY / 30.4375 / (cnt - 1);
    monthly = gap <= 1.5;
  }
  const active = Boolean(lastStr) && lastStr >= iso(m12Start);
  return {
    ...sl, cnt, total, last3m, last12m, first_date: firstStr, last_date: lastStr,
    avg: cnt ? total / cnt : 0, monthly, active, activeMonthly: monthly && active,
  };
});

const roundTo1000 = (v) => Math.round(v / 1000) * 1000;

function aggregate(rows) {
  const donors = new Set(rows.map((r) => r.donor_id)).size;
  const monthly = new Set(rows.filter((r) => r.monthly).map((r) => r.donor_id)).size;
  const activeMonthly = new Set(rows.filter((r) => r.activeMonthly).map((r) => r.donor_id)).size;
  const active = new Set(rows.filter((r) => r.active).map((r) => r.donor_id)).size;
  const cnt = rows.reduce((s, r) => s + r.cnt, 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const last3m = rows.reduce((s, r) => s + r.last3m, 0);
  const avg = cnt ? total / cnt : 0;
  const capacity = activeMonthly * avg + 0.05 * Math.max(0, active - activeMonthly) * avg;
  const threeM = last3m / 3;
  let suggested = 0;
  if (last3m > 0 || capacity > 0) {
    suggested = last3m > 0 ? 0.6 * threeM + 0.4 * capacity : 0.8 * capacity;
    suggested = Math.max(1000, roundTo1000(suggested));
  }
  const conservative = suggested ? Math.max(1000, roundTo1000(0.9 * suggested)) : 0;
  const stretch = suggested ? roundTo1000(1.15 * suggested) : 0;
  const confidence =
    activeMonthly >= 50 && last3m > 0 ? "High"
      : (activeMonthly >= 10 || last3m > 0) ? "Medium" : "Low";
  return {
    donors, monthly, activeMonthly, active,
    avg: Math.round(avg), last3m: Math.round(last3m), threeM: Math.round(threeM),
    capacity: Math.round(capacity), suggested, conservative, stretch, confidence,
  };
}

// ── Station-wise rows ────────────────────────────────────────────────────────
const groups = new Map();
for (const s of enriched) {
  const k = `${s.ngo}|${s.station}|${s.stack}|${s.owner_id || ""}|${s.owner}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(s);
}
const stationRows = [...groups.values()].map((rows) => ({
  ngo: rows[0].ngo,
  station: rows[0].station,
  stack: rows[0].stack,
  owner: rows[0].owner,
  owner_id: rows[0].owner_id,
  ownership: !rows[0].owner_id ? "No FRO" : rows[0].stack ? rows[0].stack : "Station FRO",
  ...aggregate(rows),
}));
const cmpStation = (a, b) => {
  const byNgo = a.ngo.localeCompare(b.ngo);
  if (byNgo) return byNgo;
  if (a.station !== b.station) {
    if (!a.station) return 1;
    if (!b.station) return -1;
    return a.station.localeCompare(b.station);
  }
  if (a.stack !== b.stack) return a.stack ? -1 : 1; // stack slice above its base station row
  return a.owner.localeCompare(b.owner);
};
stationRows.sort(cmpStation);

// ── FRO summary rows ─────────────────────────────────────────────────────────
const byOwner = new Map();
for (const s of enriched) {
  if (!s.owner_id) continue;
  if (!byOwner.has(s.owner_id)) byOwner.set(s.owner_id, { name: s.owner, rows: [] });
  byOwner.get(s.owner_id).rows.push(s);
}

// Last Set Target = latest target per NGO (up to the plan month), summed, with months listed.
const targetsByWorker = new Map();
for (const t of targetRows) {
  if (!targetsByWorker.has(t.fro_worker_id)) targetsByWorker.set(t.fro_worker_id, new Map());
  // rows are ordered by month asc, id asc → later wins
  targetsByWorker.get(t.fro_worker_id).set(t.ngo_key, { month: t.month, amount: t.amount });
}
const inr = (n) => {
  const v = Math.round(Number(n) || 0);
  const s = String(Math.abs(v));
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  return `${v < 0 ? "-" : ""}₹${rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},` : ""}${last3}`;
};
function lastSetTarget(workerId) {
  const byNgo = targetsByWorker.get(workerId);
  if (!byNgo || byNgo.size === 0) return "Not set";
  let sum = 0;
  const months = new Set();
  for (const { month, amount } of byNgo.values()) {
    sum += Number(amount) || 0;
    months.add(month);
  }
  return `${inr(sum)} (${[...months].sort().join(", ")})`;
}

const froRows = [...byOwner.entries()].map(([id, { name, rows }]) => {
  const ngoList = [...new Set(rows.map((r) => r.ngo))].sort();
  const stations = [...new Set(rows.map((r) => r.station).filter(Boolean))].sort();
  const stackNames = [...new Set(rows.map((r) => r.stack).filter(Boolean))].sort();
  return {
    fro_worker_id: id,
    fro: name,
    ngos: ngoList.join(", "),
    stations: stations.join(", "),
    stackOwnership: stackNames.length ? stackNames.join(", ") : "Station FRO",
    ...aggregate(rows),
    lastSetTarget: lastSetTarget(id),
  };
});
froRows.sort((a, b) =>
  b.suggested - a.suggested ||
  a.fro.localeCompare(b.fro, "en", { sensitivity: "base" })
);

// ── Monthly Donors rows ──────────────────────────────────────────────────────
const monthlySlices = enriched.filter((s) => s.monthly);
const monthlyDonorIds = [...new Set(monthlySlices.map((s) => s.donor_id))];
const profiles = monthlyDonorIds.length
  ? await q(
      `SELECT id, name, mobile_number, city FROM donor_profiles WHERE id = ANY($1::int[])`,
      [monthlyDonorIds]
    )
  : [];
const profileById = new Map(profiles.map((p) => [p.id, p]));

const categoryOf = (avg) => {
  if (avg >= 5000) return "Premium";
  if (avg >= 2000) return "High Value";
  if (avg >= 500) return "Medium";
  if (avg >= 251) return "Low Value";
  return "Below Low";
};
const WKD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const formatLastDonation = (dateStr) => {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WKD[dt.getUTCDay()]} ${MON[m - 1]} ${String(d).padStart(2, "0")}`;
};

const monthlyRows = monthlySlices.map((s) => {
  const p = profileById.get(s.donor_id) || {};
  const lastStr = s.last_date;
  return {
    donorId: s.donor_id,
    name: p.name || "",
    mobile: p.mobile_number || "",
    city: p.city || "",
    ngo: s.ngo,
    station: s.station,
    fro: s.owner_id ? s.owner : "Unassigned",
    stack: s.stack,
    category: categoryOf(s.avg),
    receipts: s.cnt,
    lifetime: Math.round(s.total),
    last12m: Math.round(s.last12m),
    lastDonation: formatLastDonation(lastStr),
    status: s.active ? "Active" : "Inactive",
    _sortLast: lastStr || "",
  };
});
monthlyRows.sort((a, b) => {
  const byNgo = a.ngo.localeCompare(b.ngo);
  if (byNgo) return byNgo;
  if (a.station !== b.station) {
    if (!a.station) return 1;
    if (!b.station) return -1;
    return a.station.localeCompare(b.station);
  }
  return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
});

await client.end();

// ── Workbook ─────────────────────────────────────────────────────────────────
const ARGB = {
  title: "FF0F172A", muted: "FF64748B", headerFill: "FF1F4E78", white: "FFFFFFFF",
  border: "FFD9E2F3", noFroFill: "FFFFF7ED", totalFill: "FFEFF6FF",
  active: "FF166534", inactive: "FF991B1B",
};
const NUM_FMT = "#,##0";
const THIN = { style: "thin", color: { argb: ARGB.border } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

const wb = new ExcelJS.Workbook();
wb.creator = "UCS CRM";
wb.created = new Date();

function addSheet(name, widths, mergesTo, headerLabels, opts = {}) {
  const ws = wb.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 3 }],
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  for (const [col, w] of Object.entries(widths)) ws.getColumn(col).width = w;
  ws.mergeCells(`A1:${mergesTo}1`);
  ws.mergeCells(`A2:${mergesTo}2`);
  ws.getRow(1).height = 26;
  ws.getRow(2).height = 20;
  ws.getRow(3).height = 34;
  const titleCell = ws.getCell("A1");
  titleCell.font = { name: "Calibri", size: 16, bold: true, color: { argb: ARGB.title } };
  titleCell.alignment = { vertical: "middle" };
  const subCell = ws.getCell("A2");
  subCell.font = { name: "Calibri", size: opts.subtitleSize || 10, color: { argb: ARGB.muted } };
  headerLabels.forEach((label, idx) => {
    const c = ws.getCell(3, idx + 1);
    c.value = label;
    c.font = { name: "Calibri", size: opts.headerSize || 10, bold: true, color: { argb: ARGB.white } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ARGB.headerFill } };
    c.alignment = { horizontal: "center", vertical: "center", wrapText: true };
    c.border = BORDER;
  });
  return ws;
}

function styleDataCell(cell, { align = "left", numFmt = null, fill = null, bold = false, color = null, size = 10, wrap = false } = {}) {
  cell.font = { name: "Calibri", size, bold, ...(color ? { color: { argb: color } } : {}) };
  cell.border = BORDER;
  cell.alignment = align === "right"
    ? { horizontal: "right", vertical: "top" }
    : { horizontal: "left", vertical: "top", wrapText: wrap };
  if (numFmt) cell.numFmt = numFmt;
  if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
}

// 1. FRO Target Summary
{
  const headers = [
    "FRO", "NGOs", "All Stations", "Stack Ownership", "Donors", "Monthly Donors",
    "Active Monthly", "Active Donors", "Avg Donation", "Last 3M Collection", "3M Monthly Avg",
    "Donor Capacity", "Suggested Target", "Conservative Target", "Stretch Target",
    "Confidence", "Last Set Target",
  ];
  const ws = addSheet("FRO Target Summary",
    { A: 28, B: 18, C: 44, D: 34, E: 11, F: 12, G: 13, H: 12, I: 14, J: 15, K: 16, L: 17, O: 12, P: 24 },
    "J", headers, { subtitleSize: 10.5, headerSize: 10.5 });
  ws.getCell("A1").value = "FRO Monthly Target Plan";
  ws.getCell("A2").value = `One target per FRO for ${planLabel}. All NGOs and stations assigned to the FRO are combined.`;

  let rowIdx = 4;
  for (const f of froRows) {
    const values = [
      f.fro, f.ngos, f.stations, f.stackOwnership, f.donors, f.monthly, f.activeMonthly,
      f.active, f.avg, f.last3m, f.threeM, f.capacity, f.suggested, f.conservative,
      f.stretch, f.confidence, f.lastSetTarget,
    ];
    values.forEach((v, i) => {
      const cell = ws.getCell(rowIdx, i + 1);
      cell.value = v;
      const col = i + 1;
      if (col >= 5 && col <= 15) {
        styleDataCell(cell, { align: "right", numFmt: NUM_FMT, size: 10.5 });
      } else {
        const isTextLeft = col <= 4;
        styleDataCell(cell, {
          align: col === 16 || col === 17 ? (col === 16 ? "right" : "left") : "left",
          size: 10.5, wrap: isTextLeft || col === 17,
        });
      }
    });
    rowIdx++;
  }
  const total = {
    donors: froRows.reduce((s, r) => s + r.donors, 0),
    monthly: froRows.reduce((s, r) => s + r.monthly, 0),
    activeMonthly: froRows.reduce((s, r) => s + r.activeMonthly, 0),
    active: froRows.reduce((s, r) => s + r.active, 0),
    last3m: froRows.reduce((s, r) => s + r.last3m, 0),
    threeM: froRows.reduce((s, r) => s + r.threeM, 0),
    capacity: froRows.reduce((s, r) => s + r.capacity, 0),
    suggested: froRows.reduce((s, r) => s + r.suggested, 0),
    conservative: froRows.reduce((s, r) => s + r.conservative, 0),
    stretch: froRows.reduce((s, r) => s + r.stretch, 0),
  };
  const totalValues = [
    "TOTAL", "", "", "", total.donors, total.monthly, total.activeMonthly, total.active,
    "", total.last3m, total.threeM, total.capacity, total.suggested, total.conservative,
    total.stretch, "", "",
  ];
  totalValues.forEach((v, i) => {
    const cell = ws.getCell(rowIdx, i + 1);
    cell.value = v;
    const col = i + 1;
    const numeric = col >= 5 && col <= 15 && col !== 9;
    styleDataCell(cell, {
      align: numeric || col === 9 ? "right" : "left",
      numFmt: col >= 9 && col <= 15 ? NUM_FMT : null,
      fill: ARGB.totalFill, bold: true,
    });
  });
  ws.autoFilter = { from: "A3", to: `Q${rowIdx - 1}` };
}

// 2. Station-wise Detail
{
  const headers = [
    "NGO", "Station", "FRO", "Ownership", "Donors", "Monthly", "Active Monthly",
    "Active", "Avg Donation", "Last 3M Collection", "3M Monthly Avg", "Donor Capacity",
    "Suggested Target", "Conservative", "Stretch", "Confidence", "Share of FRO Target",
  ];
  const ws = addSheet("Station-wise Detail",
    { A: 10, B: 14, C: 20, D: 28, E: 26, F: 10, G: 12, H: 13, I: 12, J: 16, N: 18, Q: 12 },
    "H", headers);
  ws.getCell("A1").value = "Station-wise FRO Target Detail";
  ws.getCell("A2").value = "Each row is one NGO + station + FRO ownership slice. For a stack station, the stack's FRO owns those donors.";

  const froSuggested = new Map(froRows.map((f) => [f.fro_worker_id, f.suggested]));
  let rowIdx = 4;
  for (const r of stationRows) {
    const share = r.owner_id && froSuggested.get(r.owner_id)
      ? (r.suggested / froSuggested.get(r.owner_id)) * 100
      : 0;
    const values = [
      r.ngo, r.station, r.owner, r.ownership, r.donors, r.monthly, r.activeMonthly, r.active,
      r.avg, r.last3m, r.threeM, r.capacity, r.suggested, r.conservative, r.stretch,
      r.confidence, share,
    ];
    const fill = r.ownership === "No FRO" ? ARGB.noFroFill : null;
    values.forEach((v, i) => {
      const cell = ws.getCell(rowIdx, i + 1);
      cell.value = v;
      const col = i + 1;
      if (col >= 9 && col <= 15) styleDataCell(cell, { align: "right", numFmt: NUM_FMT, fill });
      else if (col === 17) styleDataCell(cell, { align: "right", numFmt: '0.0"%"', fill });
      else if (col >= 5 && col <= 8) styleDataCell(cell, { align: "right", fill });
      else if (col === 16) styleDataCell(cell, { align: "right", fill });
      else styleDataCell(cell, { align: "left", fill, wrap: true });
    });
    rowIdx++;
  }
  ws.autoFilter = { from: "A3", to: `Q${rowIdx - 1}` };
}

// 3. Monthly Donors
{
  const headers = [
    "Donor ID", "Donor Name", "Mobile", "City", "NGO", "Station", "FRO", "Stack",
    "Category", "Receipts", "Lifetime Amount", "Last 12M", "Last Donation", "Status",
  ];
  const ws = addSheet("Monthly Donors",
    { A: 10, B: 28, C: 16, D: 14, E: 20, F: 28, G: 20, H: 12, J: 14, K: 16, M: 14 },
    "H", headers);
  ws.getCell("A1").value = "Monthly Donors by FRO";
  ws.getCell("A2").value = "Donors classified as monthly by the app and assigned to a station/FRO or stack FRO.";

  let rowIdx = 4;
  for (const r of monthlyRows) {
    const values = [
      r.donorId, r.name, r.mobile, r.city || "", r.ngo, r.station, r.fro, r.stack,
      r.category, r.receipts, r.lifetime, r.last12m, r.lastDonation, r.status,
    ];
    values.forEach((v, i) => {
      const cell = ws.getCell(rowIdx, i + 1);
      cell.value = v;
      const col = i + 1;
      if (col === 10) styleDataCell(cell, { align: "right" });
      else if (col === 11 || col === 12) styleDataCell(cell, { align: "right", numFmt: NUM_FMT });
      else if (col === 14) {
        styleDataCell(cell, {
          align: "left", bold: true,
          color: r.status === "Active" ? ARGB.active : ARGB.inactive,
        });
      } else if (col === 13) styleDataCell(cell, { align: "left", wrap: true });
      else styleDataCell(cell, { align: "left", wrap: true });
    });
    rowIdx++;
  }
  ws.autoFilter = { from: "A3", to: `N${rowIdx - 1}` };
}

// 4. Method & Definitions
{
  const rows = [
    ["Target month", planLabel],
    ["Donor base", "One FRO target combines every live donor assigned to that FRO across all NGOs and stations. Stack FRO ownership takes precedence over the station FRO."],
    ["Monthly donor", "At least 2 lifetime receipts and average gap rounds to 1 month using the app rule, including sub-monthly donors (same behaviour as the Monthly stack filter)."],
    ["Active monthly donor", `Monthly donor whose last receipt is within the last 12 completed calendar months (${label12M} for a ${planLabel} plan).`],
    ["Avg donation", "Lifetime positive receipt amount divided by lifetime receipt count for the owner slice."],
    ["Last 3M collection", `Positive, non-void receipts in the last 3 completed calendar months (${label3M} for a ${planLabel} plan).`],
    ["3M monthly avg", "Last 3M collection / 3."],
    ["Monthly donor capacity", "Active monthly donors × avg donation + 5% of other active donors × avg donation."],
    ["Suggested target", "60% of 3M monthly average + 40% of donor capacity. If history is missing, 80% of capacity. Rounded to nearest ₹1,000, minimum ₹1,000."],
    ["Conservative target", "90% of suggested target."],
    ["Stretch target", "115% of suggested target."],
    ["Confidence", "High when active monthly donors ≥ 50 and 3M history exists; Medium when ≥ 10 or 3M history exists; otherwise Low."],
    ["Important", "Targets are based on currently assigned donors. If donors are moved to another stack or station later, regenerate the sheet."],
    ["Generated", `${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST from live CRM data.`],
  ];
  const ws = addSheet("Method & Definitions", { A: 32, B: 110 }, "H",
    ["", "", "", "", "", "", "", ""]);
  // Method sheet has no header row: remove the empty styled header row visuals.
  for (let col = 1; col <= 8; col++) {
    const c = ws.getCell(3, col);
    c.font = { name: "Calibri", size: 10, bold: col === 1 };
    c.fill = { type: "pattern", pattern: "none" };
    c.border = BORDER;
    c.alignment = { vertical: "top", wrapText: true };
  }
  ws.getCell("A1").value = "How the suggested target is calculated";
  ws.getCell("A2").value = "The sheet is editable and transparent. Suggested Target is a planning estimate, not an accounting figure.";
  let rowIdx = 3;
  for (const [label, text] of rows) {
    ws.getRow(rowIdx).height = 38;
    const a = ws.getCell(rowIdx, 1);
    a.value = label;
    a.font = { name: "Calibri", size: 10, bold: true };
    a.alignment = { vertical: "top", wrapText: true };
    a.border = BORDER;
    const b = ws.getCell(rowIdx, 2);
    b.value = text;
    b.font = { name: "Calibri", size: 10 };
    b.alignment = { vertical: "top", wrapText: true };
    b.border = BORDER;
    rowIdx++;
  }
}

await wb.xlsx.writeFile(OUT);
console.log(`Wrote ${OUT}`);
console.log(`Plan ${planLabel} | 3M ${label3M} | active ${label12M}`);
console.log(`FROs ${froRows.length} | station slices ${stationRows.length} | monthly donors ${monthlyRows.length}`);
for (const f of froRows.slice(0, 10)) {
  console.log(`  ${f.fro}: target ${f.suggested} (${f.confidence}) donors ${f.donors} monthly ${f.monthly} activeMonthly ${f.activeMonthly}`);
}
