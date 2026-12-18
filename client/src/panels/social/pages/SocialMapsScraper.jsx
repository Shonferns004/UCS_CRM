import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/auth'
import './socialMapsScraper.css'

const apiGet = (p) => api(p, { _prefix: 'ucs', cache: 'no-store' })
const apiGetBlob = (p) => api(p, { _prefix: 'ucs', raw: true, cache: 'no-store' }).then((r) => r.blob())
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b || {}), _prefix: 'ucs' })
const apiDelete = (p) => api(p, { method: 'DELETE', _prefix: 'ucs' })

const STATUS_META = {
  pending: { label: 'Queued', cls: 'is-running' },
  working: { label: 'Running', cls: 'is-running' },
  ok: { label: 'Done', cls: 'is-done' },
  failed: { label: 'Failed', cls: 'is-failed' },
  cancelled: { label: 'Stopped', cls: 'is-stopped' },
}

const SOCIAL_BADGES = [
  ['instagram', 'IG', 'Instagram'],
  ['facebook', 'FB', 'Facebook'],
  ['linkedin', 'IN', 'LinkedIn'],
  ['tiktok', 'TT', 'TikTok'],
  ['youtube', 'YT', 'YouTube'],
  ['x', 'X', 'X (Twitter)'],
]

const DEPTH_OPTIONS = [1, 2, 3, 5, 8, 10].map((d) => ({
  value: d,
  label: d === 1 ? '1 · about 20 places' : `${d} · about ${d * 20}${d >= 8 ? '+' : ''} places`,
}))

const COUNTRY_OPTIONS = [
  { value: 'in', label: 'India' },
  { value: 'us', label: 'United States' },
  { value: 'gb', label: 'United Kingdom' },
  { value: 'ae', label: 'UAE' },
  { value: 'au', label: 'Australia' },
  { value: 'ca', label: 'Canada' },
  { value: '', label: 'Auto (server IP)' },
]

const pad2 = (v) => String(v).padStart(2, '0')
const fmtDate = (v) => {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const fmtAgo = (v) => {
  if (!v) return ''
  const diff = Date.now() - new Date(v).getTime()
  if (!Number.isFinite(diff) || diff < 0) return 'just now'
  const s = Math.round(diff / 1000)
  if (s < 90) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 90) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}
const slugify = (s) => String(s || 'maps-leads').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'maps-leads'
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
const pct = (part, whole) => (whole > 0 ? `${Math.round((Number(part || 0) / Number(whole)) * 100)}%` : '—')

function Icon({ name, size = 16 }) {
  const c = {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }
  switch (name) {
    case 'map': return <svg {...c}><path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z" /><circle cx="12" cy="11" r="2.3" /></svg>
    case 'search': return <svg {...c}><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
    case 'play': return <svg {...c}><polygon points="6 4 20 12 6 20 6 4" /></svg>
    case 'mail': return <svg {...c}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>
    case 'phone': return <svg {...c}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.2 4.2 2 2 0 0 1 4.2 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.7 2.7a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.4-1.4a2 2 0 0 1 2.1-.4c.9.4 1.8.6 2.7.7a2 2 0 0 1 1.7 2.1z" /></svg>
    case 'users': return <svg {...c}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
    case 'globe': return <svg {...c}><circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
    case 'trending': return <svg {...c}><path d="M22 7l-8.5 8.5-5-5L2 17" /><path d="M16 7h6v6" /></svg>
    case 'download': return <svg {...c}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
    case 'folder': return <svg {...c}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
    case 'star': return <svg {...c} fill="currentColor" stroke="none"><polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2" /></svg>
    case 'external': return <svg {...c}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
    case 'refresh': return <svg {...c}><polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" /><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10" /><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14" /></svg>
    default: return null
  }
}

const stageText = (job) => {
  if (!job) return ''
  if (job.status === 'pending') return 'Queued — waiting for the current scrape to finish…'
  if (job.status === 'cancelled') return 'Stopped. Rows found so far are kept.'
  if (job.status === 'failed') return job.error || 'Scrape failed.'
  if (job.status === 'ok') {
    return job.error
      ? `Finished with a note — ${job.error}`
      : `Done — ${job.rowCount} lead${job.rowCount === 1 ? '' : 's'} ready.`
  }
  const p = job.progress || {}
  if (job.stage === 'websites') {
    return `Checking business websites for emails & socials (${p.websites_done || 0} of ${p.websites_total || 0})…`
  }
  if (job.stage === 'queued') return 'Starting headless Chrome…'
  const cellsTotal = Number(p.cells_total) || 1
  if (cellsTotal > 1) {
    const current = Math.min((Number(p.cells_done) || 0) + 1, cellsTotal)
    return `Searching Google Maps — area ${current} of ${cellsTotal} (${p.places || 0} place${(p.places || 0) === 1 ? '' : 's'} so far)…`
  }
  return `Searching Google Maps — ${p.places || 0} place${(p.places || 0) === 1 ? '' : 's'} found so far…`
}

const progressPct = (job) => {
  if (!job) return 0
  if (['ok', 'failed', 'cancelled'].includes(job.status)) return 100
  return Math.max(0, Math.min(100, Number(job.progress?.percent) || 0))
}

