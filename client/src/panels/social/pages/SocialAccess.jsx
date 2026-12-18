import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Check, FileText, Lock, Mail, MessageCircle, Pencil, Plus, RefreshCw, Save, Trash2, Users, X,
} from 'lucide-react'
import { toast } from '../../../components/Toast'
import {
  createEmailSender,
  createEmailTemplateForm,
  createWhatsAppAccount,
  deleteEmailSender,
  deleteEmailTemplate,
  deleteWhatsAppAccount,
  fetchSocialAccess,
  fetchSocialAccounts,
  fetchSocialTeam,
  listEmailTemplates,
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

const EMPTY_WA = {
  name: '', project: 'bsct', phone_number_id: '', access_token: '', waba_id: '',
  template_name: '', template_language: 'en', is_active: true, is_default: false,
}
const EMPTY_SENDER = {
  display_name: '', email: '', app_password: '', smtp_host: 'smtp.gmail.com', smtp_port: 465, is_active: true,
}
const EMPTY_TEMPLATE = { name: '', subject: '', body: '' }

function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()
}

function MemberPicker({ team, selected, onChange, disabled }) {
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const toggle = (id) => {
    const next = new Set(selectedSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange([...next])
  }
  if (!team.length) {
    return <div className="sacc-muted">No Social/Digital team members found. Add members under Super Admin &gt; Volunteers with a Social/Digital department.</div>
  }
  return (
    <div className="sacc-members" role="group" aria-label="Assign to team members">
      {team.map((m) => {
        const checked = selectedSet.has(m.id)
        return (
          <label key={m.id} className={`sacc-member${checked ? ' is-checked' : ''}`}>
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled}
              onChange={() => toggle(m.id)}
            />
            <span className="sacc-member-avatar">{initials(m.name)}</span>
            <span className="sacc-member-text">
              <span className="sacc-member-name">{m.name}</span>
              <span className="sacc-member-dept">{m.department || 'Team'}</span>
            </span>
            {checked && <Check size={14} className="sacc-member-tick" aria-hidden="true" />}
          </label>
        )
      })}
    </div>
  )
}

