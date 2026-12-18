// Human plan label with custom duration: "Monthly × 2", "Daily × 5".
// The stored membership_type stays the base plan (Monthly, Daily, ...) so all
// duration and renewal maths keep working; planQuantity lives in data JSON.
export function planQuantityOf(row) {
  const rawData = row && typeof row === 'object' ? row.data : null
  const raw = rawData && typeof rawData === 'object'
    ? rawData.planQuantity
    : row?.planQuantity ?? row?.plan_quantity
  const qty = Number(raw)
  return Number.isFinite(qty) && qty > 1 ? Math.floor(qty) : 1
}

export function planLabel(row) {
  const plan = row?.membership_type || row?.membershipType || ''
  if (!plan) return ''
  const qty = planQuantityOf(row)
  return qty > 1 ? `${plan} × ${qty}` : plan
}
