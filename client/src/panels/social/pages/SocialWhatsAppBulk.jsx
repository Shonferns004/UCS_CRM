import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/auth'
import './socialWhatsAppBulk.css'

const apiGet = (p) => api(p, { _prefix: 'ucs' })
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b), _prefix: 'ucs' })
const apiUpload = (p, fd) => api(p, { method: 'POST', body: fd, _prefix: 'ucs' })

const QUICK_REPLIES = [
  'Sharing 80G PDF shortly',
  'Confirm email ID',
  'Thank you for donating!',
]

function Icon({ name, size = 18 }) {
  const common = {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true,
  }
  switch (name) {
    case 'forum': return <svg {...common}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
    case 'manage_accounts': return <svg {...common}><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>
    case 'send': return <svg {...common}><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
    case 'campaign': return <svg {...common}><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>
    case 'receipt_long': return <svg {...common}><path d="M4 2h16v20l-3-2-3 2-3-2-3 2-3-2-1 .7z" opacity="0"/><path d="M6 2h12a1 1 0 0 1 1 1v19l-3-2-2 2-2-2-2 2-2-2-3 2V3a1 1 0 0 1 1-1z"/><line x1="9" y1="9" x2="15" y2="9"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="12" y2="17"/></svg>
    case 'ads_click': return <svg {...common}><path d="m9 9 5 12 2-5 5-2z"/><path d="M5 4v3M4 5h3M19 3v2M18 4h2"/></svg>
    case 'search': return <svg {...common} width="15" height="15"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    case 'plus_chat': return <svg {...common}><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 1 1 16.1-3.8z"/><line x1="12" y1="8" x2="12" y2="14"/><line x1="9" y1="11" x2="15" y2="11"/></svg>
    case 'refresh': return <svg {...common}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10"/><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14"/></svg>
    case 'download': return <svg {...common} width="15" height="15"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
    case 'chat': return <svg {...common} width="32" height="32"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
    case 'close': return <svg {...common}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    case 'attach': return <svg {...common}><path d="m21.4 11.6-8.8 8.8a6 6 0 0 1-8.5-8.5l9.4-9.4a4 4 0 0 1 5.7 5.7l-9.4 9.4a2 2 0 0 1-2.8-2.8l8.4-8.4"/></svg>
    case 'zap': return <svg {...common}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
    case 'receipt': return <svg {...common} width="16" height="16"><path d="M6 2h12a1 1 0 0 1 1 1v19l-3-2-2 2-2-2-2 2-2-2-3 2V3a1 1 0 0 1 1-1z"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="9" y1="12" x2="15" y2="12"/></svg>
    case 'done_all': return <svg {...common} width="14" height="14"><polyline points="2 12 6 16 14 7"/><polyline points="9 13 11 16 20 5"/></svg>
    case 'tick': return <svg {...common} width="13" height="13"><polyline points="5 13 9.5 17.5 19 7"/></svg>
    case 'clock': return <svg {...common} width="13" height="13"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>
    default: return null
  }
}

const ACCOUNT_COLORS = ['bg-sage', 'bg-blue', 'bg-amber', 'bg-purple', 'bg-teal']
const colorFor = (value) => {
  let hash = 0
  const s = String(value || 'wa')
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0
  return ACCOUNT_COLORS[hash % ACCOUNT_COLORS.length]
}
const initialsOf = (name, phone) => {
  const source = String(name || '').trim()
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    return [...source].slice(0, 2).join('').toUpperCase()
  }
  const digits = String(phone || '').replace(/\D/g, '')
  return digits.slice(-2) || 'WA'
}
const formatPhone = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length > 10) {
    const cc = digits.slice(0, digits.length - 10)
    const rest = digits.slice(-10)
    return `+${cc} ${rest.slice(0, 5)} ${rest.slice(5)}`
  }
  return `+${digits}`
}
const chatTime = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((today - target) / 86400000)
  if (diff === 0) return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toLowerCase()
  if (diff === 1) return 'Yesterday'
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-IN', { weekday: 'short' })
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
}
const fmtMsgTime = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toLowerCase()
}
const dayKeyOf = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'unknown'
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}
const dayLabelOf = (iso) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((today - target) / 86400000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}
const statusChipOf = (thread) => {
  const reply = String(thread?.replyText || thread?.lastMessage || '').toLowerCase()
  if (thread?.hasReply) return /80g|pan|receipt/.test(reply) ? '80G Request' : 'Replied'
  if (Number(thread?.unreadCount) > 0) return 'New Donor'
  const st = String(thread?.status || '').toLowerCase()
  if (st === 'accepted' || st === 'sent') return 'Sent'
  if (st === 'read') return 'Read'
  if (st === 'delivered') return 'Delivered'
  if (st) return st.charAt(0).toUpperCase() + st.slice(1)
  return thread?.direction === 'outbound' ? 'Sent' : 'Replied'
}
const chipClass = (chip) => {
  if (chip === 'Replied' || chip === 'Read') return 'is-replied'
  if (chip === '80G Request' || chip === 'New Donor') return 'is-request'
  if (chip === 'Sent' || chip === 'Delivered') return 'is-sent'
  return ''
}