export default function SocialAccess() {
  const navigate = useNavigate()
  const [access, setAccess] = useState(null)
  const [team, setTeam] = useState([])
  const [accounts, setAccounts] = useState({ whatsapp: [], emails: [] })
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('whatsapp')
  const [drafts, setDrafts] = useState({})
  const [savingId, setSavingId] = useState('')

  const [waFormOpen, setWaFormOpen] = useState(false)
  const [waEditing, setWaEditing] = useState(null)
  const [waForm, setWaForm] = useState(EMPTY_WA)
  const [waSaving, setWaSaving] = useState(false)

  const [senderFormOpen, setSenderFormOpen] = useState(false)
  const [senderEditing, setSenderEditing] = useState(null)
  const [senderForm, setSenderForm] = useState(EMPTY_SENDER)
  const [senderSaving, setSenderSaving] = useState(false)

  const [tplForm, setTplForm] = useState(EMPTY_TEMPLATE)
  const [tplFiles, setTplFiles] = useState([])
  const [tplSaving, setTplSaving] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [teamRes, accountRes, templateRes] = await Promise.all([
        fetchSocialTeam(),
        fetchSocialAccounts(),
        listEmailTemplates().catch(() => ({ templates: [] })),
      ])
      setTeam(Array.isArray(teamRes?.members) ? teamRes.members : [])
      const wa = Array.isArray(accountRes?.whatsapp) ? accountRes.whatsapp : []
      const emails = Array.isArray(accountRes?.emails) ? accountRes.emails : []
      setAccounts({ whatsapp: wa, emails })
      setTemplates(Array.isArray(templateRes?.templates) ? templateRes.templates : Array.isArray(templateRes) ? templateRes : [])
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

  const saveMembers = async (type, id) => {
    const key = `${type}:${id}`
    setSavingId(key)
    try {
      await setSocialAccountMembers(type, id, draftFor(type, id))
      toast('success', 'Assignments saved.')
    } catch (e) {
      toast('error', e?.message || 'Could not save assignments.')
    } finally { setSavingId('') }
  }

  /* ---------------- WhatsApp account form ---------------- */
  const openNewWa = () => {
    setWaForm(EMPTY_WA)
    setWaEditing(null)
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
    setWaFormOpen(true)
  }
  const saveWa = async () => {
    const project = String(waForm.project || '').trim().toLowerCase()
    if (!waForm.name.trim()) return toast('error', 'Account name is required.')
    if (!project) return toast('error', 'Project code is required.')
    if (!waForm.phone_number_id.trim()) return toast('error', 'Phone Number ID is required.')
    if (!waForm.waba_id.trim()) return toast('error', 'WABA ID is required.')
    if (!waEditing && !waForm.access_token.trim()) return toast('error', 'Access Token is required.')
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
      app_password: '',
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
    if (senderForm.app_password.trim()) payload.app_password = senderForm.app_password.trim()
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
  const testSender = async (sender) => {
    try {
      const res = await testEmailSender(sender.id)
      if (res?.ok) toast('success', res.message || 'Login verified.')
      else toast('error', res?.message || 'Login failed.')
    } catch (e) { toast('error', e?.message || 'Could not test the sender.') }
  }

  /* ---------------- Templates ---------------- */
  const saveTemplate = async () => {
    if (!tplForm.name.trim()) return toast('error', 'Template name is required.')
    if (!tplForm.subject.trim()) return toast('error', 'Template subject is required.')
    if (!tplForm.body.trim()) return toast('error', 'Template body is required.')
    const fd = new FormData()
    fd.append('name', tplForm.name.trim())
    fd.append('subject', tplForm.subject.trim())
    fd.append('body', tplForm.body)
    for (const file of tplFiles) fd.append('attachments', file)
    setTplSaving(true)
    try {
      await createEmailTemplateForm(fd)
      toast('success', 'Email template created.')
      setTplForm(EMPTY_TEMPLATE)
      setTplFiles([])
      const res = await listEmailTemplates().catch(() => ({ templates: [] }))
      setTemplates(Array.isArray(res?.templates) ? res.templates : [])
    } catch (e) {
      toast('error', e?.message || 'Could not create the template.')
    } finally { setTplSaving(false) }
  }
  const removeTemplate = async (tpl) => {
    if (!window.confirm(`Delete template "${tpl.name}"?`)) return
    try {
      await deleteEmailTemplate(tpl.id)
      toast('success', 'Template deleted.')
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id))
    } catch (e) { toast('error', e?.message || 'Could not delete the template.') }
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
        <button type="button" role="tab" aria-selected={tab === 'templates'} className={`sacc-tab${tab === 'templates' ? ' is-active' : ''}`} onClick={() => setTab('templates')}>
          <FileText size={15} /> Email Templates <span className="sacc-count">{templates.length}</span>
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
                  <select value={waForm.project} onChange={(e) => setWaForm((f) => ({ ...f, project: e.target.value }))}>
                    {WA_PROJECT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.value})</option>)}
                  </select>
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

          <div className="sacc-cards">
            {accounts.whatsapp.map((acc) => {
              const key = `whatsapp:${acc.id}`
              const busy = savingId === key
              return (
                <article key={acc.id} className="sacc-card">
                  <div className="sacc-card-top">
                    <div>
                      <h3>{acc.name || 'WhatsApp account'}</h3>
                      <div className="sacc-meta">
                        <span className={`sacc-pill${acc.is_active ? ' is-on' : ' is-off'}`}>{acc.is_active ? 'Active' : 'Inactive'}</span>
                        {acc.is_default && <span className="sacc-pill is-default">Default</span>}
                        <span>Project: {acc.project || '—'}</span>
                        <span>Phone ID: {acc.phone_number_id || '—'}</span>
                      </div>
                    </div>
                    <div className="sacc-card-actions">
                      <button type="button" className="sacc-icon-btn" title="Edit" aria-label={`Edit ${acc.name}`} onClick={() => openEditWa(acc)}><Pencil size={15} /></button>
                      <button type="button" className="sacc-icon-btn is-danger" title="Delete" aria-label={`Delete ${acc.name}`} onClick={() => removeWa(acc)}><Trash2 size={15} /></button>
                    </div>
                  </div>
                  <MemberPicker
                    team={team}
                    selected={draftFor('whatsapp', acc.id)}
                    onChange={(ids) => setDraft('whatsapp', acc.id, ids)}
                    disabled={busy}
                  />
                  <div className="sacc-card-foot">
                    <span className="sacc-foot-note">
                      {draftFor('whatsapp', acc.id).length
                        ? `Visible to ${draftFor('whatsapp', acc.id).length} member${draftFor('whatsapp', acc.id).length > 1 ? 's' : ''} + head`
                        : 'Head only — not assigned to anyone yet'}
                    </span>
                    <button type="button" className="sacc-btn is-primary" onClick={() => saveMembers('whatsapp', acc.id)} disabled={busy}>
                      <Save size={14} /> {busy ? 'Saving…' : 'Save assignment'}
                    </button>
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
                <label className="sacc-field"><span>App password {senderEditing ? '(leave blank to keep)' : '*'}</span>
                  <input type="password" value={senderForm.app_password} onChange={(e) => setSenderForm((f) => ({ ...f, app_password: e.target.value }))} autoComplete="off" />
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

          <div className="sacc-cards">
            {accounts.emails.map((sender) => {
              const key = `email:${sender.id}`
              const busy = savingId === key
              return (
                <article key={sender.id} className="sacc-card">
                  <div className="sacc-card-top">
                    <div>
                      <h3>{sender.email}</h3>
                      <div className="sacc-meta">
                        <span className={`sacc-pill${sender.is_active ? ' is-on' : ' is-off'}`}>{sender.is_active ? 'Active' : 'Inactive'}</span>
                        {sender.display_name && <span>{sender.display_name}</span>}
                        <span>{sender.smtp_host}:{sender.smtp_port}</span>
                      </div>
                    </div>
                    <div className="sacc-card-actions">
                      <button type="button" className="sacc-btn is-soft is-tiny" onClick={() => testSender(sender)}>Test</button>
                      <button type="button" className="sacc-icon-btn" title="Edit" aria-label={`Edit ${sender.email}`} onClick={() => openEditSender(sender)}><Pencil size={15} /></button>
                      <button type="button" className="sacc-icon-btn is-danger" title="Delete" aria-label={`Delete ${sender.email}`} onClick={() => removeSender(sender)}><Trash2 size={15} /></button>
                    </div>
                  </div>
                  <MemberPicker
                    team={team}
                    selected={draftFor('email', sender.id)}
                    onChange={(ids) => setDraft('email', sender.id, ids)}
                    disabled={busy}
                  />
                  <div className="sacc-card-foot">
                    <span className="sacc-foot-note">
                      {draftFor('email', sender.id).length
                        ? `Visible to ${draftFor('email', sender.id).length} member${draftFor('email', sender.id).length > 1 ? 's' : ''} + head`
                        : 'Head only — not assigned to anyone yet'}
                    </span>
                    <button type="button" className="sacc-btn is-primary" onClick={() => saveMembers('email', sender.id)} disabled={busy}>
                      <Save size={14} /> {busy ? 'Saving…' : 'Save assignment'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {/* ---------------- Email templates ---------------- */}
      {tab === 'templates' && (
        <section className="sacc-section">
          <div className="sacc-section-bar">
            <div className="sacc-section-title"><FileText size={16} /> Shared templates the team can use when sending from their assigned email.</div>
          </div>

          <div className="sacc-form-card">
            <div className="sacc-form-head"><strong>Make an Email Template</strong></div>
            <div className="sacc-grid is-single">
              <label className="sacc-field"><span>Template name *</span>
                <input value={tplForm.name} onChange={(e) => setTplForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Diwali Donor Appeal" />
              </label>
              <label className="sacc-field"><span>Subject *</span>
                <input value={tplForm.subject} onChange={(e) => setTplForm((f) => ({ ...f, subject: e.target.value }))} placeholder="e.g. Celebrate Diwali with Being Sevak" />
              </label>
              <label className="sacc-field"><span>Body *</span>
                <textarea rows={6} value={tplForm.body} onChange={(e) => setTplForm((f) => ({ ...f, body: e.target.value }))} placeholder="Write the email body…" />
              </label>
              <label className="sacc-field"><span>Attachments (optional)</span>
                <input type="file" multiple onChange={(e) => setTplFiles(Array.from(e.target.files || []))} />
              </label>
            </div>
            <div className="sacc-form-actions">
              <button type="button" className="sacc-btn is-soft" onClick={() => { setTplForm(EMPTY_TEMPLATE); setTplFiles([]) }}>Clear</button>
              <button type="button" className="sacc-btn is-primary" onClick={saveTemplate} disabled={tplSaving}>
                <Save size={14} /> {tplSaving ? 'Saving…' : 'Create template'}
              </button>
            </div>
          </div>

          <div className="sacc-cards">
            {templates.map((tpl) => (
              <article key={tpl.id} className="sacc-card">
                <div className="sacc-card-top">
                  <div>
                    <h3>{tpl.name}</h3>
                    <div className="sacc-meta">
                      <span>{tpl.subject || 'No subject'}</span>
                      {tpl.created_by && <span>by {tpl.created_by}</span>}
                      {Number(tpl.attachment_count) > 0 && <span>{tpl.attachment_count} attachment(s)</span>}
                    </div>
                  </div>
                  <div className="sacc-card-actions">
                    <button type="button" className="sacc-icon-btn is-danger" title="Delete template" aria-label={`Delete ${tpl.name}`} onClick={() => removeTemplate(tpl)}><Trash2 size={15} /></button>
                  </div>
                </div>
              </article>
            ))}
            {!templates.length && <div className="sacc-empty">No email templates yet. Create one above.</div>}
          </div>
        </section>
      )}
    </div>
  )
}
