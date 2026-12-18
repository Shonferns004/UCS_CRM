// CSV export of applications — same columns/serialization as the original
// admin panel's exportApplicationsCsv.

import { planLabel } from '../utils/planLabel.js'

const HEADERS = [
  'Reference', 'Status', 'Membership ID', 'Full Name', 'Email', 'Mobile',
  'Plan', 'Fee', 'Start Date', 'End Date', 'Identity Proof', 'Identity Number',
  'Transaction ID', 'Created At', 'Renewals', 'Renewal Fees', 'Last Renewed',
  'Renewal UTRs',
]

const esc = (v) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function applicationsCsv(rows) {
  const lines = [HEADERS.join(',')]
  for (const r of rows) {
    const utrs = Array.isArray(r.renewal_payments)
      ? r.renewal_payments.map((p) => p && p.txn).filter(Boolean).join('; ')
      : ''
    lines.push([
      r.ref, r.status, r.membership_id, r.full_name, r.email, r.mobile,
      planLabel(r), r.membership_fee, r.start_date, r.end_date,
      r.identity_proof_type, r.identity_number, r.transaction_id, r.created_at,
      r.renewal_count || 0, r.renewal_fees || 0, r.last_renewed_at || '',
      utrs,
    ].map(esc).join(','))
  }
  return lines.join('\n')
}