import { Fragment, useEffect, useRef, useState } from 'react'
import {
  X, ShieldCheck, Mail, MessageCircle, Ban, Trash2, ExternalLink, Loader2, XCircle, Pencil, Check, ImagePlus, Copy, UserRound, Contact, Eye, RefreshCw, Download
} from 'lucide-react'
import {
  getPhotoUrls, getMailLog, rejectApplication, removeApplication, sendPaymentReminder,
  updateApplication, renewApplication, listPlans
} from './api.js'
import { pdfMemberDoc } from './MembershipFormDoc.jsx'
import SignaturePad from './SignaturePad.jsx'
import { statusLabel, membershipStatus } from './meta.js'
import { RenewalDate } from './DateTags.jsx'
import { formatINR, formatDate, formatTime, computeEndDate, renewalPreview, planDisplayName } from './formUtils.js'
import { MEMBERSHIP_PRICES, INDIA_STATES } from './formConfig.js'
import { validateField, validateIdentityDocument } from './validate.js'
import { useToast } from './toast.jsx'
import VerifyPaymentDialog from './VerifyPaymentDialog.jsx'

const steps = ['SUBMITTED', 'PAYMENT_SUBMITTED', 'VERIFIED', 'APPROVED']
const stepLabel = {
  SUBMITTED: 'Submitted',
  PAYMENT_SUBMITTED: 'Payment Pending',
  VERIFIED: 'Verification',
  APPROVED: 'Approval'
}

function mailActivityLabel(subject) {
  const s = String(subject || '').toLowerCase()
  if (s.startsWith('complete your')) return 'Payment reminder sent'
  if (s.includes('membership id')) return 'Membership ID email sent'
  if (s.includes('expire')) return 'Expiry reminder sent'
  if (s.includes('renew')) return 'Renewal email sent'
  if (s.includes('coupon')) return 'Discount coupon email sent'
  return 'Email sent'
}

const PLAN_OPTIONS = ['Daily', 'Monthly', 'Quarterly', 'Half-Yearly', 'Annual', 'Yearly']
const PLAN_QUANTITY_LABELS = {
  Daily: 'Number of days',
  Monthly: 'Number of months',
  Quarterly: 'Number of quarters',
  'Half-Yearly': 'Number of half-years',
  Annual: 'Number of years',
  Yearly: 'Number of years'
}
const GENDER_OPTIONS = ['Male', 'Female', 'Other']
const ID_PROOF_OPTIONS = ['Aadhaar Card', 'PAN Card', 'Driving Licence', 'Passport', 'Student ID', 'Other']

const EDIT_FIELDS = [
  { id: 'membershipType', label: 'Membership Plan', input: 'select', type: 'radio', options: PLAN_OPTIONS },
  { id: 'startDate', label: 'Start Date', input: 'date', type: 'date' },
  { id: 'endDate', label: 'End Date', input: 'date', type: 'date' },
  { id: 'membershipFee', label: 'Membership Fee', input: 'text', type: 'text', pattern: '^[0-9]+(\\.[0-9]{1,2})?$', errorMsg: 'Please enter a valid fee amount.' },
  { id: 'fullName', label: 'Full Name', input: 'text', type: 'text' },
  { id: 'guardianName', label: "Guardian's Name", input: 'text', type: 'text' },
  { id: 'dateOfBirth', label: 'Date of Birth', input: 'date', type: 'date' },
  { id: 'gender', label: 'Gender', input: 'select', type: 'radio', options: GENDER_OPTIONS },
  { id: 'occupation', label: 'Occupation', input: 'text', type: 'text' },
  { id: 'educationalQualification', label: 'Educational Qualification', input: 'text', type: 'text' },
  { id: 'mobileNumber', label: 'Mobile Number', input: 'text', type: 'tel', pattern: '^[0-9]{10}$', errorMsg: 'Please enter a valid 10-digit mobile number.' },
  { id: 'alternateMobileNumber', label: 'Alternate Mobile Number', input: 'text', type: 'tel', pattern: '^[0-9]{10}$', errorMsg: 'Please enter a valid 10-digit mobile number.' },
  { id: 'emailAddress', label: 'Email Address', input: 'email', type: 'email' },
  { id: 'currentAddress', label: 'Current Address', input: 'textarea', type: 'textarea' },
  { id: 'city', label: 'City', input: 'text', type: 'text' },
  { id: 'state', label: 'State', input: 'select', type: 'select', options: INDIA_STATES },
  { id: 'pinCode', label: 'PIN Code', input: 'text', type: 'tel', pattern: '^[0-9]{6}$', errorMsg: 'Please enter a valid 6-digit PIN code.' },
  { id: 'identityProofType', label: 'Identity Proof Type', input: 'select', type: 'radio', options: ID_PROOF_OPTIONS },
  { id: 'identityNumber', label: 'Identity Number', input: 'text', type: 'text' },
  { id: 'applicantSignature', label: 'Applicant Signature', input: 'signature', type: 'text' }
]

function buildEditValues(row) {
  const d = row.data || {}
  const v = {}
  EDIT_FIELDS.forEach((f) => {
    v[f.id] = d[f.id] ?? ''
  })
  // Columns are authoritative after verification (discounted fee etc.).
  if (row.membership_fee != null && row.membership_fee !== '') {
    v.membershipFee = row.membership_fee
  }
  if (row.start_date) v.startDate = String(row.start_date).slice(0, 10)
  if (row.end_date) v.endDate = String(row.end_date).slice(0, 10)
  v.planQuantity =
    d.planQuantity != null && String(d.planQuantity).trim() !== ''
      ? String(d.planQuantity)
      : '1'
  v.discountAmount = row.discount_amount != null ? String(row.discount_amount) : ''
  v.transactionId = row.transaction_id || ''
  v.renewalPayments = Array.isArray(row.renewal_payments)
    ? row.renewal_payments.map((p) => ({ ...(p || {}) }))
    : []
  return v
}

const DRAFT_KEY = 'sevakAdminEditDraft'
const DRAFT_TTL = 24 * 60 * 60 * 1000

function readDrafts() {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY)) || {}
  } catch {
    return {}
  }
}