export default function SocialWhatsAppBulk() {
  const [accounts, setAccounts] = useState([])
  const [threads, setThreads] = useState([])
  const [loadingThreads, setLoadingThreads] = useState(true)
  const [search, setSearch] = useState('')
  const [accountFilter, setAccountFilter] = useState('all')
  const [triage, setTriage] = useState('all')
  const [selected, setSelected] = useState(null)
  const [messages, setMessages] = useState([])
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [msgError, setMsgError] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [toast, setToast] = useState('')
  const [quickOpen, setQuickOpen] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [newPhone, setNewPhone] = useState('')
  const [newName, setNewName] = useState('')
  const [newAccountId, setNewAccountId] = useState('')
  const fileRef = useRef(null)
  const streamRef = useRef(null)
  const toastTimer = useRef(null)
  const quickRef = useRef(null)

  useEffect(() => {
    const onDown = (e) => {
      if (quickRef.current && !quickRef.current.contains(e.target)) setQuickOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  useEffect(() => { setQuickOpen(false) }, [selected?.threadKey])

  const notify = (msg) => {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3500)
  }
  useEffect(() => () => { if (toastTimer.current) window.clearTimeout(toastTimer.current) }, [])

  useEffect(() => {
    apiGet('/whatsapp/accounts')
      .then((d) => {
        const list = Array.isArray(d) ? d : []
        setAccounts(list)
        const def = list.find((a) => a.is_default) || list[0]
        if (def) setNewAccountId((cur) => cur || String(def.id))
      })
      .catch(() => setAccounts([]))
  }, [])

  const loadThreads = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoadingThreads(true)
    try {
      let list = []
      if (accountFilter === 'all') {
        try {
          const data = await apiGet('/whatsapp/chats')
          list = Array.isArray(data) ? data : []
        } catch {
          list = []
        }
        // Fallback: if the combined endpoint returns nothing, fetch every
        // account's chats individually and merge them so "All accounts" works.
        if (list.length === 0 && accounts.length > 0) {
          const results = await Promise.allSettled(accounts.map(async (acc) => {
            const data = await apiGet(`/whatsapp/chats?accountId=${encodeURIComponent(acc.id)}`)
            return (Array.isArray(data) ? data : []).map((t) => ({
              ...t,
              accountId: t.accountId || acc.id,
              accountName: t.accountName || acc.name || '',
              project: t.project || acc.project || '',
            }))
          }))
          const merged = new Map()
          for (const result of results) {
            if (result.status !== 'fulfilled') continue
            for (const thread of result.value) {
              const key = thread.threadKey || `${thread.phone}-${thread.accountId || thread.project || 'unknown'}`
              merged.set(key, thread)
            }
          }
          list = [...merged.values()]
        }
      } else {
        const data = await apiGet(`/whatsapp/chats?accountId=${encodeURIComponent(accountFilter)}`)
        list = Array.isArray(data) ? data : []
      }
      const accountById = new Map(accounts.map((a) => [String(a.id), a]))
      list = list.map((t) => {
        const acc = t.accountId ? accountById.get(String(t.accountId)) : null
        return {
          ...t,
          accountName: t.accountName || acc?.name || '',
          project: t.project || acc?.project || '',
        }
      })
      setThreads(list)
      setSelected((prev) => (prev ? (list.find((t) => t.threadKey === prev.threadKey) || prev) : prev))
    } catch {
      if (!silent) setThreads([])
    } finally {
      if (!silent) setLoadingThreads(false)
    }
  }, [accountFilter, accounts])

  useEffect(() => {
    loadThreads()
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      loadThreads({ silent: true })
    }, 5000)
    return () => window.clearInterval(id)
  }, [loadThreads])

  const loadMessages = useCallback(async ({ silent = false } = {}) => {
    if (!selected?.phone) return
    if (!silent) { setLoadingMsgs(true); setMsgError('') }
    try {
      const qs = selected.accountId ? `?accountId=${encodeURIComponent(selected.accountId)}` : ''
      const data = await apiGet(`/whatsapp/conversations/${encodeURIComponent(selected.phone)}${qs}`)
      setMessages(Array.isArray(data?.messages) ? data.messages : [])
      setMsgError('')
    } catch (e) {
      if (!silent) { setMessages([]); setMsgError(e?.message || 'Failed to load messages') }
    } finally {
      if (!silent) setLoadingMsgs(false)
    }
  }, [selected?.phone, selected?.accountId])

  useEffect(() => {
    if (!selected) { setMessages([]); return undefined }
    loadMessages()
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      loadMessages({ silent: true })
    }, 4000)
    return () => window.clearInterval(id)
  }, [loadMessages, selected])

  useEffect(() => {
    const el = streamRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, selected])

  const selectThread = (thread) => {
    setSelected(thread)
    setText('')
    setThreads((prev) => prev.map((t) => (t.threadKey === thread.threadKey ? { ...t, unreadCount: 0 } : t)))
    const qs = thread.accountId ? `?accountId=${encodeURIComponent(thread.accountId)}` : ''
    apiPost(`/whatsapp/chats/${encodeURIComponent(thread.phone)}/read${qs}`, {}).catch(() => {})
  }

  const closeThread = () => { setSelected(null); setMessages([]); setText('') }

  const sendMessage = async () => {
    const body = text.trim()
    if (!body || !selected || sending) return
    setSending(true)
    try {
      await apiPost('/whatsapp/send-text', { to: selected.phone, text: body, accountId: selected.accountId || undefined })
      setText('')
      await loadMessages({ silent: true })
      loadThreads({ silent: true })
    } catch (e) {
      notify(e?.message || 'Could not send the message.')
    } finally {
      setSending(false)
    }
  }

  const onAttach = async (event) => {
    const file = event.target.files?.[0]
    if (event.target) event.target.value = ''
    if (!file || !selected || uploading) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const uploaded = await apiUpload('/upload', fd)
      const mediaUrl = uploaded?.url
      if (!mediaUrl) throw new Error('Upload failed')
      const mediaType = file.type.startsWith('image/') ? 'image'
        : file.type.startsWith('video/') ? 'video'
          : file.type.startsWith('audio/') ? 'audio' : 'document'
      await apiPost('/whatsapp/send-media', {
        to: selected.phone, mediaUrl, mediaType, mediaMimeType: file.type || null,
        caption: text.trim(), accountId: selected.accountId || undefined,
      })
      setText('')
      await loadMessages({ silent: true })
      loadThreads({ silent: true })
    } catch (e) {
      notify(e?.message || 'Could not send the attachment.')
    } finally {
      setUploading(false)
    }
  }

  const exportReplies = () => {
    const today = new Date().toISOString().slice(0, 10)
    const rows = threads.filter((t) => t.hasReply)
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = ['Phone,Name,Account,RepliedAt,ReplyMessage']
      .concat(rows.map((t) => [esc(t.phone), esc(t.recipientName || t.phone), esc(t.accountName || t.project || ''), esc(t.lastReplyAt || ''), esc(t.replyText || '')].join(',')))
      .join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `whatsapp_replies_${today}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    notify(`${rows.length} replies exported.`)
  }

  const openNewChat = () => {
    setNewPhone('')
    setNewName('')
    setNewOpen(true)
  }

  const createNewChat = () => {
    const phone = newPhone.trim()
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10) { notify('Enter a valid phone number with country code.'); return }
    const acc = accounts.find((a) => String(a.id) === String(newAccountId))
    const thread = {
      phone,
      recipientName: newName.trim(),
      accountId: acc?.id || (accounts[0]?.id ?? null),
      accountName: acc?.name || accounts[0]?.name || '',
      project: acc?.project || accounts[0]?.project || '',
      lastMessage: '',
      lastAt: new Date().toISOString(),
      direction: 'outbound',
      threadKey: `${digits}::${acc?.id || accounts[0]?.id || 'unknown'}`,
    }
    setThreads((prev) => [thread, ...prev.filter((t) => t.threadKey !== thread.threadKey)])
    setSelected(thread)
    setNewOpen(false)
  }

  const counts = useMemo(() => ({
    all: threads.length,
    unread: threads.filter((t) => Number(t.unreadCount) > 0).length,
    requests: threads.filter((t) => t.hasReply && /80g|pan|receipt/i.test(String(t.replyText || t.lastMessage || ''))).length,
  }), [threads])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return threads
      .filter((t) => {
        if (triage === 'unread' && !(Number(t.unreadCount) > 0)) return false
        if (triage === 'requests' && !(t.hasReply && /80g|pan|receipt/i.test(String(t.replyText || t.lastMessage || '')))) return false
        if (!q) return true
        return [t.phone, t.recipientName, t.lastMessage, t.replyText, t.accountName, t.project]
          .some((v) => String(v || '').toLowerCase().includes(q))
      })
      .sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt))
  }, [threads, search, triage])

  const groupedMessages = useMemo(() => {
    const out = []
    let lastKey = ''
    for (const m of messages) {
      const k = dayKeyOf(m.created_at)
      if (k !== lastKey) {
        out.push({ type: 'day', key: `day-${k}-${out.length}`, label: dayLabelOf(m.created_at) })
        lastKey = k
      }
      out.push({ type: 'msg', key: m.id || `m-${out.length}`, m })
    }
    return out
  }, [messages])

  const activeChip = selected ? statusChipOf(selected) : ''

  return (
    <div className="social-wa">
      {toast && <div className="wa-toast" role="status">{toast}</div>}

      <div className="wa-workspace">
          {/* Left: conversation list */}
          <section className="wa-card wa-list-card" aria-label="Conversations">
            <div className="wa-list-head">
              <div className="wa-list-title">
                <h2>Chats</h2>
                <span className="wa-count-pill">{threads.length}</span>
              </div>
              <div className="wa-list-head-actions">
                <button type="button" className="wa-export-btn" onClick={exportReplies} title="Export replies">
                  <Icon name="download" size={14} />
                  <span>Export replies</span>
                </button>
                <button type="button" className="wa-icon-btn" aria-label="New chat" title="New chat" onClick={openNewChat}>
                  <Icon name="plus_chat" size={17} />
                </button>
                <button type="button" className="wa-icon-btn" aria-label="Refresh chats" title="Refresh chats" onClick={() => loadThreads()}>
                  <Icon name="refresh" size={17} />
                </button>
              </div>
            </div>

            <div className="wa-list-filters">
              <div className="wa-filter-row">
                <div className="wa-search-wrap">
                  <Icon name="search" size={15} />
                  <input
                    type="search"
                    className="wa-search"
                    placeholder="Search name, number or message..."
                    aria-label="Search conversations"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select
                  aria-label="Filter by account"
                  className="wa-select wa-account-filter"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                >
                  <option value="all">All accounts</option>
                  {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                </select>
              </div>
              <div className="wa-triage">
                <button type="button" className={`wa-triage-btn${triage === 'all' ? ' is-active' : ''}`} onClick={() => setTriage('all')}>
                  All · {counts.all}
                </button>
                <button type="button" className={`wa-triage-btn${triage === 'unread' ? ' is-active' : ''}`} onClick={() => setTriage('unread')}>
                  Unread · {counts.unread}
                </button>
                <button type="button" className={`wa-triage-btn${triage === 'requests' ? ' is-active' : ''}`} onClick={() => setTriage('requests')}>
                  80G Requests
                </button>
              </div>
            </div>

            <div className="wa-thread-list">
              {loadingThreads ? (
                <div className="wa-list-note">Loading conversations…</div>
              ) : filtered.length === 0 ? (
                <div className="wa-list-note">No conversations found.</div>
              ) : filtered.map((t) => {
                const isActive = selected?.threadKey === t.threadKey
                const chip = statusChipOf(t)
                const displayName = t.recipientName || formatPhone(t.phone)
                const preview = t.lastMessage
                  ? (t.direction === 'outbound' ? `You: ${t.lastMessage}` : t.lastMessage)
                  : (t.replyText || 'No messages yet')
                const time = chatTime(t.lastAt)
                return (
                  <button
                    key={t.threadKey || `${t.phone}-${t.accountId}`}
                    type="button"
                    className={`wa-thread-item${isActive ? ' is-active' : ''}`}
                    onClick={() => selectThread(t)}
                  >
                    <span className={`wa-avatar ${isActive ? 'is-solid' : colorFor(displayName)}`}>
                      {initialsOf(t.recipientName, t.phone)}
                    </span>
                    <span className="wa-thread-body">
                      <span className="wa-thread-top">
                        <span className="wa-thread-name-row">
                          <span className="wa-thread-name">{displayName}</span>
                          {(t.accountName || t.project || t.accountId) && (
                            <span
                              className="wa-account-tag"
                              title={t.accountName || t.project || `Account #${t.accountId}`}
                            >
                              {t.accountName || t.project || `#${t.accountId}`}
                            </span>
                          )}
                        </span>
                        <span className={`wa-thread-time${isActive ? ' is-active' : ''}`}>{time}</span>
                      </span>
                      <span className="wa-thread-preview-row">
                        <span className={`wa-thread-preview${(t.unreadCount > 0 && !isActive) ? ' is-unread' : ''}`}>
                          {t.direction === 'outbound' && (
                            <span className="wa-ticks"><Icon name="done_all" size={14} /></span>
                          )}
                          <span className="wa-preview-text">{preview}</span>
                        </span>
                        {Number(t.unreadCount) > 0 && !isActive && <span className="wa-unread-dot">{t.unreadCount}</span>}
                      </span>
                      <span className="wa-thread-bottom">
                        <span className="wa-thread-phone">{formatPhone(t.phone)}</span>
                        <span className={`wa-chip ${chipClass(chip)}`}>{chip}</span>
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* Right: active chat */}
          <section className="wa-card wa-chat-card" aria-label="WhatsApp Chat Thread">
            {!selected ? (
              <div className="wa-chat-empty">
                <div className="wa-chat-empty-icon"><Icon name="chat" size={30} /></div>
                <h2>WhatsApp Chat</h2>
                <p>Select a conversation on the left, or start a new chat. Messages you send here reach the donor on WhatsApp.</p>
              </div>
            ) : (
              <div className="wa-chat-active">
                <div className="wa-chat-head">
                  <div className="wa-chat-head-left">
                    <span className="wa-avatar is-solid is-lg">{initialsOf(selected.recipientName, selected.phone)}</span>
                    <div className="wa-chat-head-info">
                      <div className="wa-chat-name-row">
                        <h2>{selected.recipientName || formatPhone(selected.phone)}</h2>
                        <span className={`wa-chip ${chipClass(activeChip)}`}>{activeChip}</span>
                      </div>
                      <span className="wa-chat-sub">
                        {formatPhone(selected.phone)}{(selected.accountName || selected.project) ? ` · ${selected.accountName || selected.project}` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="wa-chat-head-actions">
                    <button
                      type="button"
                      className="wa-send-receipt-btn"
                      onClick={() => setText('Namaste! Your 80G donation receipt is being prepared and will be shared here shortly.')}
                      title="Prepare an 80G receipt reply"
                    >
                      <Icon name="receipt" size={15} />
                      <span>Send 80G Receipt</span>
                    </button>
                  </div>
                </div>

                <div className="wa-stream" ref={streamRef}>
                  {loadingMsgs && <div className="wa-stream-note">Loading messages…</div>}
                  {msgError && <div className="wa-stream-error">{msgError}</div>}
                  {!loadingMsgs && !msgError && groupedMessages.length === 0 && (
                    <div className="wa-stream-note">No messages yet. Send the first reply below.</div>
                  )}
                  {groupedMessages.map((entry) => {
                    if (entry.type === 'day') {
                      return <div key={entry.key} className="wa-day-divider"><span>{entry.label}</span></div>
                    }
                    const m = entry.m
                    const outbound = String(m.direction || '').toLowerCase() === 'outbound'
                    const body = String(m.body_text || '').trim()
                    const isMedia = ['image', 'video', 'audio', 'document', 'sticker'].includes(String(m.message_type || '').toLowerCase())
                    return (
                      <div key={entry.key} className={`wa-bubble-row ${outbound ? 'is-out' : 'is-in'}`}>
                        <div className={`wa-bubble ${outbound ? 'is-out' : 'is-in'}`}>
                          <p>{body || (isMedia ? `[${m.message_type}]` : '')}</p>
                          {m.media_url && (
                            <a href={m.media_url} target="_blank" rel="noreferrer" className="wa-media-link">
                              View {m.message_type || 'attachment'}
                            </a>
                          )}
                          <div className="wa-bubble-meta">
                            <span>{fmtMsgTime(m.created_at)}</span>
                            {outbound && (
                              <span className="wa-bubble-status">
                                {m.status === 'failed' ? 'Failed' : m.status === 'read' ? 'Read' : m.status === 'delivered' ? 'Delivered' : m.status === 'sending' ? 'Sending' : <Icon name="done_all" size={14} />}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="wa-composer-area">
                  <div className="wa-composer-row">
                    <input
                      ref={fileRef}
                      type="file"
                      style={{ display: 'none' }}
                      onChange={onAttach}
                      aria-hidden="true"
                      tabIndex={-1}
                    />
                    <div className="wa-quick-wrap" ref={quickRef}>
                      <button
                        type="button"
                        className={`wa-icon-btn wa-attach-btn${quickOpen ? ' is-active' : ''}`}
                        aria-label="Quick replies"
                        aria-haspopup="menu"
                        aria-expanded={quickOpen}
                        title="Quick replies"
                        onClick={() => setQuickOpen((v) => !v)}
                      >
                        <Icon name="zap" size={16} />
                      </button>
                      {quickOpen && (
                        <div className="wa-quick-menu" role="menu">
                          <div className="wa-quick-menu-label">Quick replies</div>
                          {QUICK_REPLIES.map((q) => (
                            <button
                              key={q}
                              type="button"
                              role="menuitem"
                              className="wa-quick-option"
                              onClick={() => { setText(q); setQuickOpen(false) }}
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button type="button" className="wa-icon-btn wa-attach-btn" aria-label="Attach file" title="Attach file" onClick={() => fileRef.current?.click()} disabled={uploading}>
                      <Icon name="attach" size={17} />
                    </button>
                    <input
                      type="text"
                      className="wa-composer-input"
                      placeholder={`Type a WhatsApp reply to ${selected.recipientName || formatPhone(selected.phone)}...`}
                      aria-label="Type a WhatsApp reply"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() } }}
                    />
                    <button type="button" className="wa-send-btn" onClick={sendMessage} disabled={sending || uploading || !text.trim()}>
                      <Icon name="send" size={16} />
                      <span>{sending ? 'Sending…' : uploading ? 'Uploading…' : 'Send'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
      </div>

      {/* New chat modal */}
      {newOpen && (
        <div className="wa-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setNewOpen(false) }}>
          <div className="wa-modal">
            <div className="wa-modal-head">
              <h3>New chat</h3>
              <button type="button" className="wa-icon-btn" onClick={() => setNewOpen(false)} aria-label="Close"><Icon name="close" size={16} /></button>
            </div>
            <div className="wa-modal-body">
              <label className="wa-field">
                <span className="wa-label">Phone number (with country code) *</span>
                <input className="wa-input" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="+91 98765 43210" />
              </label>
              <label className="wa-field">
                <span className="wa-label">Name (optional)</span>
                <input className="wa-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Donor name" />
              </label>
              <label className="wa-field">
                <span className="wa-label">Send from account</span>
                <select className="wa-input wa-select-input" value={newAccountId} onChange={(e) => setNewAccountId(e.target.value)}>
                  {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
                </select>
              </label>
            </div>
            <div className="wa-modal-foot">
              <button type="button" className="wa-btn wa-btn-ghost" onClick={() => setNewOpen(false)}>Cancel</button>
              <button type="button" className="wa-btn wa-btn-primary" onClick={createNewChat}>Start chat</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
