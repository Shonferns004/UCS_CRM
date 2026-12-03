import db from '../config/db.js';
import { istMonthKey } from '../utils/ist.js';
import { calculateAutoTarget, monthsSinceJoining, autoTargetMonthLabel } from '../services/froAutoTarget.js';

// ─── Reactivation Master Plan ─────────────────────────────────────────────────
//
// One row per station (+ its FRO) answering:
//   • how many donors are inactive and how are they spread across donation
//     frequencies (monthly, 2-month, quarterly, …)
//   • how many of those inactive donors can realistically be reactivated
//   • what that is worth in ₹, and whether it covers the FRO's monthly target
//   • what a FAIR workload looks like: a low-target station must not be handed
//     every inactive donor, so each station only carries the donors it needs to
//     hit its target; the rest are marked "move out" for higher-capacity
//     stations ("take in").
//
// This is read-only. Nothing is assigned here — the numbers are a plan the NGO
// admin can act on through Station Transfer.

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86400000;
const AVG_DAYS_IN_MONTH = 30.4375;

// Stations that are fresh-data only. They are kept in the plan (they still have
// a target and a FRO) but flagged, because the monthly programme normally
// excludes them.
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

// Mirrors the label the FRO monthly book uses, so a station plan speaks the
// same language as the lists the FRO actually works.
const frequencyLabel = (gap) => {
  const g = Number(gap) || 1;
  if (g < 0.75) return 'Sub-Monthly Donor';
  const n = Math.max(1, Math.round(g));
  if (n >= 13) return 'More Than Yearly';
  if (n === 3) return 'Quarterly Donor (3 Months)';
  if (n === 6) return 'Half-Yearly Donor (6 Months)';
  if (n === 12) return 'Yearly Donor (12 Months)';
  return `${n} Month Donor`;
};

const FREQ_BASE = {
  'Sub-Monthly Donor': 0.42,
  '1 Month Donor': 0.46,
  '2 Month Donor': 0.33,
  'Quarterly Donor (3 Months)': 0.23,
  'Half-Yearly Donor (6 Months)': 0.15,
  'Yearly Donor (12 Months)': 0.10,
  'More Than Yearly': 0.06,
  'One-Time Donor': 0.05,
};

const frequencyProbability = (label) => {
  if (FREQ_BASE[label] != null) return FREQ_BASE[label];
  const nMonth = /^(\d+) Month Donor$/.exec(String(label || ''));
  if (nMonth) return Math.max(0.09, 0.46 - (Number(nMonth[1]) - 1) * 0.036);
  return 0.05;
};

// A donor who last gave 4 years ago is much harder to bring back than one who
// just crossed the 12-month line, even with the same frequency.
const recencyFactor = (monthsSinceLast) => {
  if (monthsSinceLast <= 18) return 1;
  if (monthsSinceLast <= 24) return 0.85;
  if (monthsSinceLast <= 36) return 0.6;
  if (monthsSinceLast <= 60) return 0.35;
  return 0.18;
};

const probabilityFor = ({ label, receiptCount, monthsSinceLast }) => {
  const loyalty = Math.min(1.15, 1 + Math.max(0, Number(receiptCount || 2) - 2) * 0.01);
  const p = frequencyProbability(label) * recencyFactor(monthsSinceLast) * loyalty;
  return Math.min(0.55, Math.max(0.01, p));
};

const bucketOf = (label) => {
  if (label === 'Sub-Monthly Donor' || label === '1 Month Donor') return 'monthly';
  if (label === '2 Month Donor') return 'two_month';
  if (label === 'Quarterly Donor (3 Months)') return 'quarterly';
  if (label === 'Half-Yearly Donor (6 Months)') return 'half_yearly';
  if (label === 'Yearly Donor (12 Months)') return 'yearly';
  if (label === 'More Than Yearly') return 'more_yearly';
  return 'other';
};

const bad = (res, status, message) => res.status(status).json({ message });

