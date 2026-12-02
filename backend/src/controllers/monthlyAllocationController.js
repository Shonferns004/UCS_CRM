import db from '../config/db.js';
import { istMonthKey } from '../utils/ist.js';
import { bustStationCache } from './ngoAdminController.js';
import { getActiveGrants } from '../services/temporaryAccessService.js';

// ─── Monthly Donor Allocation ─────────────────────────────────────────────────
//
// The monthly donor book is rebuilt per (month, NGO). It never touches
// fro_assignments: a monthly_allocation only routes the donor to the FRO who
// should call them for that month. The station FRO keeps ownership and loses
// only the *queue row* while the allocation is ACTIVE (exclusive routing).

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const AVG_DAYS_IN_MONTH = 30.4375;
const DAY_MS = 86400000;

// Stations excluded from the monthly donor book. BFD/AFD/MFD are the
// fresh-data stations across BSCT/AFLF/MANN; the monthly calling programme
// only covers the main station book.
const EXCLUDED_STATION_PREFIXES = ['BFD', 'AFD', 'MFD'];
const isExcludedStation = (station) => {
  const s = String(station || '').trim().toUpperCase();
  return EXCLUDED_STATION_PREFIXES.some(p => s.startsWith(p));
};

const categoryOf = (avg) => {
  const n = Number(avg) || 0;
  if (n >= 5000) return 'premium';
  if (n >= 2000) return 'high';
  if (n >= 500) return 'medium';
  if (n >= 251) return 'low';
  return 'below';
};

const frequencyLabel = (gap) => {
  const g = Number(gap) || 1;
  // Sub-monthly (more than one donation a month) is still a monthly donor —
  // those donors are intentionally included in the monthly book.
  if (g < 0.75) return 'Sub-Monthly Donor';
  const n = Math.max(1, Math.round(g));
  if (n >= 13) return 'More Than Yearly';
  if (n === 3) return 'Quarterly Donor (3 Months)';
  if (n === 6) return 'Half-Yearly Donor (6 Months)';
  if (n === 12) return 'Yearly Donor (12 Months)';
  return `${n} Month Donor`;
};

const bad = (res, status, message, code) => res.status(status).json({ message, code });

async function resolveNgo(ngoId) {
  const { rows } = await db._pool.query(
    'SELECT id, code, name FROM ngos WHERE id = $1',
    [ngoId],
  );
  return rows[0] || null;
}

async function getRun(month, ngoId) {
  const { rows } = await db._pool.query(
    `SELECT r.*, n.code AS ngo_code, n.name AS ngo_name
       FROM monthly_runs r JOIN ngos n ON n.id = r.ngo_id
      WHERE r.month = $1 AND r.ngo_id = $2`,
    [month, ngoId],
  );
  return rows[0] || null;
}

// ─── Generate ────────────────────────────────────────────────────────────────

