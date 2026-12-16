import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  fetchWorkspaceNgos,
  fetchSectors,
  fetchActivities,
  fetchImportantDays,
  fetchPlannerSuggestions,
  setPlannerSuggestionSelected,
  suggestActivityPrograms,
  savePlannerManualRow,
  createEvent,
} from '../../event-head/store'
import './socialSuggestProgrammes.css'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad2 = (n) => String(n).padStart(2, '0')
const currentMonthYmd = () => {
  const n = new Date()
  return `${n.getFullYear()}-${pad2(n.getMonth() + 1)}`
}
const monthLabel = (ymd) => {
  const [y, m] = String(ymd || '').split('-')
  return `${MONTHS[Number(m) - 1] || ''} ${y || ''}`.trim()
}
const monthOptions = (() => {
  const now = new Date()
  const out = []
  for (let offset = -6; offset <= 6; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    out.push({
      value: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
      label: `${MONTHS[d.getMonth()]}, ${d.getFullYear()}`,
    })
  }
  return out
})()
const ngoShortLabel = (n) => String(n?.code || '').trim() || String(n?.name || '').trim() || 'NGO'
const shortObsDate = (dateStr) => {
  const d = new Date(`${String(dateStr || '').slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return ''
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`
}
const priorityTone = (priority) => {
  const p = String(priority || '').toLowerCase()
  if (['urgent', 'critical', 'high'].includes(p)) return 'high'
  if (p === 'low') return 'low'
  return 'medium'
}

function PlanProgrammeModal({ entry, ngo, month, onClose, onSaved }) {
  const { activity, suggestion } = entry
  const days = useMemo(() => {
    const [y, m] = String(month).split('-').map(Number)
    const total = new Date(y, m, 0).getDate()
    return Array.from({ length: total }, (_, i) => `${month}-${pad2(i + 1)}`)
  }, [month])
  const [name, setName] = useState(suggestion?.title || activity?.name || '')
  const [date, setDate] = useState(days[0] || `${month}-01`)
  const [startTime, setStartTime] = useState('10:00')
  const [endTime, setEndTime] = useState('13:00')
  const [venue, setVenue] = useState('')
  const [status, setStatus] = useState('Draft')
  const [priority, setPriority] = useState(suggestion?.priority || 'Medium')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])

  const submit = async () => {
    if (!name.trim()) return setError('Programme name is required.')
    if (!date) return setError('Choose a date.')
    if (startTime && endTime && endTime < startTime) return setError('End time must be after start time.')
    setBusy(true); setError('')
    try {
      const description = [
        `Planned for ${monthLabel(month)}.`,
        activity ? `Activity: ${activity.name}.` : '',
        suggestion?.audience ? `Target group: ${suggestion.audience}.` : '',
        suggestion?.duration ? `Duration: ${suggestion.duration}.` : '',
        suggestion?.objective || '',
        suggestion?.rationale || '',
        suggestion?.materials?.length ? `Materials: ${suggestion.materials.join(', ')}.` : '',
        suggestion ? 'Suggested by AI — review before submitting.' : '',
      ].filter(Boolean).join('\n')
      const event = await createEvent({
        name: name.trim(),
        ngo_id: ngo?.id ?? activity?.ngo_id ?? null,
        sector_id: activity?.sector_id ?? null,
        activity_ids: activity?.id ? [activity.id] : [],
        date,
        start_time: startTime || null,
        end_time: endTime || null,
        venue: venue.trim() || null,
        description,
        status,
        priority,
        category: suggestion?.format || null,
      })
      if (suggestion?.id && event?.id) {
        await setPlannerSuggestionSelected(Number(suggestion.id), true, Number(event.id)).catch(() => {})
      }
      // Mirror into the Monthly Planner manual rows so the programme shows there too.
      const [y, m] = String(month).split('-').map(Number)
      const suffix = `+${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 1296).toString(36)}`
      await savePlannerManualRow({
        month: Number.isFinite(m) ? m : undefined,
        year: Number.isFinite(y) ? y : undefined,
        observance_date: date,
        festival: suffix,
        ngo_id: ngo?.id ?? null,
        row_ngo_id: ngo?.id ?? '',
        name: name.trim(),
        body_text: suggestion?.objective || name.trim(),
        is_selected: true,
        mode: null,
      }).catch(() => {})
      onSaved({ suggestion, event, name: name.trim(), date })
    } catch (e) {
      setError(e?.message || 'Could not create the programme.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sug-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="sug-modal">
        <div className="sug-modal-head">
          <div>
            <h3>Plan Programme</h3>
            <p>{monthLabel(month)}{ngo ? ` · ${ngoShortLabel(ngo)}` : ''}</p>
          </div>
          <button type="button" className="sug-icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="sug-modal-body">
          <div className="sug-form-grid">
            <label className="sug-field sug-span-2">
              <span className="sug-label">Programme name</span>
              <input className="sug-input" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="sug-field">
              <span className="sug-label">Date</span>
              <select className="sug-input sug-select" value={date} onChange={(e) => setDate(e.target.value)}>
                {days.map((d) => <option key={d} value={d}>{shortObsDate(d)}</option>)}
              </select>
            </label>
            <label className="sug-field">
              <span className="sug-label">Venue</span>
              <input className="sug-input" value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Optional" />
            </label>
            <label className="sug-field">
              <span className="sug-label">Start time</span>
              <input className="sug-input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </label>
            <label className="sug-field">
              <span className="sug-label">End time</span>
              <input className="sug-input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </label>
            <label className="sug-field">
              <span className="sug-label">Status</span>
              <select className="sug-input sug-select" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="Draft">Draft</option>
                <option value="Submitted">Submitted</option>
              </select>
            </label>
            <label className="sug-field">
              <span className="sug-label">Priority</span>
              <select className="sug-input sug-select" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {['Low', 'Medium', 'High', 'Urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
          </div>
          {activity && (
            <div className="sug-activity-note">
              <span className="sug-label">Activity</span>
              <span className="sug-pill sug-pill-primary">{activity.name}</span>
              {activity.sector_name && <span className="sug-note-text">{activity.sector_name}</span>}
            </div>
          )}
          {error && <div className="sug-error">{error}</div>}
        </div>
        <div className="sug-modal-foot">
          <button type="button" className="sug-btn sug-btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="sug-btn sug-btn-primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : status === 'Draft' ? 'Save Draft' : 'Create Programme'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function SocialSuggestProgrammes() {
  const [ngos, setNgos] = useState([])
  const [sectors, setSectors] = useState([])
  const [activities, setActivities] = useState([])
  const [ngoId, setNgoId] = useState('')
  const [sectorId, setSectorId] = useState('')
  const [activityId, setActivityId] = useState('')
  const [month, setMonth] = useState(currentMonthYmd())

  const [suggestions, setSuggestions] = useState([])
  const [observances, setObservances] = useState([])
  const [aiModel, setAiModel] = useState(null)
  const [aiUnavailable, setAiUnavailable] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [addedIds, setAddedIds] = useState(() => new Set())
  const [dismissed, setDismissed] = useState(() => new Set())
  const [showResults, setShowResults] = useState(true)
  const [moreObs, setMoreObs] = useState(false)
  const [planEntry, setPlanEntry] = useState(null)
  const [toast, setToast] = useState('')
  const runTokenRef = useRef(0)
  const toastTimerRef = useRef(null)

  const notify = (msg) => {
    setToast(msg)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 6000)
  }

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
  }, [])

  /* ── Load workspace NGOs ── */
  useEffect(() => {
    fetchWorkspaceNgos()
      .then((list) => {
        const arr = Array.isArray(list) ? list : []
        setNgos(arr)
        const bsct = arr.find((n) => String(n.code || '').toLowerCase() === 'bsct')
          || arr.find((n) => /being\s*sevak/i.test(String(n.name || '')))
          || arr[0]
        if (bsct) setNgoId((cur) => cur || String(bsct.id))
      })
      .catch(() => setNgos([]))
  }, [])

  useEffect(() => {
    let alive = true
    fetchSectors(ngoId ? { ngo_id: ngoId } : {})
      .then((l) => { if (alive) setSectors(Array.isArray(l) ? l : []) })
      .catch(() => { if (alive) setSectors([]) })
    return () => { alive = false }
  }, [ngoId])

  useEffect(() => { setSectorId(''); setActivityId('') }, [ngoId])
  useEffect(() => { setActivityId('') }, [sectorId])

  useEffect(() => {
    let alive = true
    fetchActivities({ ngo_id: ngoId || undefined, sector_id: sectorId || undefined })
      .then((l) => { if (alive) setActivities(Array.isArray(l) ? l : []) })
      .catch(() => { if (alive) setActivities([]) })
    return () => { alive = false }
  }, [ngoId, sectorId])

  const ngo = useMemo(() => ngos.find((n) => String(n.id) === String(ngoId)) || null, [ngos, ngoId])
  const activity = useMemo(() => activities.find((a) => String(a.id) === String(activityId)) || null, [activities, activityId])

  /* ── Generation ── */
  const generate = async () => {
    if (!activity) return
    const token = ++runTokenRef.current
    setLoading(true)
    setError('')
    setAiUnavailable('')
    setShowResults(true)
    try {
      const res = await suggestActivityPrograms({ activityId: activity.id, ngoId: ngoId || undefined, month })
      if (token !== runTokenRef.current) return
      const list = Array.isArray(res?.suggestions) ? res.suggestions : []
      setSuggestions(list)
      if (Array.isArray(res?.observances) && res.observances.length) setObservances(res.observances)
      setAiModel(res?.ai?.model || null)
      setSelectedIds(new Set(list.filter((s) => s?.is_selected).map((s) => Number(s.id)).filter(Boolean)))
      setAddedIds(new Set(list.filter((s) => s?.suggested_event_id).map((s) => Number(s.id)).filter(Boolean)))
      setDismissed(new Set())
      setMoreObs(false)
      if (res?.ai?.available === false) {
        setAiUnavailable(res.ai.reason || 'AI suggestions are not available right now.')
      }
    } catch (e) {
      if (token !== runTokenRef.current) return
      setError(e?.message || 'Could not generate suggestions.')
    } finally {
      if (token === runTokenRef.current) setLoading(false)
    }
  }

  /* ── Load stored suggestions (and observances) whenever the segment changes ── */
  useEffect(() => {
    if (!activityId) {
      runTokenRef.current += 1
      setSuggestions([])
      setObservances([])
      setAiModel(null)
      setAiUnavailable('')
      setError('')
      setLoading(false)
      return undefined
    }
    let alive = true
    const token = ++runTokenRef.current
    setLoading(true)
    setError('')
    setAiUnavailable('')
    setShowResults(true)
    setDismissed(new Set())
    setMoreObs(false)
    const [y, m] = month.split('-').map(Number)
    Promise.all([
      fetchPlannerSuggestions({ ngo_id: ngoId || undefined, activity_id: activityId, month: m, year: y }).catch(() => []),
      fetchImportantDays({ year: y, month: m, scope: 'all' }).catch(() => null),
    ]).then(([rows, imp]) => {
      if (!alive || token !== runTokenRef.current) return
      const obs = imp?.observances || imp?.days || []
      if (Array.isArray(obs)) setObservances(obs)
      if (Array.isArray(rows) && rows.length) {
        const list = rows.map((r) => ({ ...r, materials: Array.isArray(r.materials) ? r.materials : [] }))
        setSuggestions(list)
        setSelectedIds(new Set(list.filter((s) => s?.is_selected).map((s) => Number(s.id))))
        setAddedIds(new Set(list.filter((s) => s?.suggested_event_id).map((s) => Number(s.id))))
        setAiModel(null)
        setLoading(false)
      } else {
        setSuggestions([])
        setLoading(false)
        generate()
      }
    }).catch(() => {
      if (alive && token === runTokenRef.current) setLoading(false)
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityId, ngoId, month])

  const cards = suggestions
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => !dismissed.has(s.id ?? `i-${i}`))

  const visibleObs = moreObs ? observances : observances.slice(0, 5)
  const hiddenObsCount = Math.max(0, observances.length - 5)

  const toggleInclude = async (s) => {
    if (!s?.id) return
    const id = Number(s.id)
    const next = !selectedIds.has(id)
    setSelectedIds((prev) => {
      const c = new Set(prev)
      if (next) c.add(id); else c.delete(id)
      return c
    })
    try {
      await setPlannerSuggestionSelected(id, next)
    } catch (e) {
      setSelectedIds((prev) => {
        const c = new Set(prev)
        if (next) c.delete(id); else c.add(id)
        return c
      })
      notify(e?.message || 'Could not update the selection.')
    }
  }

  const onSaved = ({ suggestion, name, date }) => {
    setPlanEntry(null)
    if (suggestion?.id) {
      setAddedIds((prev) => new Set(prev).add(Number(suggestion.id)))
      setSelectedIds((prev) => new Set(prev).add(Number(suggestion.id)))
    }
    notify(`“${name}” added to ${monthLabel(month)} — it is on the Monthly Planner.`)
  }

  return (
    <div className="social-sug">
      {toast && (
        <div className="sug-toast" role="status">
          <span>✓ {toast}</span>
          <Link to={`/social/planner?month=${encodeURIComponent(month)}${ngoId ? `&ngo=${encodeURIComponent(ngoId)}` : ''}`}>
            View in Monthly Planner →
          </Link>
        </div>
      )}

      <div className="sug-header">
        <h1>Suggest Programmes</h1>
        <p>Pick an NGO, sector, activity and month, then let the AI propose programmes. Anything you add lands on the Monthly Planner.</p>
      </div>

      {/* Filters */}
      <section className="sug-card sug-filters" aria-label="Suggestion Filters">
        <div className="sug-filter-grid">
          <label className="sug-field sug-col-ngo">
            <span className="sug-label">NGO</span>
            <select className="sug-select" value={ngoId} onChange={(e) => setNgoId(e.target.value)}>
              <option value="">All NGOs</option>
              {ngos.map((n) => <option key={n.id} value={n.id}>{ngoShortLabel(n)}</option>)}
            </select>
          </label>
          <label className="sug-field sug-col-sector">
            <span className="sug-label">SECTOR</span>
            <select className="sug-select" value={sectorId} onChange={(e) => setSectorId(e.target.value)}>
              <option value="">All sectors</option>
              {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="sug-field sug-col-activity">
            <span className="sug-label">ACTIVITY</span>
            <select className="sug-select" value={activityId} onChange={(e) => setActivityId(e.target.value)}>
              <option value="">Choose an activity...</option>
              {activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="sug-field sug-col-month">
            <span className="sug-label">MONTH</span>
            <select className="sug-select" value={month} onChange={(e) => setMonth(e.target.value)}>
              {monthOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        </div>
        <div className="sug-filter-meta">
          <span className="sug-pill sug-pill-primary">{activities.length} activities in this segment</span>
          <span className="sug-meta-text">Narrow with NGO and sector, then pick the activity to suggest programmes for.</span>
        </div>
      </section>

      {/* Results / empty states */}
      {!activity ? (
        <section className="sug-card sug-empty">
          <div className="sug-empty-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/></svg>
          </div>
          <p>Choose an activity above to see the AI programme ideas for {monthLabel(month)}.</p>
        </section>
      ) : !showResults ? (
        <section className="sug-card sug-empty">
          <div className="sug-empty-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/></svg>
          </div>
          <p>Choose an activity above to see the AI programme ideas for {monthLabel(month)}.</p>
          <button type="button" className="sug-btn sug-btn-primary" onClick={() => setShowResults(true)}>Show suggestions</button>
        </section>
      ) : (
        <section className="sug-card sug-results" aria-label="Programme Suggestions">
          {/* Results header */}
          <div className="sug-results-head">
            <div className="sug-results-title-wrap">
              <div className="sug-results-title-row">
                <h2>Programme suggestions · {activity.name}</h2>
                {aiModel && <span className="sug-model-pill">{aiModel}</span>}
              </div>
              <div className="sug-results-meta">
                <span>{monthLabel(month)}{ngo ? ` · ${ngoShortLabel(ngo)}` : ''}</span>
                {activity.sector_name && (
                  <>
                    <span>·</span>
                    <span className="sug-sector-link">{activity.sector_name}</span>
                  </>
                )}
              </div>
            </div>
            <div className="sug-results-actions">
              <button type="button" className="sug-btn sug-btn-primary" onClick={generate} disabled={loading}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/></svg>
                <span>{loading ? 'Asking AI…' : 'Suggest again'}</span>
              </button>
              <button type="button" className="sug-btn sug-btn-ghost" onClick={() => setShowResults(false)}>Close</button>
            </div>
          </div>

          {/* Observances strip */}
          {observances.length > 0 && (
            <div className="sug-obs">
              <div className="sug-obs-head">
                <span className="sug-label">OBSERVANCES IN {monthLabel(month).toUpperCase()}</span>
                <span className="sug-verified">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/></svg>
                  <span>Verified dates · from reference calendar</span>
                </span>
              </div>
              <div className="sug-obs-chips">
                {visibleObs.map((o, idx) => (
                  <span key={`${o.date}-${o.name}-${idx}`} className={`sug-obs-chip${idx === 0 ? ' is-primary' : ''}`}>
                    {shortObsDate(o.date)} · {o.name}
                  </span>
                ))}
                {hiddenObsCount > 0 && (
                  <button type="button" className="sug-obs-more" onClick={() => setMoreObs((v) => !v)}>
                    {moreObs ? 'Show fewer observances' : `+${hiddenObsCount} more observances`}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Suggestions list */}
          <div className="sug-list">
            <div className="sug-list-caption">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/></svg>
              <span>Suggested programmes — AI ideas, you pick what to plan</span>
            </div>

            {loading && (
              <div className="sug-loading">
                Reading {activity.name} and the month&apos;s festivals, then asking the model for programme ideas…
              </div>
            )}
            {!loading && aiUnavailable && (
              <div className="sug-warn">
                <strong>AI suggestions are unavailable.</strong>
                <span>{aiUnavailable}</span>
              </div>
            )}
            {error && <div className="sug-error">{error}</div>}
            {!loading && !error && !aiUnavailable && cards.length === 0 && (
              <div className="sug-no-cards">No suggestions came back for this activity. Try “Suggest again”, or plan it by hand.</div>
            )}

            {!loading && cards.map(({ s, i }) => {
              const key = s.id ?? `i-${i}`
              const added = addedIds.has(Number(s.id))
              const selected = selectedIds.has(Number(s.id))
              const tone = priorityTone(s.priority)
              return (
                <article key={key} className="sug-card sug-suggestion">
                  <div className="sug-sugg-head">
                    <div className="sug-sugg-title-row">
                      <h3>{s.title}</h3>
                      {s.format && <span className="sug-badge sug-badge-format">{s.format}</span>}
                      {s.priority && <span className={`sug-badge sug-badge-${tone}`}>{s.priority}</span>}
                    </div>
                    {(s.audience || s.duration) && (
                      <span className="sug-sugg-audience">
                        {s.audience && <strong>{s.audience}</strong>}
                        {s.audience && s.duration ? ' · ' : ''}
                        {s.duration || ''}
                      </span>
                    )}
                  </div>

                  <div className="sug-sugg-body">
                    <div>
                      <span className="sug-label">OBJECTIVE</span>
                      <p>{s.objective || '—'}</p>
                    </div>
                    <div>
                      <span className="sug-label">WHY</span>
                      <p>{s.rationale || '—'}</p>
                    </div>
                  </div>

                  <div className="sug-sugg-foot">
                    <div className="sug-sugg-actions">
                      <button
                        type="button"
                        className={`sug-btn ${added ? 'sug-btn-added' : 'sug-btn-primary'}`}
                        onClick={() => setPlanEntry({ suggestion: s, activity, ngo, month })}
                        disabled={added}
                      >
                        {added ? (
                          <>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/></svg>
                            <span>Added to Planner</span>
                          </>
                        ) : (
                          <>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                            <span>Add as programme</span>
                          </>
                        )}
                      </button>
                      <button type="button" className="sug-btn sug-btn-ghost" onClick={() => setDismissed((prev) => new Set(prev).add(key))}>
                        Dismiss
                      </button>
                      {Array.isArray(s.materials) && s.materials.length > 0 && (
                        <span className="sug-materials">
                          Materials: <strong>{s.materials.join(', ')}</strong>
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      className={`sug-report-check${selected ? ' is-checked' : ''}`}
                      disabled={!s.id}
                      onClick={() => toggleInclude(s)}
                    >
                      <span className="sug-check-box">
                        {selected && (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                        )}
                      </span>
                      <span>Include in report</span>
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {planEntry && (
        <PlanProgrammeModal
          entry={planEntry}
          ngo={planEntry.ngo}
          month={planEntry.month}
          onClose={() => setPlanEntry(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  )
}
