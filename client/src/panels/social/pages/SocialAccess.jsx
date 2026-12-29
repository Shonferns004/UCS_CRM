import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Check, ChevronDown, Lock, Mail, MessageCircle, Pencil, Plus, Power, RefreshCw, Save, Trash2, Users, X,
} from 'lucide-react'
import { toast } from '../../../components/Toast'
import {
  createEmailSender,
  createWhatsAppAccount,
  deleteEmailSender,
  deleteWhatsAppAccount,
  fetchSocialAccess,
  fetchSocialAccounts,
  fetchSocialTeam,
  setSocialAccountMembers,
  testEmailSender,
  updateEmailSender,
  updateWhatsAppAccount,
} from '../../../api/socialAccess'
import './socialSettings.css'
import './socialAccess.css'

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

const CUSTOM_PROJECTS_KEY = 'wa_custom_projects'
function loadCustomProjects() {
  try {
    const raw = localStorage.getItem(CUSTOM_PROJECTS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((p) => p && p.value) : []
  } catch {
    return []
  }
}

const EMPTY_WA = {
  name: '', project: 'bsct', phone_number_id: '', access_token: '', waba_id: '',
  template_name: '', template_language: 'en', is_active: true, is_default: false,
}
const EMPTY_SENDER = {
  display_name: '', email: '', app_password: '', smtp_host: 'smtp.gmail.com', smtp_port: 465, is_active: true,
}

function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()
}

