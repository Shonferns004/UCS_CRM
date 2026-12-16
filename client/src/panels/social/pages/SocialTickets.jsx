import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/auth'
import { deptLabel } from '../../../lib/labels'
import { routeFor, routeLabel, categoryLabel } from '../../../lib/ticketRouting'
import './socialTickets.css'

const AUTO_REFRESH_MS = 30000
const apiGet = (p) => api(p, { _prefix: 'ucs' })
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b), _prefix: 'ucs' })
const apiPut = (p, b) => api(p, { method: 'PUT', body: JSON.stringify(b), _prefix: 'ucs' })
const apiDelete = (p) => api(p, { method: 'DELETE', _prefix: 'ucs' })

const CATEGORIES = [
  { value: 'suspense', label: 'Suspense' },
  { value: 'payment_issue', label: 'Payment Issue' },
  { value: 'receipt_issue', label: 'Receipt Issue' },
  { value: 'technical', label: 'Technical' },
  { value: 'hr_issue', label: 'HR Related' },
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'developers', label: 'Developers' },
  { value: 'social_media', label: 'Social Media Team' },
]
const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
]
const TABS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' },
]

const groupOf = (status) => {
  const s = String(status || '').toLowerCase()
  if (s === 'open') return 'open'
  if (s === 'in_progress' || s === 'under_review') return 'in_progress'
  if (s === 'resolved') return 'resolved'
  if (s === 'closed' || s === 'rejected') return 'closed'
  return 'open'
}
const statusLabel = (status) => String(status || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const priorityTone = (priority) => {
  const p = String(priority || '').toLowerCase()
  if (p === 'critical' || p === 'urgent' || p === 'high') return 'high'
  if (p === 'medium') return 'medium'
  return 'low'
}
const raisedByName = (t) => t.workers?.name || t.raised_by_name || t.assigned_by_name || '—'
const formatDate = (d) => {
  if (!d) return '—'
  const dt = new Date(d)
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}
const formatDateTime = (d) => {
  if (!d) return '—'
  const dt = new Date(d)
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
const timeNow = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }).toLowerCase()

