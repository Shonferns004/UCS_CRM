import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../../api/auth'
import { toast } from '../../../components/Toast'
import './socialSettings.css'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const apiSend = (p, method, body) => api(p, { method, body: JSON.stringify(body ?? {}), _prefix: 'ucs' })
const apiDelete = (p) => api(p, { method: 'DELETE', _prefix: 'ucs' })

const EMPTY_COMPANY = { name: '', code: '', contactName: '', email: '', phone: '', website: '', notes: '', isActive: true }

function SettingsIcon({ name, size = 17 }) {
  const c = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'accounts': return <svg {...c}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
    case 'building': return <svg {...c}><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h1M14 8h1M9 12h1M14 12h1M9 16h6"/></svg>
    case 'heart': return <svg {...c}><path d="M19 14c1.5-1.5 3-3.3 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.2 1.5 4 3 5.5l7 7z"/></svg>
    case 'plus': return <svg {...c}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
    case 'edit': return <svg {...c}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
    case 'trash': return <svg {...c}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
    case 'refresh': return <svg {...c}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10"/><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14"/></svg>
    case 'search': return <svg {...c}><circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    case 'copy': return <svg {...c}><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
    case 'download': return <svg {...c}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
    case 'list': return <svg {...c}><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
    case 'close': return <svg {...c}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    case 'check': return <svg {...c}><circle cx="12" cy="12" r="9"/><polyline points="8.5 12.5 11 15 15.5 9.5"/></svg>
    case 'star': return <svg {...c}><polygon points="12 3 14.9 8.9 21.4 9.8 16.7 14.4 17.8 20.9 12 17.8 6.2 20.9 7.3 14.4 2.6 9.8 9.1 8.9 12 3"/></svg>
    default: return null
  }
}

/* ------------------------------ WhatsApp Accounts ------------------------------ */
const WA_PROJECT_OPTIONS = [
  { value: 'bsct', label: 'Being Sevak' },
  { value: 'bsct2', label: 'Being Sevak 2' },
  { value: 'bsct3', label: 'Being Sevak 3' },
  { value: 'mann', label: 'Mann Care' },
  { value: 'aflf', label: 'Ashray' },
  { value: 'aflf2', label: 'Ashray 2' },
  { value: 'aflf3', label: 'Ashray-03' },
  { value: 'mann 2', label: 'Mann Care 2' },
  { value: 'mann3', label: 'mann-03' },
]
const EMPTY_WA_ACCOUNT = {
  name: '', project: 'bsct', phone_number_id: '', access_token: '', waba_id: '',
  template_name: '', is_active: true, is_default: false, wallet_balance: '',
}
const AVATAR_TONES = ['is-sage', 'is-blue', 'is-amber', 'is-green', 'is-purple']
function formatMessagingLimit(tier) {
  if (!tier) return '—'
  const key = String(tier).toUpperCase()
  const map = {
    TIER_50: '50 / 24h',
    TIER_250: '250 / 24h',
    TIER_1K: '1,000 / 24h',
    TIER_10K: '10,000 / 24h',
    TIER_100K: '100,000 / 24h',
    TIER_1M: 'Unlimited',
  }
  return map[key] || key.replace(/^TIER_/, '').replace(/_/g, ' ')
}

