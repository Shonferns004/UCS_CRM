import { api } from './auth'

export async function getTransferredLeads(ngoId) {
  const params = ngoId ? `?ngo_id=${ngoId}` : ''
  return api(`/fro/transferred-leads${params}`, { _prefix: 'ucs' })
}

export async function getMyDonors(status, statusGroup, options = {}) {
  const params = new URLSearchParams();
  if (statusGroup) params.set('status_group', statusGroup);
  else if (status) params.set('status', status);
  if (options.verifiedOnly) params.set('verified_only', 'true');
  if (options.period) params.set('period', options.period);
  if (options.activeOnly) params.set('active_only', 'true');
  if (options.inactiveOnly) params.set('inactive_only', 'true');
  if (options.newOnly) params.set('new_only', 'true');
  if (options.oldOnly) params.set('old_only', 'true');
  if (options.highTierOnly) params.set('high_tier_only', 'true');
  if (options.donationStatus) params.set('donation_status', options.donationStatus);
  if (options.donationCategory) params.set('donation_category', options.donationCategory);
  if (options.donationFrequency) params.set('donation_frequency', options.donationFrequency);
  if (options.includeSuppressed) params.set('include_suppressed', 'true');
  // Donor-book mode: every allotted donor, not just the pending queue.
  if (options.allStatuses) params.set('all_statuses', 'true');
  if (options.station) params.set('station', options.station);
  if (options.ngoId) params.set('ngo_id', options.ngoId);
  if (options.limit) params.set('limit', options.limit);
  if (options.offset != null) params.set('offset', options.offset);
  const qs = params.toString();
  return api(`/fro/donors${qs ? '?' + qs : ''}`, { _prefix: 'ucs' })
}

// Backend-authoritative "current donor" for the controlled queue. Returns a
// SINGLE donor (the next one the backend chose) plus durable progress, never a
// list ΓÇö so the front-end cannot pick or skip the next donor itself.
export async function getQueueCurrent(options = {}) {
  const params = new URLSearchParams();
  if (options.newOnly) params.set('new_only', 'true');
  if (options.oldOnly) params.set('old_only', 'true');
  if (options.highTierOnly) params.set('high_tier_only', 'true');
  if (options.donationStatus) params.set('donation_status', options.donationStatus);
  if (options.donationCategory) params.set('donation_category', options.donationCategory);
  if (options.station) params.set('station', options.station);
  if (options.ngoId) params.set('ngo_id', options.ngoId);
  const qs = params.toString();
  return api(`/fro/queue/current${qs ? '?' + qs : ''}`, { _prefix: 'ucs' })
}

export async function getDonorDetail(donorId, ngoId) {
  const params = ngoId ? `?ngo_id=${ngoId}` : ''
  return api(`/fro/donors/${donorId}/logs${params}`, { _prefix: 'ucs' })
}

export async function updateDonorStatus(donorId, data) {
  return api(`/fro/donors/${donorId}/status`, { method: 'PUT', body: JSON.stringify(data), _prefix: 'ucs' })
}

export async function updateDonorType(donorId, donorType) {
  return api(`/fro/donors/${donorId}/donor-type`, { method: 'PUT', body: JSON.stringify({ donor_type: donorType }), _prefix: 'ucs' })
}

export async function addDonorLog(donorId, data, opts = {}) {
  return api(`/fro/donors/${donorId}/logs`, { method: 'POST', body: JSON.stringify(data), _prefix: 'ucs', ...opts })
}

export async function scheduleContact(donorId, data) {
  return api(`/fro/donors/${donorId}/schedule`, { method: 'POST', body: JSON.stringify(data), _prefix: 'ucs' })
}

export async function getDonorDonations(donorId, ngoId, period) {
  const params = new URLSearchParams();
  if (ngoId) params.set('ngo_id', ngoId);
  if (period) params.set('period', period);
  // The endpoint defaults to a short activity preview. The donation modal needs
  // the full history so its rows always match the donor's donation count.
  params.set('limit', '1000');
  params.set('page_size', '1000');
  return api(`/fro/donors/${donorId}/donations?${params}`, { _prefix: 'ucs' })
}

