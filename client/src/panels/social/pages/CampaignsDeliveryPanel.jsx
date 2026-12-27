import { useEffect, useState } from 'react'
import { api } from '../../../api/auth'
import './campaignsDelivery.css'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const num = (v) => Number(v || 0).toLocaleString('en-IN')

const STATUS_LABEL = {
  queued: 'Queued',
  processing: 'Processing',
  completed: 'Completed',
  partial: 'Partial',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
}

export default function CampaignsDeliveryPanel() {
  const [accounts, setAccounts] = useState([])
  const [campaigns, setCampaigns] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [recipients, setRecipients] = useState([])
  const [recLoading, setRecLoading] = useState(false)
  const [recError, setRecError] = useState('')

  useEffect(() => {
    Promise.all([
      apiGet('/whatsapp/accounts').catch(() => []),
      apiGet('/whatsapp/campaigns').catch(() => []),
    ]).then(([a, c]) => {
      setAccounts(Array.isArray(a) ? a : [])
      setCampaigns(Array.isArray(c) ? c : [])
    }).finally(() => setLoading(false))
  }, [])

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

  const metrics = recipients.reduce((acc, recipient) => {
    const status = String(recipient.status || '').toLowerCase()
    if (status === 'failed') acc.failed += 1
    else if (status === 'read') { acc.read += 1; acc.delivered += 1; acc.sent += 1 }
    else if (status === 'delivered') { acc.delivered += 1; acc.sent += 1 }
    else if (status === 'accepted' || status === 'sent') { acc.sent += 1; acc.pending += 1 }
    else acc.pending += 1
    return acc
  }, { sent: 0, delivered: 0, read: 0, failed: 0, pending: 0 })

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
                Account: {accountName(selected.account_id)} · Template: {selected.template_name || '—'} · Run by: {selected.created_by || '—'} · Status: {selected.status || '—'}
              </p>
            </div>
            <div className="cd-detail-right">
              <span className="cd-pill">{recLoading ? 'Loading…' : `${num(recipients.length)} recipients`}</span>
            </div>
          </div>
          <div className="cd-delivery-summary" aria-label="Delivery summary">
            <div className="cd-summary-card is-template">
              <span>Template</span>
              <strong title={selected.template_name || ''}>{selected.template_name || '—'}</strong>
            </div>
            <div className="cd-summary-card">
              <span>Sent</span>
              <strong>{recLoading ? '—' : num(metrics.sent)}</strong>
            </div>
            <div className="cd-summary-card is-ok">
              <span>Delivered (incl. Read)</span>
              <strong>{recLoading ? '—' : num(metrics.delivered)}</strong>
            </div>
            <div className="cd-summary-card">
              <span>Read</span>
              <strong>{recLoading ? '—' : num(metrics.read)}</strong>
            </div>
            <div className="cd-summary-card is-fail">
              <span>Failed</span>
              <strong>{recLoading ? '—' : num(metrics.failed)}</strong>
            </div>
            <div className="cd-summary-card">
              <span>Pending</span>
              <strong>{recLoading ? '—' : num(metrics.pending)}</strong>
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
              <tr><th>Name</th><th>Account</th><th>Template</th><th>Run by</th><th>Status</th><th>Recipients</th><th>Created</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="cd-empty">Loading campaigns…</td></tr>
              ) : campaigns.length === 0 ? (
                <tr><td colSpan={7} className="cd-empty">No campaigns yet</td></tr>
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
                  <td>{c.created_by || '—'}</td>
                  <td><span className="cd-status">{c.status || '—'}</span></td>
                  <td>{c.recipient_count ?? '—'}</td>
                  <td className="cd-date">{fmt(c.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  )
}