function MemberPicker({ team, selected, onChange, disabled }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const selectedSet = useMemo(() => new Set((selected || []).map(String)), [selected])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])

  const toggle = (id) => {
    const next = new Set(selectedSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange([...next])
  }
  if (!team.length) {
    return <div className="sacc-muted">No Social/Digital team members found. Add members under Super Admin &gt; Volunteers with a Social/Digital department.</div>
  }
  const selectedMembers = team.filter((m) => selectedSet.has(String(m.id)))
  return (
    <div className={`sacc-mselect${open ? ' is-open' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="sacc-mselect-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`sacc-mselect-value${selectedMembers.length ? '' : ' is-placeholder'}`}>
          {selectedMembers.length ? selectedMembers.map((m) => m.name).join(', ') : 'Select team members'}
        </span>
        <span className="sacc-mselect-count">{selectedMembers.length}</span>
        <ChevronDown size={15} className="sacc-mselect-arrow" aria-hidden="true" />
      </button>
      {open && (
        <div className="sacc-mselect-menu" role="listbox" aria-multiselectable="true">
          {team.map((m) => {
            const id = String(m.id)
            const checked = selectedSet.has(id)
            return (
              <button
                type="button"
                key={m.id}
                role="option"
                aria-selected={checked}
                className={`sacc-mselect-option${checked ? ' is-selected' : ''}`}
                onClick={() => toggle(id)}
              >
                <span className="sacc-mselect-check">{checked && <Check size={12} strokeWidth={3} />}</span>
                <span className="sacc-member-avatar">{initials(m.name)}</span>
                <span className="sacc-member-text">
                  <span className="sacc-member-name">{m.name}</span>
                  <span className="sacc-member-dept">{m.department || 'Team'}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function SocialAccess() {
  const navigate = useNavigate()
  const [access, setAccess] = useState(null)
  const [team, setTeam] = useState([])
  const [accounts, setAccounts] = useState({ whatsapp: [], emails: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('whatsapp')
  const [drafts, setDrafts] = useState({})
  const [savingId, setSavingId] = useState('')
  const saveChainRef = useRef({})

  const [waFormOpen, setWaFormOpen] = useState(false)
  const [waEditing, setWaEditing] = useState(null)
  const [waForm, setWaForm] = useState(EMPTY_WA)
  const [waSaving, setWaSaving] = useState(false)
  const [customProjects, setCustomProjects] = useState(loadCustomProjects)
  const [addingProject, setAddingProject] = useState(false)
  const [newProjectLabel, setNewProjectLabel] = useState('')
  const [newProjectCode, setNewProjectCode] = useState('')

  const [senderFormOpen, setSenderFormOpen] = useState(false)
  const [senderEditing, setSenderEditing] = useState(null)
  const [senderForm, setSenderForm] = useState(EMPTY_SENDER)
  const [senderSaving, setSenderSaving] = useState(false)
  const [senderTogglingId, setSenderTogglingId] = useState('')

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [teamRes, accountRes] = await Promise.all([
        fetchSocialTeam(),
        fetchSocialAccounts(),
      ])
      setTeam(Array.isArray(teamRes?.members) ? teamRes.members : [])
      const wa = Array.isArray(accountRes?.whatsapp) ? accountRes.whatsapp : []
      const emails = Array.isArray(accountRes?.emails) ? accountRes.emails : []
      setAccounts({ whatsapp: wa, emails })
      const nextDrafts = {}
      for (const acc of wa) nextDrafts[`whatsapp:${acc.id}`] = (acc.assigned_user_ids || []).map(String)
      for (const s of emails) nextDrafts[`email:${s.id}`] = (s.assigned_user_ids || []).map(String)
      setDrafts(nextDrafts)
    } catch (e) {
      setError(e?.message || 'Could not load account access.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let alive = true
    fetchSocialAccess()
      .then((res) => { if (alive) setAccess(res) })
      .catch(() => { if (alive) setAccess({ can_manage: false }) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (access?.can_manage) loadAll()
    else if (access && !access.can_manage) setLoading(false)
  }, [access, loadAll])

  const draftFor = (type, id) => drafts[`${type}:${id}`] || []

  const setDraft = (type, id, userIds) => {
    setDrafts((prev) => ({ ...prev, [`${type}:${id}`]: userIds }))
  }

  const saveMembers = (type, id, userIds) => {
    setDraft(type, id, userIds)
    const key = `${type}:${id}`
    const chain = saveChainRef.current
    const previous = chain[key] || Promise.resolve()
    chain[key] = previous.catch(() => {}).then(async () => {
      setSavingId(key)
      try {
        await setSocialAccountMembers(type, id, userIds)
      } catch (e) {
        toast('error', e?.message || 'Could not save assignments.')
      } finally {
        setSavingId((prev) => (prev === key ? '' : prev))
      }
    })
  }

  /* ---------------- WhatsApp account form ---------------- */
  const waProjectOptions = useMemo(() => {
    const options = [...WA_PROJECT_OPTIONS, ...customProjects]
    const current = String(waForm.project || '').trim()
    if (current && !options.some((o) => String(o.value).toLowerCase() === current.toLowerCase())) {
      options.push({ value: current, label: current })
    }
    return options
  }, [customProjects, waForm.project])
  const occupiedWaProjects = useMemo(() => new Set(
    (accounts.whatsapp || []).map((a) => String(a.project || '').trim().toLowerCase()).filter(Boolean),
  ), [accounts.whatsapp])
  const isProjectTaken = (code) => {
    const key = String(code || '').trim().toLowerCase()
    if (!occupiedWaProjects.has(key)) return false
    return !waEditing || String(waEditing.project || '').trim().toLowerCase() !== key
  }

  const openNewWa = () => {
    const free = [...WA_PROJECT_OPTIONS, ...customProjects]
      .find((o) => !occupiedWaProjects.has(String(o.value).trim().toLowerCase()))
    setWaForm({ ...EMPTY_WA, project: free ? free.value : '' })
    setWaEditing(null)
    setAddingProject(!free)
    setNewProjectLabel('')
    setNewProjectCode('')
    setWaFormOpen(true)
  }
  const openEditWa = (acc) => {
    setWaForm({
      name: acc.name || '',
      project: acc.project || 'bsct',
      phone_number_id: acc.phone_number_id || '',
      access_token: '',
      waba_id: acc.waba_id || '',
      template_name: acc.template_name || '',
      template_language: acc.template_language || 'en',
      is_active: acc.is_active !== false,
      is_default: acc.is_default === true,
    })
    setWaEditing(acc)
    setAddingProject(false)
    setNewProjectLabel('')
    setNewProjectCode('')
    setWaFormOpen(true)
  }
  const handleAddProject = () => {
    const code = newProjectCode.trim().toLowerCase().replace(/\s+/g, '-')
    const label = newProjectLabel.trim() || code
    if (!code) return toast('error', 'Project code is required.')
    if (waProjectOptions.some((o) => String(o.value).toLowerCase() === code)) {
      return toast('error', `Project "${code}" already exists in the list.`)
    }
    if (occupiedWaProjects.has(code)) {
      return toast('error', `Project "${code}" already has a WhatsApp account. Use a different code.`)
    }
    const next = [...customProjects, { value: code, label }]
    setCustomProjects(next)
    try { localStorage.setItem(CUSTOM_PROJECTS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
    setWaForm((f) => ({ ...f, project: code }))
    setAddingProject(false)
    setNewProjectLabel('')
    setNewProjectCode('')
  }
  const saveWa = async () => {
    const project = String(waForm.project || '').trim().toLowerCase()
    if (!waForm.name.trim()) return toast('error', 'Account name is required.')
    if (!project) return toast('error', 'Project code is required.')
    if (!waForm.phone_number_id.trim()) return toast('error', 'Phone Number ID is required.')
    if (!waForm.waba_id.trim()) return toast('error', 'WABA ID is required.')
    if (!waEditing && !waForm.access_token.trim()) return toast('error', 'Access Token is required.')

    const duplicateProject = (accounts.whatsapp || []).find((acc) => (
      String(acc.project || '').trim().toLowerCase() === project
      && (!waEditing || String(acc.id) !== String(waEditing.id))
    ))
    if (duplicateProject) {
      return toast('error', `Project "${project}" already has an account ("${duplicateProject.name || 'unnamed'}"). Use a new project code or edit that account instead.`)
    }
    const duplicatePhone = (accounts.whatsapp || []).find((acc) => (
      String(acc.phone_number_id || '').trim() === waForm.phone_number_id.trim()
      && (!waEditing || String(acc.id) !== String(waEditing.id))
    ))
    if (duplicatePhone) {
      return toast('error', `This Phone Number ID is already added in "${duplicatePhone.name || 'another account'}" (project ${duplicatePhone.project}). Edit that account to change its token instead of adding it again.`)
    }

    const payload = {
      name: waForm.name.trim(),
      project,
      phone_number_id: waForm.phone_number_id.trim(),
      waba_id: waForm.waba_id.trim(),
      template_name: waForm.template_name || null,
      template_language: waForm.template_language || 'en',
      is_active: waForm.is_active,
      is_default: waForm.is_default,
    }
    if (waForm.access_token.trim()) payload.access_token = waForm.access_token.trim()
    setWaSaving(true)
    try {
      if (waEditing) await updateWhatsAppAccount(waEditing.id, payload)
      else await createWhatsAppAccount(payload)
      toast('success', waEditing ? 'WhatsApp account updated.' : 'WhatsApp account added.')
      setWaFormOpen(false)
      setWaEditing(null)
      setAddingProject(false)
      await loadAll()
    } catch (e) {
      toast('error', e?.message || 'Could not save the WhatsApp account.')
    } finally { setWaSaving(false) }
  }
  const removeWa = async (acc) => {
    if (!window.confirm(`Delete WhatsApp account "${acc.name}"? This cannot be undone.`)) return
    try {
      await deleteWhatsAppAccount(acc.id)
      toast('success', 'WhatsApp account deleted.')
      await loadAll()
    } catch (e) { toast('error', e?.message || 'Could not delete the account.') }
  }

  /* ---------------- Email sender form ---------------- */
  const openNewSender = () => {
    setSenderForm(EMPTY_SENDER)
    setSenderEditing(null)
    setSenderFormOpen(true)
  }
  const openEditSender = (sender) => {
    setSenderForm({
      display_name: sender.display_name || '',
      email: sender.email || '',
      app_password: sender.app_password || '',
      smtp_host: sender.smtp_host || 'smtp.gmail.com',
      smtp_port: sender.smtp_port || 465,
      is_active: sender.is_active !== false,
    })
    setSenderEditing(sender)
    setSenderFormOpen(true)
  }
  const saveSender = async () => {
    if (!senderForm.email.trim()) return toast('error', 'Email address is required.')
    if (!senderEditing && !senderForm.app_password.trim()) return toast('error', 'App password is required.')
    const payload = {
      display_name: senderForm.display_name.trim(),
      email: senderForm.email.trim(),
      smtp_host: senderForm.smtp_host.trim() || 'smtp.gmail.com',
      smtp_port: Number(senderForm.smtp_port) || 465,
      is_active: senderForm.is_active,
    }
    if (senderEditing && senderForm.app_password.trim() === String(senderEditing.app_password || '').trim()) { /* unchanged */ } else if (senderForm.app_password.trim()) payload.app_password = senderForm.app_password.trim()
    setSenderSaving(true)
    try {
      if (senderEditing) await updateEmailSender(senderEditing.id, payload)
      else await createEmailSender(payload)
      toast('success', senderEditing ? 'Email sender updated.' : 'Email sender added.')
      setSenderFormOpen(false)
      setSenderEditing(null)
      await loadAll()
    } catch (e) {
      toast('error', e?.message || 'Could not save the email sender.')
    } finally { setSenderSaving(false) }
  }
  const removeSender = async (sender) => {
    if (!window.confirm(`Delete email sender "${sender.email}"? This cannot be undone.`)) return
    try {
      await deleteEmailSender(sender.id)
      toast('success', 'Email sender deleted.')
      await loadAll()
    } catch (e) { toast('error', e?.message || 'Could not delete the sender.') }
  }
  const toggleSenderActive = async (sender) => {
    const next = sender.is_active === false
    setSenderTogglingId(String(sender.id))
    try {
      await updateEmailSender(sender.id, { is_active: next })
      setAccounts((prev) => ({
        ...prev,
        emails: (prev.emails || []).map((item) => (
          String(item.id) === String(sender.id) ? { ...item, is_active: next } : item
        )),
      }))
      toast('success', next
        ? `${sender.email} enabled — now available in Bulk Email.`
        : `${sender.email} disabled — hidden from Bulk Email.`)
    } catch (e) {
      toast('error', e?.message || 'Could not update sender status.')
    } finally {
      setSenderTogglingId('')
    }
  }
  const testSender = async (sender) => {
    try {
      const res = await testEmailSender(sender.id)
      if (res?.ok) toast('success', res.message || 'Login verified.')
      else toast('error', res?.message || 'Login failed.')
    } catch (e) { toast('error', e?.message || 'Could not test the sender.') }
  }

  if (access && !access.can_manage) {
    return (
      <div className="sacc-page">
        <div className="sacc-locked">
          <Lock size={28} />
          <h2>Digital Head only</h2>
          <p>This screen assigns WhatsApp accounts and email senders to the Social/Digital team. Ask the Digital Head or Super Admin for access.</p>
          <button type="button" className="sacc-btn is-soft" onClick={() => navigate('/social/calendar')}>Back to Social panel</button>
        </div>
      </div>
    )
  }

  const waCount = accounts.whatsapp.length
  const emailCount = accounts.emails.length

  return (
    <div className="sacc-page">
      <header className="sacc-head">
        <div>
          <h1>Account Access</h1>
          <p>Assign WhatsApp Business accounts and email senders to the Social/Digital team. Unassigned accounts are visible to the Digital Head only.</p>
        </div>
        <button type="button" className="sacc-btn is-soft" onClick={loadAll} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'sacc-spin' : ''} /> Refresh
        </button>
      </header>

      {error && <div className="sacc-alert" role="alert">{error}</div>}

      <div className="sacc-tabs" role="tablist" aria-label="Account access sections">
        <button type="button" role="tab" aria-selected={tab === 'whatsapp'} className={`sacc-tab${tab === 'whatsapp' ? ' is-active' : ''}`} onClick={() => setTab('whatsapp')}>
          <MessageCircle size={15} /> WhatsApp Accounts <span className="sacc-count">{waCount}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'email'} className={`sacc-tab${tab === 'email' ? ' is-active' : ''}`} onClick={() => setTab('email')}>
          <Mail size={15} /> Email Senders <span className="sacc-count">{emailCount}</span>
        </button>
      </div>

      {loading && !waCount && !emailCount ? (
        <div className="sacc-loading">Loading accounts…</div>
      ) : null}

      {/* ---------------- WhatsApp ---------------- */}
      {tab === 'whatsapp' && (
        <section className="sacc-section">
          <div className="sacc-section-bar">
            <div className="sacc-section-title"><Users size={16} /> Team members see only the accounts ticked for them.</div>
            <button type="button" className="sacc-btn is-primary" onClick={openNewWa}><Plus size={15} /> Add WhatsApp Account</button>
          </div>

          {waFormOpen && (
            <div className="sacc-form-card" role="dialog" aria-label={waEditing ? 'Edit WhatsApp account' : 'Add WhatsApp account'}>
              <div className="sacc-form-head">
                <strong>{waEditing ? 'Edit WhatsApp Account' : 'Add WhatsApp Account'}</strong>
                <button type="button" className="sacc-icon-btn" aria-label="Close form" onClick={() => { setWaFormOpen(false); setWaEditing(null) }}><X size={16} /></button>
              </div>
              <div className="sacc-grid">
                <label className="sacc-field"><span>Account name *</span>
                  <input value={waForm.name} onChange={(e) => setWaForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Being Sevak" />
                </label>
                <label className="sacc-field"><span>Project code *</span>
                  <select
                    value={addingProject ? '__add__' : waForm.project}
                    onChange={(e) => {
                      if (e.target.value === '__add__') {
                        setAddingProject(true)
                        setNewProjectLabel('')
                        setNewProjectCode('')
                        setWaForm((f) => ({ ...f, project: '' }))
                        return
                      }
                      setWaForm((f) => ({ ...f, project: e.target.value }))
                    }}
                  >
                    {!waForm.project && !addingProject && <option value="" disabled>Select project code</option>}
                    {waProjectOptions.map((o) => {
                      const taken = isProjectTaken(o.value)
                      return (
                        <option key={o.value} value={o.value} disabled={taken}>
                          {o.label} ({o.value}){taken ? ' · already added' : ''}
                        </option>
                      )
                    })}
                    <option value="__add__">+ Add new project…</option>
                  </select>
                  {addingProject && (
                    <span className="sacc-project-add">
                      <input value={newProjectLabel} onChange={(e) => setNewProjectLabel(e.target.value)} placeholder="Project name (e.g. Acticos Infotech)" />
                      <input value={newProjectCode} onChange={(e) => setNewProjectCode(e.target.value)} placeholder="Project code (e.g. acticos)" />
                      <button type="button" className="sacc-btn is-tiny is-soft" onClick={handleAddProject}>Add</button>
                      <button type="button" className="sacc-btn is-tiny is-soft" onClick={() => { setAddingProject(false); setNewProjectLabel(''); setNewProjectCode('') }}>Cancel</button>
                    </span>
                  )}
                </label>
                <label className="sacc-field"><span>Phone Number ID *</span>
                  <input value={waForm.phone_number_id} onChange={(e) => setWaForm((f) => ({ ...f, phone_number_id: e.target.value }))} />
                </label>
                <label className="sacc-field"><span>WABA ID *</span>
                  <input value={waForm.waba_id} onChange={(e) => setWaForm((f) => ({ ...f, waba_id: e.target.value }))} />
                </label>
                <label className="sacc-field"><span>Access Token {waEditing ? '(leave blank to keep)' : '*'}</span>
                  <input type="password" value={waForm.access_token} onChange={(e) => setWaForm((f) => ({ ...f, access_token: e.target.value }))} autoComplete="off" />
                </label>
                <label className="sacc-field"><span>Default template</span>
                  <input value={waForm.template_name} onChange={(e) => setWaForm((f) => ({ ...f, template_name: e.target.value }))} placeholder="Optional" />
                </label>
                <label className="sacc-check"><input type="checkbox" checked={waForm.is_active} onChange={(e) => setWaForm((f) => ({ ...f, is_active: e.target.checked }))} /> Active</label>
                <label className="sacc-check"><input type="checkbox" checked={waForm.is_default} onChange={(e) => setWaForm((f) => ({ ...f, is_default: e.target.checked }))} /> Default account</label>
              </div>
              <div className="sacc-form-actions">
                <button type="button" className="sacc-btn is-soft" onClick={() => { setWaFormOpen(false); setWaEditing(null) }}>Cancel</button>
                <button type="button" className="sacc-btn is-primary" onClick={saveWa} disabled={waSaving}>
                  <Save size={14} /> {waSaving ? 'Saving…' : 'Save account'}
                </button>
              </div>
            </div>
          )}

          {!accounts.whatsapp.length && !loading && (
            <div className="sacc-empty">No WhatsApp accounts yet. Add the first one above, then assign it to team members.</div>
          )}

          <div className="sacc-list">
            {accounts.whatsapp.map((acc) => {
              const key = `whatsapp:${acc.id}`
              const busy = savingId === key
              return (
                <article key={acc.id} className="sacc-row">
                  <div className="sacc-row-main">
                    <div className="sacc-row-title">
                      <h3>{acc.name || 'WhatsApp account'}</h3>
                      <span className={`sacc-pill${acc.is_active ? ' is-on' : ' is-off'}`}>{acc.is_active ? 'Active' : 'Inactive'}</span>
                      {acc.is_default && <span className="sacc-pill is-default">Default</span>}
                    </div>
                    <div className="sacc-meta">
                      <span>Project: {acc.project || '?'}</span>
                      <span>Phone ID: {acc.phone_number_id || '?'}</span>
                      <span>WABA: {acc.waba_id || '?'}</span>
                    </div>
                  </div>
                  <div className="sacc-row-assign">
                    <MemberPicker
                      team={team}
                      selected={draftFor('whatsapp', acc.id)}
                      onChange={(ids) => saveMembers('whatsapp', acc.id, ids)}
                    />
                    <div className="sacc-row-actions">
                      <button
                        type="button"
                        className="sacc-btn is-soft is-tiny"
                        onClick={() => openEditWa(acc)}
                        title="Edit WhatsApp account"
                        aria-label={`Edit ${acc.name || 'WhatsApp account'}`}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="sacc-icon-btn is-danger"
                        onClick={() => removeWa(acc)}
                        title="Delete WhatsApp account"
                        aria-label={`Delete ${acc.name || 'WhatsApp account'}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {/* ---------------- Email senders ---------------- */}
      {tab === 'email' && (
        <section className="sacc-section">
          <div className="sacc-section-bar">
            <div className="sacc-section-title"><Mail size={16} /> Bulk Email &amp; Mailbox send from these accounts.</div>
            <button type="button" className="sacc-btn is-primary" onClick={openNewSender}><Plus size={15} /> Add Email Sender</button>
          </div>

          {senderFormOpen && (
            <div className="sacc-form-card" role="dialog" aria-label={senderEditing ? 'Edit email sender' : 'Add email sender'}>
              <div className="sacc-form-head">
                <strong>{senderEditing ? 'Edit Email Sender' : 'Add Email Sender'}</strong>
                <button type="button" className="sacc-icon-btn" aria-label="Close form" onClick={() => { setSenderFormOpen(false); setSenderEditing(null) }}><X size={16} /></button>
              </div>
              <div className="sacc-grid">
                <label className="sacc-field"><span>Display name</span>
                  <input value={senderForm.display_name} onChange={(e) => setSenderForm((f) => ({ ...f, display_name: e.target.value }))} placeholder="e.g. Being Sevak Outreach" />
                </label>
                <label className="sacc-field"><span>Email address *</span>
                  <input type="email" value={senderForm.email} onChange={(e) => setSenderForm((f) => ({ ...f, email: e.target.value }))} placeholder="name@gmail.com" />
                </label>
                <label className="sacc-field"><span>App password {senderEditing ? '(current shown)' : '*'}</span>
                  <input type={senderEditing ? 'text' : 'password'} value={senderForm.app_password} onChange={(e) => setSenderForm((f) => ({ ...f, app_password: e.target.value }))} autoComplete="off" />
                </label>
                <label className="sacc-field"><span>SMTP host</span>
                  <input value={senderForm.smtp_host} onChange={(e) => setSenderForm((f) => ({ ...f, smtp_host: e.target.value }))} placeholder="smtp.gmail.com" />
                </label>
                <label className="sacc-field"><span>SMTP port</span>
                  <input type="number" value={senderForm.smtp_port} onChange={(e) => setSenderForm((f) => ({ ...f, smtp_port: e.target.value }))} />
                </label>
                <label className="sacc-check"><input type="checkbox" checked={senderForm.is_active} onChange={(e) => setSenderForm((f) => ({ ...f, is_active: e.target.checked }))} /> Active</label>
              </div>
              <div className="sacc-form-actions">
                <button type="button" className="sacc-btn is-soft" onClick={() => { setSenderFormOpen(false); setSenderEditing(null) }}>Cancel</button>
                <button type="button" className="sacc-btn is-primary" onClick={saveSender} disabled={senderSaving}>
                  <Save size={14} /> {senderSaving ? 'Saving…' : 'Save sender'}
                </button>
              </div>
            </div>
          )}

          {!accounts.emails.length && !loading && (
            <div className="sacc-empty">No email senders yet. Add one above, then assign it to team members.</div>
          )}

          <div className="sacc-list">
            {accounts.emails.map((sender) => {
              const key = `email:${sender.id}`
              const busy = savingId === key
              return (
                <article key={sender.id} className="sacc-row">
                  <div className="sacc-row-main">
                    <div className="sacc-row-title">
                      <h3>{sender.email}</h3>
                      <span className={`sacc-pill${sender.is_active ? ' is-on' : ' is-off'}`}>{sender.is_active ? 'Active' : 'Inactive'}</span>
                    </div>
                    <div className="sacc-meta">
                      {sender.display_name && <span>{sender.display_name}</span>}
                    </div>
                  </div>
                  <div className="sacc-row-assign">
                    <MemberPicker
                      team={team}
                      selected={draftFor('email', sender.id)}
                      onChange={(ids) => saveMembers('email', sender.id, ids)}
                    />
                    <div className="sacc-row-actions">
                      <button
                        type="button"
                        className={`sacc-btn is-soft is-tiny${sender.is_active === false ? ' is-enable' : ''}`}
                        onClick={() => toggleSenderActive(sender)}
                        disabled={senderTogglingId === String(sender.id)}
                        title={sender.is_active === false ? 'Enable email sender' : 'Disable email sender (hide from Bulk Email)'}
                        aria-label={`${sender.is_active === false ? 'Enable' : 'Disable'} ${sender.email || 'email sender'}`}
                      >
                        <Power size={13} /> {senderTogglingId === String(sender.id) ? '…' : (sender.is_active === false ? 'Enable' : 'Disable')}
                      </button>
                      <button
                        type="button"
                        className="sacc-btn is-soft is-tiny"
                        onClick={() => openEditSender(sender)}
                        title="Edit email sender"
                        aria-label={`Edit ${sender.email || 'email sender'}`}
                      >
                        <Pencil size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="sacc-icon-btn is-danger"
                        onClick={() => removeSender(sender)}
                        title="Delete email sender"
                        aria-label={`Delete ${sender.email || 'email sender'}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

    </div>
  )
}
