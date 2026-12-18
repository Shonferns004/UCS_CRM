import { SECTIONS } from './formConfig.js'

export function todayISO() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function buildInitialValues() {
  const values = {}
  SECTIONS.forEach((section) => {
    ;(section.fields || []).forEach((f) => {
      if (f.autoToday) values[f.id] = todayISO()
      else if (f.type === 'checkboxes') values[f.id] = []
      else if (f.type === 'checkbox') values[f.id] = false
      else values[f.id] = ''
    })
  })
  values.planQuantity = 1
  return values
}

const PLAN_ADD = {
  Daily: { days: 1 },
  Monthly: { months: 1 },
  Quarterly: { months: 3 },
  'Half-Yearly': { months: 6 },
  Annual: { months: 12 },
  Yearly: { months: 12 }
}

export const PLAN_QUANTITY = {
  Daily: { label: 'Number of days', unit: 'day' },
  Monthly: { label: 'Number of months', unit: 'month' },
  Quarterly: { label: 'Number of quarters', unit: 'quarter' },
  'Half-Yearly': { label: 'Number of half-years', unit: 'half-year' },
  Annual: { label: 'Number of years', unit: 'year' },
  Yearly: { label: 'Number of years', unit: 'year' }
}

function toISODate(d) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function computeEndDate(startDate, plan, quantity = 1) {
  if (!startDate || !plan) return ''
  const rule = PLAN_ADD[plan]
  if (!rule) return ''
  const count = Math.max(1, Math.floor(Number(quantity) || 1))
  const d = new Date(startDate + 'T00:00:00')
  if (rule.days) {
    d.setDate(d.getDate() + rule.days * count)
    return toISODate(d)
  }
  const months = rule.months * count
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + months)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  d.setDate(Math.min(day, last))
  return toISODate(d)
}

export function formatDate(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

export function formatINR(n) {
  const num = Number(n)
  if (Number.isNaN(num)) return '—'
  return `Rs. ${num.toLocaleString('en-IN')}`
}

export function planQuantityOf(row) {
  const rawData = row && typeof row === 'object' ? row.data : null
  const raw = rawData && typeof rawData === 'object'
    ? rawData.planQuantity
    : row?.planQuantity ?? row?.plan_quantity
  const qty = Number(raw)
  return Number.isFinite(qty) && qty > 1 ? Math.floor(qty) : 1
}

export function planDisplayName(input, quantity) {
  if (typeof input === 'string') {
    const qty = Number(quantity)
    return Number.isFinite(qty) && qty > 1 ? `${input} × ${Math.floor(qty)}` : input
  }
  const plan = input?.membership_type || input?.membershipType || ''
  if (!plan) return '—'
  const qty = planQuantityOf(input)
  return qty > 1 ? `${plan} × ${qty}` : plan
}