export async function uploadPaymentScreenshot(fileBase64, mimeType, opts = {}) {
  return api('/fro/upload-payment-screenshot', { method: 'POST', body: JSON.stringify({ file_base64: fileBase64, mime_type: mimeType }), _prefix: 'ucs', ...opts })
}

// The panel holds a full-screen skeleton on this call, so it uses a much shorter
// timeout than the 120s default. A queued-out dashboard should surface as a
// failed load the FRO can retry, not two minutes of an ambiguous shimmer.
// window ('1' | '2' | '3' | '6' | '8' | '12' - last N months) scopes the
// active/inactive donor split; omitted means the backend default (12 months).
// ngo_id narrows the donor counts to one allotted NGO.
export async function getMyDashboard(activeWindow, ngoId) {
  const params = new URLSearchParams()
  if (activeWindow) params.set('activeWindow', activeWindow)
  if (ngoId) params.set('ngo_id', ngoId)
  const qs = params.toString() ? `?${params}` : ''
  return api(`/fro/dashboard${qs}`, { _prefix: 'ucs', timeout: 20000 })
}

// Roster behind a dashboard count: status = 'active' | 'inactive' | 'total'
// (FY lifetime donors); window is the last-N-months split (ignored for total).
export async function getFroDonorList(status, windowN) {
  const params = new URLSearchParams({ status, window: String(windowN || 12) })
  return api(`/fro/dashboard/donors?${params}`, { _prefix: 'ucs', timeout: 20000 })
}

export async function getMyAllotmentSummary(month, batch, opts = {}) {
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  if (batch === 'new' || batch === 'old') params.set('batch', batch);
  if (opts.ngoId) params.set('ngo_id', opts.ngoId);
  if (opts.station && opts.station !== 'all') params.set('station', opts.station);
  if (opts.actor === 'self') params.set('actor', 'self');
  const qs = params.toString();
  return api(`/fro/allotment-summary${qs ? '?' + qs : ''}`, { _prefix: 'ucs' })
}

export async function getMyPerformance() {
  return api('/fro/my-performance', { _prefix: 'ucs' })
}

export async function getMyCollections(ngoId, month) {
  const params = new URLSearchParams();
  if (ngoId) params.set('ngo_id', ngoId);
  if (month && month !== 'current') params.set('month', month);
  const qs = params.toString() ? `?${params}` : '';
  return api(`/fro/dashboard/collections${qs}`, { _prefix: 'ucs' })
}

// Team-wise collection board for the Collection Race popup - the same card the
// NGO-admin dashboard shows, from the same backend service.
//
// The window is chosen by `period` (today / week / month) rather than by sending
// from/to dates: the server owns "today" in IST, so a client in another timezone
// cannot shift the board's day boundary. It also resolves the viewer's own team so
// the card can flag their lane.
export async function getFroTeamCollection(period) {
  const params = new URLSearchParams();
  if (period) params.set('period', period);
  const qs = params.toString() ? `?${params}` : '';
  return api(`/fro/dashboard/team-collection${qs}`, { _prefix: 'ucs' })
}

export async function getSuspenseReceipts() {
  return api('/fro/dashboard/suspense', { _prefix: 'ucs' })
}

export async function claimSuspenseReceipt(receiptId, data) {
  const body = data ? JSON.stringify(data) : '{}'
  return api(`/fro/dashboard/suspense/${receiptId}/claim`, { method: 'POST', body, _prefix: 'ucs' })
}

export async function getMyHistory() {
  return api('/fro/history', { _prefix: 'ucs' })
}

export async function requestMoreData(message) {
  return api('/fro/request-data', { method: 'POST', body: JSON.stringify({ message }), _prefix: 'ucs' })
}

export async function getScheduled() {
  return api('/fro/scheduled', { _prefix: 'ucs' })
}

export async function getCallbacks() {
  return api('/fro/callbacks', { _prefix: 'ucs' })
}

export async function getPromises() {
  return api('/fro/promises', { _prefix: 'ucs' })
}

export async function getOverdue() {
  return api('/fro/overdue', { _prefix: 'ucs' })
}

export async function getMyLeadLoans() {
  return api('/fro/lead-loans', { _prefix: 'ucs' })
}

