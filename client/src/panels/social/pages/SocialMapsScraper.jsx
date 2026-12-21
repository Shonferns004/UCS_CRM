import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/auth'
import './socialMapsScraper.css'

const apiGet = (p) => api(p, { _prefix: 'ucs', cache: 'no-store' })
const apiGetBlob = (p) => api(p, { _prefix: 'ucs', raw: true, cache: 'no-store' }).then((r) => r.blob())
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b || {}), _prefix: 'ucs' })
const apiDelete = (p) => api(p, { method: 'DELETE', _prefix: 'ucs' })
const apiPatch = (p, b) => api(p, { method: 'PATCH', body: JSON.stringify(b || {}), _prefix: 'ucs' })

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
    case 'stop': return <svg {...c}><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
    case 'trash': return <svg {...c}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
    default: return null
  }
}

const MUMBAI_DISTRICT_CITIES = {
  'Mumbai Suburban': [
    'Mumbai Suburban', 'Mumbai', 'Andheri', 'Andheri East', 'Andheri West', 'Bandra', 'Bandra East', 'Bandra West',
    'Bhandup', 'Borivali', 'Borivali East', 'Borivali West', 'Dahisar', 'Dahisar East', 'Dahisar West',
    'Ghatkopar', 'Ghatkopar East', 'Ghatkopar West', 'Goregaon', 'Goregaon East', 'Goregaon West',
    'Jogeshwari', 'Jogeshwari East', 'Jogeshwari West', 'Kandivali', 'Kandivali East', 'Kandivali West',
    'Kurla', 'Malad', 'Malad East', 'Malad West', 'Mulund', 'Mulund East', 'Mulund West', 'Powai', 'Vikhroli',
  ],
  'Mumbai City': [
    'Mumbai City', 'Mumbai', 'Colaba', 'Dadar', 'Worli', 'Fort', 'Byculla', 'Marine Lines', 'Girgaon',
    'Kalbadevi', 'Tardeo', 'Malabar Hill', 'Lower Parel', 'Parel', 'Mahim', 'Matunga', 'Sion, Mumbai',
    'Mahalaxmi', 'Mahalakshmi', 'Haji Ali', 'Sewri', 'Wadala', 'Dharavi', 'Mazagaon',
    'Churchgate', 'Charni Road', 'Grant Road', 'Mumbai Central',
  ],
  Thane: [
    'Thane', 'Thane East', 'Thane West', 'Mira Road', 'Bhayandar', 'Kalyan', 'Dombivli', 'Ulhasnagar',
    'Ambarnath', 'Bhiwandi', 'Badlapur',
  ],
  Palghar: [
    'Palghar', 'Vasai', 'Virar', 'Nallasopara', 'Dahanu', 'Jawhar', 'Mokhada', 'Talasari', 'Wada',
    'Vikramgad', 'Manor', 'Boisar',
  ],
}

