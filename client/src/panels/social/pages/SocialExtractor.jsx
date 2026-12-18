import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, getToken } from '../../../api/auth'
import { API_BASE } from '../../../lib/apiBase'
import './socialExtractor.css'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const apiGetBlob = (p) => api(p, { _prefix: 'ucs', raw: true }).then((r) => r.blob())
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b), _prefix: 'ucs' })
const apiDelete = (p) => api(p, { method: 'DELETE', _prefix: 'ucs' })

const LEAD_STATUSES = [
  { id: 'new', label: 'New' },
  { id: 'not_contacted', label: 'Not contacted' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'interested', label: 'Interested' },
  { id: 'follow_up', label: 'Follow up' },
  { id: 'converted', label: 'Converted' },
  { id: 'not_interested', label: 'Not interested' },
  { id: 'invalid', label: 'Invalid' },
]
const SITE_LABEL = { google_maps: 'Google Maps', bing_search: 'Bing search', custom: 'Custom URL' }
const RUN_STATUS = {
  queued: { label: 'Queued', cls: 'is-queued' },
  claimed: { label: 'Claimed', cls: 'is-running' },
  running: { label: 'Running', cls: 'is-running' },
  done: { label: 'Done', cls: 'is-done' },
  stopped: { label: 'Stopped', cls: 'is-stopped' },
  failed: { label: 'Failed', cls: 'is-failed' },
}

const pad2 = (v) => String(v).padStart(2, '0')
const fmtDate = (v) => {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const fmtAgo = (v) => {
  if (!v) return 'never'
  const diff = Date.now() - new Date(v).getTime()
  if (!Number.isFinite(diff) || diff < 0) return 'just now'
  const s = Math.round(diff / 1000)
  if (s < 90) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 90) return `${m}m ago`
  const h = Math.round(m / 60)
  return `${h}h ago`
}
const saveBlob = (blob, name) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
const leadStatusLabel = (s) => LEAD_STATUSES.find((x) => x.id === s)?.label || String(s || 'New').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function Icon({ name, size = 16 }) {
  const c = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'db': return <svg {...c}><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/></svg>
    case 'call': return <svg {...c}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.2 4.2 2 2 0 0 1 4.2 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.7 2.7a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.4-1.4a2 2 0 0 1 2.1-.4c.9.4 1.8.6 2.7.7a2 2 0 0 1 1.7 2.1z"/></svg>
    case 'mail': return <svg {...c}><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>
    case 'today': return <svg {...c}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
    case 'trending': return <svg {...c}><path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/></svg>
    case 'target': return <svg {...c}><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
    case 'play': return <svg {...c}><polygon points="6 4 20 12 6 20 6 4"/></svg>
    case 'download': return <svg {...c}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
    case 'refresh': return <svg {...c}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10"/><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14"/></svg>
    case 'folder': return <svg {...c}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
    case 'extension': return <svg {...c}><path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"/></svg>
    default: return null
  }
}

