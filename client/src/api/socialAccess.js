import { api } from './auth'

// Digital/Social head account access (WhatsApp + email sender assignments).
const call = (path, opts = {}) => api(path, { _prefix: 'ucs', ...opts })

export const fetchSocialAccess = () => call('/social-access/access')

export const fetchSocialTeam = () => call('/social-access/team')

export const fetchSocialAccounts = () => call('/social-access/accounts')

export const setSocialAccountMembers = (type, id, userIds) =>
  call(`/social-access/accounts/${encodeURIComponent(type)}/${encodeURIComponent(id)}/members`, {
    method: 'PUT',
    body: JSON.stringify({ user_ids: userIds }),
  })

// WhatsApp account management (reuses existing endpoints, head-only on server)
export const createWhatsAppAccount = (payload) =>
  call('/whatsapp/accounts', { method: 'POST', body: JSON.stringify(payload) })
export const updateWhatsAppAccount = (id, payload) =>
  call(`/whatsapp/accounts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) })
export const deleteWhatsAppAccount = (id) =>
  call(`/whatsapp/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' })

// Email sender management
export const createEmailSender = (payload) =>
  call('/accounts/bulk-email/senders', { method: 'POST', body: JSON.stringify(payload) })
export const updateEmailSender = (id, payload) =>
  call(`/accounts/bulk-email/senders/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) })
export const deleteEmailSender = (id) =>
  call(`/accounts/bulk-email/senders/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const testEmailSender = (id) =>
  call(`/accounts/bulk-email/senders/${encodeURIComponent(id)}/test`, { method: 'POST', body: JSON.stringify({}) })

// Email templates (shared read; head manages)
export const listEmailTemplates = () => call('/accounts/bulk-email/templates')
export const deleteEmailTemplate = (id) =>
  call(`/accounts/bulk-email/templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const createEmailTemplateForm = (formData) =>
  call('/accounts/bulk-email/templates', { method: 'POST', body: formData })