export default function SocialTickets({ canResolve = false, canDelete = false }) {
  const [tickets, setTickets] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  const [toast, setToast] = useState(null)
  const toastTimerRef = useRef(null)
  const notify = (msg, tone = 'success') => {
    setToast({ msg, tone })
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500)
  }
  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current) }, [])

  /* ── Raise ticket modal state ── */
  const [raiseOpen, setRaiseOpen] = useState(false)
  const [form, setForm] = useState({
    category: 'social_media', priority: 'medium', subject: '', description: '',
    desk_number: '', ngo: '', reference_id: '',
  })
  const [formErrors, setFormErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [deskLoading, setDeskLoading] = useState(false)

  /* ── Detail modal state ── */
  const [detail, setDetail] = useState(null)
  const [replies, setReplies] = useState([])
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)
  const [resolutionNote, setResolutionNote] = useState('')
  const [savingStatus, setSavingStatus] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const loadTickets = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setRefreshing(true)
    try {
      const [regular, dev] = await Promise.all([
        apiGet('/tickets/my').catch(() => []),
        apiGet('/developer-tickets/my').catch(() => []),
      ])
      const tagged = [
        ...(Array.isArray(regular) ? regular : []).map((t) => ({ ...t, _source: 'regular' })),
        ...(Array.isArray(dev) ? dev : []).map((t) => ({ ...t, _source: 'developer' })),
      ]
      const seen = new Set()
      const merged = tagged
        .filter((t) => {
          const key = `${t._source}:${t.id}`
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      setTickets(merged)
      setLastUpdated(new Date())
    } finally {
      setRefreshing(false)
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadTickets() }, [loadTickets])
  useEffect(() => {
    const id = window.setInterval(() => loadTickets(true), AUTO_REFRESH_MS)
    return () => window.clearInterval(id)
  }, [loadTickets])

  useEffect(() => { setPage(1) }, [statusFilter, search, pageSize, tickets.length])

  const counts = useMemo(() => {
    const c = { all: tickets.length, open: 0, in_progress: 0, resolved: 0, closed: 0 }
    for (const t of tickets) c[groupOf(t.status)] += 1
    return c
  }, [tickets])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && groupOf(t.status) !== statusFilter) return false
      if (!q) return true
      const hay = [
        t.subject, t.description, t.desk_number, t.ngo, t.category,
        t.workers?.name, t.raised_by_name, t._source === 'developer' ? 'dev' : deptLabel(t.department),
      ].filter(Boolean).join(' ').toLowerCase()
      return hay.includes(q)
    })
  }, [tickets, statusFilter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1
  const rangeEnd = Math.min(safePage * pageSize, filtered.length)

  /* ── Raise ticket helpers ── */
  const fetchMyAsset = async () => {
    setDeskLoading(true)
    try {
      const assets = await apiGet('/assets/my-assigned')
      if (Array.isArray(assets) && assets.length > 0) {
        const desktop = assets.find((a) => a.category === 'Desktop' || a.category === 'Laptop') || assets[0]
        if (desktop) {
          setForm((p) => ({
            ...p,
            desk_number: p.desk_number || desktop.code || '',
            ngo: p.ngo || desktop.location || '',
          }))
        }
      }
    } catch { /* optional autofill */ } finally {
      setDeskLoading(false)
    }
  }

  const openRaise = () => {
    setForm({
      category: 'social_media', priority: 'medium', subject: '', description: '',
      desk_number: '', ngo: '', reference_id: '',
    })
    setFormErrors({})
    setRaiseOpen(true)
    fetchMyAsset()
  }

  const submitRaise = async () => {
    const errs = {}
    if (!form.subject.trim()) errs.subject = 'Subject is required'
    if (!form.desk_number.trim()) errs.desk_number = 'Desk Number is required'
    if (Object.keys(errs).length) { setFormErrors(errs); return }
    setFormErrors({})
    setSubmitting(true)
    try {
      const route = routeFor(form.category)
      const base = {
        subject: form.subject.trim(),
        description: form.description,
        category: form.category,
        priority: form.priority,
        reference_id: form.reference_id,
        raised_by_panel: 'social',
        desk_number: form.desk_number || null,
        ngo: form.ngo || null,
      }
      if (route.system === 'developer') {
        const { ...devPayload } = base
        await apiPost('/developer-tickets', devPayload)
      } else {
        await apiPost('/tickets', { ...base, department: route.department })
      }
      setRaiseOpen(false)
      notify(`Ticket raised to ${route.dest || routeLabel(form.category)}`)
      loadTickets()
    } catch (err) {
      setFormErrors({ _general: err?.message || 'Could not raise the ticket.' })
    } finally {
      setSubmitting(false)
    }
  }

  /* ── Detail helpers ── */
  const openDetail = async (ticket) => {
    try {
      const endpoint = ticket._source === 'developer' ? '/developer-tickets' : '/tickets'
      const data = await apiGet(`${endpoint}/${ticket.id}`)
      setDetail({ ...data, _source: ticket._source })
      setReplies(Array.isArray(data.replies) ? data.replies : [])
      setReplyText('')
      setResolutionNote('')
    } catch (err) {
      notify(err?.message || 'Could not load the ticket.', 'error')
    }
  }

  const sendReply = async () => {
    if (!replyText.trim() || !detail) return
    setSendingReply(true)
    try {
      const endpoint = detail._source === 'developer' ? '/developer-tickets' : '/tickets'
      await apiPost(`${endpoint}/${detail.id}/reply`, { message: replyText.trim() })
      setReplyText('')
      const data = await apiGet(`${endpoint}/${detail.id}`)
      setReplies(Array.isArray(data.replies) ? data.replies : [])
    } catch (err) {
      notify(err?.message || 'Could not send reply.', 'error')
    } finally {
      setSendingReply(false)
    }
  }

  const changeStatus = async (newStatus) => {
    if (!detail) return
    if (newStatus === 'resolved' && !resolutionNote.trim()) {
      notify('Please add a resolution note before resolving.', 'error')
      return
    }
    setSavingStatus(true)
    try {
      const endpoint = detail._source === 'developer' ? '/developer-tickets' : '/tickets'
      const payload = { status: newStatus }
      if (newStatus === 'resolved') payload.resolution = resolutionNote.trim()
      await apiPut(`${endpoint}/${detail.id}`, payload)
      const refreshed = await apiGet(`${endpoint}/${detail.id}`).catch(() => null)
      if (refreshed) {
        setDetail({ ...refreshed, _source: detail._source })
        setReplies(Array.isArray(refreshed.replies) ? refreshed.replies : [])
      }
      setResolutionNote('')
      notify(`Ticket marked ${statusLabel(newStatus)}`)
      loadTickets(true)
    } catch (err) {
      notify(err?.message || 'Could not update ticket status.', 'error')
    } finally {
      setSavingStatus(false)
    }
  }

  const deleteTicket = async () => {
    if (!detail) return
    if (!window.confirm(`Delete ticket “${detail.subject}”?`)) return
    setDeleting(true)
    try {
      const endpoint = detail._source === 'developer' ? '/developer-tickets' : '/tickets'
      await apiDelete(`${endpoint}/${detail.id}`)
      setDetail(null)
      notify('Ticket deleted')
      loadTickets(true)
    } catch (err) {
      notify(err?.message || 'Could not delete ticket.', 'error')
    } finally {
      setDeleting(false)
    }
  }

  const kpis = [
    { label: 'TOTAL', value: counts.all, tone: 'total', tag: null, dot: true },
    { label: 'OPEN', value: counts.open, tone: 'open', tag: 'Active' },
    { label: 'IN PROGRESS', value: counts.in_progress, tone: 'progress', tag: 'Queue' },
    { label: 'RESOLVED', value: counts.resolved, tone: 'resolved', tag: 'Done' },
    { label: 'CLOSED', value: counts.closed, tone: 'closed', tag: 'Archived' },
  ]

  return (
    <div className="social-tickets">
      {toast && <div className={`tk-toast ${toast.tone === 'error' ? 'is-error' : ''}`} role="status">{toast.msg}</div>}

      {/* Header */}
      <div className="tk-header">
        <div className="tk-header-left">
          <h1>My Tickets</h1>
          <span className="tk-pill tk-count-pill">{filtered.length} shown</span>
          <span className="tk-pill tk-live-pill">
            <span className="tk-live-dot" />
            <span>Live · {refreshing ? 'Syncing…' : (lastUpdated ? timeNow() : '—')}</span>
          </span>
        </div>
        <button type="button" className="tk-btn tk-btn-primary" onClick={openRaise}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          <span>Raise Ticket</span>
        </button>
      </div>

      {/* 5 KPI cards */}
      <section className="tk-kpis" aria-label="Ticket Summary">
        {kpis.map((k) => (
          <article key={k.label} className={`tk-kpi tk-kpi-${k.tone}`}>
            <div className="tk-kpi-top">
              <span className="tk-label">{k.label}</span>
              {k.dot ? <span className="tk-kpi-dot" /> : <span className={`tk-kpi-tag tk-kpi-tag-${k.tone}`}>{k.tag}</span>}
            </div>
            <span className="tk-kpi-value">{k.value}</span>
          </article>
        ))}
      </section>

      {/* Table card */}
      <section className="tk-card tk-table-card" aria-label="Tickets List">
        <div className="tk-toolbar">
          <div className="tk-tabs" role="tablist" aria-label="Filter tickets by status">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.key}
                className={`tk-tab${statusFilter === tab.key ? ' is-active' : ''}`}
                onClick={() => setStatusFilter(tab.key)}
              >
                {tab.label} ({counts[tab.key] || 0})
              </button>
            ))}
          </div>
          <div className="tk-search-wrap">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input
              type="search"
              className="tk-search"
              placeholder="Search tickets..."
              aria-label="Search tickets"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="tk-table-wrap">
          <table className="tk-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Raised By</th>
                <th>NGO</th>
                <th>Department</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Date</th>
                <th className="tk-th-action">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="tk-empty-cell">Loading tickets...</td></tr>
              ) : paged.length === 0 ? (
                <tr><td colSpan={8} className="tk-empty-cell">No tickets found</td></tr>
              ) : paged.map((t) => {
                const group = groupOf(t.status)
                return (
                  <tr key={`${t._source}:${t.id}`} className="tk-row">
                    <td className="tk-subject">{t.subject || '—'}</td>
                    <td>{raisedByName(t)}</td>
                    <td>{t.ngo || '—'}</td>
                    <td><span className="tk-dept-pill">{t._source === 'developer' ? 'Dev' : (deptLabel(t.department) || categoryLabel(t.category) || '—')}</span></td>
                    <td><span className={`tk-badge tk-priority-${priorityTone(t.priority)}`}>{String(t.priority || 'low').replace(/\b\w/g, (c) => c.toUpperCase())}</span></td>
                    <td><span className={`tk-status tk-status-${group}`}>{statusLabel(t.status)}</span></td>
                    <td className="tk-date">{formatDate(t.created_at)}</td>
                    <td className="tk-action-cell">
                      <button type="button" className="tk-view-btn" onClick={() => openDetail(t)}>View</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination footer */}
        <div className="tk-pagination">
          <div className="tk-page-info">
            <span>Rows:</span>
            <select
              aria-label="Rows per page"
              className="tk-select tk-rows-select"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
            >
              {[20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <span>Showing {rangeStart}–{rangeEnd} of {filtered.length}</span>
          </div>
          <div className="tk-page-nav">
            <button type="button" className="tk-page-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button>
            <span className="tk-page-num">{safePage} / {totalPages}</span>
            <button type="button" className="tk-page-btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</button>
          </div>
        </div>
      </section>

      {/* Raise Ticket modal */}
      {raiseOpen && (
        <div className="tk-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) setRaiseOpen(false) }}>
          <div className="tk-modal" style={{ maxWidth: 580 }}>
            <div className="tk-modal-head">
              <div>
                <h3>Raise a Ticket</h3>
                <p>Share the issue with the right team.</p>
              </div>
              <button type="button" className="tk-icon-btn" onClick={() => setRaiseOpen(false)} aria-label="Close">✕</button>
            </div>
            <div className="tk-modal-body">
              {formErrors._general && <div className="tk-form-error">{formErrors._general}</div>}
              <div className="tk-asset-box">
                <div className="tk-asset-title">{deskLoading ? 'Fetching your asset info...' : 'Auto-filled from Asset Register'}</div>
                <div className="tk-form-grid">
                  <label className="tk-field">
                    <span className="tk-label">Desk Number *</span>
                    <input
                      className="tk-input"
                      value={form.desk_number}
                      placeholder="e.g. DESK-1 (AFLF)"
                      onChange={(e) => {
                        setForm((p) => ({ ...p, desk_number: e.target.value }))
                        if (formErrors.desk_number) setFormErrors((p) => { const n = { ...p }; delete n.desk_number; return n })
                      }}
                    />
                    {formErrors.desk_number && <span className="tk-field-error">{formErrors.desk_number}</span>}
                  </label>
                  <label className="tk-field">
                    <span className="tk-label">NGO</span>
                    <input className="tk-input" value={form.ngo} placeholder="e.g. AFLF Cabin" onChange={(e) => setForm((p) => ({ ...p, ngo: e.target.value }))} />
                  </label>
                </div>
              </div>
              <div className="tk-form-grid">
                <label className="tk-field">
                  <span className="tk-label">Category *</span>
                  <select className="tk-input tk-select-input" value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}>
                    {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                  <span className="tk-route-hint">→ Routed to: {routeLabel(form.category)}</span>
                </label>
                <label className="tk-field">
                  <span className="tk-label">Priority</span>
                  <select className="tk-input tk-select-input" value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
                    {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </label>
                <label className="tk-field tk-span-2">
                  <span className="tk-label">Subject *</span>
                  <input
                    className="tk-input"
                    value={form.subject}
                    placeholder="Brief title of the issue"
                    onChange={(e) => {
                      setForm((p) => ({ ...p, subject: e.target.value }))
                      if (formErrors.subject) setFormErrors((p) => { const n = { ...p }; delete n.subject; return n })
                    }}
                  />
                  {formErrors.subject && <span className="tk-field-error">{formErrors.subject}</span>}
                </label>
                <label className="tk-field tk-span-2">
                  <span className="tk-label">Description</span>
                  <textarea
                    className="tk-input tk-textarea"
                    rows={4}
                    maxLength={200}
                    value={form.description}
                    placeholder="Describe the issue in detail..."
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                  />
                  <span className="tk-char-count">{form.description.length}/200</span>
                </label>
              </div>
            </div>
            <div className="tk-modal-foot">
              <button type="button" className="tk-btn tk-btn-ghost" onClick={() => setRaiseOpen(false)} disabled={submitting}>Cancel</button>
              <button type="button" className="tk-btn tk-btn-primary" onClick={submitRaise} disabled={submitting}>
                {submitting ? 'Submitting...' : 'Submit Ticket'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ticket detail modal */}
      {detail && (
        <div className="tk-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setDetail(null) }}>
          <div className="tk-modal" style={{ maxWidth: 640 }}>
            <div className="tk-modal-head">
              <div>
                <h3>{detail.subject}</h3>
                <div className="tk-detail-badges">
                  <span className={`tk-status tk-status-${groupOf(detail.status)}`}>{statusLabel(detail.status)}</span>
                  <span className="tk-dept-pill">{detail._source === 'developer' ? 'Dev' : categoryLabel(detail.category || detail.department)}</span>
                  <span className={`tk-badge tk-priority-${priorityTone(detail.priority)}`}>{String(detail.priority || 'low').replace(/\b\w/g, (c) => c.toUpperCase())}</span>
                </div>
              </div>
              <button type="button" className="tk-icon-btn" onClick={() => setDetail(null)} aria-label="Close">✕</button>
            </div>
            <div className="tk-modal-body">
              <div className="tk-detail-grid">
                <div><span className="tk-label">Desk Number</span><div className="tk-detail-desk">{detail.desk_number || '—'}</div></div>
                <div><span className="tk-label">NGO</span><div>{detail.ngo || '—'}</div></div>
                <div><span className="tk-label">Raised By</span><div>{raisedByName(detail)}</div></div>
                <div><span className="tk-label">Category</span><div>{categoryLabel(detail.category) || '—'}</div></div>
                <div><span className="tk-label">Created</span><div>{formatDateTime(detail.created_at)}</div></div>
              </div>
              {detail.description && <div className="tk-detail-text">{detail.description}</div>}
              {detail.reference_id && <div className="tk-note">Reference: <strong>{detail.reference_id}</strong></div>}
              {detail.resolution && (
                <div className="tk-resolution">
                  <strong>Resolution</strong>
                  <div>{detail.resolution}</div>
                </div>
              )}

              <div className="tk-conversation">
                <div className="tk-section-title">Conversation</div>
                {replies.length === 0 ? (
                  <div className="tk-no-replies">No replies yet</div>
                ) : (
                  <div className="tk-replies">
                    {replies.map((r) => (
                      <div key={r.id} className="tk-reply">
                        <div className="tk-reply-meta">
                          {r.sender_panel || r.sender_type === 'user' ? (r.sender_name || 'Support') : 'You'}
                          {' · '}{formatDateTime(r.created_at)}
                        </div>
                        <div className="tk-reply-text">{r.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {canResolve && (detail.status === 'open' || detail.status === 'in_progress') && (
                <div className="tk-resolve-box">
                  <div className="tk-section-title">Update status</div>
                  <div className="tk-resolve-actions">
                    {detail.status === 'open' && (
                      <button type="button" className="tk-btn tk-btn-ghost" onClick={() => changeStatus('in_progress')} disabled={savingStatus}>
                        Mark In Progress
                      </button>
                    )}
                    <button
                      type="button"
                      className="tk-btn tk-btn-primary"
                      onClick={() => changeStatus('resolved')}
                      disabled={savingStatus || !resolutionNote.trim()}
                    >
                      {savingStatus ? 'Saving...' : 'Mark Resolved'}
                    </button>
                  </div>
                  <textarea
                    className="tk-input tk-textarea"
                    rows={2}
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Resolution note (required to resolve)..."
                  />
                </div>
              )}

              {(detail.status === 'open' || detail.status === 'in_progress') && (
                <div className="tk-resolve-box">
                  <div className="tk-section-title">Reply</div>
                  <div className="tk-reply-row">
                    <textarea
                      className="tk-input tk-textarea"
                      rows={2}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Type your reply..."
                    />
                    <button type="button" className="tk-btn tk-btn-primary" onClick={sendReply} disabled={sendingReply || !replyText.trim()}>
                      {sendingReply ? '...' : 'Send'}
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="tk-modal-foot">
              {canDelete && (
                <button type="button" className="tk-btn tk-btn-danger" onClick={deleteTicket} disabled={deleting} style={{ marginRight: 'auto' }}>
                  {deleting ? 'Deleting…' : 'Delete Ticket'}
                </button>
              )}
              <button type="button" className="tk-btn tk-btn-ghost" onClick={() => setDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
