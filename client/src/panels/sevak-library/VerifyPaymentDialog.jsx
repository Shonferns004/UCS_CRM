import { useState } from 'react'
import { X, ShieldCheck, Loader2 } from 'lucide-react'
import { verifyApplication } from './api.js'
import { formatINR, planDisplayName } from './formUtils.js'
import { useToast } from './toast.jsx'

// Verification dialog for a submitted payment. Staff enter the amount actually
// collected; the discount is derived from it (actual - collected) and that
// discounted amount becomes the membership fee, with discount_amount kept on
// the row for the "Rs X off" note.
export default function VerifyPaymentDialog({ row, onClose, onDone }) {
  const toast = useToast()
  const actual = Number(row?.membership_fee) || 0
  const [collect, setCollect] = useState(String(actual))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const typed = collect.trim() === '' ? actual : Number(collect)
  const valid = Number.isFinite(typed) && typed >= 0 && typed <= actual
  const finalFee = valid ? Math.round(typed) : actual
  const discount = Math.max(0, actual - finalFee)

  const submit = async () => {
    if (!valid) {
      setError('The amount collected cannot be more than the actual amount.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const data = await verifyApplication(row.id, discount)
      if (data?.alreadyApproved) {
        toast('This payment is already verified — membership is active.')
      } else {
        toast(discount > 0
          ? `Payment verified. ${formatINR(discount)} discount applied, membership approved. Email is being sent.`
          : 'Payment verified. Membership approved. Email is being sent.')
      }
      onDone()
    } catch (e) {
      const message = e?.message || 'Could not verify the payment.'
      setError(message)
      toast(message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="verify-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="verify-card" role="dialog" aria-modal="true" aria-label="Verify payment">
        <div className="verify-head">
          <div>
            <strong>Verify payment</strong>
            <small>{row.full_name || 'Applicant'} · {planDisplayName(row)}</small>
          </div>
          <button type="button" className="verify-close" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="verify-rows">
          <div className="verify-row">
            <span>Actual amount</span>
            <b>{formatINR(actual)}</b>
          </div>

          <label className="verify-field">
            <span>Amount to collect (₹)</span>
            <input
              type="number"
              min="0"
              max={actual}
              step="1"
              value={collect}
              onChange={(e) => setCollect(e.target.value)}
              placeholder={String(actual)}
              autoFocus
              disabled={busy}
            />
          </label>

          {discount > 0 && (
            <div className="verify-row verify-discount-row">
              <span>Discount</span>
              <b>{formatINR(discount)}</b>
            </div>
          )}

          {!valid && (
            <p className="verify-error">The amount collected cannot be more than the actual amount.</p>
          )}
          {error && <p className="verify-error">{error}</p>}
        </div>

        <div className="verify-actions">
          <button type="button" className="btn-mini" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn-mini approve" onClick={submit} disabled={busy || !valid}>
            {busy ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />}
            Verify {formatINR(finalFee)}
          </button>
        </div>
      </div>
    </div>
  )
}
