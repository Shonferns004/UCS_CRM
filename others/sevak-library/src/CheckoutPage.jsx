import { useMemo, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Copy, Check, ShieldCheck } from 'lucide-react'
import { FORM_META } from './formConfig.js'
import { UPI_APPS, buildUpiUrl } from './upi.js'
import { recordPayment } from './api.js'
import { formatINR, formatDate, planDisplayName } from './formUtils.js'

const QUICK_APP_IDS = ['gpay', 'phonepe', 'paytm', 'generic']

export default function CheckoutPage({ application, onDone }) {
  const [selectedApp, setSelectedApp] = useState(null)
  const [txnId, setTxnId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const fee = application.membership_fee
  const amountLabel = `₹${Number(fee || 0).toLocaleString('en-IN')}`

  const upiUri = useMemo(() => {
    const params = new URLSearchParams({
      pa: FORM_META.upiId,
      pn: FORM_META.payeeName,
      am: String(fee || ''),
      tn: application.payment_ref || application.ref || 'Sevak Library',
      cu: 'INR',
    })
    return `upi://pay?${params.toString()}`
  }, [fee, application])

  const quickApps = UPI_APPS.filter((app) => QUICK_APP_IDS.includes(app.id))

  const copyUpi = async () => {
    try {
      await navigator.clipboard.writeText(FORM_META.upiId)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Could not copy the UPI ID. Please type it manually.')
    }
  }

  const pay = (app) => {
    setSelectedApp(app)
    setError('')
    const url = buildUpiUrl(app, {
      vpa: FORM_META.upiId,
      payee: FORM_META.payeeName,
      amount: fee,
      note: application.payment_ref,
    })
    window.open(url, '_blank')
  }

  const submitTxn = async (event) => {
    event.preventDefault()
    const id = txnId.trim()
    if (!id) {
      setError('Please enter the transaction / UTR ID you received after payment.')
      return
    }
    setError('')
    setSubmitting(true)
    try {
      const updated = await recordPayment(application.ref, id)
      onDone(updated)
    } catch (e) {
      setError(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="page page-checkout">
      <header className="form-header">
        <div className="form-header-logo">
          <img src={`${import.meta.env.BASE_URL}sevak-logo.png`} alt="Sevak Library logo" />
        </div>
        <h1>Complete your payment</h1>
        <h2>Your application is saved — pay the fee to finish.</h2>
      </header>

      <div className="pay-layout">
        <section className="card checkout-card">
          <div className="checkout-hero">
            <span className="eyebrow">Amount to pay</span>
            <strong className="amount">{amountLabel}</strong>
            <span className="ref">Ref {application.ref}</span>
          </div>

          <div className="checkout-summary">
            <div className="summary-row">
              <span>Membership plan</span>
              <strong>{planDisplayName(application)}</strong>
            </div>
            <div className="summary-row">
              <span>Period</span>
              <strong>
                {formatDate(application.start_date)} → {formatDate(application.end_date)}
              </strong>
            </div>
          </div>

          <p className="pay-trust">
            <ShieldCheck size={16} />
            The library verifies every payment from its bank account before approving membership.
          </p>

          <h3 className="checkout-subtitle">How to pay</h3>
          <ol className="pay-steps">
            <li>Open any UPI app — Google Pay, PhonePe, Paytm or BHIM.</li>
            <li>Tap “Scan any QR code” and scan the QR shown on this page.</li>
            <li>Check the amount <strong>{amountLabel}</strong> and complete the payment.</li>
            <li>Open the payment details and copy the <strong>UTR / transaction ID</strong>.</li>
          </ol>
          <p className="help-text pay-steps-note">
            Keep this page open. Your application details stay here, so you can come back and
            submit the UTR below.
          </p>
        </section>

        <aside className="pay-side">
          <div className="qr-panel">
            <span className="qr-kicker">Scan with any UPI app</span>
            <div className="qr-canvas" aria-label="UPI payment QR code">
              <QRCodeSVG
                value={upiUri}
                size={220}
                bgColor="#ffffff"
                fgColor="#0e3b2a"
                level="M"
                marginSize={2}
              />
            </div>
            <div className="upi-id-row">
              <p className="upi-id">{FORM_META.upiId}</p>
              <button type="button" className="copy-btn" onClick={copyUpi}>
                {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="pay-apps">
              <span>Or open</span>
              {quickApps.map((app) => (
                <button key={app.id} type="button" className="app-btn app-btn-sm" onClick={() => pay(app)}>
                  {app.name}
                </button>
              ))}
            </div>
            {selectedApp && (
              <p className="help-text">
                {selectedApp.name} should open with the amount filled in. If it did not, scan the
                QR above.
              </p>
            )}
          </div>

          <form className="utr-panel" onSubmit={submitTxn}>
            <h3 className="checkout-subtitle">After paying</h3>
            <p className="help-text">
              Paste the transaction ID from your UPI app. The library checks it before approving
              your membership.
            </p>
            <div className={`field ${error ? 'has-error' : ''}`}>
              <label className="field-label" htmlFor="txnId">
                Transaction / UTR ID
              </label>
              <input
                id="txnId"
                className="utr-input"
                type="text"
                value={txnId}
                onChange={(e) => setTxnId(e.target.value)}
                placeholder="e.g. 4155 7219 3840 1045"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {error && <p className="error-text">{error}</p>}
            <button className="btn-primary utr-submit" type="submit" disabled={submitting}>
              {submitting ? 'Submitting…' : 'Submit transaction ID'}
            </button>
          </form>
        </aside>
      </div>

      <footer className="form-footer">
        <p>Sevak Library · Being Sevak Charitable Trust</p>
      </footer>
    </div>
  )
}
