import { useState, useEffect, useCallback, useRef } from 'react'
import * as XLSX from 'xlsx'
import { api } from '../../../api/auth'
import { toast } from '../../../components/Toast'
import BulkProgressModal from '../../accounts/components/BulkProgressModal'
import ConfirmBulkModal from '../../accounts/components/ConfirmBulkModal'
import TemplatePreview from '../../accounts/components/TemplatePreview'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b ?? {}), _prefix: 'ucs' })

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '')
  if (digits.length === 10) return '91' + digits
  if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.slice(1)
  return digits
}

function dedupeByPhone(rows) {
  const seen = new Set()
  return rows.filter((r) => {
    if (!r.phone || seen.has(r.phone)) return false
    seen.add(r.phone)
    return true
  })
}

const SITES = { google_maps: 'Google Maps', bing_search: 'Bing search', custom: 'Custom URL' }
const fmtDay = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`
}
const CAMPAIGN_STORAGE_KEY = 'wa_bulk_campaign_id'
const ACTIVE_CAMPAIGN_STATUSES = new Set(['queued', 'processing'])
const TERMINAL_CAMPAIGN_STATUSES = new Set(['completed', 'partial', 'failed', 'cancelled'])

function ChevronIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
}

export default function SocialBulkWhatsApp() {
  const [mode, setMode] = useState('sheet')
  const [accounts, setAccounts] = useState([])
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [ngos, setNgos] = useState([])
  const [selectedNgoId, setSelectedNgoId] = useState('')
  const [stations, setStations] = useState([])
  const [selectedStations, setSelectedStations] = useState([])
  const [stationSearch, setStationSearch] = useState('')
  const [loadingStations, setLoadingStations] = useState(false)
  const [fetchingRecipients, setFetchingRecipients] = useState(false)
  const [sheetFiles, setSheetFiles] = useState([])
  const fileRef = useRef(null)

  const [extractorLeads, setExtractorLeads] = useState([])
  const [extractorCounts, setExtractorCounts] = useState({ total: 0, used: 0, available: 0 })
  const [extractorSelected, setExtractorSelected] = useState([])
  const [extractorUsage, setExtractorUsage] = useState('unused')
  const [extractorSort, setExtractorSort] = useState('oldest')
  const [extractorSearch, setExtractorSearch] = useState('')
  const [extractorLoading, setExtractorLoading] = useState(false)

  const [templates, setTemplates] = useState([])
  const [selectedTemplate, setSelectedTemplate] = useState('')
  const [templateLang, setTemplateLang] = useState('en')
  const [variables, setVariables] = useState('')

  const [recipients, setRecipients] = useState([])
  const [recipientSearch, setRecipientSearch] = useState('')
  const [selectedRecipients, setSelectedRecipients] = useState([])
  const [keepCount, setKeepCount] = useState('')
  const [testNumber, setTestNumber] = useState('')
  const [testName, setTestName] = useState('Test')
  const [confirmBulk, setConfirmBulk] = useState({ visible: false, donorCount: 0 })

  const [bulkState, setBulkState] = useState({ active: false, status: 'queued', total: 0, sent: 0, failed: 0, unknown: 0, currentBatch: 0, totalBatches: 0, results: [], previousBatches: [] })
  const [activeCampaignId, setActiveCampaignId] = useState(null)
  const [progressHidden, setProgressHidden] = useState(false)
  const [statusSummary, setStatusSummary] = useState({})
  const [healthModal, setHealthModal] = useState(false)
  const [healthData, setHealthData] = useState(null)
  const [previewModalOpen, setPreviewModalOpen] = useState(false)
  const [loadingFailed, setLoadingFailed] = useState(false)
  const [dismissedFailedByAccount, setDismissedFailedByAccount] = useState(() => {
    try { return JSON.parse(localStorage.getItem('wa_failed_banner_dismissed_v1') || '{}') || {} }
    catch { return {} }
  })
  const pollTimer = useRef(null)
  const campaignIdRef = useRef(null)

  const hideFailedBannerFor = useCallback((accountId, count) => {
    if (!accountId) return
    setDismissedFailedByAccount((prev) => {
      const next = { ...prev, [String(accountId)]: Number(count) || 0 }
      try { localStorage.setItem('wa_failed_banner_dismissed_v1', JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [])

  const loadDeliveryStatuses = async (accountId = selectedAccountId) => {
    if (!accountId) {
      setStatusSummary({})
      return
    }
    try {
      const qs = `?accountId=${encodeURIComponent(accountId)}`
      const summary = await apiGet(`/whatsapp/bulk/statuses${qs}&summary=1`)
      setStatusSummary(summary?.counts || {})
    } catch { /* ignore */ }
  }

  const stopPolling = () => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current)
      pollTimer.current = null
    }
  }

  const applyCampaignProgress = (data) => {
    const progress = data?.progress || {}
    const campaign = data?.campaign || {}
    setBulkState({
      active: ACTIVE_CAMPAIGN_STATUSES.has(campaign.status),
      status: campaign.status || 'queued',
      total: progress.total || campaign.total_count || 0,
      sent: progress.sent || 0,
      failed: progress.failed || 0,
      unknown: progress.unknown || 0,
      currentBatch: progress.currentBatch || 0,
      totalBatches: progress.totalBatches || 0,
      results: Array.isArray(progress.results) ? progress.results : [],
      previousBatches: Array.isArray(progress.previousBatches) ? progress.previousBatches : [],
    })
  }

  const finalizeCampaign = (data) => {
    const campaign = data?.campaign || {}
    const retryable = Array.isArray(data?.retryableRecipients)
      ? data.retryableRecipients.filter((r) => campaign.status !== 'cancelled' || r.status !== 'pending')
      : []
    if (retryable.length) {
      setRecipients((prev) => {
        const byPhone = new Map(retryable.map((r) => [String(r.phone), r]))
        const kept = prev
          .filter((r) => byPhone.has(String(r.phone)))
          .map((r) => ({ ...r, failed: true, retryFailed: true, error: byPhone.get(String(r.phone))?.error || '' }))
        const seen = new Set(kept.map((r) => String(r.phone)))
        retryable.forEach((r) => {
          if (seen.has(String(r.phone))) return
          kept.push({
            name: r.name || r.phone,
            phone: r.phone,
            station: '',
            ngo: '',
            source: 'failed',
            valid: true,
            failed: true,
            retryFailed: true,
            error: r.error || '',
          })
        })
        return kept
      })
      setSelectedRecipients([])
    }
    setActiveCampaignId(null)
    campaignIdRef.current = null
    localStorage.removeItem(CAMPAIGN_STORAGE_KEY)
    stopPolling()
    if (campaign.account_id) loadDeliveryStatuses(campaign.account_id)
    const sent = campaign.sent_count || 0
    const failed = campaign.failed_count || 0
    const unknown = campaign.unknown_count || 0
    if (campaign.status === 'cancelled') toast('info', `Campaign cancelled. ${sent} sent, ${failed} failed`)
    else toast(failed || unknown ? 'warning' : 'success', `Bulk send ${campaign.status}. ${sent} sent, ${failed} failed${unknown ? `, ${unknown} need review` : ''}`)
  }

  const pollCampaign = (id) => {
    stopPolling()
    campaignIdRef.current = id
    setActiveCampaignId(id)
    let pollFailed = false
    const tick = async () => {
      let data
      try {
        data = await apiGet(`/whatsapp/campaigns/${id}/progress`)
        pollFailed = false
      } catch (e) {
        if (!pollFailed) toast('error', e?.message || 'Could not load campaign progress')
        pollFailed = true
        pollTimer.current = setTimeout(tick, 5000)
        return
      }
      applyCampaignProgress(data)
      const status = data?.campaign?.status
      if (TERMINAL_CAMPAIGN_STATUSES.has(status)) {
        finalizeCampaign(data)
        return
      }
      if (status === 'interrupted') {
        setActiveCampaignId(id)
        setProgressHidden(false)
        return
      }
      pollTimer.current = setTimeout(tick, 3000)
    }
    tick()
  }

  useEffect(() => {
    let cancelled = false
    const attach = async () => {
      try {
        let id = localStorage.getItem(CAMPAIGN_STORAGE_KEY)
        let data = id ? await apiGet(`/whatsapp/campaigns/${id}/progress`).catch(() => null) : null
        let status = data?.campaign?.status
        if (!data || (!ACTIVE_CAMPAIGN_STATUSES.has(status) && status !== 'interrupted')) {
          if (id) localStorage.removeItem(CAMPAIGN_STORAGE_KEY)
          const active = await apiGet('/whatsapp/campaigns?active=1').catch(() => [])
          const row = Array.isArray(active) ? active[0] : null
          id = row?.id || null
          data = id ? await apiGet(`/whatsapp/campaigns/${id}/progress`).catch(() => null) : null
          status = data?.campaign?.status
        }
        if (cancelled || !id || !data) return
        if (!ACTIVE_CAMPAIGN_STATUSES.has(status) && status !== 'interrupted') return
        localStorage.setItem(CAMPAIGN_STORAGE_KEY, id)
        applyCampaignProgress(data)
        if (ACTIVE_CAMPAIGN_STATUSES.has(status)) pollCampaign(id)
        else {
          campaignIdRef.current = id
          setActiveCampaignId(id)
          setProgressHidden(false)
        }
      } catch { /* no active campaign */ }
    }
    attach()
    return () => {
      cancelled = true
      stopPolling()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    apiGet('/whatsapp/accounts').then((data) => {
      const list = Array.isArray(data) ? data : []
      setAccounts(list)
      const def = list.find((a) => a.is_default && a.is_active) || list.find((a) => a.is_active) || list[0]
      if (def) {
        setSelectedAccountId(def.id)
        setSelectedTemplate(def.template_name || '')
        setTemplateLang(def.template_language || 'en')
      }
    }).catch(() => {})
    apiGet('/whatsapp/bulk/ngos').then((data) => setNgos(Array.isArray(data) ? data : [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (selectedAccountId) loadDeliveryStatuses(selectedAccountId)
  }, [selectedAccountId])

  useEffect(() => {
    if (!selectedAccountId) return
    const acc = accounts.find((a) => a.id === selectedAccountId)
    if (acc) {
      if (acc.template_name) setSelectedTemplate(acc.template_name)
      if (acc.template_language) setTemplateLang(acc.template_language)
    }
    apiGet(`/whatsapp/templates?accountId=${selectedAccountId}`).then((data) => {
      const list = Array.isArray(data) ? data : []
      setTemplates(list)
      if (!selectedTemplate && list.length) setSelectedTemplate(list[0].name)
    }).catch(() => {})
  }, [selectedAccountId, accounts])

  useEffect(() => {
    const tpl = templates.find((t) => t.name === selectedTemplate)
    if (!tpl) return
    const body = (tpl.components || []).find((c) => String(c.type || '').toUpperCase() === 'BODY')?.text || ''
    const count = (body.match(/\{\{\d+\}\}/g) || []).length
    if (count === 0) setVariables('')
    else setVariables(Array(count).fill('{{name}}').join(', '))
  }, [selectedTemplate, templates])

  useEffect(() => {
    if (mode === 'station' && selectedNgoId) loadStations(selectedNgoId)
  }, [mode, selectedNgoId])

  useEffect(() => {
    if (mode !== 'extractor') return undefined
    const timer = setTimeout(() => { void loadExtractorLeads() }, 350)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, extractorUsage, extractorSort, extractorSearch])

  const loadStations = async (ngoId) => {
    setLoadingStations(true)
    try {
      const qs = ngoId ? `?ngo_id=${encodeURIComponent(ngoId)}` : ''
      const data = await apiGet(`/whatsapp/bulk/stations${qs}`)
      setStations(Array.isArray(data) ? data : [])
    } catch { setStations([]) } finally { setLoadingStations(false) }
  }

  const handleSheetFiles = async (files) => {
    const fileList = Array.from(files || [])
    if (!fileList.length) return
    setSheetFiles(fileList.map((f) => f.name))
    const allRows = []
    for (const file of fileList) {
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true })
      const sourceRows = wb.SheetNames.map((sn) => XLSX.utils.sheet_to_json(wb.Sheets[sn], { defval: '', raw: false })).find((r) => r.length > 0) || []
      const rows = sourceRows.map((row, index) => {
        const keys = Object.keys(row)
        const nameKey = keys.find((k) => /name/i.test(k))
        let phoneKey = keys.find((k) => /phone|mobile|contact|cell/i.test(k))
        if (!phoneKey && keys.length === 1) phoneKey = keys[0]
        if (!phoneKey) {
          const candidate = keys.find((k) => normalizePhone(row[k]).length >= 10)
          if (candidate) phoneKey = candidate
        }
        const stationKey = keys.find((k) => /station/i.test(k))
        const ngoKey = keys.find((k) => /ngo|project/i.test(k))
        const phone = normalizePhone(phoneKey ? row[phoneKey] : '')
        const rawName = nameKey ? String(row[nameKey] || '').trim() : ''
        return {
          name: rawName || (phone ? `Recipient ${index + 1}` : 'Unknown'),
          phone,
          station: stationKey ? String(row[stationKey] || '').trim() : '',
          ngo: ngoKey ? String(row[ngoKey] || '').trim() : '',
          source: 'sheet',
          valid: phone.length >= 10,
        }
      }).filter((r) => r.phone)
      allRows.push(...rows)
    }
    setRecipients(dedupeByPhone(allRows))
    setSelectedRecipients([])
  }

  const fetchStationRecipients = async () => {
    if (!selectedStations.length) return
    setFetchingRecipients(true)
    try {
      const all = []
      for (const st of selectedStations) {
        const data = await apiGet(`/whatsapp/bulk/donors-by-station?station=${encodeURIComponent(st)}&ngo_id=${selectedNgoId}`)
        const list = Array.isArray(data) ? data : []
        list.forEach((d) => {
          const phone = normalizePhone(d.donor_mobile || d.donor_mobile_2 || '')
          if (!phone) return
          all.push({
            name: d.donor_name || 'Unknown',
            phone,
            station: d.station || st,
            ngo: d.ngo_name || '',
            source: 'station',
            valid: phone.length >= 10,
          })
        })
      }
      setRecipients(dedupeByPhone(all))
      setSelectedRecipients([])
    } catch (e) { toast('error', e?.message || 'Failed to fetch recipients') } finally { setFetchingRecipients(false) }
  }

  const loadExtractorLeads = async () => {
    setExtractorLoading(true)
    try {
      const params = new URLSearchParams()
      if (extractorSearch.trim()) params.set('q', extractorSearch.trim())
      params.set('onlyUnused', extractorUsage === 'unused' ? 'true' : 'false')
      params.set('usage', extractorUsage)
      params.set('sort', extractorSort)
      params.set('limit', '2000')
      const data = await apiGet(`/whatsapp/bulk/extractor-leads?${params.toString()}`)
      const list = Array.isArray(data?.leads) ? data.leads : []
      const fresh = list.filter((lead) => !lead.used)
      setExtractorLeads(list)
      setExtractorCounts(data?.counts || { total: 0, used: 0, available: 0 })
      setExtractorSelected(extractorUsage === 'used' ? [] : fresh.slice(0, 500).map((lead) => lead.id))
    } catch (e) { toast('error', e?.message || 'Failed to load extractor leads') } finally { setExtractorLoading(false) }
  }

  const fetchExtractorRecipients = () => {
    const chosen = extractorLeads.filter((lead) => extractorSelected.includes(lead.id) && !lead.used)
    if (chosen.length === 0) {
      toast('error', 'Select at least one unused lead')
      return
    }
    const rows = chosen.map((lead) => ({
      name: lead.displayName,
      phone: normalizePhone(lead.phone),
      station: '',
      ngo: '',
      source: 'extractor',
      extractorLeadId: lead.id,
      ngoId: '',
      valid: true,
    }))
    setRecipients(dedupeByPhone(rows))
    setSelectedRecipients([])
    toast('success', `${rows.length} extractor lead(s) added to recipients`)
  }

  const loadFailedRecipients = async () => {
    if (!selectedAccountId) {
      toast('error', 'Select a WhatsApp account first')
      return
    }
    setLoadingFailed(true)
    try {
      const data = await apiGet(`/whatsapp/bulk/failed-recipients?accountId=${encodeURIComponent(selectedAccountId)}&limit=20000`)
      const rows = (Array.isArray(data?.rows) ? data.rows : []).map((row) => ({
        name: row.recipient_name || row.phone,
        phone: normalizePhone(row.phone),
        station: '',
        ngo: '',
        source: 'failed',
        valid: true,
        failed: true,
        retryFailed: true,
        error: row.failure_reason || 'Failed',
      })).filter((row) => row.phone)
      if (!rows.length) {
        toast('info', 'No failed recipients found for this account')
        return
      }
      setRecipients((prev) => {
        const byPhone = new Map(prev.map((r) => [String(r.phone), r]))
        rows.forEach((r) => byPhone.set(String(r.phone), { ...(byPhone.get(String(r.phone)) || {}), ...r }))
        return [...byPhone.values()]
      })
      setSelectedRecipients([])
      hideFailedBannerFor(selectedAccountId, statusSummary.failed)
      toast('success', `${rows.length} failed recipient(s) loaded with reason. Select the ones to send again.`)
    } catch (e) { toast('error', e?.message || 'Could not load failed recipients') } finally { setLoadingFailed(false) }
  }

  const exportFailed = () => {
    const failed = recipients.filter((r) => r.failed || !r.valid)
    if (!failed.length) return
    const headers = ['Name', 'Phone', 'Station', 'NGO', 'Source', 'Error']
    const lines = [headers.join(',')]
    failed.forEach((r) => lines.push([r.name, r.phone, r.station || '', r.ngo || '', r.source || '', r.error || ''].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')))
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'whatsapp-bulk-failed.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const validRecipients = recipients.filter((r) => r.valid)

  const handleSendAll = () => {
    if (validRecipients.length === 0) {
      toast('error', 'No valid recipients')
      return
    }
    setConfirmBulk({ visible: true, donorCount: validRecipients.length })
  }

  const handleConfirmBulkSend = async () => {
    setConfirmBulk({ visible: false, donorCount: 0 })
    const paramsArr = variables.split(',').map((v) => v.trim()).filter(Boolean)
    const selectedTpl = templates.find((t) => t.name === selectedTemplate)
    const headerComp = (selectedTpl?.components || []).find((c) => String(c.type || '').toUpperCase() === 'HEADER')
    const headerImageUrl = (headerComp?.format === 'IMAGE' || headerComp?.format === 'DOCUMENT') ? (headerComp?.example?.header_handle?.[0] || '') : ''
    const headerFormat = headerComp?.format || 'IMAGE'
    const queuedRecipients = validRecipients.map((r) => ({
      phone: r.phone,
      name: r.name,
      parameters: paramsArr.map((v) => (v === '{{name}}' ? r.name : v)),
      extractorLeadId: r.extractorLeadId || null,
      ngoId: r.ngoId || null,
      retryFailed: Boolean(r.retryFailed),
    }))
    try {
      const campaign = await apiPost('/whatsapp/campaigns', {
        name: `Bulk - ${accounts.find((a) => String(a.id) === String(selectedAccountId))?.name || 'WhatsApp'} - ${new Date().toISOString().slice(0, 10)}`,
        accountId: selectedAccountId,
        templateName: selectedTemplate,
        templateLang,
        headerImageUrl,
        headerFormat,
        recipients: queuedRecipients,
      })
      if (!campaign?.id) throw new Error(campaign?.message || 'Could not start the campaign')
      if (campaign.skippedUsed > 0) toast('warning', `${campaign.skippedUsed} number(s) were already messaged before and were skipped.`)
      localStorage.setItem(CAMPAIGN_STORAGE_KEY, campaign.id)
      setProgressHidden(false)
      setBulkState({
        active: true, status: 'queued', total: campaign.total || queuedRecipients.length,
        sent: 0, failed: 0, unknown: 0, currentBatch: 0,
        totalBatches: Math.ceil(queuedRecipients.length / 5), results: [], previousBatches: [],
      })
      pollCampaign(campaign.id)
    } catch (e) { toast('error', e?.message || 'Could not start the campaign') }
  }

  const handleCancelCampaign = async () => {
    const id = campaignIdRef.current || activeCampaignId
    if (!id) return
    try {
      await apiPost(`/whatsapp/campaigns/${id}/cancel`, {})
      toast('info', 'Cancelling after the current batch...')
    } catch (e) { toast('error', e?.message || 'Could not cancel the campaign') }
  }

  const handleResumeCampaign = async () => {
    const id = campaignIdRef.current || activeCampaignId
    if (!id) return
    try {
      await apiPost(`/whatsapp/campaigns/${id}/resume`, {})
      setProgressHidden(false)
      pollCampaign(id)
    } catch (e) { toast('error', e?.message || 'Could not resume the campaign') }
  }

  const selectedAccountName = accounts.find((a) => String(a.id) === String(selectedAccountId))?.name || ''
  const statusCounts = statusSummary
  const statusTotal = Object.values(statusCounts).reduce((sum, value) => sum + (Number(value) || 0), 0)
  const failedCount = Number(statusCounts.failed || 0)
  const failedDismissed = Number(dismissedFailedByAccount[String(selectedAccountId)] || 0)
  const filteredStations = stations.filter((s) => {
    const name = s.station || s.name || String(s)
    return name.toLowerCase().includes(stationSearch.trim().toLowerCase())
  })
  const selectedTpl = templates.find((t) => t.name === selectedTemplate)
  const previewComponents = selectedTpl?.components || []
  const previewHeader = previewComponents.find((c) => String(c.type || '').toUpperCase() === 'HEADER')
  const previewBody = previewComponents.find((c) => String(c.type || '').toUpperCase() === 'BODY')
  const previewFooter = previewComponents.find((c) => String(c.type || '').toUpperCase() === 'FOOTER')
  const previewButtons = (previewComponents.find((c) => String(c.type || '').toUpperCase() === 'BUTTONS')?.buttons) || []
  const previewHeaderImage = previewHeader?.format === 'IMAGE' ? (previewHeader?.example?.header_handle?.[0] || '') : ''
  const previewHeaderText = previewHeader?.format === 'TEXT' ? (previewHeader.text || '') : ''
  const fillSample = (value) => String(value || '').replace(/\{\{\s*\d+\s*\}\}/g, 'Sample')
  const previewBodyText = fillSample(previewBody?.text || '')
  const previewFooterText = fillSample(previewFooter?.text || '')
  const filteredRecipients = recipients.filter((r) => {
    const q = recipientSearch.trim().toLowerCase()
    if (!q) return true
    return [r.name, r.phone, r.station, r.source, r.error].some((v) => String(v || '').toLowerCase().includes(q))
  })
  const extractorSelectedUnused = extractorLeads.filter((lead) => extractorSelected.includes(lead.id) && !lead.used).length
  const allVisibleSelected = recipients.length > 0 && selectedRecipients.length === recipients.length
  const gotoRecipients = () => document.getElementById('bulkRecipientsCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="bulk-wa">
      {/* Delivery insights strip */}
      <section className="bulk-card bulk-insights" aria-label="Delivery Insights">
        <div className="bulk-insights-left">
          <div className="bulk-insights-title">
            <strong>Delivery Insights</strong>
            <span>{selectedAccountName || 'Select an account'}</span>
          </div>
          <div className="bulk-insight-pills">
            {[
              ['accepted', 'Accepted'],
              ['sent', 'Sent'],
              ['delivered', 'Delivered'],
              ['read', 'Read'],
              ['failed', 'Failed'],
            ].map(([key, label]) => (
              <span key={key} className={`bulk-stat-pill is-${key}`}>
                {label} <strong>{Number(statusCounts[key] || 0).toLocaleString('en-IN')}</strong>
              </span>
            ))}
          </div>
        </div>
        {failedCount > failedDismissed && (
          <button type="button" className="bulk-review-btn" onClick={loadFailedRecipients} disabled={loadingFailed}>
            <span aria-hidden="true">!</span>
            {loadingFailed ? 'Loading…' : `Review ${failedCount.toLocaleString('en-IN')} failures →`}
          </button>
        )}
      </section>

      {/* Setup + Preview */}
      <div className="bulk-split">
        <section className="bulk-card bulk-setup-card" aria-label="Account and Template Configuration">
          <div className="bulk-card-head">
            <div>
              <h2>Account &amp; Template Setup</h2>
              <p>Select sender WABA account, approved template, and merge variables.</p>
            </div>
            <button type="button" className="bulk-pill-btn" onClick={async () => {
              setHealthModal(true); setHealthData(null)
              try {
                const data = await apiGet(`/whatsapp/accounts/${selectedAccountId}/health`)
                setHealthData(data)
              } catch (e) { setHealthData({ error: e.message }) }
            }}>
              View Health
            </button>
          </div>
          <div className="bulk-form-grid">
            <label className="bulk-field bulk-col-2">
              <span>WHATSAPP ACCOUNT</span>
              <select className="bulk-input bulk-select" value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)}>
                {accounts.length === 0 && <option value="">No accounts</option>}
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.project})</option>)}
              </select>
            </label>
            <label className="bulk-field bulk-col-2">
              <span>TEMPLATE</span>
              <select className="bulk-input bulk-select" value={selectedTemplate} onChange={(e) => setSelectedTemplate(e.target.value)}>
                {templates.length === 0 && <option value={selectedTemplate}>{selectedTemplate || 'No templates loaded'}</option>}
                {templates.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
              </select>
            </label>
            <label className="bulk-field">
              <span>LANGUAGE</span>
              <input className="bulk-input" value={templateLang} onChange={(e) => setTemplateLang(e.target.value)} />
            </label>
            <label className="bulk-field">
              <span>VARIABLES (COMMA, USE {'{{name}}'})</span>
              <input className="bulk-input" placeholder="e.g. {{name}}" value={variables} onChange={(e) => setVariables(e.target.value)} />
            </label>
          </div>
          <div className="bulk-setup-foot">
            <button type="button" className="bulk-btn-soft" onClick={() => toast('success', 'Draft saved')}>Save draft</button>
            <button type="button" className="bulk-btn-primary" onClick={gotoRecipients}>
              Next: Choose recipients <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>

        <section className="bulk-card bulk-preview-card" aria-label="Template Preview">
          <div className="bulk-card-head bulk-preview-head">
            <h2>Template Preview</h2>
            <div className="bulk-preview-head-actions">
              <span className="bulk-tag">Approved · {templateLang || 'en'}</span>
              {selectedTpl && (
                <button type="button" className="bulk-btn-soft bulk-preview-open-btn" onClick={() => setPreviewModalOpen(true)}>
                  Full preview
                </button>
              )}
            </div>
          </div>
          <div className="bulk-preview-body">
            {selectedTpl ? (
              <div className="bulk-preview-viewport">
                <div className="wa-chat-bubble">
                  {previewHeaderImage && (
                    <div className="wa-chat-media"><img src={previewHeaderImage} alt="" /></div>
                  )}
                  {previewHeaderText && <div className="wa-chat-heading">{fillSample(previewHeaderText)}</div>}
                  <div className="wa-chat-text">{previewBodyText || 'No body text in this template.'}</div>
                  {previewFooterText && <div className="wa-chat-footer">{previewFooterText}</div>}
                  {previewButtons.length > 0 && (
                    <div className="wa-chat-buttons">
                      {previewButtons.slice(0, 2).map((b, i) => <span key={i}>{b.text || 'Button'}</span>)}
                      {previewButtons.length > 2 && <em>+{previewButtons.length - 2} more</em>}
                    </div>
                  )}
                  <div className="wa-chat-meta">12:00 <span>✓✓</span></div>
                </div>
                <div className="bulk-preview-fade" />
                <button type="button" className="bulk-preview-more" onClick={() => setPreviewModalOpen(true)}>
                  View full template preview →
                </button>
              </div>
            ) : (
              <div className="bulk-preview-empty">Choose a template to preview the message.</div>
            )}
          </div>
        </section>
      </div>

      {/* Recipients workspace */}
      <section id="bulkRecipientsCard" className="bulk-card bulk-recipients-card" aria-label="WhatsApp Recipients">
        <div className="bulk-source-tabs-row">
          <div className="bulk-source-tabs" role="tablist" aria-label="Recipient Source">
            <button type="button" role="tab" aria-selected={mode === 'sheet'} className={`bulk-source-tab${mode === 'sheet' ? ' is-active' : ''}`} onClick={() => setMode('sheet')}>Sheet Upload</button>
            <button type="button" role="tab" aria-selected={mode === 'station'} className={`bulk-source-tab${mode === 'station' ? ' is-active' : ''}`} onClick={() => setMode('station')}>Station / Donor</button>
            <button type="button" role="tab" aria-selected={mode === 'extractor'} className={`bulk-source-tab${mode === 'extractor' ? ' is-active' : ''}`} onClick={() => setMode('extractor')}>Extractor Leads</button>
          </div>
          <span className="bulk-rec-count">{recipients.length.toLocaleString('en-IN')} total · {validRecipients.length.toLocaleString('en-IN')} valid · {(recipients.length - validRecipients.length).toLocaleString('en-IN')} invalid</span>
        </div>

        {mode === 'sheet' && (
          <div className="bulk-dropzone">
            <div className="bulk-dropzone-left">
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" multiple hidden onChange={(e) => { if (e.target.files?.length) handleSheetFiles(e.target.files); e.target.value = '' }} />
              <button type="button" className="bulk-btn-outline" onClick={() => fileRef.current?.click()}>Choose Files</button>
              <span className="bulk-dropzone-files">{sheetFiles.length ? sheetFiles.join(', ') : 'No file chosen'}</span>
            </div>
            <span className="bulk-dropzone-hint">Upload sheet with Name and Phone columns. Accepted: .xlsx, .xls, .csv</span>
          </div>
        )}

        {mode === 'station' && (
          <div className="bulk-subpanel">
            <div className="bulk-form-grid">
              <label className="bulk-field">
                <span>NGO</span>
                <select className="bulk-input bulk-select" value={selectedNgoId} onChange={(e) => setSelectedNgoId(e.target.value)}>
                  <option value="">Select NGO</option>
                  {ngos.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <label className="bulk-field">
                <span>SEARCH STATION</span>
                <input className="bulk-input" value={stationSearch} onChange={(e) => setStationSearch(e.target.value)} placeholder="Search station..." />
              </label>
            </div>
            <div className="bulk-station-list">
              {filteredStations.length === 0 && <div className="bulk-empty-note">{loadingStations ? 'Loading stations…' : 'No stations found'}</div>}
              {filteredStations.map((s) => {
                const name = s.station || s.name || String(s)
                const count = s.donor_count ? Object.values(s.donor_count).reduce((a, b) => a + (Number(b) || 0), 0) : 0
                const checked = selectedStations.includes(name)
                return (
                  <label key={s.id || name} className="bulk-check-row">
                    <input type="checkbox" checked={checked} onChange={() => setSelectedStations((prev) => (checked ? prev.filter((x) => x !== name) : [...prev, name]))} />
                    <span>{name}</span>
                    <em>{count ? `${count} donors` : ''}</em>
                  </label>
                )
              })}
            </div>
            <div className="bulk-subpanel-foot">
              <button type="button" className="bulk-btn-primary" onClick={fetchStationRecipients} disabled={fetchingRecipients || !selectedStations.length}>
                {fetchingRecipients ? 'Fetching...' : 'Fetch Recipients'}
              </button>
              <span className="bulk-muted">{selectedStations.length} station(s) selected</span>
            </div>
          </div>
        )}

        {mode === 'extractor' && (
          <div className="bulk-subpanel">
            <div className="bulk-extractor-stats">
              <span>Total <strong>{extractorCounts.total}</strong></span>
              <span>Used <strong>{extractorCounts.used}</strong></span>
              <span>Available <strong>{extractorCounts.available}</strong></span>
              <div className="bulk-mode-toggle">
                {[['unused', 'Unused'], ['used', 'Used'], ['all', 'All']].map(([value, label]) => (
                  <button key={value} type="button" className={extractorUsage === value ? 'is-active' : ''} onClick={() => setExtractorUsage(value)}>{label}</button>
                ))}
              </div>
            </div>
            <div className="bulk-extractor-controls">
              <input className="bulk-input" type="search" placeholder="Search name, phone, address..." value={extractorSearch} onChange={(e) => setExtractorSearch(e.target.value)} />
              <select className="bulk-input bulk-select" value={extractorSort} onChange={(e) => setExtractorSort(e.target.value)}>
                <option value="oldest">Oldest first</option>
                <option value="newest">Newest first</option>
                <option value="score">AI score high</option>
              </select>
              <span className="bulk-muted">{extractorLoading ? 'Loading…' : `${extractorSelected.length} selected · ${extractorSelectedUnused} usable`}</span>
            </div>
            <div className="bulk-extractor-table">
              <table>
                <thead><tr><th /><th>Business</th><th>Phone</th><th>City</th><th>Status</th></tr></thead>
                <tbody>
                  {extractorLeads.slice(0, 200).map((lead) => (
                    <tr key={lead.id}>
                      <td><input type="checkbox" checked={extractorSelected.includes(lead.id)} onChange={() => setExtractorSelected((prev) => (prev.includes(lead.id) ? prev.filter((x) => x !== lead.id) : [...prev, lead.id]))} /></td>
                      <td>{lead.displayName || '—'}</td>
                      <td>{lead.phone}</td>
                      <td>{lead.city || lead.address || '—'}</td>
                      <td><span className={`bulk-mini-pill${lead.used ? ' is-red' : ' is-green'}`}>{lead.used ? 'Used' : 'Unused'}</span></td>
                    </tr>
                  ))}
                  {extractorLeads.length === 0 && !extractorLoading && <tr><td colSpan={5} className="bulk-empty-note">No leads match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="bulk-subpanel-foot">
              <button type="button" className="bulk-btn-primary" onClick={fetchExtractorRecipients} disabled={extractorSelectedUnused === 0}>Fetch Recipients</button>
              <span className="bulk-muted">Auto-refreshes as you change filters</span>
            </div>
          </div>
        )}

        {/* Recipient controls */}
        <div className="bulk-rec-controls">
          <div className="bulk-rec-controls-left">
            <input className="bulk-input bulk-rec-search" type="search" placeholder="Search recipients by name/phone/station..." value={recipientSearch} onChange={(e) => setRecipientSearch(e.target.value)} />
            <input className="bulk-input bulk-test-name" placeholder="Test" value={testName} onChange={(e) => setTestName(e.target.value)} />
            <input className="bulk-input bulk-test-phone" placeholder="Test phone" value={testNumber} onChange={(e) => setTestNumber(e.target.value)} />
            <button type="button" className="bulk-btn-soft" disabled={!testNumber} onClick={() => {
              const phone = normalizePhone(testNumber)
              if (!phone || phone.length < 10) { toast('error', 'Invalid phone'); return }
              const row = { name: testName || 'Test', phone, station: 'Test', ngo: '', source: 'manual', valid: true }
              setRecipients((prev) => dedupeByPhone([...prev, row]))
              setTestNumber('')
            }}>Add Test</button>
          </div>
          <div className="bulk-rec-controls-right">
            <input className="bulk-input bulk-keep-input" type="number" min="1" placeholder="Keep first N" value={keepCount} onChange={(e) => setKeepCount(e.target.value)} />
            <button type="button" className="bulk-btn-soft" disabled={!recipients.length || !keepCount} onClick={() => {
              const n = parseInt(keepCount, 10)
              if (!n || n < 1) return
              setRecipients((prev) => prev.slice(0, n))
              setSelectedRecipients([])
            }}>Keep First</button>
            <button type="button" className="bulk-btn-soft" disabled={!selectedRecipients.length} onClick={() => {
              setRecipients((prev) => prev.filter((r) => !selectedRecipients.includes(r.phone)))
              setSelectedRecipients([])
            }}>Remove Selected</button>
            <button type="button" className="bulk-btn-pill" disabled={!recipients.length || !selectedAccountId} onClick={async () => {
              try {
                const res = await apiPost('/whatsapp/validate-contacts', {
                  accountId: selectedAccountId,
                  phones: recipients.map((r) => r.phone),
                })
                const validSet = new Set((res.valid || []).map(String))
                setRecipients((prev) => prev.map((r) => ({ ...r, valid: validSet.has(String(r.phone)) })))
                if (res.validationUnavailable) toast('warning', `Validation unavailable (Meta): ${res.metaError || ''}. All recipients kept as valid.`)
                else toast('success', `${res.valid?.length || 0} WhatsApp-active, ${res.invalid?.length || 0} not on WhatsApp`)
              } catch (e) { toast('error', e.message || 'Validation failed') }
            }}>Validate WhatsApp</button>
            <button type="button" className="bulk-btn-outline" onClick={exportFailed} disabled={!recipients.length}>Export Failed/Invalid</button>
            <button type="button" className="bulk-btn-primary" onClick={handleSendAll} disabled={!validRecipients.length || bulkState.active || Boolean(activeCampaignId)}>
              {bulkState.active ? 'Sending...' : activeCampaignId ? 'Campaign in progress' : 'Send Bulk'}
            </button>
          </div>
        </div>

        {activeCampaignId && progressHidden && (
          <div className="bulk-inline-banner is-blue">
            <span>{bulkState.status === 'interrupted' ? 'Campaign paused — resume to continue sending' : `Sending in the background… ${bulkState.sent + bulkState.failed + bulkState.unknown}/${bulkState.total}`}</span>
            <button type="button" className="bulk-btn-outline" onClick={() => setProgressHidden(false)}>View progress</button>
          </div>
        )}

        {/* Recipients table */}
        <div className="bulk-table-wrap">
          <table className="bulk-table">
            <thead>
              <tr>
                <th className="bulk-th-check">
                  <input type="checkbox" checked={allVisibleSelected} onChange={(e) => {
                    if (e.target.checked) setSelectedRecipients(recipients.map((r) => r.phone))
                    else setSelectedRecipients([])
                  }} />
                </th>
                <th>Name</th>
                <th>Phone</th>
                <th>Station</th>
                <th>Source</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecipients.map((r) => (
                <tr key={r.phone} className={r.valid ? '' : 'is-invalid'}>
                  <td className="bulk-th-check">
                    <input type="checkbox" checked={selectedRecipients.includes(r.phone)} onChange={() => {
                      setSelectedRecipients((prev) => (prev.includes(r.phone) ? prev.filter((x) => x !== r.phone) : [...prev, r.phone]))
                    }} />
                  </td>
                  <td className="bulk-td-name">{r.name || r.phone}</td>
                  <td className="bulk-td-mono">{r.phone}</td>
                  <td className="bulk-td-soft">{r.station || '—'}</td>
                  <td className="bulk-td-mono bulk-td-soft">{r.source}</td>
                  <td>
                    {r.failed ? (
                      <>
                        <span className="bulk-mini-pill is-red">Failed</span>
                        {r.error && <div className="bulk-fail-reason">{r.error}</div>}
                      </>
                    ) : r.valid ? (
                      <span className="bulk-mini-pill is-green">Valid</span>
                    ) : (
                      <span className="bulk-mini-pill is-grey">Invalid</span>
                    )}
                  </td>
                </tr>
              ))}
              {filteredRecipients.length === 0 && (
                <tr><td colSpan={6} className="bulk-empty-note">No recipients loaded</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {previewModalOpen && selectedTpl && (
        <div className="bulk-modal-overlay" onClick={() => setPreviewModalOpen(false)}>
          <div className="bulk-modal bulk-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="bulk-modal-head">
              <h3>Template Preview · {selectedTpl.name}</h3>
              <button type="button" className="bulk-btn-soft" onClick={() => setPreviewModalOpen(false)}>Close</button>
            </div>
            <div className="bulk-preview-modal-body">
              <TemplatePreview template={selectedTpl} />
            </div>
          </div>
        </div>
      )}

      {healthModal && (
        <div className="bulk-modal-overlay" onClick={() => setHealthModal(false)}>
          <div className="bulk-modal" onClick={(e) => e.stopPropagation()}>
            <div className="bulk-modal-head"><h3>Account Health</h3><button type="button" className="bulk-btn-soft" onClick={() => setHealthModal(false)}>Close</button></div>
            <div className="bulk-modal-body">
              {!healthData ? <p>Loading...</p> : healthData.error ? <p className="bulk-error-text">{healthData.error}</p> : (
                <>
                  <div className="bulk-kv"><strong>Name:</strong> {healthData.account?.name}</div>
                  <div className="bulk-kv"><strong>Project:</strong> {healthData.account?.project}</div>
                  <div className="bulk-kv"><strong>Quality:</strong> {healthData.quality === 'UNKNOWN' ? 'UNKNOWN (Meta rating not available yet)' : healthData.quality}</div>
                  <div className="bulk-kv"><strong>Verified Name:</strong> {healthData.verifiedName}</div>
                  <div className="bulk-kv"><strong>Display Phone:</strong> {healthData.displayPhone || '—'}</div>
                  <div className="bulk-kv"><strong>Total Sent (tracked):</strong> {healthData.usage?.sent ?? 0}</div>
                  <div className="bulk-kv"><strong>Failed (tracked):</strong> {healthData.usage?.failed ?? 0}</div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmBulk.visible && (
        <ConfirmBulkModal
          visible={confirmBulk.visible}
          donorCount={confirmBulk.donorCount}
          onConfirm={handleConfirmBulkSend}
          onCancel={() => setConfirmBulk({ visible: false, donorCount: 0 })}
        />
      )}

      {activeCampaignId && !progressHidden && (
        <BulkProgressModal
          visible
          status={bulkState.status}
          total={bulkState.total}
          sent={bulkState.sent}
          failed={bulkState.failed}
          unknown={bulkState.unknown}
          currentBatch={bulkState.currentBatch}
          totalBatches={bulkState.totalBatches}
          results={bulkState.results}
          previousBatches={bulkState.previousBatches}
          onCancel={handleCancelCampaign}
          onHide={() => setProgressHidden(true)}
          onResume={bulkState.status === 'interrupted' ? handleResumeCampaign : undefined}
        />
      )}
    </div>
  )
}
