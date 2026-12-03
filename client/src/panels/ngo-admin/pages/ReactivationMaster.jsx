import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, RefreshCw, Sparkles } from 'lucide-react'
import * as XLSX from 'xlsx'
import { apiGet } from '../api/auth'
import { toast } from '../../../components/Toast'
import { istMonthKey } from '../../../utils/istDate'

const ngoCode = (n) => String(n?.code || n?.name || '').toUpperCase()
const nf = (v) => Number(v || 0).toLocaleString('en-IN')
const inr = (v) => `\u20B9${Math.round(Number(v) || 0).toLocaleString('en-IN')}`
const pct = (v) => `${(Number(v || 0) * 100).toFixed(1)}%`

const STATUS_META = {
  short: { label: 'Gap', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  covered: { label: 'Covered', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
  on_track: { label: 'On track', color: '#0369a1', bg: '#eff6ff', border: '#bfdbfe' },
  no_target: { label: 'No target', color: '#64748b', bg: '#f8fafc', border: '#e2e8f0' },
}
const statusMeta = (k) => STATUS_META[k] || STATUS_META.no_target
const targetReason = (r) => r.target_reason === 'set'
  ? `Set${r.target_source_month ? ` · ${r.target_source_month}` : ''}`
  : r.target_reason === 'auto'
    ? `Auto${r.target_auto_month ? ` · ${r.target_auto_month}` : ''}`
    : r.target_reason === 'no_fro'
      ? 'No FRO assigned'
      : 'Not set'

function StatCard({ label, value, sub, tone = '#0f172a', bg = '#fff', border = '#e5e7eb' }) {
  return (
    <div style={{ flex: 1, minWidth: 150, background: bg, border: `1px solid ${border}`, borderRadius: 12, padding: '14px 16px' }}>
      <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.05em', textTransform: 'uppercase', color: '#64748b' }}>{label}</div>
      <div style={{ fontSize: 23, fontWeight: 800, color: tone, marginTop: 4 }}>{value}</div>
      {sub ? <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
}

function StatusBadge({ row }) {
  const m = statusMeta(row.severity)
  const label = row.severity === 'short' ? `Short ${inr(Math.max(0, row.gap))}`
    : row.severity === 'covered' ? `+${inr(Math.abs(row.gap))} covered`
      : m.label
  return (
    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 20, fontSize: 10.5, fontWeight: 700, color: m.color, background: m.bg, border: `1px solid ${m.border}`, whiteSpace: 'nowrap' }}>
      {label}
    </span>
  )
}

const EXCEL_COLUMNS = [
  ['NGO', (r) => r.ngo_code],
  ['Station', (r) => r.station],
  ['FRO', (r) => r.fro_name],
  ['Monthly Target', (r) => r.target],
  ['Target Reason', (r) => targetReason(r)],
  ['Suggested Target', (r) => r.suggested_target],
  ['Last 3M Collected', (r) => r.recent_3m_value],
  ['Monthly Run-rate', (r) => r.recent_monthly],
  ['Target Source Month', (r) => r.target_source_month || ''],
  ['Total Donors', (r) => r.donors],
  ['Active', (r) => r.active],
  ['Active Baseline (month)', (r) => r.active_value],
  ['Inactive', (r) => r.inactive],
  ['DND (inactive)', (r) => r.dnd],
  ['Inactive Pool (workable)', (r) => r.pool],
  ['Inactive Monthly', (r) => r.buckets?.monthly || 0],
  ['Inactive 2-Month', (r) => r.buckets?.two_month || 0],
  ['Inactive Quarterly', (r) => r.buckets?.quarterly || 0],
  ['Inactive Half-Yearly', (r) => r.buckets?.half_yearly || 0],
  ['Inactive Yearly', (r) => r.buckets?.yearly || 0],
  ['Inactive More-Than-Yearly', (r) => r.buckets?.more_yearly || 0],
  ['Other / One-time', (r) => r.buckets?.other || 0],
  ['Avg Donation', (r) => r.avg_amount],
  ['Reactivation Probability', (r) => r.conversion_rate],
  ['Needed Reactivations (target)', (r) => r.reactivations_needed],
  ['Predicted Reactivations (whole pool)', (r) => r.predicted_all],
  ['Reactivation Value (whole pool)', (r) => r.value_all],
  ['FAIR LOAD (work these)', (r) => r.planned_load],
  ['Move Out', (r) => r.move_out],
  ['Take In', (r) => r.take_in],
  ['Predicted Reactivations (fair load)', (r) => r.predicted_reactivations],
  ['Projected Collection (active base + fair load)', (r) => r.predicted_collection],
  ['Target Gap', (r) => r.gap],
  ['Status', (r) => (rowStatus(r))],
]

function rowStatus(r) {
  if (!r.target_set) return 'No target set'
  if (r.gap > 0) return 'Gap'
  if (r.gap < 0) return 'Covered'
  return 'On track'
}

function stationRows(res) {
  const code = ngoCode(res?.ngo)
  return (res?.stations || [])
    .filter(r => r.station !== 'UNASSIGNED')
    .map(r => ({ ...r, ngo_code: code }))
}

function sheetFor(res) {
  const rows = stationRows(res).map(r => {
    const obj = {}
    for (const [header, get] of EXCEL_COLUMNS) obj[header] = get(r)
    return obj
  })
  return XLSX.utils.json_to_sheet(rows)
}

export default function ReactivationMaster() {
  const [ngos, setNgos] = useState([])
  const [ngoId, setNgoId] = useState('')
  const [month, setMonth] = useState(istMonthKey())
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    let alive = true
    apiGet('/ngo-admin/ngos/all')
      .then(list => {
        if (!alive) return
        const usable = (Array.isArray(list) ? list : []).filter(n => ['BSCT', 'AFLF', 'MANN'].includes(ngoCode(n)))
        setNgos(usable)
        const first = usable.find(n => ngoCode(n) === 'BSCT') || usable[0]
        if (first) setNgoId(first.id)
      })
      .catch(e => { if (alive) setError(e?.message || 'Failed to load NGOs') })
    return () => { alive = false }
  }, [])

  const load = useCallback(async () => {
    if (!ngoId) return
    setLoading(true)
    setError('')
    try {
      const res = await apiGet(`/ngo-admin/reactivation-master?ngo_id=${encodeURIComponent(ngoId)}&month=${encodeURIComponent(month)}`)
      setData(res)
    } catch (e) {
      setError(e?.message || 'Failed to build the master plan')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [ngoId, month])

  useEffect(() => { load() }, [load])

  const selectedNgo = ngos.find(n => n.id === ngoId)
  const stations = useMemo(() => (data?.stations || []).filter(r => r.station !== 'UNASSIGNED'), [data])
  const unassigned = useMemo(() => (data?.stations || []).find(r => r.station === 'UNASSIGNED'), [data])

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase()
    return stations.filter(r => {
      if (statusFilter && r.severity !== statusFilter) return false
      if (!term) return true
      return String(r.station || '').toLowerCase().includes(term)
        || String(r.fro_name || '').toLowerCase().includes(term)
    })
  }, [stations, statusFilter, q])

  const summary = data?.summary || {}

  const exportExcel = async () => {
    if (!data?.stations?.length) { toast('Nothing to export', 'error'); return }
    setExporting(true)
    try {
      const wb = XLSX.utils.book_new()
      const summaryRows = [
        { Metric: 'NGO', Value: ngoCode(data.ngo) },
        { Metric: 'Month', Value: data.month },
        { Metric: 'Window', Value: `${data.window?.from} to ${data.window?.to}` },
        { Metric: 'Stations', Value: summary.stations },
        { Metric: 'Monthly target (all stations)', Value: summary.target_total },
        { Metric: 'Suggested targets (potential)', Value: summary.suggested_target_total },
        { Metric: 'Inactive pool (workable)', Value: summary.pool },
        { Metric: 'Reactivation potential (count)', Value: summary.predicted_all_total },
        { Metric: 'Reactivation potential (₹)', Value: summary.value_all_total },
        { Metric: 'Active baseline (month)', Value: summary.active_value },
        { Metric: 'FAIR LOAD (donors to work)', Value: summary.planned_load },
        { Metric: 'Move out (surplus)', Value: summary.move_out },
        { Metric: 'Take in (shortfall)', Value: summary.take_in },
        { Metric: 'Predicted reactivations', Value: summary.predicted_reactivations },
        { Metric: 'Projected collection (active + reactivation)', Value: summary.predicted_collection },
        { Metric: 'Gap to target', Value: summary.gap },
        { Metric: 'Unassigned pool', Value: summary.unassigned_pool },
        { Metric: 'Model', Value: data.model?.note },
      ]
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary')
      XLSX.utils.book_append_sheet(wb, sheetFor(data), 'Station Plan')
      XLSX.writeFile(wb, `reactivation-master-${ngoCode(data.ngo)}-${data.month}.xlsx`)
      toast('Master sheet downloaded', 'success')
    } catch (e) {
      toast(e?.message || 'Export failed', 'error')
    } finally {
      setExporting(false)
    }
  }

  const exportAll = async () => {
    if (ngos.length === 0) return
    setExporting(true)
    try {
      const wb = XLSX.utils.book_new()
      const allSummary = []
      for (const n of ngos) {
        const res = await apiGet(`/ngo-admin/reactivation-master?ngo_id=${encodeURIComponent(n.id)}&month=${encodeURIComponent(month)}`)
        const code = ngoCode(res.ngo)
        XLSX.utils.book_append_sheet(wb, sheetFor(res), `${code} Plan`.slice(0, 31))
        allSummary.push({
          NGO: code,
          Stations: res.summary?.stations,
          'Target Total': res.summary?.target_total,
          'Inactive Pool': res.summary?.pool,
          'Fair Load': res.summary?.planned_load,
          'Move Out': res.summary?.move_out,
          'Take In': res.summary?.take_in,
          'Predicted Reactivations': res.summary?.predicted_reactivations,
          'Predicted Collection': res.summary?.predicted_collection,
          Gap: res.summary?.gap,
        })
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allSummary), 'All NGOs')
      XLSX.writeFile(wb, `reactivation-master-all-${month}.xlsx`)
      toast('All NGOs master sheet downloaded', 'success')
    } catch (e) {
      toast(e?.message || 'Export failed', 'error')
    } finally {
      setExporting(false)
    }
  }

  const th = { textAlign: 'left', padding: '8px 9px', whiteSpace: 'nowrap', fontSize: 9.5, letterSpacing: '.03em', textTransform: 'uppercase', color: '#64748b', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }
  const td = { padding: '8px 9px', borderBottom: '1px solid #f1f5f9', fontSize: 12, verticalAlign: 'top' }
  const num = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }

  return (
    <div style={{ padding: '22px 24px 40px', maxWidth: 1800, margin: '0 auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 14, marginBottom: 16 }}>
        <div style={{ flex: 1, minWidth: 300 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <div style={{ width: 38, height: 38, borderRadius: 10, background: '#eef2ff', color: '#4338ca', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Sparkles size={20} /></div>
            <div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800, color: '#0f172a' }}>Reactivation Master Plan</h1>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                Station targets, FRO names, inactive donors and how many can realistically be reactivated — balanced so a low-target station is not loaded with the whole inactive book.
              </div>
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input type="month" value={month} onChange={e => setMonth(e.target.value || istMonthKey())}
            style={{ height: 36, padding: '0 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 13 }} />
          <select value={ngoId} onChange={e => setNgoId(e.target.value)}
            style={{ height: 36, padding: '0 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 13, fontWeight: 600 }}>
            {ngos.map(n => <option key={n.id} value={n.id}>{ngoCode(n)} — {n.name}</option>)}
          </select>
          <button type="button" className="btn" onClick={load} disabled={loading || !ngoId} style={{ height: 36, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> {loading ? 'Building…' : 'Refresh'}
          </button>
          <button type="button" className="btn" onClick={exportExcel} disabled={exporting || !data} style={{ height: 36, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <Download size={15} /> {exporting ? 'Working…' : 'Excel'}
          </button>
          <button type="button" className="btn" onClick={exportAll} disabled={exporting || ngos.length === 0} style={{ height: 36, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <Download size={15} /> All NGOs
          </button>
        </div>
      </div>

      {error ? (
        <div style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 12.5 }}>{error}</div>
      ) : null}

      {data ? (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <StatCard label="Stations" value={nf(summary.stations)} sub={`${ngoCode(data.ngo)} · ${data.month}`} />
            <StatCard label="Monthly targets" value={inr(summary.target_total)} sub={`${nf(summary.no_target_stations)} without a target · suggested ${inr(summary.suggested_target_total)}`} tone="#4338ca" />
            <StatCard label="Inactive pool" value={nf(summary.pool)} sub={`${nf(summary.inactive)} inactive · ${nf(summary.dnd)} DND excluded`} tone="#b45309" />
            <StatCard label="Fair load" value={nf(summary.planned_load)} sub={`Move out ${nf(summary.move_out)} · take in ${nf(summary.take_in)}`} tone="#0369a1" />
            <StatCard label="Reactivation potential" value={nf(summary.predicted_all_total)} sub={`${inr(summary.value_all_total)} if the whole pool is worked`} tone="#6d28d9" />
            <StatCard label="Plan reactivations" value={nf(summary.predicted_reactivations)} sub={`${pct(summary.conversion_rate)} expected conversion · fair load only`} tone="#15803d" />
            <StatCard label="Projected collection" value={inr(summary.predicted_collection)} sub={`${inr(summary.active_value)} active base + ${inr(Math.max(0, summary.predicted_collection - summary.active_value))} reactivation`} tone={summary.gap > 0 ? '#b91c1c' : '#15803d'} />
            <StatCard label="Target gap" value={inr(summary.gap)} sub={summary.gap > 0 ? 'still short after reactivation plan' : 'covered by base + reactivation'} tone={summary.gap > 0 ? '#b91c1c' : '#15803d'} />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 260px', minWidth: 220 }}>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search station or FRO…"
                style={{ width: '100%', height: 34, padding: '0 10px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 12.5 }} />
            </div>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
              style={{ height: 34, padding: '0 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', fontSize: 12.5, fontWeight: 600 }}>
              <option value="">All statuses</option>
              <option value="short">Gap</option>
              <option value="covered">Covered</option>
              <option value="no_target">No target</option>
            </select>
            <div style={{ fontSize: 11.5, color: '#64748b' }}>
              Showing {nf(rows.length)} of {nf(stations.length)} stations
            </div>
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={th}>Station</th>
                    <th style={th}>FRO</th>
                    <th style={{ ...th, textAlign: 'right' }}>Target</th>
                    <th style={{ ...th, textAlign: 'right' }}>Suggest ₹</th>
                    <th style={{ ...th, textAlign: 'right' }}>Donors</th>
                    <th style={{ ...th, textAlign: 'right' }}>Active</th>
                    <th style={{ ...th, textAlign: 'right' }}>Base ₹</th>
                    <th style={{ ...th, textAlign: 'right' }}>Inactive</th>
                    <th style={{ ...th, textAlign: 'right' }}>Pool</th>
                    <th style={{ ...th, textAlign: 'right' }}>Monthly</th>
                    <th style={{ ...th, textAlign: 'right' }}>2-Mo</th>
                    <th style={{ ...th, textAlign: 'right' }}>Qtr</th>
                    <th style={{ ...th, textAlign: 'right' }}>Other</th>
                    <th style={{ ...th, textAlign: 'right' }}>Conv.</th>
                    <th style={{ ...th, textAlign: 'right' }}>Predicted react.</th>
                    <th style={{ ...th, textAlign: 'right' }}>Reactivation ₹ (all)</th>
                    <th style={{ ...th, textAlign: 'right' }}>Fair load</th>
                    <th style={{ ...th, textAlign: 'right' }}>Move out</th>
                    <th style={{ ...th, textAlign: 'right' }}>Take in</th>
                    <th style={{ ...th, textAlign: 'right' }}>Plan react.</th>
                    <th style={{ ...th, textAlign: 'right' }}>Projected ₹ (base + plan)</th>
                    <th style={{ ...th, textAlign: 'right' }}>Gap</th>
                    <th style={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.key} style={{ background: r.severity === 'short' ? '#fffdf7' : r.severity === 'no_target' ? '#fcfcfd' : '#fff' }}>
                      <td style={{ ...td, fontWeight: 800, whiteSpace: 'nowrap' }}>
                        {r.station}
                        {r.excluded_station ? <span title="Fresh-data station — normally excluded from the monthly programme" style={{ marginLeft: 5, fontSize: 9, color: '#b45309' }}>FRESH</span> : null}
                      </td>
                      <td style={{ ...td, whiteSpace: 'nowrap', color: '#475569' }}>{r.fro_name}</td>
                      <td style={num}>
                        {r.target_set ? inr(r.target) : <span style={{ color: '#b45309' }}>—</span>}
                        <div style={{ fontSize: 9, fontWeight: 500, color: '#94a3b8' }}>{targetReason(r)}</div>
                      </td>
                      <td style={{ ...num, color: '#64748b' }}>{inr(r.suggested_target)}</td>
                      <td style={num}>{nf(r.donors)}</td>
                      <td style={num}>{nf(r.active)}</td>
                      <td style={num}>{inr(r.active_value)}</td>
                      <td style={num}>{nf(r.inactive)}</td>
                      <td style={{ ...num, fontWeight: 700 }}>{nf(r.pool)}</td>
                      <td style={num}>{nf(r.buckets?.monthly)}</td>
                      <td style={num}>{nf(r.buckets?.two_month)}</td>
                      <td style={num}>{nf(r.buckets?.quarterly)}</td>
                      <td style={num}>{nf((r.buckets?.half_yearly || 0) + (r.buckets?.yearly || 0) + (r.buckets?.more_yearly || 0) + (r.buckets?.other || 0))}</td>
                      <td style={{ ...num, color: '#15803d', fontWeight: 700 }}>{pct(r.conversion_rate)}</td>
                      <td style={num}>{nf(r.predicted_all)}</td>
                      <td style={num}>{inr(r.value_all)}</td>
                      <td style={{ ...num, fontWeight: 800, color: '#4338ca' }}>{nf(r.planned_load)}</td>
                      <td style={{ ...num, color: r.move_out > 0 ? '#b45309' : '#94a3b8' }}>{nf(r.move_out)}</td>
                      <td style={{ ...num, color: r.take_in > 0 ? '#0369a1' : '#94a3b8' }}>{nf(r.take_in)}</td>
                      <td style={{ ...num, fontWeight: 700 }}>{nf(r.predicted_reactivations)}</td>
                      <td style={num}>{inr(r.predicted_collection)}</td>
                      <td style={{ ...num, color: r.gap > 0 ? '#b91c1c' : '#15803d', fontWeight: 700 }}>{r.target_set ? inr(r.gap) : '—'}</td>
                      <td style={td}><StatusBadge row={r} /></td>
                    </tr>
                  ))}
                  {rows.length === 0 ? (
                    <tr><td colSpan={23} style={{ ...td, textAlign: 'center', color: '#94a3b8', padding: 24 }}>No station matches this filter.</td></tr>
                  ) : null}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                    <td style={{ ...td, borderBottom: 'none' }}>TOTAL</td>
                    <td style={{ ...td, borderBottom: 'none' }} />
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.target_total)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.suggested_target_total)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.donors)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.active)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.active_value)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.inactive)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.pool)}</td>
                    <td style={{ ...num, borderBottom: 'none' }} colSpan={4} />
                    <td style={{ ...num, borderBottom: 'none' }}>{pct(summary.conversion_rate)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.predicted_reactivations)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.predicted_collection)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.planned_load)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.move_out)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.take_in)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{nf(summary.predicted_reactivations)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.predicted_collection)}</td>
                    <td style={{ ...num, borderBottom: 'none' }}>{inr(summary.gap)}</td>
                    <td style={{ ...td, borderBottom: 'none' }} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <div style={{ marginTop: 12, padding: '12px 14px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 11.5, color: '#475569', lineHeight: 1.65 }}>
            <strong style={{ color: '#0f172a' }}>How to read it:</strong>{' '}
            <strong>Pool</strong> = inactive + contactable donors on that station. <strong>Predicted react.</strong> uses each donor's donation frequency and how long ago they last gave.
            {' '}<strong>Fair load</strong> is the number of donors this station should actually work: it is capped by what the station needs to hit its target, so a low-target station does not drown in inactive donors.
            {' '}<strong>Suggest ₹</strong> is a balanced revision: the higher of last 3 months' actual average + 10%, or 70% of the current target (so a slow month doesn't slash an established target).
            {' '}<strong>Move out</strong> = surplus donors beyond what the station needs for its target — leave them parked (or move them only to a station showing <strong>Take in</strong>).
            {' '}Predicted ₹ here is from reactivation calls only; regular active collections sit on top of it.
            {summary.surplus_pool > 0 ? <> {' '}<strong>{nf(summary.surplus_pool)}</strong> surplus inactive donor(s) are intentionally not loaded into the plan.</> : null}
            {summary.unassigned_pool > 0 ? <> {' '}<strong>{nf(summary.unassigned_pool)}</strong> inactive donor(s) have no station assignment and are not in any station row.</> : null}
          </div>
        </>
      ) : !loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>Select an NGO and month to build the plan.</div>
      ) : (
        <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>Building the master plan…</div>
      )}
    </div>
  )
}