function SocialWaAccounts() {
  const navigate = useNavigate()
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [healthMap, setHealthMap] = useState({})
  const [revealed, setRevealed] = useState({})
  const [copied, setCopied] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY_WA_ACCOUNT)
  const [customProject, setCustomProject] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [tplModal, setTplModal] = useState(null)
  const [addTpl, setAddTpl] = useState(null)
  const [addTplError, setAddTplError] = useState('')
  const [tplSaving, setTplSaving] = useState(false)

  const loadAccounts = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const data = await apiGet('/whatsapp/accounts')
      setAccounts(Array.isArray(data) ? data : [])
    } catch (e) {
      setError(e?.message || 'Could not load WhatsApp accounts.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { loadAccounts() }, [loadAccounts])

  useEffect(() => {
    let cancelled = false
    if (!accounts.length) return undefined
    ;(async () => {
      const entries = await Promise.all(accounts.map(async (acc) => {
        try {
          const h = await apiGet(`/whatsapp/accounts/${acc.id}/health`)
          return [acc.id, h || null]
        } catch {
          return [acc.id, acc.quality_rating ? { quality: acc.quality_rating } : null]
        }
      }))
      if (!cancelled) setHealthMap(Object.fromEntries(entries))
    })()
    return () => { cancelled = true }
  }, [accounts])

  useEffect(() => {
    if (!copied) return undefined
    const t = window.setTimeout(() => setCopied(''), 1600)
    return () => window.clearTimeout(t)
  }, [copied])

  const copyValue = async (key, value) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(String(value))
      setCopied(key)
    } catch {
      try {
        const ta = document.createElement('textarea')
        ta.value = String(value); ta.style.position = 'fixed'; ta.style.opacity = '0'
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
        setCopied(key)
      } catch { toast('error', 'Could not copy.') }
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return accounts
    return accounts.filter((acc) => (
      String(acc.name || '').toLowerCase().includes(q)
      || String(acc.project || '').toLowerCase().includes(q)
    ))
  }, [accounts, search])

  const totalAccounts = accounts.length
  const connectedAccounts = accounts.filter((a) => a.is_active).length
  const defaultAccounts = accounts.filter((a) => a.is_default).length

  const openNew = () => {
    const taken = new Set(accounts.map((a) => String(a.project || '').toLowerCase()))
    const free = WA_PROJECT_OPTIONS.find((o) => !taken.has(o.value))
    setForm({ ...EMPTY_WA_ACCOUNT, project: free ? free.value : '__custom__' })
    setCustomProject('')
    setEditing(null); setShowToken(false); setFormError(''); setFormOpen(true)
  }

  const openEdit = (acc) => {
    setForm({
      name: acc.name || '', project: acc.project || '', phone_number_id: acc.phone_number_id || '',
      access_token: '', waba_id: acc.waba_id || '', template_name: acc.template_name || '',
      is_active: acc.is_active !== false, is_default: acc.is_default === true,
      wallet_balance: acc.wallet_balance === null || acc.wallet_balance === undefined ? '' : String(acc.wallet_balance),
    })
    setCustomProject('')
    setEditing(acc); setShowToken(false); setFormError(''); setFormOpen(true)
  }

  const closeForm = () => { setFormOpen(false); setEditing(null); setFormError(''); setShowToken(false) }

  const projectOptions = useMemo(() => {
    const base = [...WA_PROJECT_OPTIONS]
    if (form.project && !base.some((o) => o.value === form.project)) {
      base.push({ value: form.project, label: form.project })
    }
    return base
  }, [form.project])

  const saveAccount = async () => {
    const project = form.project === '__custom__' ? customProject.trim().toLowerCase().replace(/\s+/g, '-') : String(form.project || '').trim().toLowerCase()
    if (!form.name.trim()) { setFormError('Name is required.'); return }
    if (!project) { setFormError('Project code is required.'); return }
    if (!form.phone_number_id.trim()) { setFormError('Phone Number ID is required.'); return }
    if (!form.waba_id.trim()) { setFormError('WABA ID is required.'); return }
    if (!editing && !form.access_token.trim()) { setFormError('Access Token is required.'); return }
    const balanceRaw = String(form.wallet_balance ?? '').trim()
    const balanceNumber = balanceRaw === '' ? null : Number(balanceRaw)
    if (balanceNumber !== null && (!Number.isFinite(balanceNumber) || balanceNumber < 0)) {
      setFormError('Balance left must be 0 or more.'); return
    }
    setSaving(true); setFormError('')
    try {
      const payload = {
        name: form.name.trim(),
        project,
        phone_number_id: form.phone_number_id.trim(),
        waba_id: form.waba_id.trim(),
        template_name: form.template_name || null,
        is_active: form.is_active,
        is_default: form.is_default,
        wallet_balance: balanceNumber,
      }
      if (form.access_token.trim()) payload.access_token = form.access_token.trim()
      if (editing) await apiSend(`/whatsapp/accounts/${editing.id}`, 'PUT', payload)
      else await apiSend('/whatsapp/accounts', 'POST', payload)
      toast('success', editing ? 'Account updated.' : 'Account added.')
      closeForm()
      await loadAccounts()
    } catch (e) { setFormError(e?.message || 'Could not save the account.') } finally { setSaving(false) }
  }

  const deleteAccount = async (acc) => {
    if (!window.confirm(`Delete WhatsApp account "${acc.name}"? This cannot be undone.`)) return
    try { await apiDelete(`/whatsapp/accounts/${acc.id}`); toast('success', 'Account deleted.'); await loadAccounts() }
    catch (e) { toast('error', e?.message || 'Could not delete the account.') }
  }

  const openShowTemplates = async (acc) => {
    setTplModal({ account: acc, mode: 'show', templates: [], loading: true })
    try {
      const list = await apiGet(`/whatsapp/accounts/${acc.id}/templates`)
      setTplModal({ account: acc, mode: 'show', templates: Array.isArray(list) ? list : [], loading: false })
    } catch (e) {
      setTplModal({ account: acc, mode: 'show', templates: [], loading: false, error: e?.message || 'Could not load templates.' })
    }
  }

  const openUseTemplates = async (acc) => {
    setTplModal({ account: acc, mode: 'use', templates: [], loading: true })
    try {
      const list = await apiGet(`/whatsapp/templates?accountId=${acc.id}`)
      setTplModal({ account: acc, mode: 'use', templates: Array.isArray(list) ? list : [], loading: false })
    } catch (e) {
      setTplModal({ account: acc, mode: 'use', templates: [], loading: false, error: e?.message || 'Could not load templates.' })
    }
  }

  const useTemplate = async (acc, templateName) => {
    try {
      await apiSend(`/whatsapp/accounts/${acc.id}`, 'PUT', { template_name: templateName || null })
      toast('success', `Template set to ${templateName || 'N/A'}.`)
      setTplModal((m) => (m ? { ...m, account: { ...m.account, template_name: templateName || null } } : m))
      await loadAccounts()
    } catch (e) { toast('error', e?.message || 'Could not set the template.') }
  }

  const deleteTemplate = async (acc, name) => {
    if (!window.confirm(`Delete template "${name}" from Meta?`)) return
    try {
      await apiDelete(`/whatsapp/accounts/${acc.id}/templates/${encodeURIComponent(name)}`)
      toast('success', 'Template deleted.')
      await openShowTemplates(acc)
    } catch (e) { toast('error', e?.message || 'Could not delete template.') }
  }

  const openAddTemplate = (acc) => {
    setAddTpl({ account: acc, name: '', language: 'en', category: 'UTILITY', headerType: 'NONE', headerText: '', body: '', footer: '' })
    setAddTplError('')
  }

  const submitTemplate = async () => {
    if (!addTpl) return
    if (!addTpl.name.trim() || !addTpl.body.trim()) { setAddTplError('Template name and body are required.'); return }
    setTplSaving(true); setAddTplError('')
    try {
      const payload = {
        name: addTpl.name.trim(),
        language: (addTpl.language || '').trim() || 'en',
        category: addTpl.category,
        headerType: addTpl.headerType,
        headerText: addTpl.headerType === 'TEXT' ? (addTpl.headerText || '').trim() || undefined : undefined,
        body: addTpl.body.trim(),
        footer: (addTpl.footer || '').trim() || undefined,
        buttons: [],
      }
      const res = await apiSend(`/whatsapp/accounts/${addTpl.account.id}/templates`, 'POST', payload)
      toast('success', `Template submitted to Meta (${res?.status || 'PENDING'})`)
      setAddTpl(null)
    } catch (e) { setAddTplError(e?.message || 'Could not submit template.') } finally { setTplSaving(false) }
  }

  const initialsFor = (value) => {
    const parts = String(value || '').trim().split(/\s+/).filter(Boolean)
    if (!parts.length) return '?'
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
    return parts.slice(0, 2).map((p) => p[0]).join('').toUpperCase()
  }

  return (
    <div className="sset-wa-panel">
      <section className="sset-wa-topcard">
        <div>
          <h2>WhatsApp Accounts</h2>
          <p>
            All predefined projects have accounts. You can still add another by using a custom project code (e.g.,{' '}
            <code>bsct3</code>, <code>custom1</code>).
          </p>
        </div>
        <div className="sset-wa-top-actions">
          <div className="sset-wa-search">
            <SettingsIcon name="search" size={16} />
            <input type="search" placeholder="Search accounts..." aria-label="Search accounts" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <button type="button" className="sset-btn-soft" onClick={() => navigate('/social/bulk')}>Bulk Send</button>
          <button type="button" className="sset-btn-primary" onClick={openNew}><SettingsIcon name="plus" size={16} /> Add Account</button>
        </div>
      </section>

      <section className="sset-wa-stats" aria-label="WhatsApp Account Summary">
        <div className="sset-wa-stat">
          <div><span>Total accounts</span><strong>{totalAccounts}</strong></div>
          <i className="is-sage"><SettingsIcon name="accounts" size={19} /></i>
        </div>
        <div className="sset-wa-stat">
          <div><span>Connected</span><strong className="is-green">{connectedAccounts}</strong></div>
          <i className="is-sage"><SettingsIcon name="check" size={19} /></i>
        </div>
        <div className="sset-wa-stat">
          <div><span>Default accounts</span><strong>{defaultAccounts}</strong></div>
          <i className="is-grey"><SettingsIcon name="star" size={19} /></i>
        </div>
      </section>

      {error && (
        <div className="sset-error sset-wa-error">
          <span>{error}</span>
          <button type="button" className="sset-btn-soft" onClick={loadAccounts}>Retry</button>
        </div>
      )}

      {loading ? (
        <div className="sset-card sset-empty">Loading WhatsApp accounts…</div>
      ) : filtered.length === 0 ? (
        <div className="sset-card sset-empty">{search.trim() ? `No accounts match “${search.trim()}”.` : 'No WhatsApp accounts yet. Add one to get started.'}</div>
      ) : (
        <section className="sset-wa-grid" aria-label="Connected WhatsApp Accounts">
          {filtered.map((acc, index) => {
            const health = healthMap[acc.id] || {}
            const q = health.quality || health.qualityRating || acc.quality_rating || 'N/A'
            const qTone = q === 'GREEN' ? 'is-green' : q === 'YELLOW' ? 'is-amber' : q === 'RED' ? 'is-red' : 'is-muted'
            const balance = acc.wallet_balance
            const hasBalance = balance !== null && balance !== undefined && balance !== ''
            const balanceNumber = hasBalance ? Number(balance) : null
            const balanceLabel = hasBalance && Number.isFinite(balanceNumber)
              ? `₹${balanceNumber.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
              : 'Not set'
            const phone = acc.phone_number_id || ''
            const waba = acc.waba_id || ''
            const token = acc.access_token || ''
            const isRevealed = Boolean(revealed[acc.id])
            const avatarTone = AVATAR_TONES[index % AVATAR_TONES.length]
            return (
              <article key={acc.id} className="sset-wa-card">
                <div className="sset-wa-card-top">
                  <div className="sset-wa-id">
                    <div className={`sset-wa-avatar ${avatarTone}`}>{initialsFor(acc.name)}</div>
                    <div className="sset-wa-title-wrap">
                      <h3>{acc.name}</h3>
                      <div className="sset-wa-meta">
                        <code>{acc.project}</code>
                        {acc.is_default && <span className="sset-wa-default">Default</span>}
                        <span>·</span>
                        <span className={`sset-wa-quality ${qTone}`}>
                          <i />{q === 'N/A' ? 'Quality unavailable' : `Quality: ${q}`}
                        </span>
                      </div>
                    </div>
                  </div>
                  <span className={`sset-wa-connected${acc.is_active ? ' is-on' : ''}`}>
                    <i />{acc.is_active ? 'Connected' : 'Disconnected'}
                  </span>
                </div>

                <div className="sset-wa-fields">
                  <div className="sset-wa-metrics">
                    <div className="sset-wa-metric" title="Meta does not expose prepaid funds via API — enter it here">
                      <span className="sset-wa-label">Balance left</span>
                      <strong className={`sset-wa-balance${hasBalance && balanceNumber <= 100 ? ' is-low' : ''}`}>
                        {balanceLabel}
                      </strong>
                      <button type="button" className="sset-link-btn sset-wa-balance-edit" onClick={() => openEdit(acc)}>
                        {hasBalance ? 'Update balance' : 'Set balance'}
                      </button>
                    </div>
                    <div className="sset-wa-metric">
                      <span className="sset-wa-label">Quality</span>
                      <strong className={`sset-wa-metric-quality ${qTone}`}>
                        {q === 'N/A' ? 'Unavailable' : q}
                      </strong>
                    </div>
                    <div className="sset-wa-metric">
                      <span className="sset-wa-label">Messaging limit</span>
                      <strong>{formatMessagingLimit(health.messagingLimit)}</strong>
                    </div>
                  </div>
                  <div className="sset-wa-ids">
                    <div className="sset-wa-id-item">
                      <span className="sset-wa-label">Phone number ID</span>
                      <div className="sset-wa-value-row">
                        <code>{phone || '—'}</code>
                        <button type="button" className="sset-wa-copy" onClick={() => copyValue(`phone-${acc.id}`, phone)} disabled={!phone} aria-label="Copy Phone number ID" title="Copy Phone number ID">
                          <SettingsIcon name={copied === `phone-${acc.id}` ? 'check' : 'copy'} size={15} />
                        </button>
                      </div>
                    </div>
                    <div className="sset-wa-id-item">
                      <span className="sset-wa-label">WABA ID</span>
                      <div className="sset-wa-value-row">
                        <code>{waba || '—'}</code>
                        <button type="button" className="sset-wa-copy" onClick={() => copyValue(`waba-${acc.id}`, waba)} disabled={!waba} aria-label="Copy WABA ID" title="Copy WABA ID">
                          <SettingsIcon name={copied === `waba-${acc.id}` ? 'check' : 'copy'} size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="sset-wa-token-row">
                    <div className="sset-wa-token-copy">
                      <span className="sset-wa-label">Access token</span>
                      <div className={`sset-wa-token${isRevealed ? ' is-revealed' : ''}`}>{token ? (isRevealed ? token : '••••••••••••••••••••') : '—'}</div>
                    </div>
                    {token && (
                      <div className="sset-wa-token-actions">
                        <button
                          type="button"
                          className="sset-wa-copy sset-wa-token-copy-btn"
                          onClick={() => copyValue(`token-${acc.id}`, token)}
                          aria-label={copied === `token-${acc.id}` ? 'Access token copied' : 'Copy access token'}
                          title={copied === `token-${acc.id}` ? 'Copied' : 'Copy access token'}
                        >
                          <SettingsIcon name={copied === `token-${acc.id}` ? 'check' : 'copy'} size={15} />
                        </button>
                        <button type="button" className="sset-wa-show" onClick={() => setRevealed((prev) => ({ ...prev, [acc.id]: !prev[acc.id] }))}>
                          {isRevealed ? 'Hide' : 'Show'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="sset-wa-footer">
                  <div className="sset-wa-foot-left">
                    <button type="button" className="sset-wa-btn is-accent" onClick={() => openAddTemplate(acc)}>
                      <SettingsIcon name="plus" size={15} /> Add Template
                    </button>
                    <button type="button" className="sset-wa-btn" onClick={() => openUseTemplates(acc)}>
                      <SettingsIcon name="download" size={15} /> Templates
                    </button>
                    <button type="button" className="sset-wa-btn" onClick={() => openShowTemplates(acc)}>
                      <SettingsIcon name="list" size={15} /> Show
                    </button>
                  </div>
                  <div className="sset-wa-foot-right">
                    <button type="button" className="sset-wa-icon-btn" onClick={() => openEdit(acc)} aria-label="Edit account" title="Edit account">
                      <SettingsIcon name="edit" size={16} />
                    </button>
                    <button type="button" className="sset-wa-icon-btn is-danger" onClick={() => deleteAccount(acc)} aria-label="Delete account" title="Delete account">
                      <SettingsIcon name="trash" size={16} />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </section>
      )}

      {formOpen && (
        <div className="sset-modal-overlay" onClick={closeForm}>
          <div className="sset-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sset-modal-head">
              <div>
                <h3>{editing ? `Edit account — ${editing.name}` : 'Add WhatsApp Account'}</h3>
                <p>{editing ? 'Leave Access Token blank to keep the existing value.' : 'Connect a WhatsApp Business number.'}</p>
              </div>
              <button type="button" className="sset-icon-close" onClick={closeForm} aria-label="Close"><SettingsIcon name="close" size={17} /></button>
            </div>
            <div className="sset-modal-body">
              {formError && <div className="sset-error">{formError}</div>}
              <div className="sset-form-grid">
                <label className="sset-field">
                  <span>NAME *</span>
                  <input className="sset-input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Being Sevak" />
                </label>
                <label className="sset-field">
                  <span>PROJECT *</span>
                  <select className="sset-input sset-select" value={form.project} onChange={(e) => setForm((f) => ({ ...f, project: e.target.value }))}>
                    {projectOptions.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.value})</option>)}
                    <option value="__custom__">+ Custom project code…</option>
                  </select>
                </label>
                {form.project === '__custom__' && (
                  <label className="sset-field sset-col-2">
                    <span>CUSTOM PROJECT CODE *</span>
                    <input className="sset-input" value={customProject} onChange={(e) => setCustomProject(e.target.value)} placeholder="e.g. bsct4 or custom1" />
                  </label>
                )}
                <label className="sset-field">
                  <span>PHONE NUMBER ID *</span>
                  <input className="sset-input" value={form.phone_number_id} onChange={(e) => setForm((f) => ({ ...f, phone_number_id: e.target.value }))} placeholder="Meta phone number ID" />
                </label>
                <label className="sset-field">
                  <span>WABA ID *</span>
                  <input className="sset-input" value={form.waba_id} onChange={(e) => setForm((f) => ({ ...f, waba_id: e.target.value }))} placeholder="WhatsApp Business Account ID" />
                </label>
                <label className="sset-field">
                  <span>BALANCE LEFT (₹)</span>
                  <input className="sset-input" type="number" min="0" step="0.01" value={form.wallet_balance} onChange={(e) => setForm((f) => ({ ...f, wallet_balance: e.target.value }))} placeholder="e.g. 5000" />
                </label>
                <label className="sset-field sset-col-2">
                  <span>ACCESS TOKEN {editing ? '(leave blank to keep)' : '*'}</span>
                  <div className="sset-token-input">
                    <input className="sset-input" type={showToken ? 'text' : 'password'} value={form.access_token} onChange={(e) => setForm((f) => ({ ...f, access_token: e.target.value }))} placeholder={editing ? 'Leave blank to keep current token' : 'Meta access token'} autoComplete="off" />
                    <button type="button" className="sset-link-btn" onClick={() => setShowToken((v) => !v)}>{showToken ? 'Hide' : 'Show'}</button>
                  </div>
                </label>
              </div>
              <div className="sset-form-foot">
                <div className="sset-check-row">
                  <label className="sset-check"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} /> Active</label>
                  <label className="sset-check"><input type="checkbox" checked={form.is_default} onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))} /> Default</label>
                </div>
                <div className="sset-form-buttons">
                  <button type="button" className="sset-btn-soft" onClick={closeForm}>Cancel</button>
                  <button type="button" className="sset-btn-primary" onClick={saveAccount} disabled={saving}>{saving ? 'Saving…' : editing ? 'Update account' : 'Add account'}</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tplModal && (
        <div className="sset-modal-overlay" onClick={() => setTplModal(null)}>
          <div className="sset-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sset-modal-head">
              <div>
                <h3>{tplModal.mode === 'show' ? 'Templates' : 'Choose template'} — {tplModal.account.name}</h3>
                <p>{tplModal.mode === 'show' ? 'Approved templates on this WABA.' : 'Pick the template this account uses for sends.'}</p>
              </div>
              <button type="button" className="sset-icon-close" onClick={() => setTplModal(null)} aria-label="Close"><SettingsIcon name="close" size={17} /></button>
            </div>
            <div className="sset-modal-body">
              {tplModal.error && <div className="sset-error">{tplModal.error}</div>}
              {tplModal.loading ? <div className="sset-empty">Loading templates…</div> : tplModal.templates.length === 0 ? (
                <div className="sset-empty">No approved templates found for this WABA.</div>
              ) : (
                <div className="sset-tpl-list">
                  {tplModal.templates.map((t) => {
                    const name = t.name || t.template_name || String(t)
                    const lang = t.language || t.template_language || ''
                    const status = t.status || ''
                    const isCurrent = String(tplModal.account.template_name || '') === String(name)
                    return (
                      <div key={`${name}-${lang}`} className="sset-tpl-row">
                        <div className="sset-tpl-info">
                          <strong>{name}</strong>
                          <span>{lang || 'en'}{status ? ` · ${status}` : ''}</span>
                        </div>
                        {tplModal.mode === 'use' ? (
                          <button type="button" className={`sset-mini-btn${isCurrent ? ' is-current' : ''}`} onClick={() => useTemplate(tplModal.account, name)}>
                            {isCurrent ? 'In use' : 'Use'}
                          </button>
                        ) : (
                          <button type="button" className="sset-mini-btn is-danger" onClick={() => deleteTemplate(tplModal.account, name)}>
                            <SettingsIcon name="trash" size={13} /> Delete
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {addTpl && (
        <div className="sset-modal-overlay" onClick={() => setAddTpl(null)}>
          <div className="sset-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sset-modal-head">
              <div>
                <h3>Add Template — {addTpl.account.name}</h3>
                <p>Submit a new template to Meta for approval.</p>
              </div>
              <button type="button" className="sset-icon-close" onClick={() => setAddTpl(null)} aria-label="Close"><SettingsIcon name="close" size={17} /></button>
            </div>
            <div className="sset-modal-body">
              {addTplError && <div className="sset-error">{addTplError}</div>}
              <div className="sset-form-grid">
                <label className="sset-field">
                  <span>TEMPLATE NAME *</span>
                  <input className="sset-input" value={addTpl.name} onChange={(e) => setAddTpl((t) => ({ ...t, name: e.target.value }))} placeholder="e.g. welcome_message" />
                </label>
                <label className="sset-field">
                  <span>LANGUAGE</span>
                  <input className="sset-input" value={addTpl.language} onChange={(e) => setAddTpl((t) => ({ ...t, language: e.target.value }))} placeholder="en" />
                </label>
                <label className="sset-field">
                  <span>CATEGORY</span>
                  <select className="sset-input sset-select" value={addTpl.category} onChange={(e) => setAddTpl((t) => ({ ...t, category: e.target.value }))}>
                    <option value="UTILITY">Utility</option>
                    <option value="MARKETING">Marketing</option>
                    <option value="AUTHENTICATION">Authentication</option>
                  </select>
                </label>
                <label className="sset-field">
                  <span>HEADER</span>
                  <select className="sset-input sset-select" value={addTpl.headerType} onChange={(e) => setAddTpl((t) => ({ ...t, headerType: e.target.value }))}>
                    <option value="NONE">None</option>
                    <option value="TEXT">Text</option>
                  </select>
                </label>
                {addTpl.headerType === 'TEXT' && (
                  <label className="sset-field sset-col-2">
                    <span>HEADER TEXT</span>
                    <input className="sset-input" value={addTpl.headerText} onChange={(e) => setAddTpl((t) => ({ ...t, headerText: e.target.value }))} placeholder="Header text" />
                  </label>
                )}
                <label className="sset-field sset-col-2">
                  <span>BODY *</span>
                  <textarea className="sset-input sset-textarea" rows={4} value={addTpl.body} onChange={(e) => setAddTpl((t) => ({ ...t, body: e.target.value }))} placeholder="Hello {{1}}, welcome to {{2}}!" />
                </label>
                <label className="sset-field sset-col-2">
                  <span>FOOTER (OPTIONAL)</span>
                  <input className="sset-input" value={addTpl.footer} onChange={(e) => setAddTpl((t) => ({ ...t, footer: e.target.value }))} placeholder="Footer text" />
                </label>
              </div>
              <div className="sset-form-foot">
                <span />
                <div className="sset-form-buttons">
                  <button type="button" className="sset-btn-soft" onClick={() => setAddTpl(null)} disabled={tplSaving}>Cancel</button>
                  <button type="button" className="sset-btn-primary" onClick={submitTemplate} disabled={tplSaving}>{tplSaving ? 'Submitting…' : 'Submit to Meta'}</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CompaniesPanel() {
  const [companies, setCompanies] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(EMPTY_COMPANY)
  const [editingId, setEditingId] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const data = await apiGet('/social-settings/companies')
      setCompanies(Array.isArray(data?.companies) ? data.companies : [])
    } catch (e) { setError(e?.message || 'Could not load companies.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openNew = () => { setEditingId(null); setForm(EMPTY_COMPANY); setError(''); setShowForm(true) }
  const openEdit = (c) => {
    setEditingId(c.id)
    setForm({
      name: c.name || '', code: c.code || '', contactName: c.contactName || '', email: c.email || '',
      phone: c.phone || '', website: c.website || '', notes: c.notes || '', isActive: c.isActive !== false,
    })
    setError(''); setShowForm(true)
  }
  const closeForm = () => { setShowForm(false); setEditingId(null); setForm(EMPTY_COMPANY); setError('') }

  const save = async () => {
    if (!form.name.trim()) { setError('Company name is required.'); return }
    setSaving(true); setError('')
    try {
      if (editingId) await apiSend(`/social-settings/companies/${editingId}`, 'PUT', form)
      else await apiSend('/social-settings/companies', 'POST', form)
      toast('success', editingId ? 'Company updated.' : 'Company added.')
      closeForm()
      await load()
    } catch (e) { setError(e?.message || 'Could not save company.') } finally { setSaving(false) }
  }

  const remove = async (c) => {
    if (!window.confirm(`Delete company "${c.name}"?`)) return
    try { await apiDelete(`/social-settings/companies/${c.id}`); toast('success', 'Company deleted.'); await load() }
    catch (e) { toast('error', e?.message || 'Could not delete company.') }
  }

  const activeCount = companies.filter((c) => c.isActive).length

  return (
    <div className="sset-directory-panel">
      <div className="sset-stat-grid">
        <div className="sset-stat"><span>Total companies</span><strong>{companies.length}</strong></div>
        <div className="sset-stat is-green"><span>Active companies</span><strong>{activeCount}</strong></div>
        <div className="sset-stat is-muted"><span>Inactive</span><strong>{companies.length - activeCount}</strong></div>
      </div>

      <section className="sset-card">
        <div className="sset-card-head">
          <div>
            <h2>Companies</h2>
            <p>Add and manage the companies your social team works with.</p>
          </div>
          <div className="sset-head-actions">
            <button type="button" className="sset-btn-soft" onClick={load} disabled={loading}><SettingsIcon name="refresh" size={14} /> Refresh</button>
            <button type="button" className="sset-btn-primary" onClick={openNew}><SettingsIcon name="plus" size={15} /> Add company</button>
          </div>
        </div>

        {error && !showForm && <div className="sset-error">{error}</div>}

        {showForm && (
          <div className="sset-form-panel">
            <div className="sset-form-head">
              <strong>{editingId ? 'Edit company' : 'Add company'}</strong>
              <button type="button" className="sset-link-btn" onClick={closeForm}>Cancel</button>
            </div>
            {error && <div className="sset-error">{error}</div>}
            <div className="sset-form-grid">
              <label className="sset-field"><span>COMPANY NAME *</span><input className="sset-input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Being Sevak Charitable Trust" /></label>
              <label className="sset-field"><span>CODE</span><input className="sset-input" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="e.g. BSCT" /></label>
            </div>
            <div className="sset-form-foot">
              <label className="sset-check"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} /> Active</label>
              <div className="sset-form-buttons">
                <button type="button" className="sset-btn-soft" onClick={closeForm}>Cancel</button>
                <button type="button" className="sset-btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : editingId ? 'Update company' : 'Save company'}</button>
              </div>
            </div>
          </div>
        )}

        <div className="sset-table-wrap">
          <table className="sset-table">
            <thead>
              <tr><th>Company</th><th>Status</th><th className="right">Actions</th></tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={3} className="sset-empty">Loading companies…</td></tr>}
              {!loading && companies.length === 0 && <tr><td colSpan={3} className="sset-empty">No companies added yet. Add your first company above.</td></tr>}
              {!loading && companies.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="sset-name">{c.name}</div>
                    {c.code && <div className="sset-code-pill">{c.code}</div>}
                  </td>
                  <td><span className={`sset-status ${c.isActive ? 'is-active' : 'is-inactive'}`}>{c.isActive ? 'Active' : 'Inactive'}</span></td>
                  <td className="right">
                    <div className="sset-row-actions">
                      <button type="button" className="sset-mini-btn" onClick={() => openEdit(c)}><SettingsIcon name="edit" size={13} /> Edit</button>
                      <button type="button" className="sset-mini-btn is-danger" onClick={() => remove(c)}><SettingsIcon name="trash" size={13} /> Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

export default function SocialSettings() {
  const [tab, setTab] = useState('accounts')

  return (
    <div className="social-settings">
      <header className="sset-header">
        <div>
          <h1>Settings</h1>
          <p>Manage WhatsApp sender accounts and companies from one place.</p>
        </div>
        <span className="sset-header-pill"><span /> Social Panel Settings</span>
      </header>

      <div className="sset-main-tabs" role="tablist" aria-label="Settings Sections">
        <button type="button" role="tab" aria-selected={tab === 'accounts'} className={`sset-main-tab${tab === 'accounts' ? ' is-active' : ''}`} onClick={() => setTab('accounts')}>
          <SettingsIcon name="accounts" size={17} /><span>WhatsApp Accounts</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'directory'} className={`sset-main-tab${tab === 'directory' ? ' is-active' : ''}`} onClick={() => setTab('directory')}>
          <SettingsIcon name="building" size={17} /><span>Companies</span>
        </button>
      </div>

      {tab === 'accounts' && <SocialWaAccounts />}

      {tab === 'directory' && <CompaniesPanel />}
    </div>
  )
}