export default function SocialMapsScraper() {
  const [jobs, setJobs] = useState([])
  const [stats, setStats] = useState(null)
  const [folders, setFolders] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const toastTimer = useRef(null)

  const [form, setForm] = useState({
    businessType: '', city: '', depth: 5, grid: 1,
    email: true, socials: true, tech: false, verifyEmails: false,
    minRating: 0, minReviews: 0, hasPhone: false, noWebsite: false, hasEmail: false,
    country: 'in', lang: 'en', proxy: '',
  })
  const [starting, setStarting] = useState(false)

  const [activeJobId, setActiveJobId] = useState('')
  const [job, setJob] = useState(null)
  const [summary, setSummary] = useState(null)
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [loadingRows, setLoadingRows] = useState(false)
  const [rowQuery, setRowQuery] = useState({ page: 1, pageSize: 25, q: '', hasEmail: false, hasPhone: false, noWebsite: false, hasSocial: false, minRating: 0, sort: '' })
  const [qInput, setQInput] = useState('')

  const [saveOpen, setSaveOpen] = useState(false)
  const [saveFolderId, setSaveFolderId] = useState('')
  const [saveFolderName, setSaveFolderName] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState(null)
  const [busyId, setBusyId] = useState('')

  const notify = useCallback((msg) => {
    setNotice(msg)
    setError('')
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setNotice(''), 6000)
  }, [])
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  // Sequence counters: a slow poll response that resolves after a newer request (for example
  // the refresh right after a delete) must never overwrite the newer state.
  const jobsSeq = useRef(0)
  const statsSeq = useRef(0)
  const resultsSeq = useRef(0)
  const activeJobIdRef = useRef('')
  useEffect(() => { activeJobIdRef.current = activeJobId }, [activeJobId])

  const loadJobs = useCallback(async () => {
    const seq = ++jobsSeq.current
    try {
      const d = await apiGet('/social/maps-scraper/jobs?limit=40')
      if (seq === jobsSeq.current) setJobs(Array.isArray(d?.jobs) ? d.jobs : [])
    } catch { /* keep last list */ }
  }, [])
  const loadStats = useCallback(async () => {
    const seq = ++statsSeq.current
    try {
      const d = await apiGet('/social/maps-scraper/summary')
      if (seq === statsSeq.current) setStats(d)
    } catch { /* ignore */ }
  }, [])
  const loadFolders = useCallback(async () => {
    try {
      const d = await apiGet('/accounts/extractor/folders')
      setFolders(Array.isArray(d?.folders) ? d.folders : [])
    } catch { setFolders([]) }
  }, [])

  useEffect(() => {
    loadJobs(); loadStats(); loadFolders()
    const t = window.setInterval(() => { loadJobs(); loadStats() }, 10000)
    return () => window.clearInterval(t)
  }, [loadJobs, loadStats, loadFolders])

  const queryString = useCallback((extra = {}) => {
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...rowQuery, ...extra })) {
      if (v === '' || v === false || v === 0 || v == null) continue
      params.set(k, v === true ? '1' : String(v))
    }
    return params.toString()
  }, [rowQuery])

  const loadResults = useCallback(async (jobId, silent = false) => {
    if (!jobId) return
    const seq = ++resultsSeq.current
    if (!silent) setLoadingRows(true)
    try {
      const d = await apiGet(`/social/maps-scraper/jobs/${jobId}/rows?${queryString()}`)
      if (seq !== resultsSeq.current) return
      if (d?.job?.id && activeJobIdRef.current && d.job.id !== activeJobIdRef.current) return
      setJob(d.job)
      setSummary(d.summary)
      setRows(Array.isArray(d.rows) ? d.rows : [])
      setTotal(Number(d.total) || 0)
    } catch (e) {
      if (seq === resultsSeq.current) setError(e?.message || 'Could not load results.')
    } finally {
      // Clear the spinner on the latest request even if it was a silent poll; otherwise an
      // initial load overtaken by a poll would stay on "Loading leads…" forever.
      if (seq === resultsSeq.current) setLoadingRows(false)
    }
  }, [queryString])

  useEffect(() => {
    if (!activeJobId) return undefined
    setSaveResult(null)
    loadResults(activeJobId)
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJobId])

  useEffect(() => {
    if (!activeJobId) return undefined
    const t = window.setTimeout(() => { loadResults(activeJobId, true) }, 250)
    return () => window.clearTimeout(t)
  }, [rowQuery, activeJobId, loadResults])

  useEffect(() => {
    const t = window.setTimeout(() => {
      setRowQuery((q) => (q.q === qInput.trim() ? q : { ...q, q: qInput.trim(), page: 1 }))
    }, 350)
    return () => window.clearTimeout(t)
  }, [qInput])

  const activeJob = job && job.id === activeJobId ? job : null
  const isActive = activeJob && ['pending', 'working'].includes(activeJob.status)
  const listedStatus = jobs.find((j) => j.id === activeJobId)?.status || ''
  const livePoll = ['pending', 'working'].includes(activeJob?.status || '') || ['pending', 'working'].includes(listedStatus)

  // Poll the open job while it is queued/running so rows and progress update live.
  useEffect(() => {
    if (!activeJobId || !livePoll) return undefined
    const t = window.setInterval(() => {
      loadResults(activeJobId, true)
      loadJobs()
      loadStats()
    }, 3000)
    return () => window.clearInterval(t)
  }, [activeJobId, livePoll, loadResults, loadJobs, loadStats])

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const setQuery = (patch) => setRowQuery((q) => ({ ...q, ...patch }))

  const totalPublished = stats?.totalLeads ?? 0
  const kpis = useMemo(() => ([
    { label: 'Total Leads Scraped', value: totalPublished, pill: 'all scrapes', icon: 'map', hint: 'Kept after filters, across every scrape' },
    { label: 'With Email', value: stats?.withEmail ?? 0, pill: pct(stats?.withEmail, totalPublished), icon: 'mail', hint: 'Found on the business website' },
    { label: 'With Phone', value: stats?.withPhone ?? 0, pill: pct(stats?.withPhone, totalPublished), icon: 'phone', hint: 'Listed on Google Maps' },
    { label: 'Social Profiles', value: stats?.withSocial ?? 0, pill: pct(stats?.withSocial, totalPublished), icon: 'users', hint: 'Instagram, Facebook, LinkedIn & more' },
    { label: 'Scrapes Run', value: stats?.jobs ?? 0, pill: stats?.activeJobs ? `${stats.activeJobs} running` : 'idle', icon: 'trending', hint: 'One scrape runs at a time' },
  ]), [stats, totalPublished])

  const startScrape = async () => {
    setError(''); setNotice('')
    const businessType = form.businessType.trim()
    const city = form.city.trim()
    if (!businessType) { setError('Enter a business type to search for (for example "dentists" or "coffee shops").'); return }
    if (!city) { setError('Enter a city or area (for example "Mumbai, Maharashtra").'); return }
    if (form.hasEmail && !form.email) { /* hasEmail forces emails on server side */ }
    setStarting(true)
    try {
      const body = {
        businessType, city,
        depth: Number(form.depth) || 5,
        grid: Number(form.grid) || 1,
        email: Boolean(form.email),
        socials: Boolean(form.socials),
        tech: Boolean(form.tech),
        verifyEmails: Boolean(form.verifyEmails),
        minRating: Number(form.minRating) || 0,
        minReviews: Math.max(0, Math.trunc(Number(form.minReviews) || 0)),
        hasPhone: Boolean(form.hasPhone),
        noWebsite: Boolean(form.noWebsite),
        hasEmail: Boolean(form.hasEmail),
        country: form.country,
        lang: form.lang || 'en',
        proxy: form.proxy.trim(),
      }
      const d = await apiPost('/social/maps-scraper/jobs', body)
      const created = d?.job
      if (!created?.id) throw new Error('The server did not return a job.')
      activeJobIdRef.current = created.id
      setActiveJobId(created.id)
      setJob(created)
      setSummary(null); setRows([]); setTotal(0)
      setRowQuery({ page: 1, pageSize: 25, q: '', hasEmail: false, hasPhone: false, noWebsite: false, hasSocial: false, minRating: 0, sort: '' })
      setQInput('')
      setSaveOpen(false); setSaveResult(null)
      notify(`Scrape started for "${created.keyword}". It runs in the background — results appear below as they arrive.`)
      loadJobs(); loadStats()
    } catch (e) {
      setError(e?.message || 'Could not start the scrape.')
    } finally { setStarting(false) }
  }

  const viewJob = (j) => {
    activeJobIdRef.current = j.id
    setActiveJobId(j.id)
    setJob(j)
    setSummary(null); setRows([]); setTotal(0)
    setRowQuery({ page: 1, pageSize: 25, q: '', hasEmail: false, hasPhone: false, noWebsite: false, hasSocial: false, minRating: 0, sort: '' })
    setQInput('')
    setSaveOpen(false); setSaveResult(null)
    window.setTimeout(() => {
      document.getElementById('mp-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
  }

  const deleteJob = async (j) => {
    const live = ['pending', 'working'].includes(j.status)
    if (!window.confirm(live ? 'Stop and delete this running scrape?' : `Delete this scrape and its ${j.rowCount || 0} saved row(s)?`)) return
    setBusyId(j.id)
    try {
      await apiDelete(`/social/maps-scraper/jobs/${j.id}`)
      // Drop it from the list immediately; the sequence guard keeps slow polls from bringing it back.
      jobsSeq.current += 1
      setJobs((prev) => prev.filter((x) => x.id !== j.id))
      if (activeJobIdRef.current === j.id) {
        resultsSeq.current += 1
        activeJobIdRef.current = ''
        setActiveJobId(''); setJob(null); setSummary(null); setRows([]); setTotal(0); setSaveOpen(false); setSaveResult(null)
      }
      notify('Scrape deleted.')
      loadJobs(); loadStats()
    } catch (e) { setError(e?.message || 'Could not delete the scrape.') } finally { setBusyId('') }
  }

  const cancelJob = async (j) => {
    setBusyId(j.id)
    try {
      await apiPost(`/social/maps-scraper/jobs/${j.id}/cancel`, {})
      notify('Stopping the scrape… rows found so far are kept.')
      loadJobs(); loadStats()
      if (activeJobId === j.id) loadResults(j.id, true)
    } catch (e) { setError(e?.message || 'Could not stop the scrape.') } finally { setBusyId('') }
  }

  const exportJob = async (j, format = 'csv') => {
    if (!j) return
    setError('')
    try {
      const qs = activeJobId === j.id ? queryString() : ''
      const blob = await apiGetBlob(`/social/maps-scraper/jobs/${j.id}/export?format=${format}${qs ? `&${qs}` : ''}`)
      saveBlob(blob, `maps-${slugify(j.keyword)}-${String(j.id).slice(0, 8)}.${format}`)
      notify(`Downloaded ${format.toUpperCase()} for "${j.keyword}".`)
    } catch (e) { setError(e?.message || 'Export failed.') }
  }

  const openSavePanel = () => {
    if (!activeJob) return
    setSaveOpen(true)
    setSaveFolderId('')
    setSaveFolderName(`${activeJob.businessType || 'Google Maps'} - ${activeJob.city || ''}`.trim().slice(0, 80))
    setSaveResult(null)
  }

  const saveToExtractor = async () => {
    if (!activeJob) return
    setSaving(true); setError('')
    try {
      const body = saveFolderId ? { folderId: saveFolderId } : { folderName: saveFolderName.trim() }
      const d = await apiPost(`/social/maps-scraper/jobs/${activeJob.id}/save-to-extractor`, body)
      setSaveResult(d)
      const r = d?.result || {}
      notify(`Saved to Extractor folder "${d?.folder?.name || ''}": ${r.accepted || 0} new lead(s), ${r.updated || 0} updated, ${r.skipped || 0} already extracted by someone else, ${r.duplicatesIgnored || 0} duplicate(s), ${r.rejected || 0} rejected.`)
      loadFolders(); loadJobs(); loadStats()
      if (activeJobId) loadResults(activeJobId, true)
    } catch (e) { setError(e?.message || 'Could not save to Extractor.') } finally { setSaving(false) }
  }

  const totalPages = Math.max(1, Math.ceil(total / rowQuery.pageSize))
  const showTech = Boolean(activeJob?.params?.tech)
  const savedFolderName = useMemo(() => {
    if (!activeJob?.savedFolderId) return ''
    return folders.find((f) => String(f.id) === String(activeJob.savedFolderId))?.name || ''
  }, [activeJob, folders])

  return (
    <div className="social-mp">
      <div className="mp-head">
        <div>
          <h1>Google Maps Scraper</h1>
          <p>Find local businesses on Google Maps and pull phones, emails, websites, socials and ad signals into your CRM.</p>
        </div>
        <span className="mp-head-note"><Icon name="map" size={13} /> Runs inside UCS CRM · no external engine</span>
      </div>

      {error && <div className="mp-banner is-error" role="alert"><Icon name="external" size={14} /><span>{error}</span></div>}
      {notice && <div className="mp-banner is-notice" role="status"><span>{notice}</span></div>}

      {/* KPI row */}
      <section className="mp-kpis" aria-label="Maps scraper summary">
        {kpis.map((k) => (
          <article key={k.label} className="mp-kpi">
            <div className="mp-kpi-top"><span>{k.label}</span><Icon name={k.icon} size={16} /></div>
            <div className="mp-kpi-value">
              <strong>{k.value}</strong>
              <span className="mp-pill is-green">{k.pill}</span>
            </div>
            <p>{k.hint}</p>
          </article>
        ))}
      </section>

      {/* New scrape + recent scrapes */}
      <div className="mp-grid">
        <section className="mp-card mp-form-card" aria-label="New Scrape">
          <div className="mp-card-head">
            <span className="mp-card-icon"><Icon name="search" size={19} /></span>
            <div>
              <h2>New Scrape</h2>
              <p>Name a business type and a city. Google Maps returns up to about 120 places per search; the website pass then finds emails and socials.</p>
            </div>
          </div>

          <div className="mp-form-row mp-row-2">
            <label className="mp-field">
              <span className="mp-label">What · Business type</span>
              <input
                className="mp-input"
                value={form.businessType}
                onChange={(e) => setField('businessType', e.target.value)}
                placeholder="dentists, coffee shops, gyms…"
                maxLength={120}
                onKeyDown={(e) => { if (e.key === 'Enter') startScrape() }}
              />
            </label>
            <label className="mp-field">
              <span className="mp-label">Where · City / area</span>
              <input
                className="mp-input"
                value={form.city}
                onChange={(e) => setField('city', e.target.value)}
                placeholder="Mumbai, Maharashtra"
                maxLength={120}
                onKeyDown={(e) => { if (e.key === 'Enter') startScrape() }}
              />
            </label>
          </div>

          <div className="mp-form-row mp-row-2">
            <label className="mp-field">
              <span className="mp-label">Depth</span>
              <select className="mp-input mp-select" value={form.depth} onChange={(e) => setField('depth', Number(e.target.value))}>
                {DEPTH_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label className="mp-field">
              <span className="mp-label">Coverage</span>
              <select className="mp-input mp-select" value={form.grid} onChange={(e) => setField('grid', Number(e.target.value))}>
                <option value={1}>City search · standard</option>
                <option value={3}>Wider 3×3 city grid · 9 areas, slower</option>
              </select>
            </label>
          </div>

          <div className="mp-field">
            <span className="mp-label">Collect</span>
            <div className="mp-checks">
              <label className={`mp-check${form.email ? ' is-on' : ''}`}>
                <input type="checkbox" checked={form.email} onChange={(e) => setField('email', e.target.checked)} />
                Emails
              </label>
              <label className={`mp-check${form.socials ? ' is-on' : ''}`}>
                <input type="checkbox" checked={form.socials} onChange={(e) => setField('socials', e.target.checked)} />
                Social profiles
              </label>
              <label className={`mp-check${form.tech ? ' is-on' : ''}`}>
                <input type="checkbox" checked={form.tech} onChange={(e) => setField('tech', e.target.checked)} />
                Ad pixels &amp; lead score
              </label>
              <label className={`mp-check${form.verifyEmails ? ' is-on' : ''}`}>
                <input type="checkbox" checked={form.verifyEmails} onChange={(e) => setField('verifyEmails', e.target.checked)} />
                Verify emails (MX)
              </label>
            </div>
          </div>

          <details className="mp-adv">
            <summary>Filters &amp; advanced</summary>
            <div className="mp-adv-body">
              <div className="mp-form-row mp-row-4">
                <label className="mp-field">
                  <span className="mp-label">Min rating</span>
                  <select className="mp-input mp-select" value={form.minRating} onChange={(e) => setField('minRating', Number(e.target.value))}>
                    <option value={0}>Any</option>
                    <option value={3}>3.0+</option>
                    <option value={3.5}>3.5+</option>
                    <option value={4}>4.0+</option>
                    <option value={4.5}>4.5+</option>
                  </select>
                </label>
                <label className="mp-field">
                  <span className="mp-label">Min reviews</span>
                  <select className="mp-input mp-select" value={form.minReviews} onChange={(e) => setField('minReviews', Number(e.target.value))}>
                    <option value={0}>Any</option>
                    <option value={5}>5+</option>
                    <option value={10}>10+</option>
                    <option value={25}>25+</option>
                    <option value={50}>50+</option>
                    <option value={100}>100+</option>
                  </select>
                </label>
                <label className="mp-field">
                  <span className="mp-label">Country (Google)</span>
                  <select className="mp-input mp-select" value={form.country} onChange={(e) => setField('country', e.target.value)}>
                    {COUNTRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
                <label className="mp-field">
                  <span className="mp-label">Language</span>
                  <select className="mp-input mp-select" value={form.lang} onChange={(e) => setField('lang', e.target.value)}>
                    <option value="en">English</option>
                    <option value="hi">Hindi</option>
                    <option value="mr">Marathi</option>
                  </select>
                </label>
              </div>
              <div className="mp-checks">
                <label className={`mp-check${form.hasPhone ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={form.hasPhone} onChange={(e) => setField('hasPhone', e.target.checked)} />
                  Has phone
                </label>
                <label className={`mp-check${form.noWebsite ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={form.noWebsite} onChange={(e) => setField('noWebsite', e.target.checked)} />
                  No website only
                </label>
                <label className={`mp-check${form.hasEmail ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={form.hasEmail} onChange={(e) => setField('hasEmail', e.target.checked)} />
                  Has email only
                </label>
              </div>
              <label className="mp-field">
                <span className="mp-label">Proxy (optional)</span>
                <input
                  className="mp-input"
                  value={form.proxy}
                  onChange={(e) => setField('proxy', e.target.value)}
                  placeholder="http://user:pass@host:port — for large or repeated runs"
                  autoComplete="off"
                  spellCheck={false}
                />
                <p className="mp-hint">Heavy use from the server&apos;s own IP can get it temporarily rate-limited by Google. A proxy keeps large jobs running.</p>
              </label>
            </div>
          </details>

          <div className="mp-form-foot">
            <button type="button" className="mp-btn mp-btn-primary mp-btn-lg" onClick={startScrape} disabled={starting || !form.businessType.trim() || !form.city.trim()}>
              {starting ? <span className="mp-spin" /> : <Icon name="play" size={15} />}
              <span>{starting ? 'Starting…' : 'Start Scrape'}</span>
            </button>
            <p className="mp-form-note">Runs in the background on this CRM server using headless Chrome — one scrape at a time. You can keep working while it runs.</p>
          </div>
        </section>

        <div className="mp-side-col">
          <div className="mp-side-inner">
            <section className="mp-card mp-runs-card" aria-label="Recent Scrapes">
              <div className="mp-runs-head">
                <div>
                  <h2>Recent Scrapes</h2>
                  <p>Latest Google Maps runs</p>
                </div>
                <button type="button" className="mp-mini-btn" onClick={() => { loadJobs(); loadStats() }}>Refresh</button>
              </div>
              {jobs.length === 0 ? (
                <div className="mp-empty-note">No scrapes yet. Start one on the left — results and history show up here.</div>
              ) : (
                <div className="mp-runs-list">
                  {jobs.map((j) => {
                    const st = STATUS_META[j.status] || STATUS_META.pending
                    const running = ['pending', 'working'].includes(j.status)
                    const percent = progressPct(j)
                    const p = j.params || {}
                    return (
                      <article key={j.id} className={`mp-run${activeJobId === j.id ? ' is-selected' : ''}`}>
                        <div className="mp-run-head">
                          <div>
                            <strong title={j.keyword}>{j.keyword}</strong>
                            <span className="mp-run-sub">{fmtDate(j.createdAt)} · {j.rowCount || 0} lead{j.rowCount === 1 ? '' : 's'}{j.savedAt ? ' · saved to Extractor' : ''}</span>
                          </div>
                          <span className={`mp-run-status ${st.cls}`}>{st.label}</span>
                        </div>
                        {running && (
                          <div className="mp-track is-running" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                            <div className="mp-track-fill" style={{ width: `${Math.max(4, percent)}%` }} />
                          </div>
                        )}
                        <p className="mp-run-meta">
                          Depth {p.depth || 5}
                          {Number(p.grid) > 1 ? ` · ${p.grid}×${p.grid} grid` : ''}
                          {p.email ? ' · Emails' : ''}{p.socials ? ' · Socials' : ''}{p.tech ? ' · Tech' : ''}
                        </p>
                        <div className="mp-run-foot">
                          <div className="mp-run-actions">
                            <button type="button" className="mp-mini-btn is-primary" onClick={() => viewJob(j)}>
                              {running ? 'View progress' : 'View results'}
                            </button>
                            {!running && (j.rowCount || 0) > 0 && (
                              <button type="button" className="mp-mini-btn" onClick={() => exportJob(j, 'csv')}>CSV</button>
                            )}
                            {running && (
                              <button type="button" className="mp-mini-btn" disabled={busyId === j.id} onClick={() => cancelJob(j)}>Stop</button>
                            )}
                          </div>
                          <button type="button" className="mp-mini-btn is-danger" disabled={busyId === j.id} onClick={() => deleteJob(j)}>
                            {running ? 'Delete' : 'Delete'}
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Results */}
      {activeJob && (
        <section id="mp-results" className="mp-card mp-results-card" aria-label="Scrape Results">
          <div className="mp-results-head">
            <div className="mp-results-title">
              <div className="mp-results-title-row">
                <h2>{activeJob.keyword}</h2>
                <span className={`mp-run-status ${(STATUS_META[activeJob.status] || STATUS_META.pending).cls}`}>
                  {(STATUS_META[activeJob.status] || STATUS_META.pending).label}
                </span>
                {activeJob.savedAt && (
                  <span className="mp-pill is-blue" title={savedFolderName ? `Folder: ${savedFolderName}` : 'Saved to Extractor'}>
                    Saved to Extractor{savedFolderName ? ` · ${savedFolderName}` : ''}
                  </span>
                )}
              </div>
              <div className="mp-results-meta">
                <span>{activeJob.city}</span>
                <span>·</span>
                <span>Created {fmtDate(activeJob.createdAt)}</span>
                {activeJob.finishedAt && <><span>·</span><span>Finished {fmtAgo(activeJob.finishedAt)}</span></>}
                <span>·</span>
                <span>Depth {activeJob.params?.depth || 5}</span>
                {Number(activeJob.params?.grid) > 1 && <><span>·</span><span>{activeJob.params.grid}×{activeJob.params.grid} grid</span></>}
                {activeJob.params?.proxy && <><span>·</span><span>Proxy {activeJob.params.proxy}</span></>}
              </div>
            </div>
            <div className="mp-results-actions">
              {['pending', 'working'].includes(activeJob.status) ? (
                <button type="button" className="mp-btn mp-btn-ghost" disabled={busyId === activeJob.id} onClick={() => cancelJob(activeJob)}>
                  Stop scrape
                </button>
              ) : (
                <>
                  <button type="button" className="mp-btn mp-btn-soft" onClick={() => exportJob(activeJob, 'csv')} disabled={!total && !(activeJob.rowCount > 0)}>
                    <Icon name="download" size={14} /> CSV
                  </button>
                  <button type="button" className="mp-btn mp-btn-soft" onClick={() => exportJob(activeJob, 'xlsx')} disabled={!total && !(activeJob.rowCount > 0)}>
                    <Icon name="download" size={14} /> Excel
                  </button>
                  <button
                    type="button"
                    className="mp-btn mp-btn-primary"
                    onClick={openSavePanel}
                    disabled={['pending', 'working'].includes(activeJob.status) || !(activeJob.rowCount > 0)}
                  >
                    <Icon name="folder" size={14} /> Save to Extractor
                  </button>
                </>
              )}
              <button type="button" className="mp-btn mp-btn-danger" disabled={busyId === activeJob.id} onClick={() => deleteJob(activeJob)}>
                Delete
              </button>
            </div>
          </div>

          {/* Progress / status */}
          {isActive && (
            <div className="mp-progress-row">
              <div className="mp-progress-text">
                <span><strong>Working:</strong> {stageText(activeJob)}</span>
                <span className="mp-mono">
                  {progressPct(activeJob)}%
                  {(activeJob.progress?.cells_total || 1) > 1 ? ` · area ${Math.min((activeJob.progress?.cells_done || 0) + 1, activeJob.progress.cells_total)}/${activeJob.progress.cells_total}` : ''}
                  {activeJob.stage === 'websites' ? ` · websites ${activeJob.progress?.websites_done || 0}/${activeJob.progress?.websites_total || 0}` : ''}
                </span>
              </div>
              <div className="mp-track is-running" role="progressbar" aria-valuenow={progressPct(activeJob)} aria-valuemin={0} aria-valuemax={100}>
                <div className="mp-track-fill" style={{ width: `${Math.max(3, progressPct(activeJob))}%` }} />
              </div>
            </div>
          )}
          {!isActive && (activeJob.error || activeJob.status === 'failed') && (
            <div className={`mp-banner ${activeJob.status === 'failed' ? 'is-error' : 'is-notice'}`} role="status">
              <span>{activeJob.error || 'The scrape failed. Check the server logs or try again.'}</span>
            </div>
          )}

          {/* Save to Extractor drawer */}
          {saveOpen && !['pending', 'working'].includes(activeJob.status) && (
            <div className="mp-save-panel">
              <label className="mp-field mp-save-narrow">
                <span className="mp-label">Save into</span>
                <select className="mp-input mp-select" value={saveFolderId} onChange={(e) => setSaveFolderId(e.target.value)}>
                  <option value="">New folder…</option>
                  {folders.map((f) => <option key={f.id} value={f.id}>Existing: {f.name}{f.ownerName ? ` — ${f.ownerName}` : ''}</option>)}
                </select>
              </label>
              {!saveFolderId && (
                <label className="mp-field">
                  <span className="mp-label">New folder name</span>
                  <input className="mp-input" value={saveFolderName} onChange={(e) => setSaveFolderName(e.target.value)} maxLength={80} placeholder="e.g. Dentists - Mumbai" />
                </label>
              )}
              <button type="button" className="mp-btn mp-btn-primary" onClick={saveToExtractor} disabled={saving || (!saveFolderId && !saveFolderName.trim())}>
                {saving ? <span className="mp-spin" /> : <Icon name="folder" size={14} />}
                {saving ? 'Saving…' : 'Confirm & save leads'}
              </button>
              <button type="button" className="mp-btn mp-btn-ghost" onClick={() => { setSaveOpen(false); setSaveResult(null) }} disabled={saving}>Cancel</button>
              <p className="mp-save-note">
                Saves these leads into the Extractor with the source “Google Maps”, so they show up in folders and can be used in Bulk WhatsApp / Bulk Email.
                Only numbers with a mobile line are accepted by the Extractor; landlines and rows without a phone stay on this page only.
              </p>
              {saveResult && (
                <div style={{ flexBasis: '100%' }} className="mp-banner is-notice">
                  <div>
                    <strong>{saveResult.folder?.name}</strong> — {saveResult.result?.accepted || 0} new, {saveResult.result?.updated || 0} updated, {saveResult.result?.duplicatesIgnored || 0} duplicate(s), {saveResult.result?.rejected || 0} rejected.
                    {Array.isArray(saveResult.rejectedReasons) && saveResult.rejectedReasons.length > 0 && (
                      <ul>
                        {saveResult.rejectedReasons.map((rr) => <li key={rr.reason}>{rr.reason} ({rr.count})</li>)}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Summary chips */}
          {summary && (
            <div className="mp-chips">
              <span className="mp-chip"><Icon name="map" size={13} /> <strong>{summary.total}</strong> leads</span>
              <span className="mp-chip"><Icon name="mail" size={13} /> <strong>{summary.withEmail}</strong> with email ({pct(summary.withEmail, summary.total)})</span>
              <span className="mp-chip"><Icon name="phone" size={13} /> <strong>{summary.withPhone}</strong> with phone</span>
              <span className="mp-chip"><Icon name="users" size={13} /> <strong>{summary.withSocial}</strong> with socials</span>
              <span className="mp-chip"><Icon name="globe" size={13} /> <strong>{summary.noWebsite}</strong> without website</span>
            </div>
          )}

          {/* Row filters */}
          <div className="mp-filters">
            <div className="mp-search">
              <Icon name="search" size={14} />
              <input
                type="text"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Search name, phone, email, website, category…"
                aria-label="Search leads in this scrape"
              />
            </div>
            <label className={`mp-check${rowQuery.hasEmail ? ' is-on' : ''}`}>
              <input type="checkbox" checked={rowQuery.hasEmail} onChange={(e) => setQuery({ hasEmail: e.target.checked, page: 1 })} />
              Has email
            </label>
            <label className={`mp-check${rowQuery.hasPhone ? ' is-on' : ''}`}>
              <input type="checkbox" checked={rowQuery.hasPhone} onChange={(e) => setQuery({ hasPhone: e.target.checked, page: 1 })} />
              Has phone
            </label>
            <label className={`mp-check${rowQuery.noWebsite ? ' is-on' : ''}`}>
              <input type="checkbox" checked={rowQuery.noWebsite} onChange={(e) => setQuery({ noWebsite: e.target.checked, page: 1 })} />
              No website
            </label>
            <label className={`mp-check${rowQuery.hasSocial ? ' is-on' : ''}`}>
              <input type="checkbox" checked={rowQuery.hasSocial} onChange={(e) => setQuery({ hasSocial: e.target.checked, page: 1 })} />
              Has socials
            </label>
            <select className="mp-input mp-select mp-filter-select" value={rowQuery.minRating || 0} onChange={(e) => setQuery({ minRating: Number(e.target.value) || 0, page: 1 })} aria-label="Minimum rating">
              <option value={0}>Any rating</option>
              <option value={3}>3.0+</option>
              <option value={3.5}>3.5+</option>
              <option value={4}>4.0+</option>
              <option value={4.5}>4.5+</option>
            </select>
            <select className="mp-input mp-select mp-filter-select" value={rowQuery.sort} onChange={(e) => setQuery({ sort: e.target.value, page: 1 })} aria-label="Sort leads">
              <option value="">Sort: Map order</option>
              <option value="intent">Sort: Intent score</option>
              <option value="rating">Sort: Rating</option>
              <option value="reviews">Sort: Reviews</option>
              <option value="name">Sort: Name</option>
            </select>
          </div>

          {/* Table */}
          <div className="mp-table-wrap">
            <table className="mp-table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Phone</th>
                  <th>Email</th>
                  <th>Website</th>
                  <th>Category</th>
                  <th>Rating</th>
                  <th>Socials</th>
                  {showTech && <th>Score</th>}
                  <th>Map</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={showTech ? 9 : 8} className="mp-td-empty">
                      {loadingRows ? 'Loading leads…'
                        : isActive ? 'No rows yet — results appear here as Google Maps returns them.'
                          : total === 0 && activeJob.rowCount > 0 ? 'No rows match these filters. Clear a filter or the search box.'
                            : 'No businesses found for this scrape.'}
                    </td>
                  </tr>
                ) : rows.map((r) => {
                  const site = String(r.website || '').trim()
                  const siteHref = /^https?:\/\//i.test(site) ? site : `https://${site}`
                  const mapHref = /^https:\/\/www\.google\.com\/maps/i.test(String(r.link || '')) ? r.link : ''
                  const socials = SOCIAL_BADGES.filter(([key]) => /^https?:\/\//i.test(String(r[key] || '')))
                  const score = r.intent_score === null || r.intent_score === undefined ? null : Number(r.intent_score)
                  return (
                    <tr key={r.id}>
                      <td>
                        <div className="mp-biz-name">{r.title || '—'}</div>
                        {r.address && <div className="mp-biz-address" title={r.address}>{r.address}</div>}
                      </td>
                      <td>{r.phone ? <span className="mp-phone">{r.phone}</span> : <span className="mp-muted">—</span>}</td>
                      <td>{r.emails ? <span className="mp-email">{r.emails}</span> : <span className="mp-muted">—</span>}</td>
                      <td>
                        {site ? (
                          <a className="mp-site" href={siteHref} target="_blank" rel="noopener noreferrer">
                            {site.replace(/^https?:\/\//i, '').replace(/\/+$/, '').slice(0, 36)}
                          </a>
                        ) : <span className="mp-muted">—</span>}
                      </td>
                      <td>{r.category || <span className="mp-muted">—</span>}</td>
                      <td>
                        {r.review_rating ? (
                          <>
                            <span className="mp-rating"><Icon name="star" size={12} /> {r.review_rating}</span>
                            <div className="mp-rating-sub">{r.review_count ? `${r.review_count} reviews` : 'no count'}</div>
                          </>
                        ) : <span className="mp-muted">—</span>}
                      </td>
                      <td>
                        {socials.length > 0 ? (
                          <div className="mp-socials">
                            {socials.map(([key, short, label]) => (
                              <a key={key} className="mp-social-badge" href={r[key]} target="_blank" rel="noopener noreferrer" title={label}>{short}</a>
                            ))}
                          </div>
                        ) : <span className="mp-muted">—</span>}
                      </td>
                      {showTech && (
                        <td>
                          {score === null ? <span className="mp-muted">—</span> : (
                            <span className={`mp-score${score >= 50 ? ' is-hot' : score >= 25 ? ' is-warm' : ''}`} title="Intent score: ad pixels, reviews, rating and email">
                              {score}
                            </span>
                          )}
                        </td>
                      )}
                      <td>
                        {mapHref ? (
                          <a className="mp-btn mp-btn-ghost" style={{ padding: '3px 9px', fontSize: 11 }} href={mapHref} target="_blank" rel="noopener noreferrer" title="Open on Google Maps">
                            <Icon name="external" size={12} />
                          </a>
                        ) : <span className="mp-muted">—</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Pager */}
          <div className="mp-pager">
            <div className="mp-pager-left">
              <span>
                {total === 0 ? '0 leads' : `${(rowQuery.page - 1) * rowQuery.pageSize + 1}–${Math.min(total, rowQuery.page * rowQuery.pageSize)} of ${total}`}
              </span>
            </div>
            <div className="mp-pager-right">
              <select
                className="mp-input mp-select mp-page-size"
                value={rowQuery.pageSize}
                onChange={(e) => setQuery({ pageSize: Number(e.target.value), page: 1 })}
                aria-label="Rows per page"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
              <button type="button" className="mp-page-btn" disabled={rowQuery.page <= 1} onClick={() => setQuery({ page: Math.max(1, rowQuery.page - 1) })}>Previous</button>
              <button type="button" className="mp-page-btn is-next" disabled={rowQuery.page >= totalPages} onClick={() => setQuery({ page: Math.min(totalPages, rowQuery.page + 1) })}>Next</button>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
