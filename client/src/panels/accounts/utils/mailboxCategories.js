// Gmail-style inbox category tabs shared by the Accounts and Social mailbox UIs.
export const MAILBOX_CATEGORIES = [
  { id: 'primary', label: 'Primary' },
  { id: 'promotions', label: 'Promotions' },
  { id: 'social', label: 'Social' },
  { id: 'updates', label: 'Updates' },
  { id: 'forums', label: 'Forums' },
  { id: 'purchases', label: 'Purchases' },
]

export const EMPTY_MAILBOX_CATEGORY_COUNTS = {
  primary: 0,
  promotions: 0,
  social: 0,
  updates: 0,
  forums: 0,
  purchases: 0,
}

export function mailboxCategoryLabel(id) {
  const key = String(id || '').trim().toLowerCase()
  return MAILBOX_CATEGORIES.find((item) => item.id === key)?.label || 'Primary'
}
