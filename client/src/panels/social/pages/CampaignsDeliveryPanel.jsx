import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api/auth'
import './campaignsDelivery.css'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const fmtHistoryDate = (d) => {
  if (!d) return '—'
  const date = new Date(d)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })
}

const SOURCE_LABEL = {
  donors: 'Donors',
  beneficiaries: 'Beneficiaries',
  all: 'Donors + Beneficiaries',
  extractor: 'Extractor Leads',
  manual: 'Manual emails',
}
const STATUS_LABEL = {
  queued: 'Queued',
  processing: 'Processing',
  completed: 'Completed',
  partial: 'Partial',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
}

function HistoryIcon({ name }) {
  const c = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  switch (name) {
    case 'history': return <svg {...c}><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/></svg>
    case 'check': return <svg {...c}><circle cx="12" cy="12" r="9"/><polyline points="8.5 12.5 11 15 15.5 9.5"/></svg>
    case 'alert': return <svg {...c}><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12.01" y2="16.5"/></svg>
    case 'refresh': return <svg {...c}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10"/><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14"/></svg>
    default: return null
  }
}

export default function CampaignsDeliveryPanel() {
  const [accounts, setAccounts] = useState([])
  const [campaigns, setCampaigns] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [recipients, setRecipients] = useState([])
  const [recLoading, setRecLoading] = useState(false)
  const [recError, setRecError] = useState('')
  const [emailLogs, setEmailLogs] = useState([])
  const [emailLoading, setEmailLoading] = useState(true)
  const [emailError, setEmailError] = useState('')
  const [emailDetail, setEmailDetail] = useState(null)
  const [emailDetailLoading, setEmailDetailLoading] = useState(false)

  const loadEmailLogs = useCallback(async () => {
    setEmailLoading(true)
    setEmailError('')
    try {
      const data = await apiGet('/accounts/bulk-email/logs?limit=25')
      setEmailLogs(Array.isArray(data?.logs) ? data.logs : [])
    } catch (e) {
      setEmailError(e?.message || 'Could not load send history.')
    } finally {
      setEmailLoading(false)
    }
  }, [])

  useEffect(() => {
    Promise.all([
      apiGet('/whatsapp/accounts').catch(() => []),
      apiGet('/whatsapp/campaigns').catch(() => []),
    ]).then(([a, c]) => {
      setAccounts(Array.isArray(a) ? a : [])
      setCampaigns(Array.isArray(c) ? c : [])
    }).finally(() => setLoading(false))
    loadEmailLogs()
  }, [loadEmailLogs])

  const openEmailLog = async (log) => {
    setEmailDetail({ ...log, recipients: [], loading: true })
    setEmailDetailLoading(true)
    try {
      const data = await apiGet(`/accounts/bulk-email/logs/${log.id}`)
      setEmailDetail(data || { ...log, recipients: [] })
    } catch (e) {
      setEmailDetail({ ...log, recipients: [], error: e?.message || 'Could not load this campaign log.' })
    } finally {
      setEmailDetailLoading(false)
    }
  }

  const emailHistoryStats = emailLogs.reduce((acc, log) => {
    acc.campaigns += 1
    acc.sent += Number(log.sent_count || 0)
    acc.failed += Number(log.failed_count || 0)
    return acc
  }, { campaigns: 0, sent: 0, failed: 0 })

  const accountName = (id) => accounts.find((a) => String(a.id) === String(id))?.name || id || '—'

  const openCampaign = async (c) => {
    setSelected(c)
    setRecipients([])
    setRecError('')
    setRecLoading(true)
    try {
      const data = await apiGet(`/whatsapp/campaigns/${c.id}`)
      setRecipients(Array.isArray(data?.recipients) ? data.recipients : [])
    } catch (e) {
      setRecError(e?.message || 'Could not load the delivery log for this campaign.')
    } finally {
      setRecLoading(false)
    }
  }

  const closeDetail = () => {
    setSelected(null)
    setRecipients([])
    setRecError('')
  }

  const statusCounts = recipients.reduce((acc, r) => {
    const k = String(r.status || 'unknown').toLowerCase()
    acc[k] = (acc[k] || 0) + 1
    return acc
  }, {})

  if (selected) {
    return (
      <div className="cd-panel">
        <div className="cd-card cd-detail">
          <div className="cd-detail-top">
            <button type="button" className="cd-back-btn" onClick={closeDetail}>
              ← Back to Campaigns
            </button>
          </div>
          <div className="cd-head">
            <div>
              <h2>Delivery log · {selected.name || 'Campaign'}</h2>
              <p className="cd-detail-meta">
                Account: {accountName(selected.account_id)} · Template: {selected.template_name || '—'} · Status: {selected.status || '—'}
              </p>
            </div>
            <div className="cd-detail-right">
              {Object.entries(statusCounts).map(([k, v]) => (
                <span key={k} className={`cd-state cd-state-${k}`}>{v} {k}</span>
              ))}
            </div>
          </div>
          {recLoading ? (
            <div className="cd-empty">Loading delivery log…</div>
          ) : recError ? (
            <div className="cd-error">{recError}</div>
          ) : (
            <div className="cd-table-wrap">
              <table className="cd-table">
                <thead>
                  <tr><th>Phone</th><th>Recipient</th><th>Template</th><th>Status</th><th>Sent at</th><th>Updated</th><th>Error</th></tr>
                </thead>
                <tbody>
                  {recipients.length === 0 && <tr><td colSpan={7} className="cd-empty">No delivery records found for this campaign.</td></tr>}
                  {recipients.map((r, idx) => (
                    <tr key={r.id || idx}>
                      <td className="cd-mono">{r.phone || '—'}</td>
                      <td>{r.recipient_name || '—'}</td>
                      <td>{r.template_name || '—'}</td>
                      <td>
                        <span className={`cd-status cd-status-${String(r.status || '').toLowerCase()}`}>
                          {r.status || '—'}
                        </span>
                      </td>
                      <td className="cd-date">{fmt(r.created_at)}</td>
                      <td className="cd-date">{fmt(r.status_updated_at)}</td>
                      <td className="cd-err">{r.failure_reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="cd-panel">
      <div className="cd-card">
        <div className="cd-head">
          <h2>Campaigns</h2>
          <span className="cd-pill">{campaigns.length} total</span>
        </div>
        <div className="cd-table-wrap">
          <table className="cd-table">
            <thead>
              <tr><th>Name</th><th>Account</th><th>Template</th><th>Status</th><th>Recipients</th><th>Created</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="cd-empty">Loading campaigns…</td></tr>
              ) : campaigns.length === 0 ? (
                <tr><td colSpan={6} className="cd-empty">No campaigns yet</td></tr>
              ) : campaigns.map((c) => (
                <tr
                  key={c.id}
                  className={`cd-row${selected?.id === c.id ? ' is-selected' : ''}`}
                  onClick={() => openCampaign(c)}
                >
                  <td>
                    <button
                      type="button"
                      className="cd-name-btn"
                      onClick={(e) => { e.stopPropagation(); openCampaign(c) }}
                    >
                      {c.name || '—'}
                    </button>
                  </td>
                  <td>{accountName(c.account_id)}</td>
                  <td>{c.template_name || '—'}</td>
                  <td><span className="cd-status">{c.status || '—'}</span></td>
                  <td>{c.recipient_count ?? '—'}</td>
                  <td className="cd-date">{fmt(c.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Email send history */}
      <div className="cd-card cd-email-history">
        <div className="cd-eh-head">
          <div>
            <h2>Email Send History</h2>
            <p className="cd-detail-meta">Recent bulk email dispatches, sender accounts, and delivery counts.</p>
          </div>
          <div className="cd-eh-head-actions">
            <span className="cd-pill">{emailLogs.length} batches</span>
            <button type="button" className="cd-refresh-btn" onClick={loadEmailLogs} disabled={emailLoading}>
              <HistoryIcon name="refresh" /> Refresh
            </button>
          </div>
        </div>

        {emailError && <div className="cd-error">{emailError}</div>}

        <div className="cd-table-wrap">
          <table className="cd-table cd-eh-table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Sender</th>
                <th>Template</th>
                <th className="cd-num">Delivered</th>
                <th className="cd-num">Bounced</th>
                <th className="cd-num">Sent At</th>
              </tr>
            </thead>
            <tbody>
              {emailLoading && (
                <tr><td colSpan={6} className="cd-empty">Loading email send history…</td></tr>
              )}
              {!emailLoading && emailLogs.length === 0 && (
                <tr><td colSpan={6} className="cd-empty">No email campaigns sent yet.</td></tr>
              )}
              {!emailLoading && emailLogs.map((log) => (
                <tr key={log.id}>
                  <td className="cd-eh-subject-simple">{log.subject || '—'}</td>
                  <td className="cd-eh-sender">{log.sender_email || '—'}</td>
                  <td><span className="cd-eh-template-pill">{SOURCE_LABEL[log.source] || log.source || '—'}</span></td>
                  <td className="cd-num cd-eh-delivered">{Number(log.sent_count || 0)} / {Number(log.total_recipients || 0)}</td>
                  <td className={`cd-num ${Number(log.failed_count || 0) > 0 ? 'cd-eh-failed' : 'cd-eh-zero'}`}>{Number(log.failed_count || 0)}</td>
                  <td className="cd-num cd-eh-date">{fmt(log.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
