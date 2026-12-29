export default function MailboxSubscriptionsModal({ open, data, loading = false, busy = '', onMute, onRefresh, onClose }) {
  if (!open) return null
  const senders = Array.isArray(data?.senders) ? data.senders : []
  const muted = Array.isArray(data?.muted) ? data.muted : []
  return (
    <div className="mail-labels-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="mail-labels-modal mail-subs-modal" role="dialog" aria-label="Manage subscriptions">
        <div className="mail-labels-head">
          <div>
            <h3>Manage subscriptions</h3>
            <p>Bulk senders from Promotions, Social, Updates, Forums and Purchases.</p>
          </div>
          <div className="mail-subs-head-actions">
            <button type="button" onClick={onRefresh} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
            <button type="button" className="mail-labels-close" onClick={onClose} aria-label="Close">×</button>
          </div>
        </div>
        <div className="mail-labels-list">
          {loading && <div className="mail-labels-empty">Loading subscriptions…</div>}
          {!loading && senders.length === 0 && <div className="mail-labels-empty">No bulk subscriptions found for this mailbox.</div>}
          {!loading && senders.map((sender) => (
            <div className="mail-labels-row mail-subs-row" key={sender.sender_email}>
              <div className="mail-subs-main">
                <strong>{sender.sender_name || sender.sender_email}</strong>
                <span>{sender.sender_email} · {Number(sender.total || 0).toLocaleString('en-IN')} mail{sender.total === 1 ? '' : 's'} · {sender.category || 'bulk'}</span>
              </div>
              <button type="button" onClick={() => onMute?.(sender.sender_email)} disabled={busy === sender.sender_email}>
                {busy === sender.sender_email ? 'Moving…' : 'Unsubscribe'}
              </button>
            </div>
          ))}
        </div>
        {muted.length > 0 && (
          <div className="mail-subs-muted">
            <strong>Muted senders ({muted.length})</strong>
            <span>{muted.slice(0, 12).map((m) => m.sender_email).join(', ')}{muted.length > 12 ? ' …' : ''}</span>
          </div>
        )}
      </div>
    </div>
  )
}