export default function SocialExtractor() {
  const [stats, setStats] = useState(null)
  const [folders, setFolders] = useState([])
  const [categories, setCategories] = useState([])
  const [leads, setLeads] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [filters, setFilters] = useState({ q: '', category: '', status: '', emailValid: '', hasPhone: '', hasEmail: '', folderId: '', batchId: '' })
  const [applied, setApplied] = useState({ q: '', category: '', status: '', emailValid: '', hasPhone: '', hasEmail: '', folderId: '', batchId: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [exporting, setExporting] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [statusInfo, setStatusInfo] = useState(null)
  const [emailFinder, setEmailFinder] = useState(null)
  const [emailValidation, setEmailValidation] = useState(null)
  const [phoneValidation, setPhoneValidation] = useState(null)

  /* Runs + extension + new capture form */
  const [runs, setRuns] = useState([])
  const [shareFolder, setShareFolder] = useState(null)
  const [shareMembers, setShareMembers] = useState([])
  const [shareSelected, setShareSelected] = useState([])
  const [shareLoading, setShareLoading] = useState(false)
  const [shareSaving, setShareSaving] = useState(false)
  const [shareError, setShareError] = useState('')
  const [devices, setDevices] = useState([])
  const [online, setOnline] = useState(false)
  const [expanded, setExpanded] = useState({})
  const [jobsByRun, setJobsByRun] = useState({})
  const [raw, setRaw] = useState('')
  const [folderId, setFolderId] = useState('')
  const [site, setSite] = useState('google_maps')
  const [region, setRegion] = useState('Mumbai, Pune')
  const [gapSeconds, setGapSeconds] = useState(8)
  const [targetPhones, setTargetPhones] = useState(0)
  const [targetEmails, setTargetEmails] = useState(0)
  const [starting, setStarting] = useState(false)
  const toastTimer = useRef(null)

  const notify = (msg) => {
    setNotice(msg)
    setError('')
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setNotice(''), 4500)
  }

  const loadStats = useCallback(async () => {
    try { setStats(await apiGet('/accounts/extractor/leads/stats')) } catch { /* ignore */ }
  }, [])
  const loadFolders = useCallback(async () => {
    try {
      const d = await apiGet('/accounts/extractor/folders')
      setFolders(Array.isArray(d?.folders) ? d.folders : [])
    } catch { setFolders([]) }
  }, [])
  const loadCategories = useCallback(async () => {
    try {
      const d = await apiGet('/accounts/extractor/leads/categories')
      setCategories(Array.isArray(d?.categories) ? d.categories : [])
    } catch { setCategories([]) }
  }, [])
  const loadRuns = useCallback(async () => {
    try {
      const d = await apiGet('/accounts/extractor/runs?limit=25')
      setRuns(Array.isArray(d?.runs) ? d.runs : [])
      setDevices(Array.isArray(d?.devices) ? d.devices : [])
      setOnline(Boolean(d?.online))
    } catch { /* ignore */ }
  }, [])
  const loadStatus = useCallback(async () => {
    try { setStatusInfo(await apiGet('/accounts/extractor/status')) }
    catch (e) { setStatusInfo({ ok: false, message: e?.message || 'Backend not reachable' }) }
  }, [])

  const queryString = useCallback((extra = {}, source = applied) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...source, ...extra })) {
      if (v === '' || v == null) continue
      params.set(k, v)
    }
    return params.toString()
  }, [applied])

  const loadLeads = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await apiGet(`/accounts/extractor/leads?${queryString({ page, pageSize })}`)
      setLeads(Array.isArray(data?.results) ? data.results : [])
      setTotal(Number(data?.total) || 0)
    } catch (e) {
      setError(e?.message || 'Failed to load leads')
      setLeads([])
    } finally { setLoading(false) }
  }, [page, pageSize, queryString])

  const loadEmailStatus = useCallback(async () => {
    try { setEmailFinder(await apiGet('/accounts/extractor/emails/status')) } catch { /* ignore */ }
  }, [])
  const loadEmailValidation = useCallback(async () => {
    try { setEmailValidation(await apiGet('/accounts/extractor/emails/validate/status')) } catch { /* ignore */ }
  }, [])
  const loadPhoneValidation = useCallback(async () => {
    try { setPhoneValidation(await apiGet('/accounts/extractor/phones/validation')) } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    loadStats(); loadCategories(); loadFolders(); loadRuns(); loadEmailStatus(); loadEmailValidation(); loadPhoneValidation()
    const t1 = window.setInterval(loadRuns, 15000)
    const t2 = window.setInterval(() => { loadEmailStatus(); loadEmailValidation(); loadPhoneValidation() }, 10000)
    return () => { window.clearInterval(t1); window.clearInterval(t2) }
  }, [loadStats, loadCategories, loadFolders, loadRuns, loadEmailStatus, loadEmailValidation, loadPhoneValidation])

  useEffect(() => { loadLeads() }, [loadLeads])
  useEffect(() => {
    setFolderId((prev) => (prev && folders.some((f) => String(f.id) === String(prev)) ? prev : (folders[0]?.id ? String(folders[0].id) : '')))
  }, [folders])
  useEffect(() => { if (!online) loadStatus() }, [online, loadStatus])
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  useEffect(() => {
    if (!emailFinder?.running) return undefined
    const t = window.setInterval(async () => {
      try {
        const d = await apiGet('/accounts/extractor/emails/status')
        setEmailFinder(d)
        if (!d?.running) {
          const run = d?.lastRun
          notify(run ? `Email finder finished: ${run.found ?? 0} found, ${run.notFound ?? 0} not found.` : 'Email finder finished.')
          loadLeads(); loadStats()
        }
      } catch { /* retry */ }
    }, 4000)
    return () => window.clearInterval(t)
  }, [emailFinder?.running, loadLeads, loadStats])

  useEffect(() => {
    if (!emailValidation?.running) return undefined
    const t = window.setInterval(async () => {
      try {
        const d = await apiGet('/accounts/extractor/emails/validate/status')
        setEmailValidation(d)
        if (!d?.running) {
          const run = d?.lastRun
          notify(run ? `Email validation finished: ${run.valid ?? 0} valid, ${run.invalid ?? 0} invalid.` : 'Email validation finished.')
          loadLeads(); loadStats()
        }
      } catch { /* retry */ }
    }, 3000)
    return () => window.clearInterval(t)
  }, [emailValidation?.running, loadLeads, loadStats])

  useEffect(() => {
    const t = window.setTimeout(() => {
      setApplied((f) => (f.q === filters.q ? f : { ...f, q: filters.q }))
      setPage(1)
    }, 350)
    return () => window.clearTimeout(t)
  }, [filters.q])

  const applyFilter = (key, value) => {
    setFilters((f) => ({ ...f, [key]: value }))
    setApplied((f) => ({ ...f, [key]: value }))
    setPage(1)
  }

  const startCapture = async () => {
    if (!raw.trim()) { setError('Add at least one search, one per line.'); return }
    if (!folderId) { setError('Create and select a folder before starting a capture.'); return }
    setStarting(true); setError(''); setNotice('')
    try {
      const data = await apiPost('/accounts/extractor/runs', {
        site, raw, region, folderId: folderId || undefined,
        settings: {
          gapMs: Math.min(60, Math.max(4, Number(gapSeconds) || 8)) * 1000,
          deepMaps: true, activeTab: false,
          targetPhones: Math.max(0, Number(targetPhones) || 0),
          targetEmails: Math.max(0, Number(targetEmails) || 0),
          ultimateScroll: false,
        },
      })
      const count = data?.run?.totalJobs ?? 0
      notify(`Queued ${count} search${count === 1 ? '' : 'es'}. ${online ? 'The extension will start within 30 seconds.' : 'Open Chrome with the extension installed so it can start.'}`)
      if (Array.isArray(data?.errors) && data.errors.length) setError(data.errors.join(' '))
      setRaw('')
      await loadRuns()
    } catch (e) { setError(e?.message || 'Could not queue this run.') } finally { setStarting(false) }
  }

  const createFolder = async () => {
    const name = window.prompt('New folder name')
    if (!name || !name.trim()) return
    try {
      const d = await apiPost('/accounts/extractor/folders', { name: name.trim() })
      await loadFolders()
      if (d?.folder?.id) setFolderId(d.folder.id)
      notify('Folder created.')
    } catch (e) { setError(e?.message || 'Could not create the folder.') }
  }

  const renameFolder = async (folder) => {
    const name = window.prompt('Rename folder', folder.name)
    if (!name || !name.trim() || name.trim() === folder.name) return
    try {
      await api(`/accounts/extractor/folders/${encodeURIComponent(folder.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() }),
        _prefix: 'ucs',
      })
      await loadFolders()
      notify('Folder renamed.')
    } catch (e) { setError(e?.message || 'Could not rename the folder.') }
  }

  const deleteFolder = async (folder) => {
    const count = Number(folder.leadCount) || 0
    const message = count > 0
      ? `Delete folder "${folder.name}" AND all ${count} lead${count === 1 ? '' : 's'} inside it? This cannot be undone.`
      : `Delete folder "${folder.name}"? This cannot be undone.`
    if (!window.confirm(message)) return
    try {
      const res = await apiDelete(`/accounts/extractor/folders/${encodeURIComponent(folder.id)}`)
      if (String(filters.folderId) === String(folder.id)) {
        const next = { ...filters, folderId: '', batchId: '' }
        setFilters(next); setApplied(next); setPage(1)
      }
      if (String(folderId) === String(folder.id)) setFolderId('')
      await Promise.all([loadFolders(), loadLeads(), loadStats(), loadCategories()])
      notify(res?.deletedLeads ? `Folder deleted with ${res.deletedLeads} lead(s).` : 'Folder deleted.')
    } catch (e) { setError(e?.message || 'Could not delete the folder.') }
  }

  const openShareFolder = async (folder) => {
    setShareFolder(folder)
    setShareMembers([])
    setShareSelected([])
    setShareError('')
    setShareLoading(true)
    try {
      const d = await apiGet(`/accounts/extractor/folders/${encodeURIComponent(folder.id)}/members`)
      setShareMembers(Array.isArray(d?.members) ? d.members : [])
      setShareSelected((Array.isArray(d?.grantee_ids) ? d.grantee_ids : []).map(String))
    } catch (e) {
      setShareError(e?.message || 'Could not load folder access.')
    } finally { setShareLoading(false) }
  }

  const toggleShareMember = (id) => {
    setShareSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const saveShareFolder = async () => {
    if (!shareFolder) return
    setShareSaving(true)
    setShareError('')
    try {
      await api(`/accounts/extractor/folders/${encodeURIComponent(shareFolder.id)}/members`, {
        method: 'PUT',
        body: JSON.stringify({ user_ids: shareSelected }),
        _prefix: 'ucs',
      })
      await loadFolders()
      notify('Folder access updated.')
      setShareFolder(null)
    } catch (e) {
      setShareError(e?.message || 'Could not save folder access.')
    } finally { setShareSaving(false) }
  }

  const toggleSearches = async (run) => {
    const next = !expanded[run.id]
    setExpanded((prev) => ({ ...prev, [run.id]: next }))
    if (next && !jobsByRun[run.id]) {
      try {
        const d = await apiGet(`/accounts/extractor/runs/${run.id}`)
        setJobsByRun((prev) => ({ ...prev, [run.id]: Array.isArray(d?.jobs) ? d.jobs : [] }))
      } catch { /* ignore */ }
    }
  }

  const viewRunLeads = async (run) => {
    let jobs = jobsByRun[run.id]
    if (!jobs) {
      try {
        const d = await apiGet(`/accounts/extractor/runs/${run.id}`)
        jobs = Array.isArray(d?.jobs) ? d.jobs : []
        setJobsByRun((prev) => ({ ...prev, [run.id]: jobs }))
      } catch { setError('Could not load this run.'); return }
    }
    const batchIds = (jobs || []).flatMap((j) => j.batchIds || []).filter(Boolean).slice(0, 50).join(',')
    if (!batchIds) { setError('No saved batches were reported for this run yet.'); return }
    const next = { ...filters, folderId: '', batchId: batchIds }
    setFilters(next); setApplied(next); setPage(1)
  }

  const deleteRun = async (run) => {
    if (!window.confirm('Remove this run from the list? Captured leads are kept.')) return
    try { await apiDelete(`/accounts/extractor/runs/${run.id}`); await loadRuns() }
    catch (e) { setError(e?.message || 'Could not remove this run.') }
  }

  const exportCsv = async (format) => {
    setExporting(format); setError('')
    try {
      const blob = await apiGetBlob(`/accounts/extractor/leads/export?${queryString({ format })}`)
      const now = new Date()
      const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`
      saveBlob(blob, `ucs-extractor-leads-${format}-filtered-${stamp}.csv`)
      notify(`Exported ${format === 'full' ? 'full details' : 'WhatsApp-ready'} CSV.`)
    } catch (e) { setError(e?.message || 'Export failed') } finally { setExporting('') }
  }

  const startEmailFinder = async () => {
    setError(''); setNotice('')
    try {
      const d = await apiPost('/accounts/extractor/emails/find', { limit: 25, scope: 'pending' })
      notify(d?.started ? `Finding emails for ${d.queued} lead${d.queued === 1 ? '' : 's'} in the background…` : (d?.message || 'No leads are waiting for an email.'))
      await loadEmailStatus()
    } catch (e) { setError(e?.message || 'Could not start the email finder.') }
  }

  const startEmailValidation = async () => {
    setError(''); setNotice('')
    try {
      const d = await apiPost('/accounts/extractor/emails/validate', { limit: 500 })
      notify(d?.started ? `Validating ${d.queued} email${d.queued === 1 ? '' : 's'} in the background…` : (d?.message || 'No unchecked emails to validate.'))
      await loadEmailValidation()
    } catch (e) { setError(e?.message || 'Could not start email validation.') }
  }

  const downloadExtension = async () => {
    setDownloading(true); setError('')
    try {
      const token = getToken('ucs')
      const res = await fetch(`${String(API_BASE || '').replace(/\/+$/, '')}/accounts/extractor/extension.zip`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) throw new Error(`Download failed (${res.status})`)
      saveBlob(await res.blob(), 'ucs-extractor-capture.zip')
      notify('Extension package downloaded. Unzip it and load it in Chrome.')
    } catch (e) { setError(e?.message || 'Could not download the extension package') } finally { setDownloading(false) }
  }

  const testConnection = async () => {
    await loadRuns()
    notify(online ? 'Extension is connected and responding.' : 'Extension is not responding. Open Chrome with the extension installed.')
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const selectedFolder = folders.find((f) => String(f.id) === String(applied.folderId))
  const validCount = emailValidation?.counts?.valid
  const invalidCount = emailValidation?.counts?.invalid

  return (
    <div className="social-ex">
      <header className="ex-head">
        <h1>Extractor Lead Engine</h1>
        <p>Capture business listings from Chrome, review mobile-ready leads, and send the right ones to WhatsApp or email.</p>
      </header>

      {error && <div className="ex-banner is-error">{error}</div>}
      {notice && !error && <div className="ex-banner is-notice">{notice}</div>}

      {/* KPI cards */}
      <section className="ex-kpis" aria-label="Extractor Summary">
        <article className="ex-kpi">
          <div className="ex-kpi-top"><span>Total Captures</span><Icon name="db" size={16} /></div>
          <div className="ex-kpi-value"><strong>{stats?.total ?? '—'}</strong><span className="ex-pill">All time</span></div>
          <p>All captured businesses</p>
        </article>
        <article className="ex-kpi">
          <div className="ex-kpi-top"><span>Phones Found</span><Icon name="call" size={16} /></div>
          <div className="ex-kpi-value">
            <strong>{stats?.withPhone ?? '—'}</strong>
            <span className={`ex-pill${phoneValidation ? ' is-green' : ''}`}>
              {phoneValidation ? `${n(phoneValidation.valid)} WhatsApp` : 'Mobile'}
            </span>
          </div>
          <div className="ex-kpi-foot">
            <p>
              {phoneValidation
                ? `${n(phoneValidation.valid)} valid · ${n(phoneValidation.invalid)} invalid · ${n(phoneValidation.unchecked)} unchecked${phoneValidation.running ? ' · checking…' : ''}`
                : 'Mobile numbers on file'}
            </p>
          </div>
        </article>
        <article className="ex-kpi">
          <div className="ex-kpi-top"><span>Emails Found</span><span className="ex-kpi-mail"><Icon name="mail" size={16} /></span></div>
          <div className="ex-kpi-value"><strong>{stats?.withEmail ?? '—'}</strong><span className="ex-pill is-blue">Email</span></div>
          <p>{validCount != null ? `${validCount} valid · ${invalidCount ?? 0} invalid` : 'Email addresses on file'}</p>
        </article>
        <article className="ex-kpi">
          <div className="ex-kpi-top"><span>Captured Today</span><span className="ex-kpi-grey"><Icon name="today" size={16} /></span></div>
          <div className="ex-kpi-value"><strong>{stats?.capturedToday ?? '—'}</strong><span className="ex-pill">Today</span></div>
          <p>Since midnight</p>
        </article>
        <article className="ex-kpi">
          <div className="ex-kpi-top"><span>Last 7 Days</span><Icon name="trending" size={16} /></div>
          <div className="ex-kpi-value"><strong>{stats?.captured7d ?? '—'}</strong><span className="ex-pill is-green">7 days</span></div>
          <p>Rolling week</p>
        </article>
      </section>

      {/* Capture form + side */}
      <div className="ex-capture-grid">
        <section className="ex-card ex-capture-card" aria-label="New Capture">
          <div className="ex-card-head ex-capture-head">
            <span className="ex-capture-icon"><Icon name="target" size={19} /></span>
            <div>
              <h2>New Capture</h2>
              <p>Add one search per line. Add <code>| City</code> on a line to override the city.</p>
            </div>
          </div>
          <label className="ex-field">
            <span className="ex-label">SEARCHES</span>
            <textarea
              className="ex-input ex-textarea"
              rows={4}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={'restaurants\ndentists\ngyms | Pune'}
            />
          </label>
          <div className="ex-field">
            <span className="ex-label">SAVE LEADS IN FOLDER</span>
            <div className="ex-folder-row">
              <select className="ex-input ex-select ex-folder-select" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                {folders.length === 0 && <option value="">Create a folder first</option>}
                {folders.map((f) => <option key={f.id} value={f.id}>{f.name}{f.ownerName ? ` — ${f.ownerName}` : ''}</option>)}
              </select>
              <button type="button" className="ex-btn ex-btn-soft" onClick={createFolder}>+ New folder</button>
            </div>
          </div>
          <div className="ex-form-row ex-row-2">
            <label className="ex-field">
              <span className="ex-label">SOURCE</span>
              <select className="ex-input ex-select" value={site} onChange={(e) => setSite(e.target.value)}>
                <option value="google_maps">Google Maps</option>
                <option value="bing_search">Bing search</option>
                <option value="custom">Custom URL</option>
              </select>
            </label>
            <label className="ex-field">
              <span className="ex-label">CITY / REGION</span>
              <input className="ex-input" value={region} onChange={(e) => setRegion(e.target.value)} placeholder="Mumbai, Pune" />
            </label>
          </div>
          <div className="ex-form-row ex-row-3">
            <label className="ex-field">
              <span className="ex-label">GAP (S)</span>
              <input className="ex-input" type="number" min="4" max="60" value={gapSeconds} onChange={(e) => setGapSeconds(e.target.value)} />
            </label>
            <label className="ex-field">
              <span className="ex-label">STOP AT PHONES</span>
              <input className="ex-input" type="number" min="0" value={targetPhones} onChange={(e) => setTargetPhones(e.target.value)} />
            </label>
            <label className="ex-field">
              <span className="ex-label">STOP AT EMAILS</span>
              <input className="ex-input" type="number" min="0" value={targetEmails} onChange={(e) => setTargetEmails(e.target.value)} />
            </label>
          </div>
          <div className="ex-capture-foot">
            <button type="button" className="ex-btn ex-btn-primary ex-btn-lg" onClick={startCapture} disabled={starting || !raw.trim()}>
              <Icon name="play" size={16} />
              <span>{starting ? 'Queuing…' : 'Start Capture'}</span>
            </button>
          </div>
        </section>

        <div className="ex-side-col">
          <div className="ex-side-inner">
          <section className="ex-card ex-ext-status" aria-label="Extension Status">
            <span className={`ex-ext-icon${online ? ' is-online' : ''}`}><Icon name="extension" size={20} /></span>
            <div className="ex-ext-copy">
              <strong>{online ? 'Extension Connected' : devices.length ? 'Extension Not Responding' : 'Extension Not Installed'}</strong>
              <span>
                {online ? 'Queued searches start automatically.'
                  : devices.length ? `Open Chrome · Last seen ${fmtAgo(devices[0]?.lastSeenAt)}`
                    : statusInfo?.message || 'Install it once from Extension Setup.'}
              </span>
            </div>
            <span className={`ex-ext-badge${online ? ' is-online' : ''}`}>{online ? 'Online' : devices.length ? 'Waiting' : 'Setup'}</span>
          </section>

          <section className="ex-card ex-runs-card" aria-label="Recent Runs">
            <div className="ex-runs-head">
              <div>
                <h2>Recent Runs</h2>
                <p>Latest captures from Chrome</p>
              </div>
              <button type="button" className="ex-link-btn" onClick={() => document.getElementById('ex-leads')?.scrollIntoView({ behavior: 'smooth' })}>View All →</button>
            </div>
            {runs.length === 0 ? <div className="ex-empty-note">No runs yet. Start a capture to see progress here.</div> : (
              <div className="ex-runs-list">
                {runs.slice(0, 4).map((run) => {
                  const st = RUN_STATUS[run.status] || RUN_STATUS.queued
                  const totalJobs = Math.max(1, n(run.totalJobs))
                  const done = Math.min(totalJobs, n(run.doneJobs))
                  const pct = run.status === 'done' ? 100 : Math.round((done / totalJobs) * 100)
                  const failed = Math.max(0, n(run.totalJobs) - n(run.doneJobs) - (n(run.rowsCaptured) ? 0 : 0))
                  const open = Boolean(expanded[run.id])
                  const jobs = jobsByRun[run.id] || []
                  return (
                    <article key={run.id} className="ex-run">
                      <div className="ex-run-head">
                        <div>
                          <strong>{SITE_LABEL[run.site] || run.site}{run.region ? ` · ${run.region}` : ''}</strong>
                          <span>{fmtDate(run.createdAt)}{run.requestedByName ? ` · ${run.requestedByName}` : ''}</span>
                        </div>
                        <span className={`ex-run-status ${st.cls}`}>{st.label}</span>
                      </div>
                      <p className="ex-run-meta">
                        {n(run.doneJobs)} of {n(run.totalJobs)} searches captured · {n(run.rowsCaptured)} rows saved · {n(run.phonesCaptured)} numbers found · {n(run.emailsCaptured)} emails found
                      </p>
                      <div className="ex-track"><div className="ex-track-fill" style={{ width: `${Math.max(3, pct)}%` }} /></div>
                      <div className="ex-run-foot">
                        <span>{n(run.rowsCaptured)} rows · {n(run.phonesCaptured)} phones · {n(run.emailsCaptured)} emails</span>
                        <div className="ex-run-actions">
                          <button type="button" className="ex-mini-btn" onClick={() => viewRunLeads(run)} disabled={!n(run.rowsCaptured)}>View leads</button>
                          <button type="button" className="ex-mini-btn is-ghost" onClick={() => toggleSearches(run)}>{open ? 'Hide' : 'Searches'}</button>
                          {(run.status === 'done' || run.status === 'stopped' || run.status === 'failed') && (
                            <button type="button" className="ex-mini-btn is-danger" onClick={() => deleteRun(run)}>Delete</button>
                          )}
                        </div>
                      </div>
                      {open && (
                        <div className="ex-jobs">
                          {jobs.length === 0 ? <span className="ex-empty-note">Loading searches…</span> : jobs.map((j) => (
                            <div key={j.position} className="ex-job-row">
                              <span className={`ex-job-status is-${j.status}`}>{j.status}</span>
                              <span className="ex-job-label">{j.label}</span>
                              <span className="ex-job-meta">{j.rows} rows · {j.phones} phones</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </section>
          </div>
        </div>
      </div>

      {/* Folders */}
      <section id="ex-folders" className="ex-card ex-folders-card" aria-label="Folders">
        <div className="ex-folders-head">
          <div>
            <div className="ex-leads-title-row">
              <h2>Folders</h2>
              <span className="ex-count-pill">{folders.length}</span>
            </div>
            <p className="ex-folders-sub">Click a folder to view its leads in Captured leads below.</p>
          </div>
        </div>
        {folders.length === 0 ? (
          <div className="ex-empty-note">No folders yet. Create one from the New Capture form above to start filing leads.</div>
        ) : (
          <div className="ex-folder-grid">
            {[...folders].sort((a, b) => n(b.leadCount) - n(a.leadCount)).map((f) => (
              <div
                key={f.id}
                role="button"
                tabIndex={0}
                className={`ex-folder-card${String(applied.folderId) === String(f.id) ? ' is-active' : ''}`}
                onClick={() => {
                  const next = { ...filters, folderId: f.id, batchId: '' }
                  setFilters(next); setApplied(next); setPage(1)
                  window.setTimeout(() => document.getElementById('ex-leads')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    const next = { ...filters, folderId: f.id, batchId: '' }
                    setFilters(next); setApplied(next); setPage(1)
                    window.setTimeout(() => document.getElementById('ex-leads')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
                  }
                }}
              >
                <span className="ex-folder-icon"><Icon name="folder" size={22} /></span>
                <span className="ex-folder-copy">
                  <strong>{f.name}</strong>
                  <span>
                    {n(f.leadCount).toLocaleString('en-IN')} lead{n(f.leadCount) === 1 ? '' : 's'}
                    {f.ownerName ? ` · ${f.ownerName}` : ''}
                    {Number(f.sharedCount) > 0 ? ` · Shared with ${f.sharedCount}` : ''}
                  </span>
                </span>
                {f.canManage !== false && (
                  <span className="ex-folder-card-actions">
                    <button
                      type="button"
                      className="ex-folder-act"
                      title={`Grant access to ${f.name}`}
                      onClick={(e) => { e.stopPropagation(); openShareFolder(f) }}
                    >Access</button>
                    <button
                      type="button"
                      className="ex-folder-act"
                      title={`Rename ${f.name}`}
                      onClick={(e) => { e.stopPropagation(); renameFolder(f) }}
                    >Rename</button>
                    <button
                      type="button"
                      className="ex-folder-act is-danger"
                      title={`Delete ${f.name} and its leads`}
                      onClick={(e) => { e.stopPropagation(); deleteFolder(f) }}
                    >Delete</button>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Captured leads */}
      <section id="ex-leads" className="ex-card ex-leads-card" aria-label="Captured Leads">
        <div className="ex-leads-toolbar">
          <div className="ex-leads-title">
            <div className="ex-leads-title-row">
              <h2>Captured leads</h2>
              <span className="ex-count-pill">{total.toLocaleString('en-IN')}</span>
              {selectedFolder && (
                <button
                  type="button"
                  className="ex-active-folder"
                  title="Clear folder filter"
                  onClick={() => { const next = { ...filters, folderId: '', batchId: '' }; setFilters(next); setApplied(next); setPage(1) }}
                >
                  Folder: {selectedFolder.name} ×
                </button>
              )}
            </div>
          </div>
          <div className="ex-leads-actions">
            {selectedFolder && <button type="button" className="ex-btn ex-btn-soft" onClick={async () => {
              try {
                const blob = await apiGetBlob(`/accounts/extractor/folders/${selectedFolder.id}/export.xlsx`)
                saveBlob(blob, `extractor-${selectedFolder.name.replace(/[^\w -]+/g, '').trim() || 'folder'}.xlsx`)
              } catch (e) { setError(e?.message || 'Could not download folder Excel') }
            }}>Excel · {selectedFolder.name}</button>}
            <button type="button" className="ex-btn ex-btn-soft" onClick={() => exportCsv('whatsapp')} disabled={!!exporting || total === 0}>{exporting === 'whatsapp' ? 'Preparing…' : 'WhatsApp CSV'}</button>
            <button type="button" className="ex-btn ex-btn-soft" onClick={() => exportCsv('full')} disabled={!!exporting || total === 0}>{exporting === 'full' ? 'Preparing…' : 'Full CSV'}</button>
            <button type="button" className="ex-btn ex-btn-ghost" onClick={() => { loadLeads(); loadStats(); loadCategories(); loadFolders(); loadPhoneValidation(); }} disabled={loading}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>
        </div>

        <div className="ex-filters">
          <label className="ex-field ex-search-field">
            <span className="ex-label">SEARCH</span>
            <input className="ex-input" type="search" placeholder="Name, phone, address, email..." value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} />
          </label>
          <label className="ex-field">
            <span className="ex-label">CATEGORY</span>
            <select className="ex-input ex-select" value={filters.category} onChange={(e) => applyFilter('category', e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.count})</option>)}
            </select>
          </label>
          <label className="ex-field">
            <span className="ex-label">STATUS</span>
            <select className="ex-input ex-select" value={filters.status} onChange={(e) => applyFilter('status', e.target.value)}>
              <option value="">All statuses</option>
              {LEAD_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label} ({stats?.byStatus?.[s.id] ?? 0})</option>)}
            </select>
          </label>
          <label className="ex-field">
            <span className="ex-label">EMAIL CHECK</span>
            <select className="ex-input ex-select" value={filters.emailValid} onChange={(e) => applyFilter('emailValid', e.target.value)}>
              <option value="">Any</option>
              <option value="valid">Valid only</option>
              <option value="invalid">Invalid</option>
              <option value="pending">Missing / Unchecked</option>
            </select>
          </label>
          <div className="ex-checks">
            <label><input type="checkbox" checked={filters.hasPhone === 'true'} onChange={(e) => applyFilter('hasPhone', e.target.checked ? 'true' : '')} /> Mobile</label>
            <label><input type="checkbox" checked={filters.hasEmail === 'true'} onChange={(e) => applyFilter('hasEmail', e.target.checked ? 'true' : '')} /> Email</label>
          </div>
        </div>

        {applied.batchId && (
          <div className="ex-batch-note">
            Showing leads from the selected capture run.
            <button type="button" className="ex-link-btn" onClick={() => { const next = { ...filters, folderId: '', batchId: '' }; setFilters(next); setApplied(next); setPage(1) }}>Show all leads</button>
          </div>
        )}

        <div className="ex-table-wrap">
          <table className="ex-table">
            <thead>
              <tr><th>Business</th><th>Phone</th><th>Email</th><th>Category</th><th>Captured</th><th className="ex-th-right">Status</th></tr>
            </thead>
            <tbody>
              {loading && leads.length === 0 && <tr><td colSpan={6} className="ex-td-empty">Loading captured leads…</td></tr>}
              {!loading && leads.length === 0 && <tr><td colSpan={6} className="ex-td-empty">No leads captured yet. Start a capture above.</td></tr>}
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <div className="ex-biz-name">{lead.displayName || '—'}</div>
                    {lead.address && <div className="ex-biz-address" title={lead.address}>{lead.address}</div>}
                  </td>
                  <td className="ex-phone">{lead.phoneE164 || lead.phoneRaw || '—'}</td>
                  <td>
                    {lead.email ? (
                      <>
                        <a href={`mailto:${lead.email}`} className="ex-email-link">{lead.email}</a>
                        {lead.emailValid === true && <span className="ex-email-tag is-valid">Valid</span>}
                        {lead.emailValid === false && <span className="ex-email-tag is-invalid">Invalid</span>}
                      </>
                    ) : '—'}
                  </td>
                  <td>{lead.categoryLabel || lead.category || '—'}</td>
                  <td className="ex-captured">{fmtDate(lead.capturedAt)}</td>
                  <td className="ex-td-right"><span className={`ex-lead-status is-${lead.leadStatus || 'new'}`}>{leadStatusLabel(lead.leadStatus)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ex-pager">
          <div className="ex-pager-left">
            <button type="button" className="ex-page-btn" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>Previous</button>
            <span>Page {page} of {pageCount}</span>
          </div>
          <div className="ex-pager-right">
            <select className="ex-input ex-select ex-page-size" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}>
              <option value={25}>25 per page</option>
              <option value={50}>50 per page</option>
              <option value={100}>100 per page</option>
            </select>
            <button type="button" className="ex-page-btn is-next" disabled={page >= pageCount || loading} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>Next</button>
          </div>
        </div>
      </section>

      {/* Bottom setup & help */}
      <div className="ex-bottom-grid">
        <section className="ex-card ex-setup-card" aria-label="Connect Chrome extension">
          <div className="ex-setup-head">
            <div>
              <h2>Connect the Chrome extension</h2>
              <p>One-time setup. Once Chrome connects, captures run in the background.</p>
            </div>
            <span className="ex-pill is-green">{stats?.total != null ? `${n(stats.total)} stored` : '— stored'}</span>
          </div>
          <div className="ex-setup-actions">
            <button type="button" className="ex-btn ex-btn-primary" onClick={downloadExtension} disabled={downloading}>
              <Icon name="download" size={15} /> {downloading ? 'Downloading…' : 'Download extension'}
            </button>
            <button type="button" className="ex-btn ex-btn-soft" onClick={testConnection}>Test connection</button>
          </div>
          <ol className="ex-steps">
            <li><span>1</span> Download the zip and unzip it to a folder.</li>
            <li><span>2</span> Open <code>chrome://extensions</code> in Chrome.</li>
            <li><span>3</span> Turn on <strong>Developer mode</strong>.</li>
            <li><span>4</span> Click <strong>Load unpacked</strong> and choose the unzipped folder.</li>
            <li><span>5</span> Reload the CRM once to update the connection status.</li>
          </ol>
        </section>
        <section className="ex-card ex-next-card" aria-label="What happens next">
          <h2>What happens next</h2>
          <p>The extension polls the CRM every 30 seconds, opens the pages you queued, reads the visible business rows, and saves mobile numbers.</p>
          <p>For Google Maps, the extension opens each place page to read phone, website, and address. Up to 30 searches can run in one capture.</p>
          <p>The downloaded zip contains your CRM token in <code>config.js</code>. Do not share the folder.</p>
        </section>
      </div>

      {shareFolder && (
        <div
          className="ex-share-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Folder access for ${shareFolder.name}`}
          onClick={(e) => { if (e.target === e.currentTarget) setShareFolder(null) }}
        >
          <div className="ex-share-modal">
            <div className="ex-share-head">
              <div>
                <h3>Folder access</h3>
                <p>{shareFolder.name}</p>
              </div>
              <button type="button" className="ex-share-close" aria-label="Close folder access" onClick={() => setShareFolder(null)}>×</button>
            </div>
            <p className="ex-share-hint">
              People ticked here can see this folder and all leads inside it in their Extractor and bulk senders.
              Only the folder owner and the Digital Head can rename, delete, or change access.
            </p>
            {shareLoading ? (
              <div className="ex-share-empty">Loading team…</div>
            ) : shareError ? (
              <div className="ex-share-error" role="alert">{shareError}</div>
            ) : shareMembers.length === 0 ? (
              <div className="ex-share-empty">No other Social/Digital team members found.</div>
            ) : (
              <div className="ex-share-list">
                {shareMembers.map((m) => {
                  const checked = shareSelected.includes(String(m.id))
                  return (
                    <label key={m.id} className={`ex-share-item${checked ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleShareMember(String(m.id))}
                      />
                      <span className="ex-share-name">{m.name}</span>
                      <span className="ex-share-dept">{m.department || 'Team'}</span>
                    </label>
                  )
                })}
              </div>
            )}
            <div className="ex-share-foot">
              <button type="button" className="ex-btn ex-btn-soft" onClick={() => setShareFolder(null)}>Cancel</button>
              <button type="button" className="ex-btn ex-btn-primary" onClick={saveShareFolder} disabled={shareSaving || shareLoading}>
                {shareSaving ? 'Saving…' : 'Save access'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function n(v) { const x = Number(v); return Number.isFinite(x) ? x : 0 }