function writeDrafts(map) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(map))
  } catch {
    // storage unavailable - drafts are best-effort only
  }
}

function getDraft(appId) {
  const map = readDrafts()
  const d = map[String(appId)]
  if (!d) return null
  if (Date.now() - (d.at || 0) > DRAFT_TTL) {
    const m = readDrafts()
    delete m[String(appId)]
    writeDrafts(m)
    return null
  }
  return d
}

function saveDraft(appId, draft) {
  const map = readDrafts()
  map[String(appId)] = draft
  Object.keys(map).forEach((k) => {
    if (Date.now() - (map[k].at || 0) > DRAFT_TTL) delete map[k]
  })
  writeDrafts(map)
}

function clearDraft(appId) {
  const map = readDrafts()
  delete map[String(appId)]
  writeDrafts(map)
}

function Section({ title, children }) {
  return (
    <div className="d-section">
      <h5 className="d-section-title">{title}</h5>
      <div className="d-rows">{children}</div>
    </div>
  )
}

function FieldRow({ label, children }) {
  return (
    <div className="d-row">
      <span className="d-row-label">{label}</span>
      <span className="d-row-value">{children || '—'}</span>
    </div>
  )
}

export default function ApplicationDetail({ row, onClose, refresh, startEditOnOpen = false }) {
  const toast = useToast()
  const [files, setFiles] = useState({ passport: null, identity: null, signature: null })
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [reason, setReason] = useState('')
  const [renewFee, setRenewFee] = useState('')
  const [renewPlan, setRenewPlan] = useState('')
  const [renewTxn, setRenewTxn] = useState('')
  const [renewFrom, setRenewFrom] = useState('')
  const [editing, setEditing] = useState(false)
  const [editValues, setEditValues] = useState(() => buildEditValues(row))
  const [editErrors, setEditErrors] = useState({})
  const [newPhotos, setNewPhotos] = useState({ passport: null, identity: null })
  const [newPhotoPrev, setNewPhotoPrev] = useState({ passport: null, identity: null })
  const [newPhotoErr, setNewPhotoErr] = useState({ passport: '', identity: '' })
  // Pending signature replacement for the edit form: sigRemove marks the stored
  // image for deletion; sigEpoch remounts the pad when it should go blank.
  const [sigRemove, setSigRemove] = useState(false)
  const [sigEpoch, setSigEpoch] = useState(0)
  const [mailLog, setMailLog] = useState([])
  const [logTick, setLogTick] = useState(0)
  const [copiedRef, setCopiedRef] = useState(false)
  const [preview, setPreview] = useState(null)
  const [verifyOpen, setVerifyOpen] = useState(false)
  const [planPrices, setPlanPrices] = useState(MEMBERSHIP_PRICES)
  const baseUpdatedAt = useRef(null)
  const previewUrls = useRef({ passport: null, identity: null })

  const d = row.data || {}

  // Live tariffs from the admin Plans & Rates tab (the static map is fallback).
  useEffect(() => {
    let on = true
    listPlans()
      .then((rows) => {
        if (!on || !Array.isArray(rows) || rows.length === 0) return
        setPlanPrices((prev) => {
          const next = { ...prev }
          rows.forEach((p) => { if (p.name) next[p.name] = Number(p.fee) })
          return next
        })
      })
      .catch(() => {})
    return () => { on = false }
  }, [])

  useEffect(() => {
    let on = true
    getPhotoUrls(row.id)
      .then((urls) => {
        if (!on || !urls) return
        setFiles((f) => ({
          passport: urls.passport || f.passport,
          identity: urls.identity || f.identity,
          signature: urls.signature || f.signature
        }))
      })
      .catch(() => {})
    return () => (on = false)
  }, [row.id])

  // Activity feed: this application's rows from the global mail log.
  useEffect(() => {
    let on = true
    getMailLog(500)
      .then((entries) => {
        if (on) setMailLog((entries || []).filter((e) => e.application_id === row.id))
      })
      .catch(() => {})
    return () => (on = false)
  }, [row.id, logTick])

  // Open directly in edit mode (row menu → "Edit details").
  useEffect(() => {
    if (startEditOnOpen) startEdit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy && !confirm && !editing && !preview) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, confirm, editing, preview, onClose])

  // Escape closes only the document preview while it is open.
  useEffect(() => {
    if (!preview) return
    const onKey = (e) => {
      if (e.key === 'Escape') setPreview(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview])

  useEffect(() => {
    return () => {
      Object.values(previewUrls.current).forEach((u) => u && URL.revokeObjectURL(u))
    }
  }, [])

  const parsePlanQty = (value) => {
    const n = Number(String(value ?? '').trim())
    return Number.isInteger(n) && n >= 1 ? n : null
  }

  const planActualFee = (plan, quantity = 1) => {
    const rate = Number(planPrices[plan])
    if (!Number.isFinite(rate) || rate < 0) return null
    return rate * (quantity || 1)
  }

  const handleEditChange = (id, value) => {
    const next = { ...editValues, [id]: value }
    if (id === 'membershipType' && value) {
      next.planQuantity = '1'
      next.discountAmount = ''
      const actual = planActualFee(value, 1)
      if (actual != null) next.membershipFee = String(actual)
    } else if (id === 'planQuantity') {
      const qty = parsePlanQty(value)
      if (qty != null) {
        const actual = planActualFee(next.membershipType, qty)
        if (actual != null) {
          const disc = Math.max(0, Number(next.discountAmount) || 0)
          next.membershipFee = String(Math.max(0, actual - disc))
        }
      }
    } else if (id === 'discountAmount') {
      const qty = parsePlanQty(next.planQuantity) ?? 1
      const planActual = planActualFee(next.membershipType, qty)
      const oldDiscount = Number(editValues.discountAmount) || 0
      const actual = planActual ?? ((Number(editValues.membershipFee) || 0) + oldDiscount)
      const newDiscount = Math.max(0, Number(value) || 0)
      next.membershipFee = String(Math.max(0, actual - newDiscount))
    }
    if (id === 'membershipType' || id === 'startDate' || id === 'planQuantity') {
      const qty = parsePlanQty(next.planQuantity) ?? 1
      next.endDate = computeEndDate(next.startDate, next.membershipType, qty)
    }
    setEditValues(next)
    saveDraft(row.id, { baseUpdatedAt: baseUpdatedAt.current, values: next, at: Date.now() })

    const field = EDIT_FIELDS.find((f) => f.id === id)
    if (field) {
      const err = validateField(field, value, next)
      setEditErrors((prev) => ({ ...prev, [id]: err }))
    }
    if (id === 'planQuantity') {
      const qty = parsePlanQty(value)
      setEditErrors((prev) => ({
        ...prev,
        planQuantity: qty == null ? 'Enter a whole number (1 or more).' : '',
      }))
    }
  }

  const handleRenewalChange = (index, key, value) => {
    setEditValues((prev) => {
      const list = Array.isArray(prev.renewalPayments)
        ? prev.renewalPayments.map((p) => ({ ...(p || {}) }))
        : []
      if (!list[index]) return prev
      const nextRow = { ...list[index], [key]: value }
      const parseNum = (v) => {
        const n = Number(v)
        return Number.isFinite(n) && n >= 0 ? n : null
      }
      if (key === 'plan') {
        const price = Number(planPrices[value])
        if (Number.isFinite(price) && price >= 0) {
          nextRow.fee = String(price)
          const disc = Math.max(0, Number(nextRow.discount) || 0)
          nextRow.amount = String(Math.max(0, price - disc))
        }
        if (nextRow.start_date) {
          const computed = computeEndDate(String(nextRow.start_date).slice(0, 10), value)
          if (computed) nextRow.end_date = computed
        }
      } else if (key === 'amount') {
        // Collected amount determines the discount (actual fee - collected).
        const fee = parseNum(nextRow.fee)
        const amount = parseNum(value)
        if (fee != null && amount != null) {
          nextRow.discount = String(Math.max(0, fee - amount))
        }
      } else if (key === 'discount') {
        const fee = parseNum(nextRow.fee)
        const disc = parseNum(value)
        if (fee != null && disc != null) {
          nextRow.amount = String(Math.max(0, fee - disc))
        }
      } else if (key === 'fee') {
        const fee = parseNum(value)
        const disc = parseNum(nextRow.discount) || 0
        if (fee != null) {
          nextRow.amount = String(Math.max(0, fee - disc))
        }
      }
      list[index] = nextRow
      const next = { ...prev, renewalPayments: list }
      // The latest renewal's collected amount is the current membership fee.
      if (index === list.length - 1 && nextRow.amount != null && nextRow.amount !== '') {
        const latestAmount = Number(nextRow.amount)
        if (Number.isFinite(latestAmount) && latestAmount >= 0) {
          next.membershipFee = String(latestAmount)
        }
      }
      saveDraft(row.id, { baseUpdatedAt: baseUpdatedAt.current, values: next, at: Date.now() })
      return next
    })
  }

  const handleRenewalDelete = (index) => {
    setEditValues((prev) => {
      const list = Array.isArray(prev.renewalPayments)
        ? prev.renewalPayments.map((p) => ({ ...(p || {}) }))
        : []
      if (index < 0 || index >= list.length) return prev
      const wasLast = index === list.length - 1
      list.splice(index, 1)
      let nextEnd = prev.endDate
      let nextFee = prev.membershipFee
      if (!list.length) {
        nextEnd = computeEndDate(prev.startDate, prev.membershipType)
        const planPrice = Number(planPrices[prev.membershipType])
        if (Number.isFinite(planPrice) && planPrice >= 0) nextFee = String(planPrice)
      } else if (wasLast) {
        const latest = list[list.length - 1]
        if (latest && latest.end_date) nextEnd = String(latest.end_date).slice(0, 10)
        if (latest && latest.amount != null && latest.amount !== '') {
          const amount = Number(latest.amount)
          if (Number.isFinite(amount) && amount >= 0) nextFee = String(amount)
        }
      }
      const next = { ...prev, renewalPayments: list, endDate: nextEnd, membershipFee: nextFee }
      saveDraft(row.id, { baseUpdatedAt: baseUpdatedAt.current, values: next, at: Date.now() })
      return next
    })
  }

  const resetPhotos = () => {
    Object.values(previewUrls.current).forEach((u) => u && URL.revokeObjectURL(u))
    previewUrls.current = { passport: null, identity: null }
    setNewPhotos({ passport: null, identity: null })
    setNewPhotoPrev({ passport: null, identity: null })
    setNewPhotoErr({ passport: '', identity: '' })
  }

  const onPhotoChange = async (key, file) => {
    if (!file) return
    const err = await validateIdentityDocument(file)
    if (err) {
      setNewPhotoErr((prev) => ({ ...prev, [key]: err }))
      setNewPhotos((prev) => ({ ...prev, [key]: null }))
      return
    }
    if (previewUrls.current[key]) URL.revokeObjectURL(previewUrls.current[key])
    const url = URL.createObjectURL(file)
    previewUrls.current = { ...previewUrls.current, [key]: url }
    setNewPhotoPrev((prev) => ({ ...prev, [key]: url }))
    setNewPhotos((prev) => ({ ...prev, [key]: file }))
    setNewPhotoErr((prev) => ({ ...prev, [key]: '' }))
  }

  const clearNewPhoto = (key) => {
    if (previewUrls.current[key]) URL.revokeObjectURL(previewUrls.current[key])
    previewUrls.current = { ...previewUrls.current, [key]: null }
    setNewPhotoPrev((prev) => ({ ...prev, [key]: null }))
    setNewPhotos((prev) => ({ ...prev, [key]: null }))
    setNewPhotoErr((prev) => ({ ...prev, [key]: '' }))
  }

  const startEdit = () => {
    const draft = getDraft(row.id)
    if (draft && draft.values && draft.baseUpdatedAt === row.updated_at) {
      setEditValues({
        ...buildEditValues(row),
        ...draft.values,
        renewalPayments: Array.isArray(draft.values.renewalPayments)
          ? draft.values.renewalPayments
          : buildEditValues(row).renewalPayments,
      })
      toast('Restored unsaved edits from your last session.')
    } else {
      setEditValues(buildEditValues(row))
    }
    baseUpdatedAt.current = row.updated_at || null
    setEditErrors({})
    resetPhotos()
    setSigRemove(false)
    setSigEpoch((e) => e + 1)
    setEditing(true)
  }

  const cancelEdit = () => {
    clearDraft(row.id)
    setEditValues(buildEditValues(row))
    setEditErrors({})
    resetPhotos()
    setSigRemove(false)
    setSigEpoch((e) => e + 1)
    setEditing(false)
  }

  const padValue =
    typeof editValues.applicantSignature === 'string' && editValues.applicantSignature.startsWith('data:image')
      ? editValues.applicantSignature
      : ''

  // The pad writes a data URL straight into editValues (so drafts/undo keep
  // working); saveEdit() converts it to a Blob for upload.
  const handleSigChange = (v) => {
    if (v) {
      setSigRemove(false)
      handleEditChange('applicantSignature', v)
    } else {
      setSigRemove(true)
      handleEditChange('applicantSignature', '')
      setSigEpoch((e) => e + 1)
    }
  }

  const removeStoredSig = () => {
    setSigRemove(true)
    handleEditChange('applicantSignature', '')
    setSigEpoch((e) => e + 1)
  }

  const saveEdit = async () => {
    const errs = {}
    EDIT_FIELDS.forEach((f) => {
      const e = validateField(f, editValues[f.id], editValues)
      if (e) errs[f.id] = e
    })
    if (parsePlanQty(editValues.planQuantity) == null) {
      errs.planQuantity = 'Enter a whole number (1 or more).'
    }
    if (newPhotoErr.passport || newPhotoErr.identity) {
      toast('Please check the selected photos.', 'error')
      return
    }
    if (Object.values(errs).some(Boolean)) {
      setEditErrors(errs)
      toast('Please fix the highlighted fields.', 'error')
      return
    }
    setBusy('save')
    try {
      // Never let a base64 data URL reach the JSON `data` payload — it ships
      // as the `signature` file instead (stored in S3 like passport/identity).
      const payload = { ...editValues }
      const renewalPayments = Array.isArray(payload.renewalPayments)
        ? payload.renewalPayments
        : Array.isArray(row.renewal_payments)
          ? row.renewal_payments
          : []
      delete payload.renewalPayments
      let sigBlob = null
      const sigVal = payload.applicantSignature
      if (typeof sigVal === 'string' && sigVal.startsWith('data:image')) {
        sigBlob = await (await fetch(sigVal)).blob()
        payload.applicantSignature = 'Drawn signature'
      }
      await updateApplication(row.id, payload, payload.transactionId, {
        passport: newPhotos.passport,
        identity: newPhotos.identity,
        signature: sigBlob,
        removeSignature: sigRemove && !sigBlob
      }, renewalPayments)
      clearDraft(row.id)
      toast('Application details updated.')
      setEditing(false)
      setSigRemove(false)
      setSigEpoch((e) => e + 1)
      resetPhotos()
      refresh()
    } catch (e) {
      toast(e.message, 'error')
    }
    setBusy('')
  }

  const sendReminder = async () => {
    setBusy('reminder')
    try {
      await sendPaymentReminder(row.id)
      toast('Payment reminder email sent.')
      setLogTick((t) => t + 1)
    } catch (e) {
      toast(e.message, 'error')
    }
    setBusy('')
  }

  const printPdf = async () => {
    setBusy('pdf')
    try {
      const urls = await getPhotoUrls(row.id, 'data')
      await pdfMemberDoc([row], [urls || null])
      toast('Membership registration PDF downloaded.')
    } catch (e) {
      toast(`Could not generate PDF: ${e.message}`, 'error')
    }
    setBusy('')
  }

  const m = row.mobile ? row.mobile.replace(/\D/g, '') : ''
  const waNumber = m.length === 10 ? `91${m}` : m
  const messageText = [
    `Hello ${row.full_name},`,
    '',
    `Your Sevak Library membership has been approved.`,
    `Membership ID: ${row.membership_id || '—'}`,
    `Plan: ${planDisplayName(row)} · ${formatINR(row.membership_fee)}`,
    row.start_date && row.end_date
      ? `Period: ${formatDate(row.start_date)} → ${formatDate(row.end_date)}`
      : '',
    '',
    'Thank you for becoming a part of our library.',
    'Sevak Library | Being Sevak Charitable Trust'
  ]
    .filter(Boolean)
    .join('\n')
  const encoded = encodeURIComponent(messageText)
  const waUrl = waNumber ? `https://wa.me/${waNumber}?text=${encoded}` : ''

  const doRenew = async () => {
    const txn = String(renewTxn || '').trim()
    if (!txn) {
      toast('Enter the transaction / UTR id of the renewal payment.', 'error')
      return
    }
    const plan = renewPlan || row.membership_type
    const feeNum = Number(renewFee)
    const actualFee = Number(planPrices[plan]) || Number(row.membership_fee) || 0
    if (!Number.isFinite(feeNum) || feeNum < 0 || feeNum > actualFee + 0.005) {
      toast('Enter an amount collected up to the actual fee.', 'error')
      return
    }
    if (!renewFrom) {
      toast('Pick the renewal start date.', 'error')
      return
    }
    const discountNum = Math.max(0, actualFee - feeNum)
    setBusy('renew')
    try {
      const data = await renewApplication(row.id, {
        fee: feeNum,
        discountAmount: discountNum,
        membershipType: plan,
        transactionId: txn,
        startDate: renewFrom,
      })
      toast(data && data.end_date ? `Membership renewed until ${formatDate(data.end_date)}.` : 'Membership renewed.')
      setConfirm(null)
      refresh()
    } catch (e) {
      toast(e.message, 'error')
    }
    setBusy('')
  }

  const doReject = async () => {
    if (!reason.trim()) {
      toast('Please enter a reason for rejection.', 'error')
      return
    }
    setBusy('reject')
    try {
      await rejectApplication(row.id, reason)
      toast('Application rejected.')
      refresh()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    }
    setBusy('')
  }

  const doDelete = async () => {
    setBusy('delete')
    try {
      await removeApplication(row.id)
      toast('Application deleted.')
      refresh()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    }
    setBusy('')
  }

  const paymentInfo =
    !row.transaction_id && (d.amountReceived || d.paymentMode)
      ? [d.paymentMode, d.amountReceived].filter(Boolean).join(' · ')
      : ''

  const initial = (row.full_name || '?').trim().charAt(0).toUpperCase()
  const heroMeta = [d.category, d.educationalQualification].filter(Boolean).join(' · ')
  const phone = m.length === 10 ? `+91 ${m.slice(0, 5)} ${m.slice(5)}` : row.mobile || ''
  const membershipExpired = membershipStatus(row) === 'inactive'
  const paid = !membershipExpired && (!!row.transaction_id || row.status === 'VERIFIED' || row.status === 'APPROVED')
  const renewP = row.status === 'APPROVED' ? renewalPreview(row) : null
  const renewalCount = Number(row.renewal_count) || 0
  const renewalHist = Array.isArray(row.renewal_payments) ? row.renewal_payments.slice().reverse() : []
  const addrStreet = d.currentAddress || ''
  const addrCity = [d.city, [d.state, d.pinCode].filter(Boolean).join(' - ')].filter(Boolean).join(', ')
  const hasAddress = !!(addrStreet || addrCity)

  const activity = [
    { title: 'Application submitted', at: row.created_at },
    ...mailLog.map((e) => ({
      title: `${mailActivityLabel(e.subject)}${e.sent ? '' : ' (failed)'}`,
      at: e.created_at,
      failed: !e.sent,
      err: e.error || ''
    }))
  ]
    .filter((a) => a.at)
    .sort((a, b) => new Date(a.at) - new Date(b.at))

  const stepIdx = steps.indexOf(row.status)
  const showTimeline = row.status !== 'REJECTED'
  const canReject = row.status === 'SUBMITTED' || row.status === 'PAYMENT_SUBMITTED'

  const copyPaymentRef = async () => {
    if (!row.payment_ref) return
    try {
      await navigator.clipboard.writeText(String(row.payment_ref))
      setCopiedRef(true)
      setTimeout(() => setCopiedRef(false), 1500)
    } catch {
      // clipboard unavailable (insecure context) - ignore
    }
  }

  return (
    <div className="drawer-overlay" onClick={() => !busy && onClose()}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div className="drawer-head-main">
            <h3>Application</h3>
            <span className="mono">{row.ref}</span>
            <span className={`admin-badge ${row.status}`}>{statusLabel(row.status)}</span>
          </div>
          <button className="drawer-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {row.status === 'REJECTED' && row.reject_reason && (
            <div className="reject-box">
              <strong>Rejection reason:</strong> {row.reject_reason}
            </div>
          )}

          {editing ? (
            <div className="edit-form">
              <p className="edit-hint">End date and fee recalculate automatically when you change the plan or start date.</p>
              <div className="edit-grid">
                {EDIT_FIELDS.map((f) => (
                  <Fragment key={f.id}>
                  {f.input === 'signature' ? (
                    <div className="edit-field edit-wide sig-edit">
                      <span className="edit-label">{f.label}</span>
                      {!padValue && !sigRemove && (files.signature || d.applicantSignature) && (
                        <div className="sig-current">
                          {files.signature ? (
                            <img src={files.signature} alt="Stored signature" />
                          ) : (
                            <span className="sig-legacy">{d.applicantSignature}</span>
                          )}
                          <button type="button" className="doc-remove-btn" onClick={removeStoredSig}>
                            <X size={13} /> Remove
                          </button>
                        </div>
                      )}
                      {sigRemove && !padValue && (
                        <p className="sig-note">Signature marked for removal — save to confirm.</p>
                      )}
                      <SignaturePad key={sigEpoch} value={padValue} onChange={handleSigChange} />
                    </div>
                  ) : (
                    <label className={`edit-field ${f.input === 'textarea' ? 'edit-wide' : ''}`}>
                      <span className="edit-label">{f.label}</span>
                      {f.input === 'select' ? (
                        <select value={editValues[f.id] || ''} onChange={(e) => handleEditChange(f.id, e.target.value)}>
                          <option value="">— Select —</option>
                          {f.options.map((o) => (
                            <option key={o} value={o}>{o}</option>
                          ))}
                        </select>
                      ) : f.input === 'textarea' ? (
                        <textarea value={editValues[f.id] || ''} onChange={(e) => handleEditChange(f.id, e.target.value)} rows={2} />
                      ) : (
                        <input
                          type={f.input}
                          value={editValues[f.id] || ''}
                          onChange={(e) => handleEditChange(f.id, e.target.value)}
                        />
                      )}
                      {editErrors[f.id] && <span className="edit-error">{editErrors[f.id]}</span>}
                    </label>
                  )}
                  {f.id === 'membershipType' && (
                    <label className="edit-field">
                      <span className="edit-label">
                        {PLAN_QUANTITY_LABELS[editValues.membershipType] || 'Number of units'}
                      </span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={editValues.planQuantity ?? '1'}
                        onChange={(e) => handleEditChange('planQuantity', e.target.value)}
                      />
                      {editErrors.planQuantity && (
                        <span className="edit-error">{editErrors.planQuantity}</span>
                      )}
                      {(() => {
                        const qty = parsePlanQty(editValues.planQuantity) ?? 1
                        const actual = planActualFee(editValues.membershipType, qty)
                        return actual != null ? (
                          <small className="edit-hint">Actual fee {formatINR(actual)}</small>
                        ) : null
                      })()}
                    </label>
                  )}
                  </Fragment>
                ))}
                <label className="edit-field">
                  <span className="edit-label">Discount (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editValues.discountAmount ?? ''}
                    onChange={(e) => handleEditChange('discountAmount', e.target.value)}
                  />
                </label>
                <label className="edit-field">
                  <span className="edit-label">Transaction / UTR</span>
                  <input
                    type="text"
                    value={editValues.transactionId || ''}
                    onChange={(e) => handleEditChange('transactionId', e.target.value)}
                  />
                </label>
              </div>

              {Array.isArray(editValues.renewalPayments) && editValues.renewalPayments.length > 0 && (
                <div className="renewal-edit">
                  <p className="edit-hint">Renewal details — edit the fee, discount, UTR or period of any renewal.</p>
                  {editValues.renewalPayments.map((p, idx) => (
                    <div className="renewal-edit-card" key={idx}>
                      <div className="renewal-edit-head">
                        <span>Renewal #{idx + 1}</span>
                        <button
                          type="button"
                          className="renewal-delete-btn"
                          onClick={() => handleRenewalDelete(idx)}
                          title="Delete this renewal"
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                      <div className="edit-grid">
                        <label className="edit-field">
                          <span className="edit-label">Membership plan</span>
                          <select
                            value={p.plan || ''}
                            onChange={(e) => handleRenewalChange(idx, 'plan', e.target.value)}
                          >
                            <option value="">— Keep current —</option>
                            {PLAN_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Renewal date</span>
                          <input
                            type="date"
                            value={String(p.date || '').slice(0, 10)}
                            onChange={(e) => handleRenewalChange(idx, 'date', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Actual fee (₹)</span>
                          <input
                            type="number"
                            min="0"
                            value={p.fee ?? ''}
                            onChange={(e) => handleRenewalChange(idx, 'fee', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Discount (₹)</span>
                          <input
                            type="number"
                            min="0"
                            value={p.discount ?? 0}
                            onChange={(e) => handleRenewalChange(idx, 'discount', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Collected (₹)</span>
                          <input
                            type="number"
                            min="0"
                            value={p.amount ?? ''}
                            onChange={(e) => handleRenewalChange(idx, 'amount', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Transaction / UTR</span>
                          <input
                            type="text"
                            value={p.txn || ''}
                            onChange={(e) => handleRenewalChange(idx, 'txn', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">Start date</span>
                          <input
                            type="date"
                            value={String(p.start_date || '').slice(0, 10)}
                            onChange={(e) => handleRenewalChange(idx, 'start_date', e.target.value)}
                          />
                        </label>
                        <label className="edit-field">
                          <span className="edit-label">End date</span>
                          <input
                            type="date"
                            value={String(p.end_date || '').slice(0, 10)}
                            onChange={(e) => handleRenewalChange(idx, 'end_date', e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="detail-hero">
                <div className="detail-avatar">{initial}</div>
                <h4 className="detail-name">{row.full_name}</h4>
                {heroMeta && <p className="detail-meta">{heroMeta}</p>}
                <p className="detail-contact">{row.email}</p>
                {phone && <p className="detail-contact">{phone}</p>}
              </div>

              {showTimeline && (
                <div className="d-section">
                  <h5 className="d-section-title">Application Progress</h5>
                  <div className="progress-list">
                    {steps.map((s, i) => (
                      <div key={s} className={`pr-item ${i <= stepIdx ? 'done' : ''} ${i === stepIdx ? 'current' : ''}`}>
                        <span className="pr-rail">
                          <span className="pr-dot">
                            {i < stepIdx ? <Check size={12} /> : i === stepIdx ? <span className="pr-core" /> : null}
                          </span>
                          {i < steps.length - 1 && <span className="pr-line" />}
                        </span>
                        <span className="pr-label">{stepLabel[s]}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <Section title="Personal Information">
                <FieldRow label="Date of birth">{d.dateOfBirth && formatDate(d.dateOfBirth)}</FieldRow>
                <FieldRow label="Gender">{d.gender}</FieldRow>
                <FieldRow label="Guardian">{d.guardianName}</FieldRow>
                {d.alternateMobileNumber && <FieldRow label="Alternate mobile">{d.alternateMobileNumber}</FieldRow>}
                {files.signature ? (
                  <FieldRow label="Signature">
                    <img className="d-signature" src={files.signature} alt="Applicant signature" />
                  </FieldRow>
                ) : d.applicantSignature ? (
                  <FieldRow label="Signature">{d.applicantSignature}</FieldRow>
                ) : null}
                {d.remarks && <FieldRow label="Remarks">{d.remarks}</FieldRow>}
              </Section>

              <Section title="Profile">
                <FieldRow label="Category">{d.category}</FieldRow>
                <FieldRow label="Occupation">{d.occupation}</FieldRow>
                <FieldRow label="Qualification">{d.educationalQualification}</FieldRow>
                {d.degree && <FieldRow label="Degree">{d.degree}</FieldRow>}
              </Section>

              <div className="d-section">
                <h5 className="d-section-title">Address</h5>
                <div className="d-rows d-rows-pad">
                  {hasAddress ? (
                    <>
                      {addrStreet && <p className="d-address-line">{addrStreet}</p>}
                      {addrCity && <p className="d-address-line">{addrCity}</p>}
                    </>
                  ) : (
                    <p className="d-address-line d-muted">No address on file</p>
                  )}
                </div>
              </div>

              <Section title="Membership & Payment">
                <FieldRow label="Plan">{planDisplayName(row)}</FieldRow>
                <FieldRow label="Fee">
                  {formatINR(row.membership_fee)}
                  {Number(row.discount_amount) > 0 && (
                    <span className="fee-discount-inline">
                      {' '}· {formatINR(row.discount_amount)} discount
                    </span>
                  )}
                </FieldRow>
                <FieldRow label="Payment">
                  <span className={`pay-pill ${membershipExpired ? 'unpaid' : paid ? 'paid' : 'pending'}`}><i />{membershipExpired ? 'Unpaid' : paid ? 'Paid' : 'Pending'}</span>
                </FieldRow>
                <FieldRow label="Payment ref">
                  {row.payment_ref ? (
                    <span className="ref-inline">
                      <span className="mono">{row.payment_ref}</span>
                      <button type="button" className="ref-copy-mini" onClick={copyPaymentRef} aria-label="Copy payment reference">
                        {copiedRef ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    </span>
                  ) : ''}
                </FieldRow>
                <FieldRow label="Transaction / UTR">{row.transaction_id}</FieldRow>
                {paymentInfo && <FieldRow label="Payment mode">{paymentInfo}</FieldRow>}
                {row.membership_id && (
                  <FieldRow label="Membership ID"><span className="mono">{row.membership_id}</span></FieldRow>
                )}
                {(renewalCount > 0 || renewalHist.length > 0) && (
                  <FieldRow label="Renewals">
                    <span>
                      {renewalCount}× · fee {formatINR(row.renewal_fees)}
                      {row.last_renewed_at ? ` · last ${formatDate(row.last_renewed_at)}` : ''}
                      {renewalHist.length > 0 && (
                        <span className="renewal-hist">
                          {renewalHist.map((p, i) => (
                            <span className="rh-row" key={i}>
                              <span>{p && p.date ? formatDate(p.date) : '—'}</span>
                              <b>{formatINR((p && Number(p.amount)) || 0)}</b>
                              {p && Number(p.discount) > 0 && (
                                <span className="rh-discount">{formatINR(p.discount)} off</span>
                              )}
                              <span className="mono">{(p && p.txn) || '—'}</span>
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </FieldRow>
                )}
                {row.start_date && row.end_date && (
                  <FieldRow label={row.status === 'APPROVED' ? 'Membership period' : 'Planned period'}>
                    <span className="date-period">
                      {row.status === 'APPROVED' ? (
                        <>
                          <span className="dp-range">{formatDate(row.start_date)} →</span>
                          <RenewalDate row={row} />
                        </>
                      ) : row.status === 'REJECTED' ? (
                        <span className="dp-range">{formatDate(row.start_date)} → {formatDate(row.end_date)}</span>
                      ) : (
                        <>
                          <RenewalDate row={row} />
                          <span className="dp-range">→ {formatDate(row.end_date)}</span>
                        </>
                      )}
                    </span>
                  </FieldRow>
                )}
              </Section>
            </>
          )}

          <div className="d-section">
            <h5 className="d-section-title">Documents</h5>
            {editing ? (
              <div className="doc-grid">
                {[
                  { key: 'passport', label: 'Passport photo', current: files.passport },
                  { key: 'identity', label: 'Identity proof', current: files.identity }
                ].map(({ key, label, current }) => (
                  <div key={key} className="doc-card">
                    <span className="doc-label">{label}</span>
                    {newPhotoPrev[key] ? (
                      <div className="doc-preview">
                        <img src={newPhotoPrev[key]} alt={label} />
                        <span className="doc-new-tag">New photo</span>
                      </div>
                    ) : current ? (
                      <a href={current} target="_blank" rel="noreferrer">
                        <img src={current} alt={label} />
                        <span className="doc-open"><ExternalLink size={13} /> Open</span>
                      </a>
                    ) : (
                      <p className="admin-empty">No file</p>
                    )}
                    <div className="doc-replace">
                      <label className="doc-replace-btn">
                        <ImagePlus size={13} /> Replace
                        <input
                          type="file"
                          accept="image/jpeg,image/png"
                          hidden
                          onChange={(e) => onPhotoChange(key, e.target.files[0])}
                        />
                      </label>
                      {newPhotos[key] && (
                        <button type="button" className="doc-remove-btn" onClick={() => clearNewPhoto(key)}>
                          <X size={13} /> Remove
                        </button>
                      )}
                    </div>
                    {newPhotoErr[key] && <p className="edit-error doc-err">{newPhotoErr[key]}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="doc-list">
                {[
                  { key: 'passport', label: 'Passport photo', sub: '', current: files.passport },
                  {
                    key: 'identity',
                    label: row.identity_proof_type || 'Identity proof',
                    sub: row.identity_number || '',
                    current: files.identity
                  }
                ].map(({ key, label, sub, current }) => (
                  <div key={key} className="doc-item">
                    <span className="doc-item-icon">
                      {key === 'identity' ? <Contact size={17} /> : <UserRound size={17} />}
                    </span>
                    <span className="doc-item-main">
                      <strong>{label}</strong>
                      {sub && <small>{sub}</small>}
                    </span>
                    {current ? (
                      <button
                        type="button"
                        className="doc-view-btn doc-view-icon"
                        onClick={() => setPreview({ url: current, label })}
                        title="Preview document"
                        aria-label={`Preview ${label}`}
                      >
                        <Eye size={14} />
                      </button>
                    ) : (
                      <span className="doc-none">No file</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {!editing && (
            <div className="d-section">
              <h5 className="d-section-title">Activity</h5>
              <div className="activity-list">
                {activity.length === 0 && <p className="d-address-line d-muted">No activity yet</p>}
                {activity.map((a, i) => (
                  <div key={`${a.at}-${i}`} className={`act-item ${a.failed ? 'failed' : ''}`}>
                    <i className="act-dot" />
                    <div className="act-body">
                      <strong>{a.title}</strong>
                      <small>{formatDate(a.at)} · {formatTime(a.at)}</small>
                      {a.failed && a.err && <em>{a.err}</em>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="drawer-actions">
          {editing ? (
            <div className="d-actions">
              <button className="btn-act" onClick={cancelEdit} disabled={!!busy}>
                <X size={15} /> Cancel
              </button>
              <button className="btn-act approve d-actions-end" onClick={saveEdit} disabled={!!busy}>
                {busy === 'save' ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Save changes
              </button>
            </div>
          ) : (
            <div className="d-actions">
              <button className="btn-act" onClick={startEdit} disabled={!!busy}>
                <Pencil size={15} /> Edit
              </button>
              {row.status === 'PAYMENT_SUBMITTED' && (
                <button className="btn-act verify" onClick={() => setVerifyOpen(true)} disabled={!!busy}>
                  <ShieldCheck size={15} /> Verify transaction
                </button>
              )}
              {row.status === 'SUBMITTED' && (
                <button className="btn-act remind" onClick={sendReminder} disabled={!!busy}>
                  {busy === 'reminder' ? <Loader2 size={15} className="spin" /> : <Mail size={15} />} Send payment reminder
                </button>
              )}
              {row.status === 'APPROVED' && (
                <>
                  <button className="btn-act approve" onClick={() => { setRenewPlan(row.membership_type || PLAN_OPTIONS[0]); setRenewFee(String(Number(planPrices[row.membership_type]) || row.membership_fee || '')); setRenewTxn(''); setRenewFrom((renewalPreview(row) || {}).from || ''); setConfirm('renew') }} disabled={!!busy}>
                    <RefreshCw size={15} /> Renew
                  </button>
                  <button className="btn-act pdf" onClick={printPdf} disabled={!!busy}>
                    {busy === 'pdf' ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Download PDF
                  </button>
                  <a className="btn-act whatsapp" href={waUrl} target="_blank" rel="noreferrer">
                    <MessageCircle size={15} /> WhatsApp
                  </a>
                </>
              )}
              <div className={`d-actions-danger ${canReject ? '' : 'd-actions-end'}`}>
                {canReject && (
                  <button className="btn-act reject" onClick={() => setConfirm('reject')} disabled={!!busy}>
                    <Ban size={15} /> Reject
                  </button>
                )}
                <button className="btn-act danger" onClick={() => setConfirm('delete')} disabled={!!busy}>
                  <Trash2 size={15} /> Delete
                </button>
              </div>
            </div>
          )}
        </div>

        {confirm && (
          <div className="confirm-bar">
            {confirm === 'renew' ? (
              (() => {
                const txnOk = !!String(renewTxn || '').trim()
                const selectedPlan = renewPlan || row.membership_type
                const actualFee = Number(planPrices[selectedPlan]) || Number(row.membership_fee) || 0
                const feeNum = Number(renewFee)
                const feeOk = Number.isFinite(feeNum) && feeNum >= 0 && feeNum <= actualFee + 0.005
                const discountNum = feeOk ? Math.max(0, actualFee - feeNum) : 0
                const from = renewFrom || (renewP ? renewP.from : '')
                const to = from ? computeEndDate(from, selectedPlan) : ''
                const dateOk = !!from && !!to
                return (
                  <>
                    <p className="confirm-label">
                      Renew {selectedPlan || 'membership'} for {row.full_name}?{' '}
                      {dateOk ? (
                        <>
                          New period <b>{formatDate(from)} → {formatDate(to)}</b>
                          {renewP && from === renewP.from
                            ? renewP.keeps
                              ? ' (remaining days kept).'
                              : ' (starts from today).'
                            : '.'}
                        </>
                      ) : (
                        'Dates could not be computed for this plan.'
                      )}{' '}
                      Actual fee {formatINR(actualFee)} · collects {feeOk ? formatINR(feeNum) : '—'}
                      {discountNum > 0 ? ` · ${formatINR(discountNum)} discount` : ''}.
                    </p>
                    <div className="renew-fields">
                      <div className="renew-field">
                        <span>Membership plan</span>
                        <select
                          className="confirm-input"
                          value={selectedPlan}
                          onChange={(e) => {
                            const plan = e.target.value
                            setRenewPlan(plan)
                            const price = Number(planPrices[plan])
                            if (Number.isFinite(price) && price >= 0) setRenewFee(String(price))
                          }}
                        >
                          {PLAN_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                        </select>
                      </div>
                      <div className="renew-field">
                        <span>Renewal start date *</span>
                        <input
                          className="confirm-input"
                          type="date"
                          value={renewFrom}
                          onChange={(e) => setRenewFrom(e.target.value)}
                        />
                      </div>
                      <div className="renew-field">
                        <span>Amount to collect (₹)</span>
                        <input
                          className="confirm-input"
                          type="number"
                          min="0"
                          max={actualFee}
                          step="1"
                          value={renewFee}
                          onChange={(e) => setRenewFee(e.target.value)}
                          placeholder="Amount collected"
                        />
                      </div>
                      <div className="renew-field">
                        <span>Transaction / UTR ID *</span>
                        <input
                          className="confirm-input"
                          type="text"
                          value={renewTxn}
                          onChange={(e) => setRenewTxn(e.target.value)}
                          placeholder="UTR of the renewal payment"
                          maxLength={64}
                          required
                        />
                      </div>
                    </div>
                    <div className="confirm-btns">
                      <button className="btn-act" onClick={() => setConfirm(null)}>Cancel</button>
                      <button className="btn-act approve" onClick={doRenew} disabled={busy === 'renew' || !txnOk || !feeOk || !dateOk}>
                        {busy === 'renew' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} Renew membership
                      </button>
                    </div>
                  </>
                )
              })()
            ) : confirm === 'reject' ? (
              <>
                <label className="confirm-label">Rejection reason</label>
                <textarea
                  className="confirm-input"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why is this application being rejected?"
                />
                <div className="confirm-btns">
                  <button className="btn-act" onClick={() => setConfirm(null)}>Cancel</button>
                  <button className="btn-act danger" onClick={doReject} disabled={busy === 'reject'}>
                    {busy === 'reject' ? <Loader2 size={15} className="spin" /> : <XCircle size={15} />} Reject
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="confirm-label">Delete this application? This removes its uploaded files and cannot be undone.</p>
                <div className="confirm-btns">
                  <button className="btn-act" onClick={() => setConfirm(null)}>Cancel</button>
                  <button className="btn-act danger" onClick={doDelete} disabled={busy === 'delete'}>
                    {busy === 'delete' ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />} Delete permanently
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {verifyOpen && (
        <VerifyPaymentDialog
          row={row}
          onClose={() => setVerifyOpen(false)}
          onDone={() => {
            setVerifyOpen(false)
            refresh()
            onClose()
          }}
        />
      )}

      {preview && (
        <div
          className="doc-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={preview.label}
          onClick={(e) => {
            e.stopPropagation()
            setPreview(null)
          }}
        >
          <button
            type="button"
            className="doc-lightbox-close"
            onClick={(e) => {
              e.stopPropagation()
              setPreview(null)
            }}
            aria-label="Close preview"
          >
            <X size={20} />
          </button>
          <figure className="doc-lightbox-fig" onClick={(e) => e.stopPropagation()}>
            <img src={preview.url} alt={preview.label} />
            <figcaption>{preview.label}</figcaption>
          </figure>
        </div>
      )}
    </div>
  )
}