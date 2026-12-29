import { api } from './auth'

// Social Panel → Master Lead Database (backend/routes/socialMasterLeadsRoutes.js)
const call = (path, opts) => api(path, { _prefix: 'ucs', ...opts })

const withQuery = (path, params = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value != null && value !== ''),
  ).toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

export const fetchMasterLeadsOverview = () =>
  call('/social/master-leads/overview', { cache: 'no-store' })

export const fetchMasterLeads = (params = {}) =>
  call(withQuery('/social/master-leads', params), { cache: 'no-store' })

export const fetchMasterLeadDetail = (id) =>
  call(`/social/master-leads/${id}`, { cache: 'no-store' })

export const syncMasterLeads = (source = 'all') =>
  call('/social/master-leads/sync', {
    method: 'POST',
    body: JSON.stringify({ source }),
    timeout: 600000,
  })
