import './bulkModals.css'

export default function BulkProgressModal({ visible, status = 'processing', total, sent, failed, unknown = 0, currentBatch, totalBatches, results = [], previousBatches = [], onCancel, onHide, onResume }) {
  if (!visible) return null

  const paused = status === 'interrupted'
  const done = sent + failed + unknown
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  const title = paused ? 'Campaign paused' : status === 'cancelled' ? 'Campaign cancelled' : 'Sending WhatsApp Messages'

  return (
    <div className="bulk-modal-overlay" style={{ zIndex: 9999 }} onClick={() => {}}>
      <div
        className="bulk-modal is-progress"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bulk-modal-head">
          <h3>
            <span className={`bulk-modal-head-icon${paused ? ' is-warn' : ' is-success'}`} aria-hidden="true">
              {paused ? (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              ) : (
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 8l7.89 5.26a2 2 0 0 0 2.22 0L21 8" />
                  <path d="M5 19h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2z" />
                </svg>
              )}
            </span>
            {title}
          </h3>
          {total > 0 && <span className="bulk-modal-pct">{pct}%</span>}
        </div>
        <div className="bulk-modal-body">
          <div className="bulk-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="bulk-progress-fill" style={{ width: `${pct}%` }} />
          </div>

          <div className="bulk-progress-stats">
            <span className="bulk-progress-stat"><i className="is-sent" />{sent} Sent</span>
            <span className="bulk-progress-stat"><i className="is-failed" />{failed} Failed</span>
            {unknown > 0 && <span className="bulk-progress-stat"><i className="is-unknown" />{unknown} Needs review</span>}
            <span className="bulk-progress-stat"><i className="is-remaining" />{Math.max(0, total - done)} Remaining</span>
          </div>

          {paused && (
            <div className="bulk-modal-note">
              <span className="bulk-modal-note-dot" aria-hidden="true">!</span>
              <span>The server restarted while this campaign was sending. Resume will continue the remaining recipients; messages that were mid-send are left for review so they are not sent twice.</span>
            </div>
          )}

          {totalBatches > 1 && <p className="bulk-progress-batch">Batch {currentBatch} of {totalBatches}</p>}

          {results.length > 0 && (
            <div className="bulk-progress-section">
              <p className="bulk-progress-label">Current Batch</p>
              <div className="bulk-progress-list">
                {results.map((r, i) => (
                  <div key={i} className="bulk-progress-row">
                    {r.status === 'sending' ? (
                      <span className="bulk-progress-spinner" />
                    ) : r.status === 'pending' ? (
                      <span className="bulk-progress-dot" />
                    ) : r.status === 'sent' ? (
                      <svg className="bulk-progress-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
                    ) : (
                      <svg className="bulk-progress-fail" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M6 18L18 6M6 6l12 12" /></svg>
                    )}
                    <span className="bulk-progress-name">{r.name}</span>
                    {r.status === 'sent' && <span className="bulk-progress-state is-sent">Sent</span>}
                    {r.status === 'sending' && <span className="bulk-progress-state">Sending...</span>}
                    {r.status === 'pending' && <span className="bulk-progress-state">Pending</span>}
                    {r.status === 'failed' && <span className="bulk-progress-state is-failed" title={r.error}>{r.error || 'Failed'}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {previousBatches.length > 0 && (
            <div className="bulk-progress-section">
              <p className="bulk-progress-label">Previous Batches</p>
              {previousBatches.map((b, i) => (
                <div key={i} className="bulk-progress-prev">
                  <strong>Batch {b.batch}</strong>
                  <span className="is-ok">{b.sent}/{b.sent + b.failed}</span>
                  {b.failed > 0 && <span className="is-bad">({b.failed} failed)</span>}
                </div>
              ))}
            </div>
          )}

          <div className="bulk-modal-actions">
            {onHide && <button type="button" className="bulk-modal-btn" onClick={onHide}>Hide</button>}
            {onResume && <button type="button" className="bulk-modal-btn is-primary" onClick={onResume}>Resume campaign</button>}
            {onCancel && !paused && <button type="button" className="bulk-modal-btn is-danger" onClick={onCancel}>Cancel campaign</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
