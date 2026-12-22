import './bulkModals.css'

export default function ConfirmBulkModal({ visible, donorCount, projectName, onConfirm, onCancel }) {
  if (!visible) return null

  const count = Number(donorCount) || 0
  const donorLabel = `${count} donor${count === 1 ? '' : 's'}`
  const project = String(projectName || '').trim()

  return (
    <div className="bulk-modal-overlay" style={{ zIndex: 1000 }} onClick={() => {}}>
      <div
        className="bulk-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Confirm bulk send"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bulk-modal-head">
          <h3>
            <span className="bulk-modal-head-icon is-warn" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
                <path d="M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
              </svg>
            </span>
            Confirm Bulk Send
          </h3>
        </div>
        <div className="bulk-modal-body">
          <p className="bulk-modal-lead">
            You are about to send donation receipts to <strong>{donorLabel}</strong> via WhatsApp
            {project ? <> using the <strong>{project}</strong> template.</> : ' using the selected template.'}
          </p>
          <div className="bulk-modal-note">
            <span className="bulk-modal-note-dot" aria-hidden="true">!</span>
            <span>This action cannot be undone once started. Sending will be done in batches of 5 at a time with a short delay to avoid rate limits.</span>
          </div>
          <div className="bulk-modal-summary">
            {project && (
              <div className="bulk-modal-summary-row">
                <span>Project</span>
                <strong>{project}</strong>
              </div>
            )}
            <div className="bulk-modal-summary-row">
              <span>Recipients</span>
              <strong>{donorLabel}</strong>
            </div>
            <div className="bulk-modal-summary-row">
              <span>Batch size</span>
              <strong>5 at a time</strong>
            </div>
          </div>
          <div className="bulk-modal-actions">
            <button type="button" className="bulk-modal-btn" onClick={onCancel}>Cancel</button>
            <button type="button" className="bulk-modal-btn is-primary" onClick={onConfirm}>Yes, Send</button>
          </div>
        </div>
      </div>
    </div>
  )
}