export const generateMonthlyRun = async (req, res) => {
  const month = String(req.body?.month || istMonthKey()).slice(0, 7);
  const ngoId = req.body?.ngo_id;
  if (!MONTH_RE.test(month)) return bad(res, 400, 'month must be YYYY-MM');
  if (!ngoId) return bad(res, 400, 'ngo_id is required');

  try {
    const ngo = await resolveNgo(ngoId);
    if (!ngo) return bad(res, 404, 'NGO not found');

    // 1) Per-NGO donation aggregates. Category and "monthly" are both derived
    // from THIS NGO's receipts only; the same donor can be Premium in BSCT and
    // Medium in AFLF, and that is stored independently per run.
    const { rows: stats } = await db._pool.query(
      `SELECT donor_id,
              count(*)::int AS cnt,
              sum(amount)::numeric AS total,
              min(receipt_date) AS first_date,
              max(receipt_date) AS last_date
         FROM receipts
        WHERE lower(project_id) = lower($1)
          AND voided_at IS NULL
          AND amount > 0
          AND donor_id IS NOT NULL
        GROUP BY donor_id`,
      [ngo.code],
    );

    // 2) One active assignment per donor inside this NGO. If data ever breaks
    // the one-station rule, keep the latest row and flag the overlap instead of
    // allocating a donor twice.
    const { rows: assignmentRows } = await db._pool.query(
      `SELECT id, donor_id, station, fro_worker_id, assigned_at
         FROM fro_assignments
        WHERE ngo_id = $1 AND (status IS NULL OR status <> 'reassigned')
        ORDER BY donor_id, assigned_at DESC NULLS LAST, id DESC`,
      [ngoId],
    );
    const assignmentByDonor = new Map();
    const overlapDonors = new Set();
    for (const a of assignmentRows || []) {
      if (!assignmentByDonor.has(a.donor_id)) assignmentByDonor.set(a.donor_id, a);
      else overlapDonors.add(a.donor_id);
    }

    // 3) Active DND registry.
    const { rows: dndRows } = await db._pool.query(
      `SELECT donor_id FROM donor_dnd
        WHERE ngo_id = $1 AND released_at IS NULL`,
      [ngoId],
    );
    const dndSet = new Set((dndRows || []).map(r => r.donor_id));

    const now = Date.now();
    const activeCutoff = now - 365 * DAY_MS;
    const picks = [];
    let includedInactive = 0;
    let skippedNoStation = 0;
    let skippedDnd = 0;
    let skippedExcluded = 0;

    for (const s of stats || []) {
      const cnt = Number(s.cnt) || 0;
      if (cnt < 2) continue;
      const first = s.first_date ? new Date(s.first_date).getTime() : null;
      const last = s.last_date ? new Date(s.last_date).getTime() : null;
      if (!first || !last || last <= first) continue;
      const days = (last - first) / DAY_MS;
      const gap = days / AVG_DAYS_IN_MONTH / (cnt - 1);
      // Monthly = one donation per month or MORE often (sub-monthly included).
      // Donors giving multiple times a month are therefore not lost from the
      // monthly book just because Math.round(gap) came out below 1.
      if (gap > 1.5) continue;
      // Inactive monthly donors stay in the book: calling them is how a FRO
      // reactivates them. Only donors that cannot be routed (no station), must
      // not be contacted (DND), or sit on an excluded fresh-data station are
      // left out of the monthly queue.
      const isActive = last >= activeCutoff;
      if (dndSet.has(s.donor_id)) { skippedDnd++; continue; }
      const a = assignmentByDonor.get(s.donor_id);
      if (!a || !a.station) { skippedNoStation++; continue; }
      if (isExcludedStation(a.station)) { skippedExcluded++; continue; }
      if (!isActive) includedInactive++;
      const total = Number(s.total) || 0;
      const avg = cnt > 0 ? total / cnt : 0;
      picks.push({
        donor_id: s.donor_id,
        assignment_id: a.id,
        station: a.station,
        original_owner_worker_id: a.fro_worker_id || null,
        receipt_count: cnt,
        total_amount: Number(total.toFixed(2)),
        avg_amount: Number(avg.toFixed(2)),
        gap_months: Number(gap.toFixed(2)),
        frequency_label: frequencyLabel(gap),
        category: categoryOf(avg),
        active: isActive,
        dnd: false,
        station_overlap: overlapDonors.has(s.donor_id),
        last_receipt_date: s.last_date ? String(s.last_date).slice(0, 10) : null,
      });
    }

    const client = await db._pool.connect();
    try {
      await client.query('BEGIN');
      const runResult = await client.query(
        `INSERT INTO monthly_runs (month, ngo_id, status, rule, created_by)
         VALUES ($1, $2, 'GENERATED', $3::jsonb, $4)
         ON CONFLICT (month, ngo_id)
         DO UPDATE SET status = 'GENERATED', updated_at = now(), rule = EXCLUDED.rule
         RETURNING *`,
        [month, ngoId, JSON.stringify({
          minDonations: 2,
          frequency: 'Monthly (<= 1.5 month gap, includes sub-monthly)',
          maxGapMonths: 1.5,
          includeSubMonthly: true,
          includeInactive: true,
          activeMonths: 12,
          categoryBasis: 'per-NGO average',
        }), req.user?.id || null],
      );
      const run = runResult.rows[0];
      await client.query('DELETE FROM monthly_snapshot WHERE run_id = $1', [run.id]);
      if (picks.length > 0) {
        await client.query(
          `INSERT INTO monthly_snapshot
             (run_id, donor_id, assignment_id, ngo_id, station, original_owner_worker_id,
              receipt_count, total_amount, avg_amount, gap_months, frequency_label,
              category, active, dnd, station_overlap, last_receipt_date)
           SELECT $1, x.donor_id, x.assignment_id, $2, x.station, x.original_owner_worker_id,
                  x.receipt_count, x.total_amount, x.avg_amount, x.gap_months, x.frequency_label,
                  x.category, x.active, x.dnd, x.station_overlap, x.last_receipt_date::date
             FROM jsonb_to_recordset($3::jsonb) AS x(
               donor_id int, assignment_id int, station text, original_owner_worker_id uuid,
               receipt_count int, total_amount numeric, avg_amount numeric, gap_months numeric,
               frequency_label text, category text, active boolean, dnd boolean,
               station_overlap boolean, last_receipt_date text
             )`,
          [run.id, ngoId, JSON.stringify(picks)],
        );
      }
      // Keep any surviving allocation aligned with the regenerated snapshot
      // (station/category/assignment can change between runs).
      await client.query(
        `UPDATE monthly_allocations a
            SET station = s.station,
                category = s.category,
                assignment_id = s.assignment_id,
                original_owner_worker_id = s.original_owner_worker_id
           FROM monthly_snapshot s
          WHERE s.run_id = $1 AND a.run_id = $1
            AND a.donor_id = s.donor_id AND a.status = 'ACTIVE'`,
        [run.id],
      );
      // A donor who stopped being monthly (or left the NGO) must not keep an
      // exclusive allocation that hides them from the station FRO forever.
      const revoked = await client.query(
        `UPDATE monthly_allocations a
            SET status = 'REVOKED', revoked_at = now(), revoke_reason = 'no longer monthly'
          WHERE a.run_id = $1 AND a.status = 'ACTIVE'
            AND NOT EXISTS (
              SELECT 1 FROM monthly_snapshot s
               WHERE s.run_id = $1 AND s.donor_id = a.donor_id
            )
          RETURNING id, donor_id, ngo_id, owner_worker_id`,
        [run.id],
      );
      if (revoked.rows.length > 0) {
        const values = revoked.rows.map(r => ({
          allocation_id: r.id,
          donor_id: r.donor_id,
          ngo_id: r.ngo_id,
          from_owner: r.owner_worker_id,
        }));
        await client.query(
          `INSERT INTO monthly_allocation_events
             (allocation_id, run_id, event, donor_id, ngo_id, from_owner, actor, note)
           SELECT x.allocation_id::uuid, $1, 'AUTO_REVOKED', x.donor_id, x.ngo_id,
                  x.from_owner::uuid, $2, 'Donor no longer monthly'
             FROM jsonb_to_recordset($3::jsonb) AS x(
               allocation_id text, donor_id int, ngo_id uuid, from_owner uuid
             )`,
          [run.id, req.user?.id || null, JSON.stringify(values)],
        );
      }
      await client.query('COMMIT');
      bustStationCache();
      return res.json({
        run,
        total: picks.length,
        inactiveIncluded: includedInactive,
        skipped: { noStation: skippedNoStation, dnd: skippedDnd, excluded: skippedExcluded },
        stationOverlap: [...overlapDonors],
      });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

// ─── Read ────────────────────────────────────────────────────────────────────

export const listMonthlyRuns = async (req, res) => {
  try {
    const { ngo_id, month } = req.query;
    const params = [];
    const where = [];
    if (ngo_id) { params.push(ngo_id); where.push(`r.ngo_id = $${params.length}`); }
    if (month) { params.push(month); where.push(`r.month = $${params.length}`); }
    const { rows } = await db._pool.query(
      `SELECT r.*, n.code AS ngo_code, n.name AS ngo_name,
              (SELECT count(*)::int FROM monthly_snapshot s WHERE s.run_id = r.id) AS total,
              (SELECT count(*)::int FROM monthly_allocations a WHERE a.run_id = r.id AND a.status = 'ACTIVE') AS assigned
         FROM monthly_runs r JOIN ngos n ON n.id = r.ngo_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY r.created_at DESC
        LIMIT 36`,
      params,
    );
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

export const getMonthlyRun = async (req, res) => {
  try {
    const { rows } = await db._pool.query(
      `SELECT r.*, n.code AS ngo_code, n.name AS ngo_name
         FROM monthly_runs r JOIN ngos n ON n.id = r.ngo_id
        WHERE r.id = $1`,
      [req.params.id],
    );
    if (!rows[0]) return bad(res, 404, 'Run not found');
    return res.json(rows[0]);
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

export const getMonthlySummary = async (req, res) => {
  try {
    const runId = req.params.id;
    const { rows } = await db._pool.query(
      `SELECT s.station, s.category,
              count(*)::int AS total,
              count(*) FILTER (WHERE s.active)::int AS active,
              count(*) FILTER (WHERE NOT s.active)::int AS inactive,
              count(*) FILTER (WHERE a.id IS NOT NULL)::int AS assigned,
              count(*) FILTER (WHERE a.id IS NULL)::int AS unassigned
         FROM monthly_snapshot s
         LEFT JOIN monthly_allocations a
                ON a.run_id = s.run_id AND a.donor_id = s.donor_id AND a.status = 'ACTIVE'
        WHERE s.run_id = $1
        GROUP BY s.station, s.category
        ORDER BY s.station, s.category`,
      [runId],
    );
    const totals = rows.reduce((acc, r) => {
      acc.total += r.total;
      acc.active += r.active;
      acc.inactive += r.inactive;
      acc.assigned += r.assigned;
      acc.unassigned += r.unassigned;
      return acc;
    }, { total: 0, active: 0, inactive: 0, assigned: 0, unassigned: 0 });
    return res.json({ rows, totals });
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

export const listMonthlyDonors = async (req, res) => {
  try {
    const runId = req.params.id;
    const { station, category, status, q } = req.query;
    const params = [runId];
    const where = ['s.run_id = $1'];
    if (station) { params.push(station); where.push(`s.station = $${params.length}`); }
    if (category) { params.push(category); where.push(`s.category = $${params.length}`); }
    if (status === 'assigned') where.push('a.id IS NOT NULL');
    if (status === 'unassigned') where.push('a.id IS NULL');
    if (q) {
      params.push(`%${String(q).trim()}%`);
      where.push(`(d.name ILIKE $${params.length} OR d.mobile_number ILIKE $${params.length})`);
    }
    const { rows } = await db._pool.query(
      `SELECT s.donor_id, s.assignment_id, s.ngo_id, s.station, s.category,
              s.receipt_count, s.total_amount, s.avg_amount, s.gap_months,
              s.frequency_label, s.active, s.dnd, s.station_overlap, s.last_receipt_date,
              d.name AS donor_name, d.mobile_number, d.mobile_2, d.city,
              a.id AS allocation_id, a.owner_worker_id, a.owner_station,
              a.status AS allocation_status,
              ow.name AS owner_name
         FROM monthly_snapshot s
         JOIN donor_profiles d ON d.id = s.donor_id
         LEFT JOIN monthly_allocations a
                ON a.run_id = s.run_id AND a.donor_id = s.donor_id AND a.status = 'ACTIVE'
         LEFT JOIN LATERAL (
           SELECT w.name
             FROM fro_station_assignments fsa
             JOIN workers w ON w.id = fsa.fro_worker_id
            WHERE fsa.ngo_id = s.ngo_id AND fsa.station = a.owner_station
            LIMIT 1
         ) ow ON true
        WHERE ${where.join(' AND ')}
        ORDER BY s.station, s.category, d.name
        LIMIT 10000`,
      params,
    );
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

export const listMonthlyFros = async (req, res) => {
  try {
    const { ngo_id } = req.query;
    if (!ngo_id) return bad(res, 400, 'ngo_id is required');
    const { rows } = await db._pool.query(
      `SELECT w.id, w.name, w.login_id,
              array_agg(DISTINCT a.station) FILTER (WHERE a.station IS NOT NULL) AS stations
         FROM workers w
         LEFT JOIN fro_station_assignments a
                ON a.fro_worker_id = w.id AND a.ngo_id = $1
        WHERE w.is_active = true
          AND w.department = 'FRO'
          AND w.is_test = false
          AND (w.ngo_id = $1 OR a.id IS NOT NULL)
        GROUP BY w.id, w.name, w.login_id
        ORDER BY w.name`,
      [ngo_id],
    );
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

// Allocation targets are stations, not named FROs. A station's current FRO is
// resolved at read time, so a staff change automatically moves the queue.
export const listMonthlyStations = async (req, res) => {
  try {
    const { ngo_id } = req.query;
    if (!ngo_id) return bad(res, 400, 'ngo_id is required');
    const { rows } = await db._pool.query(
      `SELECT a.station,
              array_agg(DISTINCT w.name) FILTER (WHERE w.name IS NOT NULL) AS fro_names
         FROM fro_station_assignments a
         LEFT JOIN workers w ON w.id = a.fro_worker_id
        WHERE a.ngo_id = $1
        GROUP BY a.station
        ORDER BY a.station`,
      [ngo_id],
    );
    return res.json((rows || []).map(r => ({
      station: r.station,
      fro_name: (r.fro_names || []).join(', ') || null,
      has_fro: (r.fro_names || []).length > 0,
    })));
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

// ─── Assign ──────────────────────────────────────────────────────────────────

export const assignMonthlyDonors = async (req, res) => {
  const {
    run_id: runId,
    donor_ids: donorIds,
    station,
    category,
    owner_worker_id: ownerId,
    owner_worker_ids: ownerIds,
    owner_station: ownerStation,
    owner_stations: ownerStations,
    mode = 'single',
    include_assigned = false,
    note,
  } = req.body || {};
  if (!runId) return bad(res, 400, 'run_id is required');

  try {
    const run = await getRunById(runId);
    if (!run) return bad(res, 404, 'Run not found');

    // Targets are STATIONS. The legacy owner_worker_id form is still accepted
    // and converted to the worker's station(s) in this NGO.
    let targetStations = [...new Set((ownerStations && ownerStations.length ? ownerStations : [ownerStation]).filter(Boolean))];
    const legacyOwners = [...new Set((ownerIds && ownerIds.length ? ownerIds : [ownerId]).filter(Boolean))];
    if (targetStations.length === 0 && legacyOwners.length > 0) {
      const { rows } = await db._pool.query(
        `SELECT DISTINCT station FROM fro_station_assignments
          WHERE ngo_id = $1 AND fro_worker_id = ANY($2::uuid[])`,
        [run.ngo_id, legacyOwners],
      );
      targetStations = (rows || []).map(r => r.station).filter(Boolean);
    }
    if (targetStations.length === 0) return bad(res, 400, 'Select at least one station');

    // Only stations linked to this NGO can receive the run.
    const { rows: stationRows } = await db._pool.query(
      `SELECT a.station,
              array_agg(DISTINCT a.fro_worker_id) FILTER (WHERE a.fro_worker_id IS NOT NULL) AS fro_ids
         FROM fro_station_assignments a
        WHERE a.ngo_id = $1 AND a.station = ANY($2::text[])
        GROUP BY a.station`,
      [run.ngo_id, targetStations],
    );
    const validStations = (stationRows || []).map(r => r.station);
    if (validStations.length !== targetStations.length) {
      const missing = targetStations.filter(s => !validStations.includes(s));
      return bad(res, 400, `Station not linked to this NGO: ${missing.join(', ')}`);
    }
    const froByStation = new Map(
      (stationRows || []).map(r => [r.station, (r.fro_ids || [])[0] || null]),
    );

    // Resolve the exact donor set from the snapshot.
    const params = [runId];
    const where = ['s.run_id = $1'];
    if (Array.isArray(donorIds) && donorIds.length > 0) {
      params.push(donorIds.map(Number).filter(Number.isInteger));
      where.push(`s.donor_id = ANY($${params.length}::int[])`);
    } else {
      if (station) { params.push(station); where.push(`s.station = $${params.length}`); }
      if (category) { params.push(category); where.push(`s.category = $${params.length}`); }
      if (!include_assigned) {
        where.push(`NOT EXISTS (
          SELECT 1 FROM monthly_allocations ax
           WHERE ax.run_id = s.run_id AND ax.donor_id = s.donor_id AND ax.status = 'ACTIVE'
        )`);
      }
    }
    const { rows: targets } = await db._pool.query(
      `SELECT s.donor_id, s.assignment_id, s.ngo_id, s.station, s.category,
              s.original_owner_worker_id
         FROM monthly_snapshot s
        WHERE ${where.join(' AND ')}
        ORDER BY s.station, s.category, s.donor_id`,
      params,
    );
    if (targets.length === 0) return bad(res, 400, 'No donors matched this selection', 'NO_DONORS');

    // Existing owners so the audit distinguishes a fresh assign from a move.
    const existing = new Map();
    const { rows: existingRows } = await db._pool.query(
      `SELECT donor_id, owner_worker_id, owner_station, id FROM monthly_allocations
        WHERE run_id = $1 AND status = 'ACTIVE' AND donor_id = ANY($2::int[])`,
      [runId, targets.map(t => t.donor_id)],
    );
    for (const r of existingRows) existing.set(r.donor_id, r);

    const client = await db._pool.connect();
    try {
      await client.query('BEGIN');
      const perStation = {};
      let index = 0;
      for (const t of targets) {
        const targetStation = mode === 'even'
          ? validStations[index % validStations.length]
          : validStations[0];
        index += 1;
        perStation[targetStation] = (perStation[targetStation] || 0) + 1;
        const targetOwner = froByStation.get(targetStation) || null;
        const prior = existing.get(t.donor_id);
        const result = await client.query(
          `INSERT INTO monthly_allocations
             (run_id, donor_id, assignment_id, ngo_id, station, category,
              owner_worker_id, owner_station, owner_ngo_id,
              original_owner_worker_id, assigned_by, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ACTIVE')
           ON CONFLICT (run_id, donor_id) DO UPDATE SET
             owner_worker_id = EXCLUDED.owner_worker_id,
             owner_station = EXCLUDED.owner_station,
             owner_ngo_id = EXCLUDED.owner_ngo_id,
             assignment_id = EXCLUDED.assignment_id,
             station = EXCLUDED.station,
             category = EXCLUDED.category,
             assigned_by = EXCLUDED.assigned_by,
             assigned_at = now(),
             status = 'ACTIVE',
             revoked_at = NULL,
             revoked_by = NULL,
             revoke_reason = NULL
           RETURNING id`,
          [runId, t.donor_id, t.assignment_id, t.ngo_id, t.station, t.category,
            targetOwner, targetStation, run.ngo_id,
            t.original_owner_worker_id, req.user?.id || null],
        );
        await client.query(
          `INSERT INTO monthly_allocation_events
             (allocation_id, run_id, event, donor_id, ngo_id, from_owner, to_owner,
              from_station, to_station, actor, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [result.rows[0].id, runId, prior ? 'REASSIGNED' : 'ASSIGNED',
            t.donor_id, t.ngo_id,
            prior?.owner_worker_id || t.original_owner_worker_id || null,
            targetOwner,
            prior?.owner_station || t.station || null,
            targetStation,
            req.user?.id || null, note || null],
        );
      }
      await client.query(
        `UPDATE monthly_runs SET status = 'ASSIGNED', updated_at = now() WHERE id = $1`,
        [runId],
      );
      await client.query('COMMIT');
      bustStationCache();
      return res.json({
        assigned: targets.length,
        perStation: Object.entries(perStation).map(([station, count]) => ({ station, count })),
      });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

async function getRunById(runId) {
  const { rows } = await db._pool.query(
    `SELECT r.*, n.code AS ngo_code, n.name AS ngo_name
       FROM monthly_runs r JOIN ngos n ON n.id = r.ngo_id
      WHERE r.id = $1`,
    [runId],
  );
  return rows[0] || null;
}

// ─── Revert ──────────────────────────────────────────────────────────────────

export const revertMonthlyAllocations = async (req, res) => {
  const {
    run_id: runId,
    allocation_ids: allocationIds,
    owner_worker_id: ownerId,
    owner_station: ownerStationFilter,
    station,
    category,
    donor_ids: donorIds,
    all,
    reason,
  } = req.body || {};
  if (!runId) return bad(res, 400, 'run_id is required');

  try {
    const params = [runId];
    const where = [`run_id = $1`, `status = 'ACTIVE'`];
    if (Array.isArray(allocationIds) && allocationIds.length > 0) {
      params.push(allocationIds); where.push(`id = ANY($${params.length}::uuid[])`);
    }
    if (ownerId) { params.push(ownerId); where.push(`owner_worker_id = $${params.length}`); }
    if (ownerStationFilter) { params.push(ownerStationFilter); where.push(`owner_station = $${params.length}`); }
    if (station) { params.push(station); where.push(`station = $${params.length}`); }
    if (category) { params.push(category); where.push(`category = $${params.length}`); }
    if (Array.isArray(donorIds) && donorIds.length > 0) {
      params.push(donorIds.map(Number).filter(Number.isInteger));
      where.push(`donor_id = ANY($${params.length}::int[])`);
    }
    if (!all && !allocationIds?.length && !ownerId && !ownerStationFilter && !station && !category && !donorIds?.length) {
      return bad(res, 400, 'Choose what to revert (all, donor_ids, owner, station or category)');
    }

    const client = await db._pool.connect();
    try {
      await client.query('BEGIN');
      const affected = await client.query(
        `SELECT id, donor_id, ngo_id, owner_worker_id, owner_station, station
           FROM monthly_allocations
          WHERE ${where.join(' AND ')}`,
        params,
      );
      if (affected.rows.length === 0) {
        await client.query('COMMIT');
        return res.json({ reverted: 0 });
      }
      await client.query(
        `UPDATE monthly_allocations
            SET status = 'REVOKED', revoked_at = now(), revoked_by = $${params.length + 1},
                revoke_reason = $${params.length + 2}
          WHERE ${where.join(' AND ')}`,
        [...params, req.user?.id || null, reason || 'manual revert'],
      );
      const values = affected.rows.map(r => ({
        allocation_id: r.id, donor_id: r.donor_id, ngo_id: r.ngo_id,
        from_owner: r.owner_worker_id,
        from_station: r.owner_station,
        to_station: r.station,
      }));
      await client.query(
        `INSERT INTO monthly_allocation_events
           (allocation_id, run_id, event, donor_id, ngo_id, from_owner,
            from_station, to_station, actor, note)
         SELECT x.allocation_id::uuid, $1, 'REVERTED', x.donor_id, x.ngo_id,
                x.from_owner::uuid, x.from_station, x.to_station, $2, $3
           FROM jsonb_to_recordset($4::jsonb) AS x(
             allocation_id text, donor_id int, ngo_id uuid, from_owner uuid,
             from_station text, to_station text
           )`,
        [runId, req.user?.id || null, reason || 'manual revert', JSON.stringify(values)],
      );
      await client.query(
        `UPDATE monthly_runs r
            SET status = CASE WHEN EXISTS (
                  SELECT 1 FROM monthly_allocations a
                   WHERE a.run_id = r.id AND a.status = 'ACTIVE'
                ) THEN 'ASSIGNED' ELSE 'GENERATED' END,
                updated_at = now()
          WHERE r.id = $1`,
        [runId],
      );
      await client.query('COMMIT');
      bustStationCache();
      return res.json({ reverted: affected.rows.length });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

// ─── FRO queue ───────────────────────────────────────────────────────────────

export const getMyMonthlyAssigned = async (req, res) => {
  try {
    const workerId = req.user.id;
    const month = String(req.query.month || istMonthKey()).slice(0, 7);
    if (!MONTH_RE.test(month)) return bad(res, 400, 'Invalid month');
    const assignmentId = req.query.assignment_id ? Number(req.query.assignment_id) : null;

    // Station scope = permanent stations + live temporary full-station grants.
    // A temp grant now includes the station's monthly queue, not only its
    // normal leads. Legacy tier grants are treated as full-station here because
    // the tier split has been retired from the grant UI.
    const { rows: permRows } = await db._pool.query(
      'SELECT ngo_id, station FROM fro_station_assignments WHERE fro_worker_id = $1',
      [workerId],
    );
    const grants = await getActiveGrants(workerId).catch(() => []);
    const pairMap = new Map();
    for (const p of permRows || []) {
      if (p.ngo_id && p.station) pairMap.set(`${p.ngo_id}|${String(p.station).trim()}`, true);
    }
    for (const g of grants || []) {
      if (g.ngo_id && g.station) pairMap.set(`${g.ngo_id}|${String(g.station).trim()}`, true);
    }
    if (pairMap.size === 0) return res.json([]);
    const pairs = [...pairMap.keys()].map((k) => {
      const idx = k.indexOf('|');
      return { ngo_id: k.slice(0, idx), station: k.slice(idx + 1) };
    });
    const ngoArr = pairs.map(p => p.ngo_id);
    const stationArr = pairs.map(p => p.station);
    const params = [month, ngoArr, stationArr];
    let extra = '';
    if (assignmentId) {
      params.push(assignmentId);
      extra = ` AND a.assignment_id = $${params.length}`;
    }
    const { rows } = await db._pool.query(
      `SELECT a.id AS allocation_id, a.donor_id, a.assignment_id, a.ngo_id,
              a.station, a.category, a.assigned_at, a.owner_station, a.owner_worker_id,
              s.receipt_count, s.total_amount, s.avg_amount, s.gap_months,
              s.frequency_label, s.active, s.last_receipt_date,
              d.name AS donor_name, d.mobile_number, d.mobile_2, d.city,
              d.donor_type, n.code AS ngo_code, n.name AS ngo_name,
              fa.status AS assignment_status
         FROM monthly_allocations a
         JOIN monthly_runs r ON r.id = a.run_id
         JOIN unnest($2::uuid[], $3::text[]) AS sc(ngo_id, station)
           ON sc.ngo_id = a.ngo_id AND sc.station = a.owner_station
         JOIN monthly_snapshot s ON s.run_id = a.run_id AND s.donor_id = a.donor_id
         JOIN donor_profiles d ON d.id = a.donor_id
         JOIN ngos n ON n.id = a.ngo_id
         LEFT JOIN fro_assignments fa ON fa.id = a.assignment_id
        WHERE a.status = 'ACTIVE' AND r.month = $1${extra}
        ORDER BY a.station, a.category, d.name`,
      params,
    );
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};

// ─── Monthly Donor Audit / Root List ─────────────────────────────────────────
// The full monthly book is rebuilt from receipts with the same definition the
// root monthly.xlsx uses:
//   • at least 2 lifetime donations in this NGO
//   • average gap between donations rounds to 1 month (30.4375 days/month)
//   • category from average amount per receipt
// The allocation run is stricter: it keeps only Active donors (last donation
// within the last 12 completed months) that have a live station, are not DND,
// and are not on an excluded fresh-data station. This endpoint returns the full
// book plus the reason each donor is missing from the run, so 437 vs 1,248 is
// explainable instead of looking like missing data.
const CATEGORY_KEYS = ['premium', 'high', 'medium', 'low', 'below'];
const emptyCategoryCounts = () => CATEGORY_KEYS.reduce((m, k) => ({ ...m, [k]: 0 }), {});
const categoryCounts = (rows) => rows.reduce((m, r) => {
  m[r.category] = (m[r.category] || 0) + 1;
  return m;
}, emptyCategoryCounts());

export const getMonthlyDonorReport = async (req, res) => {
  try {
    const month = String(req.query.month || istMonthKey()).slice(0, 7);
    const ngoId = String(req.query.ngo_id || '').trim();
    if (!MONTH_RE.test(month)) return bad(res, 400, 'month must be YYYY-MM');
    if (!ngoId) return bad(res, 400, 'ngo_id is required');

    const ngo = await resolveNgo(ngoId);
    if (!ngo) return bad(res, 404, 'NGO not found');

    const [y, m] = month.split('-').map(Number);
    // The last 12 COMPLETED calendar months before the selected month, matching
    // the sheet's "2025-12 to 2026-11" window for a December run.
    const windowEnd = new Date(Date.UTC(y, m - 1, 1));
    const windowStart = new Date(Date.UTC(y, m - 13, 1));
    const windowStartStr = windowStart.toISOString().slice(0, 10);
    const windowEndStr = windowEnd.toISOString().slice(0, 10);

    const [{ rows: stats }, { rows: assignmentRows }, { rows: dndRows }] = await Promise.all([
      db._pool.query(
        `SELECT r.donor_id,
                p.name AS donor_name, p.mobile_number, p.mobile_2, p.city,
                count(*)::int AS cnt,
                sum(r.amount)::numeric AS total,
                min(r.receipt_date) AS first_date,
                max(r.receipt_date) AS last_date,
                count(*) FILTER (WHERE r.receipt_date >= $2::date AND r.receipt_date < $3::date)::int AS last12_count,
                count(DISTINCT date_trunc('month', r.receipt_date))
                  FILTER (WHERE r.receipt_date >= $2::date AND r.receipt_date < $3::date)::int AS months12
           FROM receipts r
           LEFT JOIN donor_profiles p ON p.id = r.donor_id
          WHERE lower(r.project_id) = lower($1)
            AND r.voided_at IS NULL
            AND r.amount > 0
            AND r.donor_id IS NOT NULL
          GROUP BY r.donor_id, p.name, p.mobile_number, p.mobile_2, p.city`,
        [ngo.code, windowStartStr, windowEndStr],
      ),
      db._pool.query(
        `SELECT DISTINCT ON (fa.donor_id)
                fa.donor_id, fa.station, fa.fro_worker_id, w.name AS fro_name
           FROM fro_assignments fa
           LEFT JOIN workers w ON w.id = fa.fro_worker_id
          WHERE fa.ngo_id = $1
            AND (fa.status IS NULL OR fa.status <> 'reassigned')
          ORDER BY fa.donor_id, fa.assigned_at DESC NULLS LAST, fa.id DESC`,
        [ngoId],
      ),
      db._pool.query(
        `SELECT donor_id FROM donor_dnd
          WHERE ngo_id = $1 AND released_at IS NULL`,
        [ngoId],
      ),
    ]);

    const assignmentByDonor = new Map();
    for (const a of assignmentRows || []) assignmentByDonor.set(a.donor_id, a);
    const dndSet = new Set((dndRows || []).map(r => r.donor_id));

    const { rows: runRows } = await db._pool.query(
      `SELECT id, status, created_at FROM monthly_runs
        WHERE month = $1 AND ngo_id = $2`,
      [month, ngoId],
    );
    const run = runRows[0] || null;
    let snapshotRows = [];
    if (run) {
      const { rows } = await db._pool.query(
        `SELECT donor_id, category, assignment_id, station
           FROM monthly_snapshot WHERE run_id = $1`,
        [run.id],
      );
      snapshotRows = rows || [];
    }
    const runByDonor = new Map(snapshotRows.map(r => [r.donor_id, r]));

    const cutoff = windowStart.getTime();
    const monthly = [];
    for (const s of stats || []) {
      const cnt = Number(s.cnt) || 0;
      if (cnt < 2) continue;
      const first = s.first_date ? new Date(s.first_date).getTime() : null;
      const last = s.last_date ? new Date(s.last_date).getTime() : null;
      if (!first || !last || last <= first) continue;
      const gap = (last - first) / DAY_MS / AVG_DAYS_IN_MONTH / (cnt - 1);
      // Monthly = one donation per month or more often. Sub-monthly donors are
      // explicitly part of the book, and so are inactive monthly donors — the
      // FRO can call them to reactivate them.
      if (gap > 1.5) continue;

      const total = Number(s.total) || 0;
      const avg = cnt > 0 ? total / cnt : 0;
      const a = assignmentByDonor.get(s.donor_id);
      const station = a?.station || '';
      const active = last >= cutoff;
      const dnd = dndSet.has(s.donor_id);
      const excluded = isExcludedStation(station);
      const eligible = !!station && !dnd && !excluded;
      const inRun = runByDonor.has(s.donor_id);

      let reason = '';
      if (!inRun) {
        if (dnd) reason = 'dnd';
        else if (!station) reason = 'no_station';
        else if (excluded) reason = 'excluded_station';
        else if (!run) reason = 'no_run';
        else reason = 'not_in_snapshot';
      }

      monthly.push({
        donor_id: s.donor_id,
        donor_name: s.donor_name || 'Unknown',
        mobile_number: s.mobile_number || '',
        mobile_2: s.mobile_2 || '',
        city: s.city || '',
        station,
        fro_name: a?.fro_name || '',
        category: categoryOf(avg),
        status: active ? 'Active' : 'Inactive',
        active,
        dnd,
        excluded,
        eligible,
        in_run: inRun,
        reason,
        receipt_count: cnt,
        total_amount: Number(total.toFixed(2)),
        avg_amount: Number(avg.toFixed(2)),
        avg_gap_days: Number(((last - first) / DAY_MS / Math.max(1, cnt - 1)).toFixed(1)),
        gap_months: Number(gap.toFixed(2)),
        first_receipt_date: s.first_date ? String(s.first_date).slice(0, 10) : null,
        last_receipt_date: s.last_date ? String(s.last_date).slice(0, 10) : null,
        last12_count: Number(s.last12_count) || 0,
        months12: Number(s.months12) || 0,
      });
    }

    monthly.sort((a, b) => (Number(b.active) - Number(a.active))
      || (CATEGORY_KEYS.indexOf(a.category) - CATEGORY_KEYS.indexOf(b.category))
      || String(b.last_receipt_date || '').localeCompare(String(a.last_receipt_date || ''))
      || String(a.donor_name).localeCompare(String(b.donor_name)));

    const activeRows = monthly.filter(d => d.active);
    const eligibleRows = monthly.filter(d => d.eligible);
    const inRunRows = monthly.filter(d => d.in_run);
    const reasonCounts = monthly.reduce((m, d) => {
      if (d.reason) m[d.reason] = (m[d.reason] || 0) + 1;
      return m;
    }, {});

    // Age of the inactive book, measured from the selected month: how long ago
    // did each inactive monthly donor last give? This is what makes the
    // "inactive" number tangible (12–24 / 24–36 / 36+ months).
    const monthStartMs = windowEnd.getTime();
    const inactiveBuckets = { '12_24': 0, '24_36': 0, '36_plus': 0 };
    for (const d of monthly) {
      if (d.active || !d.last_receipt_date) continue;
      const months = (monthStartMs - new Date(d.last_receipt_date).getTime()) / DAY_MS / AVG_DAYS_IN_MONTH;
      if (months <= 24) inactiveBuckets['12_24'] += 1;
      else if (months <= 36) inactiveBuckets['24_36'] += 1;
      else inactiveBuckets['36_plus'] += 1;
    }

    return res.json({
      ngo: { id: ngo.id, code: ngo.code, name: ngo.name },
      month,
      window: { from: windowStartStr, to: windowEndStr },
      run: run ? { id: run.id, status: run.status, created_at: run.created_at } : null,
      run_snapshot_total: snapshotRows.length,
      totals: {
        monthly: monthly.length,
        active: activeRows.length,
        inactive: monthly.length - activeRows.length,
        eligible: eligibleRows.length,
        in_run: inRunRows.length,
        run_snapshot_total: snapshotRows.length,
      },
      categories: {
        monthly: categoryCounts(monthly),
        active: categoryCounts(activeRows),
        eligible: categoryCounts(eligibleRows),
        in_run: categoryCounts(inRunRows),
      },
      reasons: reasonCounts,
      inactive_buckets: inactiveBuckets,
      donors: monthly,
    });
  } catch (e) {
    return res.status(500).json({ message: e.message });
  }
};