function SearchSelect({ value, options, onChange, placeholder, disabled = false, ariaLabel }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef(null)
  const selected = options.find((o) => String(o.value) === String(value)) || null
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => String(o.label || '').toLowerCase().includes(q))
  }, [options, query])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  useEffect(() => { if (!open) setQuery('') }, [open])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  return (
    <div className={`mp-combo${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="mp-input mp-select mp-combo-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={selected ? '' : 'is-placeholder'}>{selected?.label || placeholder}</span>
      </button>
      {open && (
        <div className="mp-combo-menu">
          <div className="mp-combo-search">
            <Icon name="search" size={13} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search..."
              aria-label={`Search ${ariaLabel}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (filtered[0]) { onChange(filtered[0].value); setOpen(false) }
                }
              }}
            />
          </div>
          <div className="mp-combo-options" role="listbox">
            {filtered.length === 0 ? (
              <div className="mp-combo-empty">No matches found</div>
            ) : filtered.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={String(o.value) === String(value)}
                className={`mp-combo-option${String(o.value) === String(value) ? ' is-selected' : ''}`}
                onClick={() => { onChange(o.value); setOpen(false) }}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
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
  const [kpiPeriods, setKpiPeriods] = useState({})
  const [folders, setFolders] = useState([])
  const [locations, setLocations] = useState({ states: [], citiesByState: {}, districtsByState: {}, stationsByState: {} })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const toastTimer = useRef(null)

  const [form, setForm] = useState({
    businessType: '', state: 'MH', district: '', city: '', depth: 5, grid: 3, folderId: '',
    email: true, socials: true, tech: false, verifyEmails: true,
    crawlWebsite: true, emailTargetPercent: 80,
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

  const [busyId, setBusyId] = useState('')
  const [openFolderId, setOpenFolderId] = useState('')
  const [folderLeads, setFolderLeads] = useState([])
  const [folderLeadsTotal, setFolderLeadsTotal] = useState(0)
  const [folderAllTotal, setFolderAllTotal] = useState(0)
  const [folderCategories, setFolderCategories] = useState([])
  const [folderCategory, setFolderCategory] = useState('')
  const [folderSearchInput, setFolderSearchInput] = useState('')
  const [folderSearch, setFolderSearch] = useState('')
  const [folderLeadsLoading, setFolderLeadsLoading] = useState(false)
  const [folderLeadsError, setFolderLeadsError] = useState('')
  const [folderExporting, setFolderExporting] = useState(false)
  const [deletingLeadId, setDeletingLeadId] = useState('')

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

  useEffect(() => {
    let alive = true
    apiGet('/social/maps-scraper/locations').then((d) => {
      if (!alive) return
      const states = Array.isArray(d?.states) ? d.states : []
      const citiesByState = d?.citiesByState && typeof d.citiesByState === 'object' ? d.citiesByState : {}
      const districtsByState = d?.districtsByState && typeof d.districtsByState === 'object' ? d.districtsByState : {}
      const stationsByState = d?.stationsByState && typeof d.stationsByState === 'object' ? d.stationsByState : {}
      setLocations({ states, citiesByState, districtsByState, stationsByState })
      setForm((f) => {
        if (f.state && states.some((s) => s.code === f.state)) return f
        const fallback = states.find((s) => s.code === 'MH')?.code || states[0]?.code || ''
        return { ...f, state: fallback, district: '', city: '' }
      })
    }).catch(() => {})
    return () => { alive = false }
  }, [])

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
  const loadFolderLeads = useCallback(async (folderId, category = '', search = '') => {
    if (!folderId) {
      setFolderLeads([]); setFolderLeadsTotal(0); setFolderAllTotal(0); setFolderCategories([]); setFolderLeadsError('')
      return
    }
    setFolderLeadsLoading(true); setFolderLeadsError('')
    try {
      const qs = new URLSearchParams({ limit: '200' })
      if (category) qs.set('category', category)
      if (search) qs.set('search', search)
      const d = await apiGet(`/maps-folders/${folderId}/leads?${qs.toString()}`)
      setFolderLeads(Array.isArray(d?.leads) ? d.leads : [])
      setFolderLeadsTotal(Number(d?.total) || 0)
      setFolderAllTotal(Number(d?.allTotal ?? d?.total) || 0)
      setFolderCategories(Array.isArray(d?.categories) ? d.categories : [])
    } catch (e) {
      setFolderLeadsError(e?.message || 'Could not load folder leads.')
      setFolderLeads([]); setFolderLeadsTotal(0); setFolderAllTotal(0); setFolderCategories([])
    } finally {
      setFolderLeadsLoading(false)
    }
  }, [])

  const openFolder = useMemo(
    () => folders.find((f) => String(f.id) === String(openFolderId)) || null,
    [folders, openFolderId],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setFolderSearch(folderSearchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [folderSearchInput])

  useEffect(() => {
    if (openFolderId) loadFolderLeads(openFolderId, folderCategory, folderSearch)
  // Reload when folder lead count changes too (e.g. after a new scrape auto-saves).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFolderId, folderCategory, folderSearch, openFolder?.leadCount, loadFolderLeads])

  const loadFolders = useCallback(async () => {
    try {
      const d = await apiGet('/maps-folders')
      const list = Array.isArray(d?.folders) ? d.folders : []
      list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      setFolders(list)
    } catch { setFolders([]) }
  }, [])

  useEffect(() => {
    // If no folder is selected yet, default to the first available folder.
    setForm((prev) => {
      if (prev.folderId && folders.some((f) => String(f.id) === String(prev.folderId))) return prev
      if (!folders.length) return prev.folderId ? { ...prev, folderId: '' } : prev
      return { ...prev, folderId: String(folders[0].id) }
    })
  }, [folders])

  useEffect(() => {
    loadJobs(); loadStats(); loadFolders()
    const t = window.setInterval(() => { loadJobs(); loadStats(); loadFolders() }, 5000)
    return () => window.clearInterval(t)
  }, [loadJobs, loadStats, loadFolders])

  const selectedFolder = useMemo(
    () => folders.find((f) => String(f.id) === String(form.folderId)) || null,
    [folders, form.folderId],
  )
  const cityOptions = useMemo(() => {
    const all = locations.citiesByState?.[form.state] || []
    const baseCities = form.state === 'MH' && form.district && MUMBAI_DISTRICT_CITIES[form.district]
      ? MUMBAI_DISTRICT_CITIES[form.district]
      : all
    const cityOpts = baseCities.map((c) => ({ key: `city:${c}`, value: c, label: c }))
    const allStations = locations.stationsByState?.[form.state] || []
    const stations = form.state === 'MH' && form.district
      ? allStations.filter((s) => Array.isArray(s) && s[2] === form.district)
      : allStations
    const stationOpts = stations.map((s) => {
      const [name, code] = Array.isArray(s) ? s : [s?.name, s?.code]
      return {
        key: `station:${code}`,
        value: `station:${code}`,
        label: `${name} · Railway Station (${code})`,
      }
    })
    return [...cityOpts, ...stationOpts]
  }, [locations, form.state, form.district])
  const districtOptions = useMemo(
    () => locations.districtsByState?.[form.state] || [],
    [locations, form.state],
  )

  const createFolder = async () => {
    const name = window.prompt('New folder name')
    if (!name || !name.trim()) return
    try {
      const d = await apiPost('/maps-folders', { name: name.trim() })
      if (d?.folder?.id) {
        const createdFolder = d.folder
        setFolders((prev) => [createdFolder, ...prev.filter((f) => String(f.id) !== String(createdFolder.id))])
        setForm((f) => ({ ...f, folderId: String(createdFolder.id) }))
        setFolderCategory('')
        setFolderSearch('')
        setFolderSearchInput('')
        setOpenFolderId(String(createdFolder.id))
      }
      await loadFolders()
      notify('Folder created.')
    } catch (e) { setError(e?.message || 'Could not create the folder.') }
  }

  const renameFolder = async (target = null) => {
    const selected = (target && target.id ? target : null) || folders.find((f) => String(f.id) === String(form.folderId))
    if (!selected) return
    const name = window.prompt('Rename folder', selected.name)
    if (name == null) return
    const trimmed = name.trim()
    if (!trimmed || trimmed === selected.name) return
    try {
      await apiPatch(`/maps-folders/${selected.id}`, { name: trimmed })
      await loadFolders()
      notify('Folder renamed.')
    } catch (e) { setError(e?.message || 'Could not rename the folder.') }
  }

  const deleteFolder = async () => {
    const selected = folders.find((f) => String(f.id) === String(form.folderId))
    if (!selected) return
    const count = Number(selected.leadCount) || 0
    const ok = window.confirm(
      `Delete folder "${selected.name}"?` +
      (count > 0 ? `\n\nAll ${count} saved lead${count === 1 ? '' : 's'} inside it will also be deleted.` : '') +
      '\n\nThis cannot be undone.'
    )
    if (!ok) return
    try {
      await apiDelete(`/maps-folders/${selected.id}`)
      if (String(openFolderId) === String(selected.id)) setOpenFolderId('')
      await loadFolders()
      notify('Folder deleted.')
    } catch (e) { setError(e?.message || 'Could not delete the folder.') }
  }

  const downloadFolderExcel = async () => {
    if (!openFolderId || folderExporting) return
    setFolderExporting(true)
    try {
      const qs = new URLSearchParams()
      if (folderCategory) qs.set('category', folderCategory)
      if (folderSearch) qs.set('search', folderSearch)
      const query = qs.toString()
      const blob = await apiGetBlob(`/maps-folders/${openFolderId}/leads/export${query ? `?${query}` : ''}`)
      const suffix = `${folderCategory ? `-${slugify(folderCategory)}` : ''}${folderSearch ? `-${slugify(folderSearch)}` : ''}`
      saveBlob(blob, `folder-${slugify(openFolder?.name || 'leads')}-leads${suffix}.xlsx`)
      notify('Excel sheet downloaded.')
    } catch (e) {
      setError(e?.message || 'Could not download folder leads.')
    } finally {
      setFolderExporting(false)
    }
  }

  const deleteFolderLeadRow = async (lead) => {
    if (!lead?.id || !openFolderId || deletingLeadId) return
    const ok = window.confirm(`Delete "${lead.name || 'this lead'}" from this folder?\n\nThis cannot be undone.`)
    if (!ok) return
    setDeletingLeadId(String(lead.id))
    try {
      await apiDelete(`/maps-folders/${openFolderId}/leads/${lead.id}`)
      setFolderLeads((prev) => prev.filter((l) => String(l.id) !== String(lead.id)))
      setFolderLeadsTotal((n) => Math.max(0, n - 1))
      setFolderAllTotal((n) => Math.max(0, n - 1))
      await Promise.all([loadFolderLeads(openFolderId, folderCategory, folderSearch), loadFolders()])
      notify('Lead deleted.')
    } catch (e) {
      setError(e?.message || 'Could not delete the lead.')
    } finally {
      setDeletingLeadId('')
    }
  }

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
  const activeValidation = activeJob?.validation || null
  const activeValidationPending = (activeValidation?.withEmail || 0) > 0 && (activeValidation?.pending || 0) > 0
  const activeValidationPct = activeValidation?.withEmail
    ? Math.max(0, Math.min(100, Math.round(((activeValidation.checked || 0) / activeValidation.withEmail) * 100)))
    : 0
  const livePoll = ['pending', 'working'].includes(activeJob?.status || '')
    || ['pending', 'working'].includes(listedStatus)
    || activeValidationPending
    || (jobs.find((j) => j.id === activeJobId)?.validation?.pending || 0) > 0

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

  const kpis = useMemo(() => {
    const cards = [
      { id: 'leads', label: 'Total Leads Scraped', icon: 'map' },
      { id: 'emails', label: 'Valid Emails', icon: 'mail' },
      { id: 'whatsapp', label: 'WhatsApp Valid', icon: 'phone' },
      { id: 'social', label: 'Social Profiles', icon: 'users' },
      { id: 'jobs', label: 'Scrapes Run', icon: 'trending' },
    ]
    return cards.map((card) => {
      const period = kpiPeriods[card.id] || 'all'
      const s = period === 'today' ? (stats?.today || {}) : (stats || {})
      const total = s.totalLeads ?? 0
      const withEmail = s.savedWithEmail ?? 0
      const withPhone = s.savedWithPhone ?? 0
      const valid = s.validEmails ?? 0
      const waValid = s.whatsappValid ?? 0
      if (card.id === 'leads') {
        return {
          ...card, period, value: total,
          pill: period === 'today' ? 'today' : 'all scrapes',
          hint: period === 'today' ? "Today's scraped leads after filters" : 'Kept after filters, across every scrape',
        }
      }
      if (card.id === 'emails') {
        return {
          ...card, period, value: valid, pill: pct(valid, withEmail),
          hint: `${withEmail} found · ${s.invalidEmails ?? 0} invalid`,
        }
      }
      if (card.id === 'whatsapp') {
        return {
          ...card, period, value: waValid, pill: pct(waValid, withPhone),
          hint: `${withPhone} saved · ${s.whatsappInvalid ?? 0} not on WA`,
        }
      }
      if (card.id === 'social') {
        return {
          ...card, period, value: s.withSocial ?? 0, pill: pct(s.withSocial, total),
          hint: 'Instagram, Facebook, LinkedIn & more',
        }
      }
      return {
        ...card, period, value: s.jobs ?? 0,
        pill: s.activeJobs ? `${s.activeJobs} running` : 'idle',
        hint: 'Up to 3 scrapes run in parallel',
      }
    })
  }, [stats, kpiPeriods])

  const startScrape = async () => {
    setError(''); setNotice('')
    const businessType = form.businessType.trim()
    const city = form.city.trim()
    if (!businessType) { setError('Enter a business type to search for (for example "dentists" or "coffee shops").'); return }
    if (!form.state) { setError('Select a state first.'); return }
    if (!city) { setError('Select a city from the list.'); return }
    if (!form.folderId) { setError('Create and select a folder to save the leads before starting.'); return }
    if (form.hasEmail && !form.email) { /* hasEmail forces emails on server side */ }
    setStarting(true)
    try {
      const stateName = locations.states.find((s) => s.code === form.state)?.name || form.state
      const body = {
        businessType, city, state: stateName, district: form.district.trim(),
        folderId: form.folderId,
        depth: Number(form.depth) || 5,
        grid: Number(form.grid) || 3,
        email: Boolean(form.email),
        socials: Boolean(form.socials),
        tech: Boolean(form.tech),
        verifyEmails: Boolean(form.verifyEmails),
        crawlWebsite: Boolean(form.crawlWebsite),
        emailTargetPercent: Number(form.emailTargetPercent) || 0,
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
        setActiveJobId(''); setJob(null); setSummary(null); setRows([]); setTotal(0)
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

  const totalPages = Math.max(1, Math.ceil(total / rowQuery.pageSize))
  const showTech = Boolean(activeJob?.params?.tech)
  const savedFolderName = useMemo(() => {
    if (!activeJob?.savedFolderId) return ''
    return folders.find((f) => String(f.id) === String(activeJob.savedFolderId))?.name || ''
  }, [activeJob, folders])
  const folderNameForJob = useCallback((j) => {
    const id = j?.savedFolderId || j?.targetFolderId
    if (!id) return ''
    return folders.find((f) => String(f.id) === String(id))?.name || ''
  }, [folders])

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
            <div className="mp-kpi-top">
              <span>{k.label}</span>
              <div className="mp-kpi-top-right">
                <span className="mp-kpi-period" role="group" aria-label={`${k.label} period`}>
                  <button
                    type="button"
                    className={k.period === 'today' ? 'is-active' : ''}
                    onClick={() => setKpiPeriods((p) => ({ ...p, [k.id]: 'today' }))}
                  >Today</button>
                  <button
                    type="button"
                    className={k.period === 'all' ? 'is-active' : ''}
                    onClick={() => setKpiPeriods((p) => ({ ...p, [k.id]: 'all' }))}
                  >All</button>
                </span>
                <Icon name={k.icon} size={16} />
              </div>
            </div>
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
                placeholder="dentists, coffee shops, schools…"
                maxLength={120}
                onKeyDown={(e) => { if (e.key === 'Enter') startScrape() }}
              />
            </label>
            <div className="mp-field">
              <span className="mp-label">Where · State</span>
              <SearchSelect
                value={form.state}
                options={locations.states.map((s) => ({ value: s.code, label: s.name }))}
                onChange={(val) => setForm((f) => ({ ...f, state: val, district: '', city: '' }))}
                placeholder={locations.states.length ? 'Select state…' : 'Loading states…'}
                disabled={!locations.states.length}
                ariaLabel="State"
              />
            </div>
          </div>
          <div className="mp-form-row mp-row-2">
            <div className="mp-field">
              <span className="mp-label">Where · District</span>
              <SearchSelect
                value={form.district}
                options={districtOptions.map((d) => ({ value: d, label: d }))}
                onChange={(val) => setForm((f) => ({ ...f, district: val, city: '' }))}
                placeholder={districtOptions.length ? 'Select district (optional)…' : 'No districts'}
                disabled={!districtOptions.length}
                ariaLabel="District"
              />
            </div>
            <div className="mp-field">
              <span className="mp-label">Where · City / Area / Railway Station</span>
              <SearchSelect
                value={form.city}
                options={cityOptions}
                onChange={(val) => setField('city', val)}
                placeholder={!form.state ? 'Select state first' : cityOptions.length ? 'Select city or railway station…' : 'Loading cities…'}
                disabled={!cityOptions.length}
                ariaLabel="City or railway station"
              />
            </div>
          </div>

          <div className="mp-field">
            <span className="mp-label">Save leads in folder</span>
            <div className="mp-folder-row">
              <select
                className="mp-input mp-select mp-folder-select"
                value={form.folderId}
                onChange={(e) => setForm((f) => ({ ...f, folderId: e.target.value }))}
                aria-label="Save leads in folder"
              >
                {folders.length === 0 && <option value="">Create a folder first</option>}
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}{f.ownerName ? ` — ${f.ownerName}` : ''}</option>
                ))}
              </select>
              <button type="button" className="mp-btn mp-btn-soft" onClick={createFolder}>+ New folder</button>
              {selectedFolder?.canManage && (
                <>
                  <button type="button" className="mp-btn mp-btn-ghost" onClick={() => renameFolder(selectedFolder)} title="Rename this folder">Rename</button>
                  <button type="button" className="mp-btn mp-btn-danger" onClick={deleteFolder} title="Delete this folder and its saved leads">Delete</button>
                </>
              )}
            </div>
          </div>

          <div className="mp-form-foot">
            <button type="button" className="mp-btn mp-btn-primary mp-btn-lg" onClick={startScrape} disabled={starting || !form.businessType.trim() || !form.city.trim()}>
              {starting ? <span className="mp-spin" /> : <Icon name="play" size={15} />}
              <span>{starting ? 'Starting…' : 'Start Scrape'}</span>
            </button>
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
                    const validation = j.validation || null
                    const validationPending = !running && (validation?.withEmail || 0) > 0 && (validation?.pending || 0) > 0
                    const validationPct = validation?.withEmail
                      ? Math.max(0, Math.min(100, Math.round(((validation.checked || 0) / validation.withEmail) * 100)))
                      : 0
                    return (
                      <article key={j.id} className={`mp-run${activeJobId === j.id ? ' is-selected' : ''}`}>
                        <div className="mp-run-head">
                          <div>
                            <strong title={j.keyword}>{j.keyword}</strong>
                            <span className="mp-run-sub">{fmtDate(j.createdAt)} · {j.rowCount || 0} lead{j.rowCount === 1 ? '' : 's'}{j.savedAt && folderNameForJob(j) ? ` · ${folderNameForJob(j)}` : ''}</span>
                          </div>
                          <div className="mp-run-head-right">
                            <button type="button" className="mp-mini-btn is-primary" onClick={() => viewJob(j)}>
                              {running ? 'View progress' : 'View results'}
                            </button>
                            {j.status !== 'ok' && (
                              <span className={`mp-run-status ${st.cls}`}>{st.label}</span>
                            )}
                            {!running && (
                              <button type="button" className="mp-icon-btn is-danger" title="Delete scrape" aria-label="Delete scrape" disabled={busyId === j.id} onClick={() => deleteJob(j)}>
                                <Icon name="trash" size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        {running && (
                          <div className="mp-run-progress-line">
                            <div className="mp-track is-running" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                              <div className="mp-track-fill" style={{ width: `${Math.max(4, percent)}%` }} />
                            </div>
                            <div className="mp-run-icons">
                              <button type="button" className="mp-icon-btn" title="Stop scrape" aria-label="Stop scrape" disabled={busyId === j.id} onClick={() => cancelJob(j)}>
                                <Icon name="stop" size={13} />
                              </button>
                              <button type="button" className="mp-icon-btn is-danger" title="Delete scrape" aria-label="Delete scrape" disabled={busyId === j.id} onClick={() => deleteJob(j)}>
                                <Icon name="trash" size={13} />
                              </button>
                            </div>
                          </div>
                        )}
                        {validationPending && (
                          <div className="mp-run-validation">
                            <div className="mp-run-validation-head">
                              <span><strong>Email verification</strong> · {validation.checked || 0}/{validation.withEmail} checked</span>
                              <span className="mp-mono">{validationPct}%</span>
                            </div>
                            <div className="mp-track is-running" role="progressbar" aria-valuenow={validationPct} aria-valuemin={0} aria-valuemax={100}>
                              <div className="mp-track-fill" style={{ width: `${Math.max(4, validationPct)}%` }} />
                            </div>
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
      <section className="mp-card mp-folders-card" aria-label="Saved folders">
        <div className="mp-folders-head">
          <div className="mp-card-head">
            <span className="mp-card-icon"><Icon name="folder" size={19} /></span>
            <div>
              <h2>Folders</h2>
              <p>Click a folder to open its saved leads and check them.</p>
            </div>
          </div>
          <button
            type="button"
            className="mp-mini-btn"
            onClick={() => { loadFolders(); if (openFolderId) loadFolderLeads(openFolderId, folderCategory, folderSearch) }}
          >
            Refresh
          </button>
        </div>
        {folders.length === 0 ? (
          <div className="mp-empty-note">No folders yet. Create one above with + New folder.</div>
        ) : (
          <div className="mp-folder-cards">
            {folders.map((f) => {
              const active = String(f.id) === String(openFolderId)
              const count = Number(f.leadCount) || 0
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`mp-folder-card${active ? ' is-active' : ''}`}
                  onClick={() => {
                    if (String(f.id) !== String(openFolderId)) {
                      setFolderCategory('')
                      setFolderSearch('')
                      setFolderSearchInput('')
                    }
                    setOpenFolderId(String(f.id))
                  }}
                  title={f.ownerName ? `Owned by ${f.ownerName}` : f.name}
                >
                  <span className="mp-folder-card-icon"><Icon name="folder" size={16} /></span>
                  <span className="mp-folder-card-body">
                    <strong>{f.name}</strong>
                    <span>{f.ownerName ? `${f.ownerName} · ` : ''}{count} lead{count === 1 ? '' : 's'}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
        {openFolderId && (
          <div className="mp-folder-view">
            <div className="mp-folder-view-head">
              <div>
                <h3>{openFolder?.name || 'Folder'}</h3>
                <p>
                  {openFolder?.ownerName ? `Owner: ${openFolder.ownerName} · ` : ''}
                  {folderLeadsLoading
                    ? 'Loading leads…'
                    : (folderCategory || folderSearch)
                      ? `${folderLeadsTotal} of ${folderAllTotal} leads${folderCategory ? ` in ${folderCategory}` : ''}${folderSearch ? `${folderCategory ? ' · ' : ' '}matching "${folderSearch}"` : ''}`
                      : `${folderLeadsTotal} saved lead${folderLeadsTotal === 1 ? '' : 's'}`}
                </p>
              </div>
              <div className="mp-folder-view-actions">
                {openFolder?.canManage && (
                  <button type="button" className="mp-mini-btn" onClick={() => renameFolder(openFolder)} title="Rename this folder">Rename</button>
                )}
                <button type="button" className="mp-mini-btn is-primary" onClick={downloadFolderExcel} disabled={folderExporting || folderLeadsTotal === 0}>
                  {folderExporting ? 'Preparing…' : 'Download Excel'}
                </button>
                <button type="button" className="mp-mini-btn" onClick={() => loadFolderLeads(openFolderId, folderCategory, folderSearch)} disabled={folderLeadsLoading}>Refresh leads</button>
                <button type="button" className="mp-mini-btn" onClick={() => setOpenFolderId('')}>Close</button>
              </div>
            </div>
            <div className="mp-filters mp-folder-filters">
              <div className="mp-search mp-folder-search">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  value={folderSearchInput}
                  onChange={(e) => setFolderSearchInput(e.target.value)}
                  placeholder="Search name, phone, email, address or category…"
                  aria-label="Search saved leads in this folder"
                />
              </div>
              <select
                className="mp-input mp-select mp-filter-select"
                value={folderCategory}
                onChange={(e) => setFolderCategory(e.target.value)}
                aria-label="Filter folder leads by category"
              >
                <option value="">All categories ({folderAllTotal})</option>
                {folderCategories.map((c) => (
                  <option key={c.name} value={c.name}>{c.name} ({c.count})</option>
                ))}
              </select>
              {folderCategory && (
                <button type="button" className="mp-mini-btn" onClick={() => setFolderCategory('')}>Clear category</button>
              )}
              {folderSearchInput && (
                <button type="button" className="mp-mini-btn" onClick={() => setFolderSearchInput('')}>Clear search</button>
              )}
            </div>
            {folderLeadsError && <div className="mp-banner is-error" role="alert"><span>{folderLeadsError}</span></div>}
            {folderLeadsLoading && folderLeads.length === 0 ? (
              <div className="mp-empty-note">Loading folder leads…</div>
            ) : folderLeads.length === 0 ? (
              <div className="mp-empty-note">
                {folderCategory || folderSearch
                  ? `No leads match${folderSearch ? ` "${folderSearch}"` : ''}${folderCategory ? `${folderSearch ? ' in' : ''} category "${folderCategory}"` : ''}.`
                  : 'No saved leads in this folder yet.'}
              </div>
            ) : (
              <>
                <div className="mp-table-wrap">
                  <table className="mp-table">
                    <thead>
                      <tr>
                        <th>Business</th>
                        <th>Phone</th>
                        <th>WhatsApp</th>
                        <th>Email</th>
                        <th>Category</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {folderLeads.map((l) => {
                        const deleting = deletingLeadId === String(l.id)
                        return (
                          <tr key={l.id}>
                            <td>
                              <div className="mp-biz-name">{l.name || '—'}</div>
                              {l.address ? <div className="mp-biz-address" title={l.address}>{l.address}</div> : null}
                            </td>
                            <td>{l.phone || <span className="mp-muted">—</span>}</td>
                            <td>
                              {l.whatsappValid === true ? <span className="mp-pill is-green">Valid</span>
                                : l.whatsappValid === false ? <span className="mp-pill is-red">Not on WA</span>
                                : <span className="mp-pill is-amber">Pending</span>}
                            </td>
                            <td>
                              {l.email ? (
                                <>
                                  <div className="mp-email-text">{l.email}</div>
                                  {l.emailValid === true ? <span className="mp-pill is-green">Valid</span>
                                    : l.emailValid === false ? <span className="mp-pill is-red">Invalid</span>
                                    : <span className="mp-pill is-amber">Pending</span>}
                                </>
                              ) : <span className="mp-muted">—</span>}
                            </td>
                            <td>{l.category || <span className="mp-muted">—</span>}</td>
                            <td>
                              <button
                                type="button"
                                className="mp-mini-btn is-danger"
                                disabled={deleting || Boolean(deletingLeadId)}
                                onClick={() => deleteFolderLeadRow(l)}
                              >
                                {deleting ? 'Deleting…' : 'Delete'}
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {folderLeadsTotal > folderLeads.length && (
                  <div className="mp-hint">Showing first {folderLeads.length} of {folderLeadsTotal} leads.</div>
                )}
              </>
            )}
          </div>
        )}
      </section>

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
                  <span className="mp-pill is-blue" title={savedFolderName ? `Folder: ${savedFolderName}` : 'Folder'}>
                    {savedFolderName || 'Saved'}
                  </span>
                )}
              </div>
              <div className="mp-results-meta">
                <span>{activeJob.city}{activeJob.params?.district ? `, ${activeJob.params.district}` : ''}{activeJob.params?.state ? `, ${activeJob.params.state}` : ''}</span>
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
                  {activeJob.progress?.email_target ? ` · emails ${activeJob.progress?.email_percent ?? 0}% / target ${activeJob.progress.email_target}%` : ''}
                </span>
              </div>
              <div className="mp-track is-running" role="progressbar" aria-valuenow={progressPct(activeJob)} aria-valuemin={0} aria-valuemax={100}>
                <div className="mp-track-fill" style={{ width: `${Math.max(3, progressPct(activeJob))}%` }} />
              </div>
            </div>
          )}
          {activeValidationPending && (
            <div className="mp-progress-row mp-validation-progress">
              <div className="mp-progress-text">
                <span><strong>Email verification:</strong> {activeValidation.checked || 0} of {activeValidation.withEmail} emails checked</span>
                <span className="mp-mono">{activeValidationPct}%</span>
              </div>
              <div className="mp-track is-running" role="progressbar" aria-valuenow={activeValidationPct} aria-valuemin={0} aria-valuemax={100}>
                <div className="mp-track-fill" style={{ width: `${Math.max(4, activeValidationPct)}%` }} />
              </div>
            </div>
          )}
          {!isActive && (activeJob.error || activeJob.status === 'failed') && (
            <div className={`mp-banner ${activeJob.status === 'failed' ? 'is-error' : 'is-notice'}`} role="status">
              <span>{activeJob.error || 'The scrape failed. Check the server logs or try again.'}</span>
            </div>
          )}

          {/* Summary chips */}
          {summary && (
            <div className="mp-chips">
              <span className="mp-chip"><Icon name="map" size={13} /> <strong>{summary.total}</strong> leads{activeJob.validation?.total ? ` · ${activeJob.validation.total} saved` : ''}</span>
              {activeJob.validation && (activeJob.validation.withEmail > 0 || activeJob.validation.withPhone > 0) ? (
                <>
                  <span className="mp-chip"><Icon name="mail" size={13} /> <strong>{activeJob.validation.valid || 0}</strong> valid emails{activeJob.validation.withEmail ? ` of ${activeJob.validation.withEmail} found` : ''}</span>
                  <span className="mp-chip"><Icon name="phone" size={13} /> <strong>{activeJob.validation.whatsappValid || 0}</strong> WhatsApp valid{activeJob.validation.withPhone ? ` of ${activeJob.validation.withPhone} saved` : ''}</span>
                </>
              ) : (
                <>
                  <span className="mp-chip"><Icon name="mail" size={13} /> <strong>{summary.withEmail}</strong> with email ({pct(summary.withEmail, summary.total)})</span>
                  <span className="mp-chip"><Icon name="phone" size={13} /> <strong>{summary.withPhone}</strong> with phone</span>
                </>
              )}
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
                      <td>
                        {r.emails ? (
                          <>
                            <span className="mp-email">{r.emails}</span>
                            {(r.email_status || 'unverified') === 'valid' && <span className="mp-mail-badge is-valid">Valid</span>}
                            {r.email_status === 'mx' && <span className="mp-mail-badge is-valid">Valid MX</span>}
                            {r.email_status === 'risky' && <span className="mp-mail-badge is-risky">Risky</span>}
                            {(!r.email_status || r.email_status === 'unverified') && <span className="mp-mail-badge is-unverified">Unverified</span>}
                          </>
                        ) : <span className="mp-muted">—</span>}
                      </td>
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
