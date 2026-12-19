import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api/auth'
import { ChevronLeft, ChevronRight, CalendarCheck, Clock } from 'lucide-react'

// Status -> colour mapping (UFS sage mockup)
const STATUS_STYLES = {
  present:  { bg: '#ECFDF5', border: '#6EE7B7', text: '#065F46', label: 'Present' },
  absent:   { bg: '#FFF1F2', border: '#FDA4AF', text: '#9F1239', label: 'Absent' },
  leave:    { bg: '#F0F9FF', border: '#7DD3FC', text: '#075985', label: 'Leave' },
  late:     { bg: '#FFFBEB', border: '#FCD34D', text: '#78350F', label: 'Late' },
  'half-day': { bg: '#E9EFE4', border: '#94A3B8', text: '#334155', label: 'Half-day' },
  holiday:  { bg: '#F1F4EE', border: '#DCE2D8', text: '#6C7668', label: 'Holiday' },
}

// Single source for the legend, so the swatches can never drift from the
// colours actually painted on the day cells.
const LEGEND = Object.keys(STATUS_STYLES).map(k => ({ key: k, ...STATUS_STYLES[k] }))

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']

const STATUS_OPTIONS = [
  { value: 'present', label: 'Present' },
  { value: 'late', label: 'Late' },
  { value: 'half-day', label: 'Half-day' },
  { value: 'absent', label: 'Absent' },
  { value: 'leave', label: 'Leave' },
]

const IST_OFFSET = 5.5 * 60 * 60 * 1000

// Analog-style clock picker for punch in/out. Chrome/Windows renders
// <input type="time"> as spin steppers, which read as a slider; this gives an
// actual clock face: click the hour hand, then the minute hand, AM/PM toggle.
function ClockPicker({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState('hour')
  const [pos, setPos] = useState({ left: 0, top: 0, width: 244 })
  const triggerRef = useRef(null)
  const panelRef = useRef(null)

  const parse = () => {
    const [h, m] = (value || '').split(':').map(Number)
    const hh = Number.isFinite(h) && value ? h : null
    return { hh24: hh, mm: Number.isFinite(m) && value ? m : 0 }
  }
  const { hh24, mm } = parse()
  const ampm = hh24 != null && hh24 >= 12 ? 'PM' : 'AM'
  const hh12 = hh24 != null ? (hh24 % 12 || 12) : null

  const commit = (h24, minutes) => {
    onChange(`${String(h24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`)
  }
  const pickHour = (n12) => {
    let h24 = n12 % 12
    if (ampm === 'PM') h24 += 12
    commit(h24, mm)
    setStep('minute')
  }
  const pickMinute = (m5) => {
    const h24 = hh24 != null ? hh24 : 0
    commit(h24, m5)
    setOpen(false)
    setStep('hour')
  }
  const toggleAmPm = () => {
    if (hh24 == null) return
    commit(hh24 < 12 ? hh24 + 12 : hh24 - 12, mm)
  }

  // Keep the clock panel inside the viewport instead of letting the modal's
  // overflow clip it. It renders through a portal because the modal header
  // animation/transform makes a fixed child behave like an absolute one.
  useLayoutEffect(() => {
    if (!open) return undefined
    const place = () => {
      const trigger = triggerRef.current
      const panel = panelRef.current
      if (!trigger || !panel) return
      const rect = trigger.getBoundingClientRect()
      const width = Math.min(248, Math.max(232, rect.width))
      const height = panel.offsetHeight || 300
      const gap = 8
      const below = rect.bottom + gap
      const above = rect.top - gap - height
      const fitsBelow = below + height <= window.innerHeight - 8
      const fitsAbove = above >= 8
      const top = fitsBelow || !fitsAbove ? below : above
      setPos({
        left: Math.max(8, Math.min(rect.left + (rect.width - width) / 2, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(top, window.innerHeight - height - 8)),
        width,
      })
    }
    place()
    const raf = window.requestAnimationFrame(place)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, step])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (panelRef.current?.contains(e.target)) return
      if (triggerRef.current?.contains(e.target)) return
      setOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown, { passive: true })
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const marks = step === 'hour'
    ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]
  const selectedMark = step === 'hour' ? hh12 : mm

  const panel = open ? createPortal(
    <div ref={panelRef} className="vd-clock-pop" role="dialog" aria-label="Choose time"
      style={{ left: pos.left, top: pos.top, width: pos.width }}>
      <div className="vd-clock-pop-head">
        <div className="vd-clock-display">
          <button type="button" className={step === 'hour' ? 'is-active' : ''} onClick={() => setStep('hour')} aria-label="Edit hours">
            {hh12 != null ? String(hh12).padStart(2, '0') : '--'}
          </button>
          <span>:</span>
          <button type="button" className={step === 'minute' ? 'is-active' : ''} onClick={() => setStep('minute')} aria-label="Edit minutes">
            {String(mm).padStart(2, '0')}
          </button>
        </div>
        <button type="button" className="vd-clock-ampm" onClick={toggleAmPm} disabled={hh24 == null} aria-label="Toggle AM or PM">
          {ampm}
        </button>
      </div>
      <div className="vd-clock-face">
        {marks.map((n, i) => {
          const angle = (i / 12) * 2 * Math.PI - Math.PI / 2
          const x = 88 + 70 * Math.cos(angle)
          const y = 88 + 70 * Math.sin(angle)
          const active = selectedMark === n
          return (
            <button key={n} type="button"
              className={`vd-clock-mark${active ? ' is-active' : ''}`}
              style={{ left: x - 15, top: y - 15 }}
              onClick={() => (step === 'hour' ? pickHour(n) : pickMinute(n))}>
              {step === 'minute' ? String(n).padStart(2, '0') : n}
            </button>
          )
        })}
        <span className="vd-clock-center" aria-hidden="true" />
      </div>
      <div className="vd-clock-pop-foot">
        <span className="vd-clock-hint">{step === 'hour' ? 'Pick an hour' : 'Pick minutes'}</span>
        <button type="button" className="vd-clock-clear" onClick={() => { onChange(''); setOpen(false); setStep('hour') }}>Clear</button>
      </div>
    </div>,
    document.body,
  ) : null

  return (
    <div className="vd-clock-wrap">
      <button ref={triggerRef} type="button" className={`vd-clock-trigger${open ? ' is-open' : ''}`}
        onClick={() => { setOpen((o) => !o); setStep('hour') }}
        aria-haspopup="dialog" aria-expanded={open}>
        <span>{value || '--:--'}</span>
        <Clock size={14} aria-hidden="true" />
      </button>
      {panel}
    </div>
  )
}