async function resolveNgo(ngoId) {
  const { rows } = await db._pool.query(
    'SELECT id, code, name FROM ngos WHERE id = $1',
    [ngoId],
  );
  return rows[0] || null;
}

export const getReactivationMaster = async (req, res) => {
  try {
    const month = String(req.query.month || istMonthKey()).slice(0, 7);
    const ngoId = String(req.query.ngo_id || '').trim();
    if (!MONTH_RE.test(month)) return bad(res, 400, 'month must be YYYY-MM');
    if (!ngoId) return bad(res, 400, 'ngo_id is required');

    const ngo = await resolveNgo(ngoId);
    if (!ngo) return bad(res, 404, 'NGO not found');

    const [y, m] = month.split('-').map(Number);
    // Last 12 completed calendar months before the selected month.
    const windowEnd = new Date(Date.UTC(y, m - 1, 1));
    const windowStart = new Date(Date.UTC(y, m - 13, 1));
    const windowStartStr = windowStart.toISOString().slice(0, 10);
    const windowEndStr = windowEnd.toISOString().slice(0, 10);
    const monthStartMs = windowEnd.getTime();

    // Last 3 completed months — the actual run-rate behind the suggested target.
    const recentStart = new Date(Date.UTC(y, m - 4, 1));
    const recentStartStr = recentStart.toISOString().slice(0, 10);

    const [{ rows: stats }, { rows: assignmentRows }, { rows: dndRows }, { rows: targetRows }, { rows: stationRows }, { rows: workerRows }] = await Promise.all([
      db._pool.query(
        `SELECT r.donor_id,
                count(*)::int AS cnt,
                sum(r.amount)::numeric AS total,
                min(r.receipt_date) AS first_date,
                max(r.receipt_date) AS last_date,
                COALESCE(sum(r.amount) FILTER (
                  WHERE r.receipt_date >= $2::date AND r.receipt_date < $3::date
                ), 0)::numeric AS recent_amount
           FROM receipts r
          WHERE lower(r.project_id) = lower($1)
            AND r.voided_at IS NULL
            AND r.amount > 0
            AND r.donor_id IS NOT NULL
          GROUP BY r.donor_id`,
        [ngo.code, recentStartStr, windowEndStr],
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
      // The FRO's target for this month, else the most recent earlier month
      // (same "carried forward" behaviour the FRO's own panel shows).
      db._pool.query(
        `SELECT DISTINCT ON (fro_worker_id)
                fro_worker_id, target_amount, month
           FROM fro_monthly_targets
          WHERE ngo_id = $1 AND month <= $2::date
          ORDER BY fro_worker_id, month DESC`,
        [ngoId, `${month}-01`],
      ),
      // Every station this NGO has, so the sheet includes stations that
      // currently have no donors as well.
      db._pool.query(
        `SELECT fsa.station, fsa.fro_worker_id, w.name AS fro_name
           FROM fro_station_assignments fsa
           LEFT JOIN workers w ON w.id = fsa.fro_worker_id
          WHERE fsa.ngo_id = $1`,
        [ngoId],
      ),
      // Joining date + latest salary, used for the first-three-months auto
      // target when HR has not entered a target row yet.
      db._pool.query(
        `SELECT w.id, w.created_at,
                (SELECT sh.salary FROM salary_history sh
                  WHERE sh.worker_id = w.id AND sh.from_month <= $2::date
                  ORDER BY sh.from_month DESC LIMIT 1) AS salary
           FROM workers w
          WHERE w.id IN (
            SELECT fro_worker_id FROM fro_station_assignments
             WHERE ngo_id = $1 AND fro_worker_id IS NOT NULL
          )`,
        [ngoId, `${month}-01`],
      ),
    ]);

    const assignmentByDonor = new Map();
    for (const a of assignmentRows || []) assignmentByDonor.set(a.donor_id, a);
    const dndSet = new Set((dndRows || []).map(r => r.donor_id));
    const workerInfo = new Map();
    for (const w of workerRows || []) workerInfo.set(w.id, w);
    const targetByWorker = new Map();
    for (const t of targetRows || []) {
      targetByWorker.set(t.fro_worker_id, {
        target: Number(t.target_amount) || 0,
        source_month: t.month ? String(t.month).slice(0, 7) : null,
      });
    }

    // station + FRO key. Donor assignments win; the station table fills in FROs
    // for stations that currently have no donors.
    const groups = new Map();
    const ensureGroup = (station, froWorkerId, froName) => {
      const st = String(station || '').trim() || 'UNASSIGNED';
      const key = `${st}|${froWorkerId || ''}`;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          station: st,
          fro_worker_id: froWorkerId || null,
          fro_name: froName || '',
          fro_names: new Set(),
          target: 0,
          target_source_month: null,
          target_reason: froWorkerId ? 'missing' : 'no_fro',
          target_auto_month: null,
          target_set: false,
          excluded_station: isExcludedStation(st),
          donors: 0,
          active: 0,
          inactive: 0,
          dnd: 0,
          pool: 0,
          predicted_all: 0,
          value_all: 0,
          active_value: 0,
          recent_value: 0,
          avg_amount_sum: 0,
          avg_amount_n: 0,
          buckets: { monthly: 0, two_month: 0, quarterly: 0, half_yearly: 0, yearly: 0, more_yearly: 0, other: 0 },
        });
      }
      const g = groups.get(key);
      if (froName) g.fro_names.add(froName);
      return g;
    };

    for (const s of stationRows || []) ensureGroup(s.station, s.fro_worker_id, s.fro_name);

    for (const s of stats || []) {
      const cnt = Number(s.cnt) || 0;
      if (cnt < 1) continue;
      const first = s.first_date ? new Date(s.first_date).getTime() : null;
      const last = s.last_date ? new Date(s.last_date).getTime() : null;
      if (!last) continue;

      const a = assignmentByDonor.get(s.donor_id);
      const g = ensureGroup(a?.station, a?.fro_worker_id, a?.fro_name);

      const total = Number(s.total) || 0;
      const avg = total / cnt;
      const gap = (cnt >= 2 && first && last > first)
        ? (last - first) / DAY_MS / AVG_DAYS_IN_MONTH / (cnt - 1)
        : null;
      const label = cnt >= 2 && gap != null ? frequencyLabel(gap) : 'One-Time Donor';
      const active = last >= windowStart.getTime();
      const monthsSinceLast = (monthStartMs - last) / DAY_MS / AVG_DAYS_IN_MONTH;

      g.donors += 1;
      g.avg_amount_sum += avg;
      g.avg_amount_n += 1;
      g.recent_value += Number(s.recent_amount) || 0;
      if (active) {
        // Expected collection from this donor in the selected month, based on
        // their own rhythm (average amount spread over the gap). One-time
        // donors are spread over a year so a single large gift cannot inflate
        // the whole station's baseline.
        const months = cnt >= 2 && gap != null && gap > 0 ? gap : 12;
        g.active_value += avg / Math.max(1, months);
        g.active += 1;
        continue;
      }

      g.inactive += 1;
      const isDnd = dndSet.has(s.donor_id);
      if (isDnd) { g.dnd += 1; continue; }

      // Pool = inactive, contactable donors. "move out" logic then decides how
      // many of them this station should actually work.
      g.pool += 1;
      g.buckets[bucketOf(label)] += 1;
      const p = probabilityFor({ label, receiptCount: cnt, monthsSinceLast });
      g.predicted_all += p;
      g.value_all += p * avg;
    }

    // Attach targets with provenance:
    //   1. a stored row for this/earlier month wins (HR/Accounts edit),
    //   2. else the first-three-months salary-based auto target,
    //   3. else it is genuinely missing (or the station has no FRO at all).
    for (const g of groups.values()) {
      const t = g.fro_worker_id ? targetByWorker.get(g.fro_worker_id) : null;
      const info = g.fro_worker_id ? workerInfo.get(g.fro_worker_id) : null;
      if (t && t.target > 0) {
        g.target = t.target;
        g.target_source_month = t.source_month;
        g.target_reason = 'set';
      } else if (info?.created_at) {
        const months = monthsSinceJoining(info.created_at, new Date());
        const auto = calculateAutoTarget(Number(info.salary) || 0, months);
        if (auto != null && auto > 0) {
          g.target = auto;
          g.target_reason = 'auto';
          g.target_auto_month = autoTargetMonthLabel(months);
        } else {
          g.target = 0;
          g.target_reason = 'missing';
        }
      } else {
        g.target = 0;
        g.target_reason = g.fro_worker_id ? 'missing' : 'no_fro';
      }
      g.target_set = g.target > 0;
    }

    const list = [...groups.values()].map(g => {
      const pool = g.pool;
      const predAll = g.predicted_all;
      const valueAll = g.value_all;
      const conversion = pool > 0 ? predAll / pool : 0;
      const avgPerReactivation = predAll > 0 ? valueAll / predAll : 0;
      const avgAmount = g.avg_amount_n > 0 ? g.avg_amount_sum / g.avg_amount_n : 0;
      // How many reactivations the target actually needs. Null means "no target
      // set" — shown as such instead of pretending every donor is needed.
      // How many reactivations the target still needs after the active base's
      // expected collection. Null means "no target set".
      const remaining = Math.max(0, (Number(g.target) || 0) - g.active_value);
      const need = g.target_set && avgPerReactivation > 0
        ? Math.ceil(remaining / avgPerReactivation)
        : (g.target_set ? 0 : null);
      return {
        ...g,
        fro_names: [...g.fro_names],
        fro_name: g.fro_name || [...g.fro_names][0] || 'Unassigned',
        avg_amount: Number(avgAmount.toFixed(2)),
        active_value: Number(g.active_value.toFixed(2)),
        conversion_rate: Number(conversion.toFixed(4)),
        avg_per_reactivation: Number(avgPerReactivation.toFixed(2)),
        predicted_all: Number(predAll.toFixed(2)),
        value_all: Number(valueAll.toFixed(2)),
        reactivations_needed: need,
        suggested_load: need == null ? 0 : Math.min(pool, need),
        recent_3m_value: Number(g.recent_value.toFixed(2)),
        recent_monthly: Number((g.recent_value / 3).toFixed(2)),
        // Suggested target is a balanced revision:
        //   • last 3 completed months' actual average + 10% (real run-rate), OR
        //   • 70% of the target already set, whichever is higher.
        // So a low recent month cannot slash an established target to almost
        // nothing, while a big dormant pool cannot inflate it either.
        suggested_target: g.fro_worker_id
          ? (() => {
            const runRate = g.recent_value > 0 ? (g.recent_value / 3) * 1.1 : g.active_value * 1.05;
            const floor = g.target_set ? g.target * 0.7 : 0;
            const value = Math.max(runRate, floor);
            return value > 0 ? Math.max(5000, Math.round(value / 5000) * 5000) : 0;
          })()
          : 0,
      };
    });

    let surplus = 0;
    for (const g of list) {
      const needed = g.reactivations_needed;
      // With a target, the station only works the donors needed to reach it.
      // Without a target there is nothing to balance against, so it stays at 0
      // and is flagged — otherwise the biggest inactive pool would silently
      // land on whichever station happens to have no target set.
      const plannedLoad = needed == null ? 0 : Math.min(g.pool, needed);
      const rate = g.conversion_rate;
      const perReactivation = g.avg_per_reactivation;
      g.planned_load = Math.max(0, plannedLoad);
      g.move_out = Math.max(0, g.pool - g.planned_load);
      g.take_in = needed == null ? 0 : Math.max(0, needed - g.pool);
      g.predicted_reactivations = Number((g.planned_load * rate).toFixed(1));
      g.predicted_collection = Number((g.active_value + g.predicted_reactivations * perReactivation).toFixed(2));
      g.gap = Number((g.target - g.predicted_collection).toFixed(2));
      g.excess_pool = needed == null ? 0 : Math.max(0, g.pool - needed);
      g.severity = !g.target_set ? 'no_target'
        : g.gap > 0 ? 'short'
          : g.gap < 0 ? 'covered'
            : 'on_track';
      surplus += g.move_out;
    }

    list.sort((a, b) => {
      if (a.station === 'UNASSIGNED') return 1;
      if (b.station === 'UNASSIGNED') return -1;
      return String(a.station).localeCompare(String(b.station));
    });

    const sum = (arr, key) => arr.reduce((s, x) => s + (Number(x[key]) || 0), 0);
    // Suggested targets are per FRO, not per station: a FRO who owns several
    // stations has one run-rate. Summing per-station suggestions would count
    // the same person's target more than once.
    const runByFro = new Map();
    for (const x of list) {
      if (!x.fro_worker_id) continue;
      const cur = runByFro.get(x.fro_worker_id) || { run: 0, target: 0 };
      cur.run += Number(x.recent_monthly) || 0;
      cur.target = Math.max(cur.target, Number(x.target) || 0);
      runByFro.set(x.fro_worker_id, cur);
    }
    const suggestedTotal = [...runByFro.values()].reduce((s, { run, target }) => {
      const runRate = run > 0 ? run * 1.1 : 0;
      const floor = target > 0 ? target * 0.7 : 0;
      const value = Math.max(runRate, floor);
      return s + (value > 0 ? Math.max(5000, Math.round(value / 5000) * 5000) : 0);
    }, 0);
    const summary = {
      stations: list.filter(x => x.station !== 'UNASSIGNED').length,
      target_total: sum(list, 'target'),
      suggested_target_total: suggestedTotal,
      donors: sum(list, 'donors'),
      active: sum(list, 'active'),
      inactive: sum(list, 'inactive'),
      dnd: sum(list, 'dnd'),
      pool: sum(list, 'pool'),
      active_value: Number(sum(list, 'active_value').toFixed(2)),
      planned_load: sum(list, 'planned_load'),
      move_out: sum(list, 'move_out'),
      take_in: sum(list, 'take_in'),
      predicted_reactivations: Number(sum(list, 'predicted_reactivations').toFixed(1)),
      predicted_collection: Number(sum(list, 'predicted_collection').toFixed(2)),
      predicted_all_total: Number(sum(list, 'predicted_all').toFixed(1)),
      value_all_total: Number(sum(list, 'value_all').toFixed(2)),
      gap: Number(sum(list, 'gap').toFixed(2)),
      conversion_rate: sum(list, 'pool') > 0
        ? Number((sum(list, 'predicted_all') / sum(list, 'pool')).toFixed(4))
        : 0,
      unassigned_pool: list
        .filter(x => x.station === 'UNASSIGNED')
        .reduce((s, x) => s + (Number(x.pool) || 0), 0),
      surplus_pool: surplus,
      no_target_stations: list.filter(x => !x.target_set && x.station !== 'UNASSIGNED').length,
    };

    return res.json({
      ngo: { id: ngo.id, code: ngo.code, name: ngo.name },
      month,
      window: { from: windowStartStr, to: windowEndStr },
      model: {
        version: 'v1',
        note: 'Frequency-based reactivation probability × recency of the last donation, weighted by receipt loyalty. Stations are loaded only up to the donors needed for their target; surplus inactive donors are marked to move out.',
        frequency_probability: FREQ_BASE,
      },
      summary,
      stations: list,
    });
  } catch (e) {
    console.error('[reactivation-master]', e);
    return res.status(500).json({ message: e.message || 'Failed to build the master plan' });
  }
};
