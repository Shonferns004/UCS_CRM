import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import * as XLSX from 'xlsx'
import { api } from '../../../api/auth'
import { parsePhoneRecipientLines } from '../../accounts/utils/recipientList'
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

function initialsOf(value) {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[1][0]).toUpperCase()
}

const SITES = { google_maps: 'Google Maps', bing_search: 'Bing search', custom: 'Custom URL' }
function formatWaBalance(value) {
  if (value === null || value === undefined || String(value).trim() === '') return 'Not set'
  const n = Number(value)
  if (!Number.isFinite(n)) return 'Not set'
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}
function waQualityTone(value) {
  const q = String(value || '').toUpperCase()
  if (q === 'GREEN') return 'is-green'
  if (q === 'YELLOW') return 'is-amber'
  if (q === 'RED') return 'is-red'
  return 'is-muted'
}
const fmtDay = (value) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`
}
const CAMPAIGN_STORAGE_KEY = 'wa_bulk_campaign_id'
const ACTIVE_CAMPAIGN_STATUSES = new Set(['queued', 'processing'])
const TERMINAL_CAMPAIGN_STATUSES = new Set(['completed', 'partial', 'failed', 'cancelled'])

function dynamicUrlButtonsFor(tpl) {
  const components = Array.isArray(tpl?.components) ? tpl.components : []
  const buttonsComp = components.find((c) => String(c?.type || '').toUpperCase() === 'BUTTONS')
  const buttons = Array.isArray(buttonsComp?.buttons) ? buttonsComp.buttons : []
  return buttons
    .map((button, index) => ({ ...(button || {}), index }))
    .filter((button) => String(button.type || '').toUpperCase() === 'URL' && /\{\{\s*\d+\s*\}\}/.test(String(button.url || '')))
}

function fillUrlButtonValue(value, recipient = {}) {
  return String(value || '')
    .replace(/\{\{\s*name\s*\}\}/gi, String(recipient?.name || ''))
    .replace(/\{\{\s*phone\s*\}\}/gi, String(recipient?.phone || ''))
    .trim()
}

function ChevronIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
}

export default function SocialBulkWhatsApp() {
  const [mode, setMode] = useState('extractor')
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
  const [manualMode, setManualMode] = useState('write')
  const [manualLeadsText, setManualLeadsText] = useState('')
  const fileRef = useRef(null)

  const [extractorLeads, setExtractorLeads] = useState([])
  const [extractorCounts, setExtractorCounts] = useState({ total: 0, used: 0, available: 0 })
  const [extractorSelected, setExtractorSelected] = useState([])
  const [extractorUsage, setExtractorUsage] = useState('unused')
  const [extractorSort, setExtractorSort] = useState('oldest')
  const [extractorSearch, setExtractorSearch] = useState('')
  const [extractorLoading, setExtractorLoading] = useState(false)
  const [folders, setFolders] = useState([])
  const [folderId, setFolderId] = useState('')
  const [subcategories, setSubcategories] = useState([])
  const [subcategory, setSubcategory] = useState('')

  const [templates, setTemplates] = useState([])
  const [selectedTemplate, setSelectedTemplate] = useState('')
  const [templateError, setTemplateError] = useState('')
  const [templateLang, setTemplateLang] = useState('en')
  const [variables, setVariables] = useState('')
  const [urlButtonValues, setUrlButtonValues] = useState({})

  const [recipients, setRecipients] = useState([])
  const [recipientSearch, setRecipientSearch] = useState('')
  const [recipientStatusFilter, setRecipientStatusFilter] = useState('all')
  const [selectedRecipients, setSelectedRecipients] = useState([])
  const [confirmBulk, setConfirmBulk] = useState({ visible: false, donorCount: 0 })

  const [bulkState, setBulkState] = useState({ active: false, status: 'queued', total: 0, sent: 0, failed: 0, unknown: 0, currentBatch: 0, totalBatches: 0, results: [], previousBatches: [] })
  const [activeCampaignId, setActiveCampaignId] = useState(null)
  const [progressHidden, setProgressHidden] = useState(false)
  const [statusSummary, setStatusSummary] = useState({})
  const [healthModal, setHealthModal] = useState(false)
  const [healthData, setHealthData] = useState(null)
  const [selectedHealth, setSelectedHealth] = useState(null)
  const [previewModalOpen, setPreviewModalOpen] = useState(false)
  const [loadingFailed, setLoadingFailed] = useState(false)
  const [dismissedFailedByAccount, setDismissedFailedByAccount] = useState(() => {
    try { return JSON.parse(localStorage.getItem('wa_failed_banner_dismissed_v1') || '{}') || {} }
    catch { return {} }
  })
  const pollTimer = useRef(null)
  const campaignIdRef = useRef(null)
  const selectedTemplateRef = useRef(selectedTemplate)

  useEffect(() => { selectedTemplateRef.current = selectedTemplate }, [selectedTemplate])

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

  // Recipient checkboxes are the single source of truth for who receives the
  // message. When a source loads recipients, tick all valid ones by default so
  // the operator can untick or Clear to narrow the send to specific people.
  const replaceRecipients = useCallback((rows) => {
    const unique = dedupeByPhone(rows)
    setRecipients(unique)
    setSelectedRecipients(unique.filter((r) => r.valid).map((r) => r.phone))
  }, [])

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
      const retryPhones = retryable.map((r) => String(r.phone))
      setSelectedRecipients((prev) => [...new Set([...prev.filter((p) => retryPhones.includes(String(p))), ...retryPhones])])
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
    apiGet('/maps-folders').then((data) => {
      const list = Array.isArray(data?.folders) ? data.folders : []
      setFolders([...list].sort((a, b) => (Number(b.leadCount) || 0) - (Number(a.leadCount) || 0)))
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (mode !== 'extractor') {
      setSubcategories([])
      setSubcategory('')
      return undefined
    }
    let cancelled = false
    const qs = folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''
    apiGet(`/maps-folders/subcategories${qs}`)
      .then((data) => {
        if (!cancelled) setSubcategories(Array.isArray(data?.subcategories) ? data.subcategories : [])
      })
      .catch(() => { if (!cancelled) setSubcategories([]) })
    return () => { cancelled = true }
  }, [mode, folderId])

  useEffect(() => {
    if (selectedAccountId) loadDeliveryStatuses(selectedAccountId)
  }, [selectedAccountId])

  useEffect(() => {
    if (!selectedAccountId) { setSelectedHealth(null); return undefined }
    let cancelled = false
    setSelectedHealth(null)
    apiGet(`/whatsapp/accounts/${selectedAccountId}/health`)
      .then((data) => { if (!cancelled) setSelectedHealth(data || null) })
      .catch(() => { if (!cancelled) setSelectedHealth(null) })
    return () => { cancelled = true }
  }, [selectedAccountId])

  useEffect(() => {
    setTemplates([])
    setSelectedTemplate('')
    selectedTemplateRef.current = ''
    setTemplateError('')
  }, [selectedAccountId])

  useEffect(() => {
    if (!selectedAccountId) return undefined
    let cancelled = false
    const acc = accounts.find((a) => String(a.id) === String(selectedAccountId))
    setTemplateError('')
    apiGet(`/whatsapp/templates?accountId=${selectedAccountId}`).then((data) => {
      if (cancelled) return
      const list = Array.isArray(data) ? data : []
      setTemplates(list)
      setTemplateError('')
      const current = selectedTemplateRef.current
      const keepCurrent = current && list.some((t) => t.name === current)
      if (!keepCurrent) {
        const preferred = (acc?.template_name && list.find((t) => t.name === acc.template_name))
          || list[0]
          || null
        const nextName = preferred?.name || ''
        if (nextName !== current) setSelectedTemplate(nextName)
        const nextLang = preferred?.language || acc?.template_language
        if (nextLang) setTemplateLang(nextLang)
      } else if (acc?.template_language && !templateLang) {
        setTemplateLang(acc.template_language)
      }
    }).catch((err) => {
      if (cancelled) return
      setTemplates([])
      setSelectedTemplate('')
      setTemplateError(err?.message || 'Could not load templates from Meta for this WhatsApp account.')
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAccountId, accounts])

  useEffect(() => {
    const tpl = templates.find((t) => t.name === selectedTemplate)
    if (!tpl) {
      setVariables('')
      setUrlButtonValues({})
      return
    }
    const body = (tpl.components || []).find((c) => String(c.type || '').toUpperCase() === 'BODY')?.text || ''
    const count = (body.match(/\{\{\d+\}\}/g) || []).length
    if (count === 0) setVariables('')
    else setVariables(Array(count).fill('{{name}}').join(', '))
    const nextUrlValues = {}
    for (const button of dynamicUrlButtonsFor(tpl)) nextUrlValues[button.index] = ''
    setUrlButtonValues(nextUrlValues)
  }, [selectedTemplate, templates])

  useEffect(() => {
    if (mode === 'station' && selectedNgoId) loadStations(selectedNgoId)
  }, [mode, selectedNgoId])

  useEffect(() => {
    if (mode !== 'extractor') return undefined
    const timer = setTimeout(() => { void loadExtractorLeads() }, 350)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, extractorUsage, extractorSort, extractorSearch, folderId, subcategory])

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
    replaceRecipients(allRows)
  }

  const manualRecipients = useMemo(() => parsePhoneRecipientLines(manualLeadsText).map((lead) => ({
    name: lead.name,
    phone: lead.phone,
    station: '',
    ngo: '',
    source: 'manual',
    valid: normalizePhone(lead.phone).length >= 10,
  })), [manualLeadsText])

  useEffect(() => {
    if (mode !== 'manual' || manualMode !== 'write') return
    replaceRecipients(manualRecipients)
  }, [mode, manualMode, manualRecipients, replaceRecipients])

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
      replaceRecipients(all)
    } catch (e) { toast('error', e?.message || 'Failed to fetch recipients') } finally { setFetchingRecipients(false) }
  }

  const loadExtractorLeads = async () => {
    setExtractorLoading(true)
    try {
      const params = new URLSearchParams()
      if (extractorSearch.trim()) params.set('q', extractorSearch.trim())
      if (folderId) params.set('folderId', folderId)
      if (subcategory) params.set('subcategory', subcategory)
      params.set('onlyUnused', extractorUsage === 'unused' ? 'true' : 'false')
      params.set('usage', extractorUsage)
      params.set('sort', extractorSort)
      params.set('limit', '2000')
      const data = await apiGet(`/whatsapp/bulk/extractor-leads?${params.toString()}`)
      const list = Array.isArray(data?.leads) ? data.leads : []
      setExtractorLeads(list)
      if (Array.isArray(data?.folders)) {
        setFolders([...data.folders].sort((a, b) => (Number(b.leadCount) || 0) - (Number(a.leadCount) || 0)))
      }
      setExtractorCounts(data?.counts || { total: 0, used: 0, available: 0 })
      // Nothing is ticked automatically: tick only the leads you want to message.
      setExtractorSelected([])
    } catch (e) { toast('error', e?.message || 'Failed to load saved leads') } finally { setExtractorLoading(false) }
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
    replaceRecipients(rows)
    toast('success', `${rows.length} saved lead(s) added to recipients`)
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
      const failedPhones = rows.map((r) => String(r.phone))
      setSelectedRecipients((prev) => [...new Set([...prev.filter((p) => failedPhones.includes(String(p))), ...failedPhones])])
      hideFailedBannerFor(selectedAccountId, statusSummary.failed)
      toast('success', `${rows.length} failed recipient(s) loaded with reason. Select the ones to send again.`)
    } catch (e) { toast('error', e?.message || 'Could not load failed recipients') } finally { setLoadingFailed(false) }
  }

  const validRecipients = recipients.filter((r) => r.valid)
  // Only the recipients with a ticked checkbox are sent, even if more were loaded.
  const sendableRecipients = validRecipients.filter((r) => selectedRecipients.includes(r.phone))

  const handleSendAll = () => {
    if (sendableRecipients.length === 0) {
      toast('error', 'Tick the recipients you want to message before sending.')
      return
    }
    if (!selectedTemplate || !templates.some((t) => t.name === selectedTemplate)) {
      toast('error', templateError
        ? `Templates could not be loaded for this WhatsApp account. Fix Meta access first. (${templateError})`
        : 'Select an approved template before sending.')
      return
    }
    setConfirmBulk({ visible: true, donorCount: sendableRecipients.length })
  }

  const handleConfirmBulkSend = async () => {
    setConfirmBulk({ visible: false, donorCount: 0 })
    const paramsArr = variables.split(',').map((v) => v.trim()).filter(Boolean)
    const selectedTpl = templates.find((t) => t.name === selectedTemplate)
    if (!selectedTpl) {
      toast('error', templateError
        ? `Templates could not be loaded for this WhatsApp account. Fix Meta access first. (${templateError})`
        : 'Select an approved template before sending.')
      return
    }
    const headerComp = (selectedTpl?.components || []).find((c) => String(c.type || '').toUpperCase() === 'HEADER')
    const headerImageUrl = (headerComp?.format === 'IMAGE' || headerComp?.format === 'DOCUMENT') ? (headerComp?.example?.header_handle?.[0] || '') : ''
    const headerFormat = headerComp?.format || 'IMAGE'
    const urlButtons = dynamicUrlButtonsFor(selectedTpl)
    const urlButtonValuesToSend = urlButtons.map((button) => ({
      index: button.index,
      raw: String(urlButtonValues?.[button.index] ?? '').trim(),
    }))
    if (urlButtonValuesToSend.some((item) => !item.raw)) {
      toast('error', 'Enter a value for each URL button parameter before sending.')
      return
    }
    const queuedRecipients = sendableRecipients.map((r) => ({
      phone: r.phone,
      name: r.name,
      parameters: paramsArr.map((v) => (v === '{{name}}' ? r.name : v)),
      buttonParameters: urlButtonValuesToSend.map((item) => ({
        index: item.index,
        text: fillUrlButtonValue(item.raw, r) || String(r.name || r.phone || ''),
      })),
      extractorLeadId: r.extractorLeadId || null,
      ngoId: r.ngoId || null,
      retryFailed: Boolean(r.retryFailed),
    }))
    // Manual sources (manual write / sheet upload / station donors / loaded failures)
    // are deliberate operator sends, so they should not be blocked just because a
    // number was messaged in an earlier campaign. Extractor leads still keep the
    // global unused-only rule.
    const allowResend = sendableRecipients.length > 0 && sendableRecipients.every((r) =>
      r.retryFailed || r.source === 'manual' || r.source === 'sheet' || r.source === 'station' || r.source === 'failed')
    try {
      const campaign = await apiPost('/whatsapp/campaigns', {
        name: `Bulk - ${accounts.find((a) => String(a.id) === String(selectedAccountId))?.name || 'WhatsApp'} - ${new Date().toISOString().slice(0, 10)}`,
        accountId: selectedAccountId,
        templateName: selectedTemplate,
        templateLang,
        headerImageUrl,
        headerFormat,
        allowResend,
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

  const selectedAccount = accounts.find((a) => String(a.id) === String(selectedAccountId)) || null
  const selectedAccountName = selectedAccount?.name || ''
  const selectedQuality = selectedHealth?.quality || selectedHealth?.qualityRating || selectedAccount?.quality_rating || 'N/A'
  const selectedBalance = formatWaBalance(selectedAccount?.wallet_balance)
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
  const dynamicUrlButtons = dynamicUrlButtonsFor(selectedTpl)
  const previewHeaderImage = previewHeader?.format === 'IMAGE' ? (previewHeader?.example?.header_handle?.[0] || '') : ''
  const previewHeaderText = previewHeader?.format === 'TEXT' ? (previewHeader.text || '') : ''
  const fillSample = (value) => String(value || '').replace(/\{\{\s*\d+\s*\}\}/g, 'Sample')
  const previewBodyText = fillSample(previewBody?.text || '')
  const previewFooterText = fillSample(previewFooter?.text || '')
  const filteredRecipients = recipients.filter((r) => {
    const q = recipientSearch.trim().toLowerCase()
    if (q && ![r.name, r.phone, r.station, r.source, r.error].some((v) => String(v || '').toLowerCase().includes(q))) return false
    if (recipientStatusFilter === 'valid') return r.valid && !r.failed
    if (recipientStatusFilter === 'invalid') return !r.valid
    if (recipientStatusFilter === 'failed') return Boolean(r.failed)
    return true
  })
  const validOnlyCount = recipients.filter((r) => r.valid && !r.failed).length
  const invalidOnlyCount = recipients.filter((r) => !r.valid).length
  const failedOnlyCount = recipients.filter((r) => r.failed).length
  const visibleExtractorLeads = extractorLeads.slice(0, 500)
  const extractorSelectedUnused = visibleExtractorLeads.filter((lead) => extractorSelected.includes(lead.id) && !lead.used).length
  const allVisibleExtractorSelected = visibleExtractorLeads.length > 0 && visibleExtractorLeads.every((lead) => extractorSelected.includes(lead.id))
  const toggleAllVisibleExtractor = () => {
    const ids = new Set(visibleExtractorLeads.map((lead) => lead.id))
    setExtractorSelected((prev) => allVisibleExtractorSelected
      ? prev.filter((id) => !ids.has(id))
      : [...new Set([...prev, ...visibleExtractorLeads.map((lead) => lead.id)])])
  }
  const allVisibleSelected = filteredRecipients.length > 0 && filteredRecipients.every((r) => selectedRecipients.includes(r.phone))
  const selectedFolder = folders.find((f) => String(f.id) === String(folderId))
  const toggleRecipient = (phone) => setSelectedRecipients((prev) => (prev.includes(phone) ? prev.filter((x) => x !== phone) : [...prev, phone]))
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

      <div className="bulk-email-grid">
        {/* Step 1: Recipients */}
        <section id="bulkRecipientsCard" className="bulk-card bulk-email-card" aria-label="WhatsApp Recipients">
          <div className="bulk-email-card-head">
            <div className="bulk-email-head-left">
              <span className="bulk-step-num">1</span>
              <div>
                <h2>Recipients</h2>
                <p>Pick a source, folder or upload a sheet.</p>
              </div>
            </div>
            <span className="bulk-selected-pill">
              {selectedRecipients.length ? `${selectedRecipients.length} selected` : `${recipients.length.toLocaleString('en-IN')} total`}
            </span>
          </div>

          <div className="bulk-email-source-row">
            <label className="bulk-field">
              <span>SOURCE</span>
              <select className="bulk-input bulk-select" value={mode} onChange={(e) => { setMode(e.target.value); setRecipientSearch('') }}>
                <option value="manual">Manual Leads</option>
                <option value="station">Station / Donor</option>
                <option value="extractor">Saved Leads</option>
              </select>
            </label>
            {mode === 'extractor' ? (
              <>
                <label className="bulk-field">
                  <span>FOLDER</span>
                  <select
                    className="bulk-input bulk-select"
                    value={folderId}
                    onChange={(e) => { setFolderId(e.target.value); setSubcategory('') }}
                  >
                    <option value="">All folders</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </label>
                <label className="bulk-field">
                  <span>SUBCATEGORY</span>
                  <select
                    className="bulk-input bulk-select"
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                  >
                    <option value="">All subcategories</option>
                    {subcategories.map((s) => (
                      <option key={s.name} value={s.name}>{s.name} ({s.count})</option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <label className="bulk-field">
                <span>SEARCH RECIPIENTS</span>
                <input className="bulk-input" type="search" placeholder="Name, phone or station" value={recipientSearch} onChange={(e) => setRecipientSearch(e.target.value)} />
              </label>
            )}
          </div>

          {mode === 'manual' && (
            <div className="bulk-subpanel">
              <div className="bulk-manual-modes" role="tablist" aria-label="Manual WhatsApp leads mode">
                <button type="button" role="tab" aria-selected={manualMode === 'write'} className={`bulk-folder-chip${manualMode === 'write' ? ' is-active' : ''}`} onClick={() => setManualMode('write')}>Write manually</button>
                <button type="button" role="tab" aria-selected={manualMode === 'sheet'} className={`bulk-folder-chip${manualMode === 'sheet' ? ' is-active' : ''}`} onClick={() => { setManualMode('sheet'); setRecipients([]); setSelectedRecipients([]) }}>Upload sheet</button>
              </div>
              {manualMode === 'write' ? (
                <div className="bulk-field">
                  <span>NAME &amp; PHONE</span>
                  <textarea
                    className="bulk-input bulk-textarea"
                    rows={4}
                    value={manualLeadsText}
                    onChange={(e) => setManualLeadsText(e.target.value)}
                    placeholder={'Riya Sharma, 9876543210\nAmit Patel, 919876543211'}
                  />
                  <span className="bulk-sender-hint">One lead per line with name and phone — e.g. <strong>Name, 9876543210</strong> (phone-only also works). {manualRecipients.length ? `${manualRecipients.length} lead${manualRecipients.length === 1 ? '' : 's'} parsed.` : ''}</span>
                </div>
              ) : (
                <div className="bulk-dropzone">
                  <div className="bulk-dropzone-left">
                    <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" multiple hidden onChange={(e) => { if (e.target.files?.length) handleSheetFiles(e.target.files); e.target.value = '' }} />
                    <button type="button" className="bulk-btn-outline" onClick={() => fileRef.current?.click()}>Choose Files</button>
                    <span className="bulk-dropzone-files">{sheetFiles.length ? sheetFiles.join(', ') : 'No file chosen'}</span>
                  </div>
                  <span className="bulk-dropzone-hint">Upload sheet with Name and Phone columns. Accepted: .xlsx, .xls, .csv</span>
                </div>
              )}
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
              <div className="bulk-extractor-table">
                <table>
                  <thead><tr><th /><th>Business</th><th>Phone</th><th>Status</th></tr></thead>
                  <tbody>
                    {visibleExtractorLeads.map((lead) => (
                      <tr key={lead.id}>
                        <td><input type="checkbox" checked={extractorSelected.includes(lead.id)} onChange={() => setExtractorSelected((prev) => (prev.includes(lead.id) ? prev.filter((x) => x !== lead.id) : [...prev, lead.id]))} /></td>
                        <td>{lead.displayName || '—'}</td>
                        <td>{lead.phone}</td>
                        <td><span className={`bulk-mini-pill${lead.used ? ' is-red' : ' is-green'}`}>{lead.used ? 'Used' : 'Unused'}</span></td>
                      </tr>
                    ))}
                    {extractorLeads.length === 0 && !extractorLoading && <tr><td colSpan={4} className="bulk-empty-note">No leads match these filters.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="bulk-subpanel-foot">
                <button type="button" className="bulk-btn-primary" onClick={fetchExtractorRecipients} disabled={extractorSelectedUnused === 0}>Fetch Recipients ({extractorSelectedUnused})</button>
                <button type="button" className="bulk-link-btn" onClick={toggleAllVisibleExtractor} disabled={!visibleExtractorLeads.length}>{allVisibleExtractorSelected ? 'Deselect all shown' : 'Select all shown'}</button>
                <button type="button" className="bulk-link-btn" onClick={() => setExtractorSelected([])} disabled={!extractorSelected.length}>Clear</button>
                <span className="bulk-muted">Tick only the leads you want to message{extractorLeads.length > visibleExtractorLeads.length ? ` · showing ${visibleExtractorLeads.length} of ${extractorLeads.length}` : ''}</span>
              </div>
            </div>
          )}

          <div className="bulk-status-filters" role="tablist" aria-label="Recipient status filter">
            {[
              ['all', `All (${recipients.length})`],
              ['valid', `Valid (${validOnlyCount})`],
              ['invalid', `Invalid (${invalidOnlyCount})`],
              ['failed', `Failed (${failedOnlyCount})`],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={recipientStatusFilter === value}
                className={`bulk-folder-chip${recipientStatusFilter === value ? ' is-active' : ''}`}
                onClick={() => setRecipientStatusFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="bulk-email-list-head">
            <span>
              {filteredRecipients.length}{recipientStatusFilter === 'all' ? ` of ${recipients.length}` : ''} recipient{filteredRecipients.length === 1 ? '' : 's'} · {validRecipients.length.toLocaleString('en-IN')} valid · {sendableRecipients.length.toLocaleString('en-IN')} ticked{selectedFolder ? ` · ${selectedFolder.name}` : ''}{subcategory ? ` / ${subcategory}` : ''}
            </span>
            <div>
              <button
                type="button"
                className="bulk-link-btn"
                onClick={() => setSelectedRecipients((prev) => allVisibleSelected
                  ? prev.filter((phone) => !filteredRecipients.some((r) => r.phone === phone))
                  : [...new Set([...prev, ...filteredRecipients.map((r) => r.phone)])])}
                disabled={!filteredRecipients.length}
              >
                {allVisibleSelected ? 'Deselect all' : 'Select all'}
              </button>
              <button type="button" className="bulk-link-btn" onClick={() => setSelectedRecipients([])} disabled={!selectedRecipients.length}>Clear</button>
            </div>
          </div>

          <div className="bulk-email-recipients">
            {!recipients.length && <div className="bulk-empty-note">No recipients loaded yet.</div>}
            {recipients.length > 0 && !filteredRecipients.length && <div className="bulk-empty-note">No recipients match this filter.</div>}
            {filteredRecipients.map((r) => {
              const status = r.failed ? 'failed' : r.valid ? 'valid' : 'invalid'
              return (
                <label key={r.phone} className={`bulk-email-recipient${selectedRecipients.includes(r.phone) ? ' is-selected' : ''}`}>
                  <input type="checkbox" checked={selectedRecipients.includes(r.phone)} onChange={() => toggleRecipient(r.phone)} />
                  <span className="bulk-avatar">{initialsOf(r.name || r.phone)}</span>
                  <span className="bulk-email-recipient-text">
                    <strong>{r.name || r.phone}</strong>
                    <span>{r.phone}{r.station ? ` · ${r.station}` : ''}{r.source ? ` · ${r.source}` : ''}</span>
                    {r.failed && r.error && <span className="bulk-wa-fail-reason">{r.error}</span>}
                  </span>
                  <span className={`bulk-recipient-status is-${status}`}>{status === 'failed' ? 'Failed' : status === 'valid' ? 'Valid' : 'Invalid'}</span>
                </label>
              )
            })}
          </div>
        </section>

        {/* Step 2: Message */}
        <section className="bulk-card bulk-email-card" aria-label="WhatsApp Message">
          <div className="bulk-email-card-head">
            <div className="bulk-email-head-left">
              <span className="bulk-step-num">2</span>
              <div>
                <h2>Message</h2>
                <p>Choose the WhatsApp account, template and merge variables.</p>
              </div>
            </div>
            <div className="bulk-wa-health-wrap">
              {selectedAccount && (
                <>
                  <span className="bulk-wa-health-chip">
                    <small>Balance left</small>
                    <strong>{selectedBalance}</strong>
                  </span>
                  <span className={`bulk-wa-health-chip ${waQualityTone(selectedQuality)}`}>
                    <small>Quality</small>
                    <strong>{selectedQuality === 'N/A' ? 'Unavailable' : selectedQuality}</strong>
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="bulk-field">
            <span>WHATSAPP ACCOUNT</span>
            <select className="bulk-input bulk-select" value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)}>
              {accounts.length === 0 && <option value="">No accounts</option>}
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.project})</option>)}
            </select>
          </div>
          <div className="bulk-field">
            <span>TEMPLATE</span>
            <select
              className="bulk-input bulk-select"
              value={selectedTemplate}
              onChange={(e) => {
                const name = e.target.value
                setSelectedTemplate(name)
                const tpl = templates.find((t) => t.name === name)
                if (tpl?.language) setTemplateLang(tpl.language)
              }}
            >
              {templates.length === 0 && <option value="">{selectedAccountId ? 'No templates loaded' : 'Select a WhatsApp account'}</option>}
              {templates.map((t) => <option key={`${t.name}-${t.language || 'en'}`} value={t.name}>{t.name}</option>)}
            </select>
            {templateError && (
              <div className="bulk-inline-error" role="alert" style={{ marginTop: 6 }}>
                Templates could not be loaded from Meta: {templateError}
              </div>
            )}
          </div>
          <div className="bulk-wa-field-grid">
            <label className="bulk-field">
              <span>LANGUAGE</span>
              <input className="bulk-input" value={templateLang} onChange={(e) => setTemplateLang(e.target.value)} />
            </label>
            <label className="bulk-field">
              <span>VARIABLES (COMMA, USE {'{{name}}'})</span>
              <input className="bulk-input" placeholder="e.g. {{name}}" value={variables} onChange={(e) => setVariables(e.target.value)} />
            </label>
          </div>

          {dynamicUrlButtons.length > 0 && (
            <>
              <div className="bulk-wa-field-grid">
                {dynamicUrlButtons.map((button) => (
                  <label className="bulk-field" key={`${button.index}-${button.text || ''}`}>
                    <span>URL BUTTON PARAMETER{button.text ? ` — ${button.text}` : ` — BUTTON ${button.index + 1}`}</span>
                    <input
                      className="bulk-input"
                      value={urlButtonValues?.[button.index] ?? ''}
                      onChange={(e) => setUrlButtonValues((prev) => ({ ...prev, [button.index]: e.target.value }))}
                      placeholder={button.url || 'Use {{name}}, {{phone}} or a fixed value'}
                    />
                  </label>
                ))}
              </div>
              <div className="bulk-sender-hint" style={{ marginTop: -4 }}>
                This template has a dynamic URL button. Enter the link value — use {'{{name}}'} or {'{{phone}}'} per recipient, or a fixed value.
              </div>
            </>
          )}

          <div className="bulk-wa-preview">
            <div className="bulk-label-row">
              <span>TEMPLATE PREVIEW</span>
              <div className="bulk-preview-head-actions">
                {selectedTpl && <span className="bulk-tag">Approved · {templateLang || 'en'}</span>}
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
                <div className="bulk-preview-empty">
                  {templateError
                    ? 'Templates could not be loaded for this WhatsApp account. Fix Meta WABA access and retry.'
                    : 'Choose a template to preview the message.'}
                </div>
              )}
            </div>
          </div>

          {activeCampaignId && progressHidden && (
            <div className="bulk-inline-banner is-blue">
              <span>{bulkState.status === 'interrupted' ? 'Campaign paused — resume to continue sending' : `Sending in the background… ${bulkState.sent + bulkState.failed + bulkState.unknown}/${bulkState.total}`}</span>
              <button type="button" className="bulk-btn-outline" onClick={() => setProgressHidden(false)}>View progress</button>
            </div>
          )}

          <div className="bulk-email-actions">
            <span className="bulk-muted">{sendableRecipients.length ? `Only the ${sendableRecipients.length} ticked recipient${sendableRecipients.length === 1 ? '' : 's'} will be messaged` : 'Tick the recipients you want to message'}</span>
            <button type="button" className="bulk-btn-soft" onClick={() => toast('success', 'Draft saved')}>Save draft</button>
            <button type="button" className="bulk-btn-primary" onClick={handleSendAll} disabled={!sendableRecipients.length || !selectedTpl || bulkState.active || Boolean(activeCampaignId)}>
              {bulkState.active ? 'Sending...' : activeCampaignId ? 'Campaign in progress' : `Send to ${sendableRecipients.length}`}
            </button>
          </div>
        </section>
      </div>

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
                  <div className="bulk-kv"><strong>Balance left:</strong> {formatWaBalance(selectedAccount?.wallet_balance)}</div>
                  <div className="bulk-kv"><strong>Quality:</strong> {healthData.quality === 'UNKNOWN' ? 'UNKNOWN (Meta rating not available yet)' : healthData.quality}</div>
                  <div className="bulk-kv"><strong>Messaging limit:</strong> {healthData.messagingLimit || '-'}</div>
                  <div className="bulk-kv"><strong>Name status:</strong> {healthData.nameStatus || '-'}</div>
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