// ISO timestamp -> HH:mm in IST (backend stores IST wall-clock time in UTC fields)
const toTimeInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const ist = new Date(d.getTime() + IST_OFFSET)
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`
}

// Date (YYYY-MM-DD) + "HH:mm" (IST) -> ISO timestamp (inverse of toTimeInput)
const toIsoTimestamp = (dateStr, time) => {
  if (!time) return null
  const [hh, mm] = time.split(':').map(Number)
  const [y, m, d] = dateStr.split('-').map(Number)
  const ms = Date.UTC(y, m - 1, d) - IST_OFFSET + ((hh * 60 + mm) * 60000)
  return new Date(ms).toISOString()
}

export default function AttendanceCalendar({ workerId, worker }) {
  const today = new Date()
  const [month, setMonth] = useState(today.getMonth())
  const [year, setYear] = useState(today.getFullYear())
  const [records, setRecords] = useState({}) // { 'YYYY-MM-DD': { status } }
  const [selectedDate, setSelectedDate] = useState(null)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [panelErr, setPanelErr] = useState('')
  const [officeStart, setOfficeStart] = useState(null) // { hour, minute }

  const dateKey = (d) => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

  // Effective office start for this worker: personal shift overrides global setting.
  const getEffectiveOfficeStart = () => {
    if (worker?.shift_start_time) {
      const [h, m] = worker.shift_start_time.split(':').map(Number)
      return { hour: h || 10, minute: m || 0 }
    }
    if (officeStart) return officeStart
    return { hour: 10, minute: 0 }
  }

  // Late minutes from an IST "HH:mm" punch-in string, clamped at 0.
  const calcLateMin = (timeStr) => {
    if (!timeStr) return 0
    const [hh, mm] = timeStr.split(':').map(Number)
    if (isNaN(hh) || isNaN(mm)) return 0
    const start = getEffectiveOfficeStart()
    const punchMin = hh * 60 + mm
    const startMin = start.hour * 60 + start.minute
    return Math.max(0, punchMin - startMin)
  }

  useEffect(() => {
    api('/settings').then((settings) => {
      if (settings && settings.office_start_time) {
        const [h, m] = String(settings.office_start_time).split(':').map(Number)
        setOfficeStart({ hour: h || 10, minute: m || 0 })
      }
    }).catch(() => {})
  }, [])

  const load = () => {
    const mm = String(month + 1).padStart(2, '0')
    const monthKey = `${year}-${mm}`
    Promise.all([
      api(`/attendance/worker/${workerId}?month=${monthKey}`).catch(() => []),
      // Only holidays are still consumed here (they paint a day cell); the
      // events/birthdays payloads are no longer surfaced in this view.
      api(`/calendar?year=${year}&month=${mm}`).catch(() => ({ holidays: [] })),
    ]).then(([attList, calData]) => {
      const map = {}
      ;(attList || []).forEach(r => { map[r.date] = r })
      ;(calData.holidays || []).forEach(h => {
        const existing = map[h.date]
        // A declared holiday wins over a stale absent/leave row. A real punch
        // on that date (present/late/half-day) still wins.
        if (!existing || existing.status === 'absent' || existing.status === 'leave') {
          map[h.date] = { ...(existing || {}), date: h.date, status: 'holiday' }
        }
      })
      setRecords(map)
    }).catch(() => { setRecords({}) })
  }
  useEffect(load, [workerId, month, year])

  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstDay = new Date(year, month, 1).getDay() // 0 = Sunday

  // Monthly consistency = present (+ late + half-day counted) / marked working days
  let presentCount = 0, markedCount = 0
  for (let d = 1; d <= daysInMonth; d++) {
    const rec = records[dateKey(d)]
    if (!rec) continue
    if (rec.status === 'holiday') continue
    markedCount++
    if (['present', 'late', 'half-day'].includes(rec.status)) presentCount++
  }
  const consistency = markedCount > 0 ? Math.round((presentCount / markedCount) * 100) : 0

  const prevMonth = () => {
    if (month === 0) { setMonth(11); setYear(y => y - 1) } else setMonth(m => m - 1)
  }
  const nextMonth = () => {
    if (month === 11) { setMonth(0); setYear(y => y + 1) } else setMonth(m => m + 1)
  }

  const openDay = (dateStr) => {
    const rec = records[dateStr]
    setSelectedDate(dateStr)
    setPanelErr('')
    setDraft({
      status: rec && rec.status && rec.status !== 'holiday' ? rec.status : 'present',
      punchIn: toTimeInput(rec && rec.punch_in_time),
      punchOut: toTimeInput(rec && rec.punch_out_time),
      lateMinutes: rec && rec.late_minutes != null ? String(rec.late_minutes) : '0',
      id: rec && rec.id ? rec.id : null,
    })
  }

  const closePanel = () => {
    setSelectedDate(null)
    setDraft(null)
    setPanelErr('')
  }

  // The editor opens as a modal, so Escape dismisses it like the app's other
  // dialogs. Blocked while a save is in flight so a stray keypress can't drop
  // the user's edits mid-request.
  useEffect(() => {
    if (!selectedDate) return
    const onKey = (e) => { if (e.key === 'Escape' && !saving) closePanel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- closePanel only uses stable setters
  }, [selectedDate, saving])

  const handleSave = async () => {
    if (!selectedDate || !draft) return
    setSaving(true)
    setPanelErr('')
    const body = {
      status: draft.status,
      punch_in_time: toIsoTimestamp(selectedDate, draft.punchIn),
      punch_out_time: toIsoTimestamp(selectedDate, draft.punchOut),
      late_minutes: parseInt(draft.lateMinutes || '0', 10) || 0,
    }
    try {
      if (draft.id) {
        await api(`/attendance/${draft.id}`, { method: 'PUT', body: JSON.stringify(body) })
      } else {
        await api('/attendance', { method: 'POST', body: JSON.stringify({ worker_id: workerId, date: selectedDate, ...body }) })
      }
      closePanel()
      load()
    } catch (e) {
      setPanelErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  const handleNullify = async () => {
    if (!selectedDate || !draft) return
    if (!draft.id) { closePanel(); return }
    if (!window.confirm(`Delete the attendance record for ${selectedDate}?`)) return
    setSaving(true)
    setPanelErr('')
    try {
      await api(`/attendance/${draft.id}`, { method: 'DELETE' })
      closePanel()
      load()
    } catch (e) {
      setPanelErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  const formatDateLabel = (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    return `${d} ${MONTHS[m - 1]} ${y} · ${DAY_NAMES[dt.getDay()]}`
  }

  const cells = []
  for (let i = 0; i < firstDay; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)

  // Real per-status counts for the selected month, from the same `records`
  // map the grid paints from. Hidden entirely when the month has no records,
  // since an all-zero block would be noise.
  const statusCounts = {}
  for (let d = 1; d <= daysInMonth; d++) {
    const status = records[dateKey(d)]?.status
    if (!status) continue
    statusCounts[status] = (statusCounts[status] || 0) + 1
  }
  const countRows = Object.keys(STATUS_STYLES)
    .map(k => ({ key: k, ...STATUS_STYLES[k], n: statusCounts[k] || 0 }))
    .filter(r => r.n > 0)

  return (
    <article className="vd-card vd-cal-card">
      <div className="vd-cal-head">
        <div className="vd-cal-title">
          <CalendarCheck size={18} />
          <h2>Attendance Calendar</h2>
        </div>
        <div className="vd-cal-nav">
          <button type="button" className="vd-cal-navbtn" onClick={prevMonth} aria-label="Previous month">
            <ChevronLeft size={16} />
          </button>
          <span className="vd-cal-month">{MONTHS[month]} {year}</span>
          <button type="button" className="vd-cal-navbtn" onClick={nextMonth} aria-label="Next month">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="vd-cal-summary">
        <div className="vd-cal-consistency">
          <div className="vd-cal-consistency-row">
            <span className="vd-cal-consistency-lbl">Monthly Consistency</span>
            <span className="vd-cal-consistency-val">{consistency}%</span>
          </div>
          <div className="vd-cal-track" role="progressbar" aria-valuenow={consistency} aria-valuemin={0} aria-valuemax={100} aria-label="Monthly consistency">
            <div className="vd-cal-fill" style={{ width: `${consistency}%` }} />
          </div>
        </div>
        <div className="vd-cal-summary-right">
          <span className="vd-cal-late-pill">
            <span className="vd-cal-late-swatch" aria-hidden="true" />
            <span>Late: {statusCounts.late || 0}</span>
          </span>
          <span className="vd-cal-hint">Click a day to edit</span>
        </div>
      </div>

      <div>
        <div className="vd-cal-weekdays">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div className="vd-cal-grid">
          {cells.map((d, i) => {
            if (d === null) return <div key={`e${i}`} />;
            const dateStr = dateKey(d);
            const rec = records[dateStr];
            const style = rec ? STATUS_STYLES[rec.status] : null;
            const selected = selectedDate === dateStr;
            const a11yLabel = `${d} ${MONTHS[month]} ${year}, ${style ? style.label : 'no record'}`;
            const cls = `vd-cal-day${selected ? ' is-selected' : ''}${style ? ' is-marked' : ''}`;
            return (
              <button
                type="button"
                key={d}
                className={cls}
                title={a11yLabel}
                aria-label={a11yLabel}
                style={style ? { background: style.bg, borderColor: style.border, color: style.text } : undefined}
                onClick={() => openDay(dateStr)}
              >
                <span className="vd-cal-day-num">{d}</span>
                {(rec?.punch_in_time || rec?.punch_out_time) && (
                  <span className="vd-cal-day-times">
                    {rec.punch_in_time ? toTimeInput(rec.punch_in_time) : ''}
                    {rec.punch_in_time && rec.punch_out_time ? '–' : ''}
                    {rec.punch_out_time ? toTimeInput(rec.punch_out_time) : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="vd-cal-legend">
        {LEGEND.map(item => (
          <span className="vd-cal-legend-item" key={item.key}>
            <span className="vd-cal-swatch" style={{ background: item.bg, borderColor: item.border }} />
            {item.label}
          </span>
        ))}
      </div>

      {selectedDate && draft && (
        <div className="vd-modal-overlay" onClick={() => { if (!saving) closePanel() }}>
          <div
            className="vd-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit attendance for ${formatDateLabel(selectedDate)}`}
            onClick={e => e.stopPropagation()}
          >
            <div className="vd-modal-head">
              <span className="vd-modal-title">{formatDateLabel(selectedDate)}</span>
              <button type="button" className="vd-modal-close" onClick={closePanel} disabled={saving} aria-label="Close">&times;</button>
            </div>
            <div className="vd-modal-body">
              {panelErr && <div className="vd-modal-err">{panelErr}</div>}
              <div className="vd-field-grid">
                <label className="vd-field">
                  <span className="vd-field-label">Status</span>
                  <select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}>
                    {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
                <label className="vd-field">
                  <span className="vd-field-label">Punch In</span>
                  <ClockPicker value={draft.punchIn} onChange={(v) => setDraft({ ...draft, punchIn: v, lateMinutes: String(calcLateMin(v)) })} />
                </label>
                <label className="vd-field">
                  <span className="vd-field-label">Punch Out</span>
                  <ClockPicker value={draft.punchOut} onChange={(v) => setDraft({ ...draft, punchOut: v })} />
                </label>
                <label className="vd-field">
                  <span className="vd-field-label">Late Minutes</span>
                  <input type="number" min="0" value={draft.lateMinutes} onChange={e => setDraft({ ...draft, lateMinutes: e.target.value })} />
                </label>
              </div>
              <div className="vd-quick-row">
                <button type="button" className="vd-quick-btn" onClick={() => setDraft({ ...draft, status: 'half-day' })}>
                  Set Half-day
                </button>
                <button type="button" className="vd-quick-btn is-green" onClick={() => setDraft({ ...draft, status: 'present' })}>
                  Remove Half-day
                </button>
              </div>
              <div className="vd-modal-foot">
                <button type="button" className="vd-btn is-danger" onClick={handleNullify} disabled={saving}>Null</button>
                <button type="button" className="vd-btn is-primary" onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