// Donor-level borrowed rows for the Follow Ups / Overdue lists.
export async function getMyLeadLoanItems() {
  return api('/fro/lead-loans/items', { _prefix: 'ucs' })
}

export async function markDonorSeen(donorId, ngoId) {
  const body = ngoId ? JSON.stringify({ ngo_id: ngoId }) : '{}'
  return api(`/fro/donors/${donorId}/mark-seen`, { method: 'PUT', body, _prefix: 'ucs' })
}

export async function reportMissedSchedule(donorId, ngoId, scheduledAt) {
  return api('/fro/report-missed', { method: 'POST', body: JSON.stringify({ donor_id: donorId, ngo_id: ngoId, scheduled_at: scheduledAt }), _prefix: 'ucs' })
}

export async function getMyDataRequests() {
  return api('/fro/database-requests', { _prefix: 'ucs' })
}

export async function getFollowUps() {
  return api('/fro/follow-ups', { _prefix: 'ucs' })
}

export async function getLeadStats(month) {
  const params = month ? `?month=${month}` : ''
  return api(`/fro/lead-stats${params}`, { _prefix: 'ucs' })
}

export async function getMonthlyDonors(month) {
  const params = month ? `?month=${month}` : ''
  return api(`/fro/monthly-donors${params}`, { _prefix: 'ucs' })
}

export async function getDonorHistory(donorId, period) {
  const params = period ? `?period=${period}` : ''
  return api(`/fro/donors/${donorId}/history${params}`, { _prefix: 'ucs' })
}

export async function getMyStations() {
  return api('/fro/my-stations', { _prefix: 'ucs' })
}

// State of the admin's "Hide Old Donors" switch. Used only to explain the
// missing old-station leads - it carries no donor data.
export async function getDataVisibility() {
  return api('/fro/data-visibility', { _prefix: 'ucs' })
}

export async function searchDonorsByMobile(q, opts = {}) {
  const params = new URLSearchParams({ q });
  if (opts.disposed) params.set('disposed', 'true');
  // Send the station/NGO the FRO is currently looking at. Without these the
  // backend searches every station the FRO holds, so a FRO viewing AOD-7 saw
  // AOD-5 donors labelled with their own station.
  if (opts.station) params.set('station', opts.station);
  if (opts.ngoId) params.set('ngo_id', opts.ngoId);
  return api(`/fro/search-donors?${params}`, { _prefix: 'ucs' })
}

export async function getMyDisposedLeads(opts = {}) {
  const params = new URLSearchParams();
  if (opts.station) params.set('station', opts.station);
  if (opts.ngoId) params.set('ngo_id', opts.ngoId);
  if (opts.allMonths) params.set('all_months', 'true');
  // Whole-station history (all agents), used when the station's old data is
  // finished so the FRO sees every donor's history, not just their own calls.
  if (opts.stationWide && opts.station) params.set('station_wide', 'true');
  // Every donor in the FRO's current station scope (all agents, pending included).
  if (opts.scopeWide) params.set('scope_wide', 'true');
  // Every donor in the station, not only dispositioned ones (empty-queue fallback).
  if (opts.fullRoster && opts.station) params.set('full_roster', 'true');
  const qs = params.toString();
  return api(`/fro/my-disposed-leads${qs ? '?' + qs : ''}`, { _prefix: 'ucs' })
}

export async function searchSuspenseDonors(q) {
  return api(`/fro/suspense/donor-search?q=${encodeURIComponent(q)}`, { _prefix: 'ucs' })
}

export async function getFullDonorHistory(donorId, ngoId, unlockAll) {
  const params = new URLSearchParams();
  if (ngoId) params.set('ngo_id', ngoId);
  if (unlockAll) params.set('unlock_all', 'true');
  return api(`/fro/donors/${donorId}/full-history?${params}`, { _prefix: 'ucs' })
}

export async function getDonorReceipts(donorId, ngoId) {
  const params = ngoId ? `?ngo_id=${ngoId}` : ''
  return api(`/fro/donors/${donorId}/receipts${params}`, { _prefix: 'ucs' })
}

export async function getReactivatedDonors(period) {
  return api(`/fro/reactivated-donors?period=${period || 'today'}`, { _prefix: 'ucs' })
}
