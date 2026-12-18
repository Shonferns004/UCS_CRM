import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, Search, RefreshCw, X, Clock, CheckCircle2, Ticket, Loader2, Send,
  RotateCcw, MessageSquare, Archive, AlertCircle,
} from 'lucide-react';
import { api } from '../../../api/auth';
import { useUcs } from '../../../store';
import { deptLabel } from '../../../lib/labels';
import { routeFor, routeLabel, categoryLabel } from '../../../lib/ticketRouting';
import { toast } from '../../../components/Toast';
import './ticketsNew.css';

const AUTO_REFRESH_MS = 30000;

const apiGet = (p) => api(p, { _prefix: 'ucs' });
const apiPost = (p, b) => api(p, { method: 'POST', body: JSON.stringify(b), _prefix: 'ucs' });
const apiPut = (p, b) => api(p, { method: 'PUT', body: JSON.stringify(b), _prefix: 'ucs' });

const CATEGORIES = [
  { value: 'suspense', label: 'Suspense' },
  { value: 'payment_issue', label: 'Payment Issue' },
  { value: 'receipt_issue', label: 'Receipt Issue' },
  { value: 'technical', label: 'Technical' },
  { value: 'hr_issue', label: 'HR Related' },
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'developers', label: 'Developers' },
  { value: 'social_media', label: 'Social Media Team' },
];

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
];

const STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open', statuses: ['open'] },
  { key: 'in_progress', label: 'In Progress', statuses: ['in_progress', 'under_review', 'pending'] },
  { key: 'resolved', label: 'Resolved', statuses: ['resolved'] },
  { key: 'closed', label: 'Closed', statuses: ['closed', 'rejected'] },
];

const STATUS_META = {
  open: { label: 'Open', tone: 'open' },
  in_progress: { label: 'In Progress', tone: 'progress' },
  under_review: { label: 'Under Review', tone: 'review' },
  pending: { label: 'Pending', tone: 'open' },
  resolved: { label: 'Resolved', tone: 'resolved' },
  closed: { label: 'Closed', tone: 'closed' },
  rejected: { label: 'Rejected', tone: 'rejected' },
};

const PRIORITY_META = {
  critical: { label: 'Critical', tone: 'critical' },
  high: { label: 'High', tone: 'high' },
  medium: { label: 'Medium', tone: 'medium' },
  low: { label: 'Low', tone: 'low' },
};

const DEPT_PRETTY = {
  accounts: 'Accounts',
  event_head: 'Event Head',
  event_manager: 'Event Manager',
  hr: 'HR',
  hr_issue: 'HR Related',
  recruiter: 'Recruiter',
  fro: 'FRO',
  developers: 'Developers',
  developer: 'Developers',
  social: 'Social Media Team',
  social_media: 'Social Media Team',
  super_admin: 'Super Admin',
  ngo_admin: 'Admin',
  all: 'All Panels',
};

const ACTIVE_STATUSES = ['open', 'in_progress', 'under_review', 'pending'];
const RESOLVER_ROLES = ['super_admin', 'accounts', 'event_head', 'event_manager', 'social', 'digital', 'developers'];

const ticketKey = (t) => `${t._source}:${t.id}`;
const statusKeyOf = (t) => String(t?.status || 'open').toLowerCase();

const prettyDept = (t) => {
  if (!t) return '—';
  if (t._source === 'developer') return 'Developers';
  const raw = String(t.workers?.department || t.department || '').trim();
  if (!raw) return '—';
  const key = raw.toLowerCase();
  return DEPT_PRETTY[key] || deptLabel(raw) || raw;
};
const raiserName = (t) => t?.workers?.name || t?.raised_by_name || '—';

const formatDate = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
const formatDateTime = (d) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const formatLiveTime = (d) => {
  const dt = d instanceof Date ? d : new Date();
  return dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
};

const Sk = ({ w, h = 12, r, style }) => (
  <span className="nga-sk" style={{ width: w, height: h, borderRadius: r ?? Math.min(6, h / 2), ...style }} />
);

function StatusPill({ status }) {
  const key = String(status || 'open').toLowerCase();
  const meta = STATUS_META[key] || { label: String(status || 'open').replace(/_/g, ' '), tone: 'closed' };
  return <span className={`nga-tk-status-pill is-${meta.tone}`}>{meta.label}</span>;
}

function PriorityPill({ priority }) {
  const key = String(priority || 'medium').toLowerCase();
  const meta = PRIORITY_META[key] || { label: priority || 'Medium', tone: 'medium' };
  return <span className={`nga-tk-priority-pill is-${meta.tone}`}>{meta.label}</span>;
}

export default function TicketsNew() {
  const { user } = useUcs();
  const userRole = String(user?.role || '').toLowerCase();

  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [selectedKey, setSelectedKey] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replies, setReplies] = useState([]);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [resolutionNote, setResolutionNote] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [actionError, setActionError] = useState('');

  const [showRaise, setShowRaise] = useState(false);
  const [deskLoading, setDeskLoading] = useState(false);
  const [form, setForm] = useState({
    category: 'technical',
    priority: 'medium',
    subject: '',
    description: '',
    reference_id: '',
    desk_number: '',
    ngo: '',
  });
  const [formErrors, setFormErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const replyRef = useRef(null);
  const resolutionRef = useRef(null);

  const loadTickets = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setRefreshing(true);
    try {
      const [regularTickets, devTickets] = await Promise.all([
        apiGet('/tickets/my').catch(() => []),
        apiGet('/developer-tickets/my').catch(() => []),
      ]);
      const seen = new Set();
      const merged = [
        ...(regularTickets || []).map((t) => ({ ...t, _source: 'regular' })),
        ...(devTickets || []).map((t) => ({ ...t, _source: 'developer' })),
      ]
        .filter((t) => {
          const k = ticketKey(t);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      setTickets(merged);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Failed to load tickets:', err);
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    const id = setInterval(() => loadTickets(true), AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [loadTickets]);

  // Close the Raise modal with Escape.
  useEffect(() => {
    if (!showRaise) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setShowRaise(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showRaise]);

  const searchFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) => {
      const haystack = [
        t.subject,
        t.description,
        t.desk_number,
        t.ngo,
        prettyDept(t),
        raiserName(t),
        categoryLabel(t.category),
        t.reference_id,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tickets, search]);

  const counts = useMemo(() => {
    const base = { all: searchFiltered.length, open: 0, in_progress: 0, resolved: 0, closed: 0 };
    searchFiltered.forEach((t) => {
      const key = statusKeyOf(t);
      if (key === 'open' || key === 'pending') base.open += 1;
      else if (key === 'in_progress' || key === 'under_review') base.in_progress += 1;
      else if (key === 'resolved') base.resolved += 1;
      else if (key === 'closed' || key === 'rejected') base.closed += 1;
    });
    return base;
  }, [searchFiltered]);

  const queue = useMemo(() => {
    const tab = STATUS_TABS.find((t) => t.key === statusFilter);
    if (!tab || !tab.statuses) return searchFiltered;
    return searchFiltered.filter((t) => tab.statuses.includes(statusKeyOf(t)));
  }, [searchFiltered, statusFilter]);

  // Keep a row selected whenever the visible queue changes.
  useEffect(() => {
    if (queue.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !queue.some((t) => ticketKey(t) === selectedKey)) {
      setSelectedKey(ticketKey(queue[0]));
    }
  }, [queue, selectedKey]);

  // Load full details + conversation for the selected ticket.
  useEffect(() => {
    if (!selectedKey) {
      setDetail(null);
      setReplies([]);
      return undefined;
    }
    const item = tickets.find((t) => ticketKey(t) === selectedKey);
    if (!item) return undefined;
    let cancelled = false;
    setDetail({ ...item, _source: item._source });
    setReplies([]);
    setReplyText('');
    setResolutionNote('');
    setActionError('');
    setDetailLoading(true);
    const endpoint = item._source === 'developer' ? '/developer-tickets' : '/tickets';
    apiGet(`${endpoint}/${item.id}`)
      .then((data) => {
        if (cancelled) return;
        setDetail({ ...data, _source: item._source });
        setReplies(data.replies || []);
      })
      .catch((err) => {
        if (!cancelled) setActionError(err.message || 'Could not load ticket details');
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => { cancelled = true; };
    // Intentionally keyed on selection only — background refreshes must not
    // wipe an in-progress reply or refetch the thread every 30s.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const canResolveTicket = (t) => {
    if (!t) return false;
    if (t._source === 'developer') return true;
    if (String(t.department || '').toLowerCase() === 'super_admin') return true;
    return RESOLVER_ROLES.includes(userRole);
  };

  const reloadDetail = async (base) => {
    const endpoint = base._source === 'developer' ? '/developer-tickets' : '/tickets';
    const data = await apiGet(`${endpoint}/${base.id}`);
    setDetail({ ...data, _source: base._source });
    setReplies(data.replies || []);
    return data;
  };

  const handleReply = async () => {
    if (!detail || !replyText.trim() || sendingReply) return;
    setSendingReply(true);
    setActionError('');
    try {
      const endpoint = detail._source === 'developer' ? '/developer-tickets' : '/tickets';
      await apiPost(`${endpoint}/${detail.id}/reply`, { message: replyText.trim() });
      setReplyText('');
      await reloadDetail(detail);
      loadTickets(true);
      toast('Reply sent', 'success');
    } catch (err) {
      setActionError(err.message || 'Failed to send reply');
    } finally {
      setSendingReply(false);
    }
  };

  const handleResolve = async () => {
    if (!detail || savingStatus) return;
    if (!resolutionNote.trim()) {
      setActionError('Please add a resolution note before resolving.');
      resolutionRef.current?.focus();
      return;
    }
    setSavingStatus(true);
    setActionError('');
    try {
      const note = resolutionNote.trim();
      if (detail._source === 'developer') {
        await apiPut(`/developer-tickets/${detail.id}/resolve`, { resolution: note });
      } else if (String(detail.department || '').toLowerCase() === 'super_admin') {
        await apiPut(`/tickets/${detail.id}/to-super-admin`, { status: 'resolved', resolution: note });
      } else {
        await apiPut(`/tickets/${detail.id}`, { status: 'resolved', resolution: note });
      }
      setResolutionNote('');
      await reloadDetail(detail);
      loadTickets(true);
      toast('Ticket marked as resolved', 'success');
    } catch (err) {
      setActionError(err.message || 'Failed to resolve ticket');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleReopen = async () => {
    if (!detail || savingStatus) return;
    setSavingStatus(true);
    setActionError('');
    try {
      if (detail._source === 'developer') {
        await apiPut(`/developer-tickets/${detail.id}`, { status: 'open' });
      } else if (String(detail.department || '').toLowerCase() === 'super_admin') {
        await apiPut(`/tickets/${detail.id}/to-super-admin`, { status: 'open' });
      } else {
        await apiPut(`/tickets/${detail.id}`, { status: 'open' });
      }
      await reloadDetail(detail);
      loadTickets(true);
      toast('Ticket reopened', 'success');
    } catch (err) {
      setActionError(err.message || 'Failed to reopen ticket');
    } finally {
      setSavingStatus(false);
    }
  };

  const fetchMyAsset = async () => {
    setDeskLoading(true);
    try {
      const assets = await apiGet('/assets/my-assigned');
      if (Array.isArray(assets) && assets.length > 0) {
        const desktop = assets.find((a) => a.category === 'Desktop' || a.category === 'Laptop') || assets[0];
        if (desktop) {
          setForm((p) => ({
            ...p,
            desk_number: p.desk_number || desktop.code || '',
            ngo: p.ngo || desktop.location || '',
          }));
        }
      }
    } catch (err) {
      console.error('Failed to fetch assigned asset:', err);
    } finally {
      setDeskLoading(false);
    }
  };

  const openRaise = () => {
    setForm({
      category: 'technical',
      priority: 'medium',
      subject: '',
      description: '',
      reference_id: '',
      desk_number: '',
      ngo: '',
    });
    setFormErrors({});
    setShowRaise(true);
    fetchMyAsset();
  };

  const handleRaise = async () => {
    if (submitting) return;
    const errs = {};
    if (!form.subject.trim()) errs.subject = 'Subject is required';
    if (!form.desk_number.trim()) errs.desk_number = 'Desk Number is required';
    if (Object.keys(errs).length) {
      setFormErrors(errs);
      return;
    }
    setFormErrors({});
    setSubmitting(true);
    try {
      const route = routeFor(form.category);
      const base = {
        subject: form.subject.trim(),
        description: form.description.trim(),
        category: form.category,
        priority: form.priority,
        reference_id: form.reference_id.trim() || '',
        raised_by_panel: 'ngo_admin',
        desk_number: form.desk_number.trim() || null,
        ngo: form.ngo.trim() || null,
        department: route.department,
      };
      if (route.system === 'developer') {
        const { department, ...devPayload } = base;
        await apiPost('/developer-tickets', devPayload);
      } else {
        await apiPost('/tickets', base);
      }
      toast('Ticket raised successfully', 'success');
      setShowRaise(false);
      loadTickets();
    } catch (err) {
      setFormErrors({ _general: err.message || 'Failed to raise ticket' });
    } finally {
      setSubmitting(false);
    }
  };

  const liveLabel = refreshing ? 'Syncing…' : `Live${lastUpdated ? ` · ${formatLiveTime(lastUpdated)}` : ''}`;

  const statusCards = [
    { key: 'all', label: 'Total', icon: Ticket, tone: 'total' },
    { key: 'open', label: 'Open', icon: Clock, tone: 'open' },
    { key: 'in_progress', label: 'In Progress', icon: RefreshCw, tone: 'progress' },
    { key: 'resolved', label: 'Resolved', icon: CheckCircle2, tone: 'resolved' },
    { key: 'closed', label: 'Closed', icon: Archive, tone: 'closed' },
  ];

  const detailStatus = detail ? statusKeyOf(detail) : '';
  const isActiveDetail = ACTIVE_STATUSES.includes(detailStatus);
  const canResolveDetail = canResolveTicket(detail);

  return (
    <div className="nga-tk-page">
      <header className="nga-tk-head">
        <div className="nga-tk-head-copy">
          <div className="nga-tk-eyebrow-row">
            <span className="nga-tk-eyebrow">Support Desk</span>
            <span className="nga-tk-eyebrow-dot">·</span>
            <button type="button" className={`nga-tk-live${refreshing ? ' is-syncing' : ''}`}
              onClick={() => loadTickets(true)} title="Refresh tickets">
              <span className="nga-tk-live-dot" />
              <span>{liveLabel}</span>
            </button>
          </div>
          <h1>My Tickets</h1>
          <p>Track desk requests across NGOs, inspect department assignments, and resolve open issues.</p>
        </div>
        <div className="nga-tk-head-actions">
          <button type="button" className="nga-tk-btn nga-tk-btn-ghost nga-tk-btn-icon"
            onClick={() => loadTickets(true)} title="Refresh" aria-label="Refresh tickets" disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? 'nga-tk-spin' : ''} />
          </button>
          <button type="button" className="nga-tk-btn nga-tk-btn-primary" onClick={openRaise}>
            <Plus size={16} />
            <span>Raise Ticket</span>
          </button>
        </div>
      </header>

      <section className="nga-tk-status-grid" role="tablist" aria-label="Ticket status summary">
        {statusCards.map(({ key, label, icon: Icon, tone }) => {
          const active = statusFilter === key;
          return (
            <button key={key} type="button" role="tab" aria-selected={active}
              className={`nga-tk-status-card is-${tone}${active ? ' is-active' : ''}`}
              onClick={() => setStatusFilter(key)}>
              <div className="nga-tk-status-top">
                <span className="nga-tk-status-label">{label}</span>
                <Icon size={17} />
              </div>
              <div className="nga-tk-status-value">
                {loading ? <Sk w={26} h={16} /> : (counts[key] || 0)}
              </div>
            </button>
          );
        })}
      </section>

      <section className="nga-tk-toolbar">
        <div className="nga-tk-tabs" role="tablist" aria-label="Filter tickets by status">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button key={tab.key} type="button" role="tab" aria-selected={active}
                className={`nga-tk-tab${active ? ' is-active' : ''}`}
                onClick={() => setStatusFilter(tab.key)}>
                {tab.label} {loading ? <Sk w={14} h={9} /> : `(${counts[tab.key] || 0})`}
              </button>
            );
          })}
        </div>
        <label className="nga-tk-search">
          <Search size={15} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tickets..." aria-label="Search tickets" />
        </label>
      </section>

      <section className="nga-tk-split">
        <div className="nga-tk-card nga-tk-queue">
          <div className="nga-tk-queue-head">
            <span>Ticket Queue</span>
            <span>{loading ? 'Loading…' : queue.length ? `Showing 1–${queue.length} of ${queue.length}` : '0 tickets'}</span>
          </div>
          <div className="nga-tk-list">
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="nga-tk-row-skel">
                  <div className="nga-tk-skel-line is-wide" />
                  <div className="nga-tk-skel-line is-short" />
                </div>
              ))
            ) : queue.length === 0 ? (
              <div className="nga-tk-empty">
                <Ticket size={22} />
                <span>{tickets.length === 0 ? 'No tickets raised yet.' : 'No tickets match this filter.'}</span>
              </div>
            ) : queue.map((t) => {
              const key = ticketKey(t);
              const selected = key === selectedKey;
              return (
                <button key={key} type="button" aria-pressed={selected}
                  className={`nga-tk-row${selected ? ' is-selected' : ''}`}
                  onClick={() => setSelectedKey(key)}>
                  <div className="nga-tk-row-main">
                    <div className="nga-tk-row-top">
                      <span className="nga-tk-row-subject">{t.subject || 'Untitled ticket'}</span>
                      <span className="nga-tk-row-desk">#{t.desk_number || '—'}</span>
                      <span className="nga-tk-row-dept">{prettyDept(t)}</span>
                    </div>
                    <div className="nga-tk-row-meta">
                      <span>NGO: {t.ngo || '—'}</span>
                      <span>·</span>
                      <span>By {raiserName(t)}</span>
                      <span>·</span>
                      <span>{formatDate(t.created_at)}</span>
                    </div>
                  </div>
                  <div className="nga-tk-row-side">
                    <StatusPill status={t.status} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <aside className="nga-tk-card nga-tk-inspector" aria-label="Ticket details">
          {!detail ? (
            (loading || detailLoading) ? (
              <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="nga-tk-insp-head">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                    <Sk w={132} h={10} />
                    <Sk w={186} h={16} />
                  </div>
                  <Sk w={64} h={20} r={999} />
                </div>
                <div className="nga-tk-info-grid">
                  {[0, 1].map((i) => (
                    <div key={i} className="nga-tk-info-box">
                      <Sk w={78} h={10} />
                      <Sk w={i ? 132 : 88} h={13} style={{ marginTop: 6 }} />
                    </div>
                  ))}
                </div>
                <div className="nga-tk-desc-box">
                  <Sk w={126} h={10} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                    <Sk w="94%" h={11} />
                    <Sk w="76%" h={11} />
                    <Sk w="52%" h={10} style={{ marginTop: 4 }} />
                  </div>
                </div>
                <div className="nga-tk-priority-row">
                  <Sk w={64} h={10} />
                  <Sk w={62} h={20} r={999} />
                </div>
                <div className="nga-tk-thread">
                  <div className="nga-tk-thread-head">
                    <Sk w={84} h={12} />
                  </div>
                  <div className="nga-tk-thread-empty">
                    <Sk w="66%" h={38} r={12} />
                  </div>
                </div>
                <div className="nga-tk-composer">
                  <Sk w="100%" h={58} r={10} style={{ flex: 1 }} />
                  <Sk w={34} h={34} r={10} />
                </div>
              </div>
            ) : (
              <div className="nga-tk-empty is-inspector">
                <MessageSquare size={24} />
                <span>{tickets.length === 0 ? 'No tickets to show.' : 'Select a ticket to view its details.'}</span>
              </div>
            )
          ) : (
            <>
              <div className="nga-tk-insp-head">
                <div className="nga-tk-insp-title-wrap">
                  <div className="nga-tk-insp-eyebrow">
                    <span>Desk #{detail.desk_number || '—'}</span>
                    <span className="nga-tk-eyebrow-dot">·</span>
                    <span>{formatDate(detail.created_at)}</span>
                  </div>
                  <h2 className="nga-tk-insp-title">{detail.subject || 'Untitled ticket'}</h2>
                </div>
                <StatusPill status={detail.status} />
              </div>

              <div className="nga-tk-info-grid">
                <div className="nga-tk-info-box">
                  <span className="nga-tk-info-label">Department</span>
                  <span className="nga-tk-info-value">{prettyDept(detail)}</span>
                </div>
                <div className="nga-tk-info-box">
                  <span className="nga-tk-info-label">NGO / Raised By</span>
                  <span className="nga-tk-info-value">{detail.ngo || '—'} · {raiserName(detail)}</span>
                </div>
              </div>

              <div className="nga-tk-desc-box">
                <span className="nga-tk-info-label">Description &amp; Notes</span>
                <p>{detail.description || 'No description provided.'}</p>
                <div className="nga-tk-desc-meta">
                  <span>Category: {detail._source === 'developer' ? 'Developers' : categoryLabel(detail.category)}</span>
                  {detail.reference_id && <span>Reference: {detail.reference_id}</span>}
                </div>
              </div>

              <div className="nga-tk-priority-row">
                <span className="nga-tk-info-label">Priority</span>
                <PriorityPill priority={detail.priority} />
              </div>

              {detail.resolution && (
                <div className="nga-tk-resolution">
                  <span className="nga-tk-resolution-label">Resolution</span>
                  <p>{detail.resolution}</p>
                </div>
              )}

              <div className="nga-tk-thread">
                <div className="nga-tk-thread-head">
                  <span>Conversation</span>
                  <span className="nga-tk-thread-count">{replies.length}</span>
                </div>
                {detailLoading ? (
                  <div className="nga-tk-thread-empty"><Loader2 size={14} className="nga-tk-spin" /> Loading conversation…</div>
                ) : replies.length === 0 ? (
                  <div className="nga-tk-thread-empty">No replies yet.</div>
                ) : (
                  <div className="nga-tk-thread-list">
                    {replies.map((r) => (
                      <div key={r.id || `${r.created_at}-${r.message}`} className="nga-tk-reply">
                        <div className="nga-tk-reply-meta">
                          <span className="nga-tk-reply-from">
                            {r.sender_panel
                              ? (r.sender_name || String(r.sender_panel).replace(/_/g, ' '))
                              : r.sender_name || (r.sender_type === 'user' ? 'Support' : 'You')}
                          </span>
                          <span>· {formatDateTime(r.created_at)}</span>
                        </div>
                        <div className="nga-tk-reply-msg">{r.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {actionError && (
                <div className="nga-tk-error">
                  <AlertCircle size={14} />
                  <span>{actionError}</span>
                </div>
              )}

              {isActiveDetail && (
                <div className="nga-tk-composer">
                  <textarea ref={replyRef} value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Type your reply..."
                    rows={2} aria-label="Reply message" />
                  <button type="button" className="nga-tk-send-btn" onClick={handleReply}
                    disabled={sendingReply || !replyText.trim()}
                    title="Send reply" aria-label="Send reply">
                    {sendingReply ? <Loader2 size={15} className="nga-tk-spin" /> : <Send size={15} />}
                  </button>
                </div>
              )}

              {isActiveDetail && canResolveDetail && (
                <div className="nga-tk-resolve-box">
                  <label className="nga-tk-info-label" htmlFor="ngaTkResolution">Resolution Note</label>
                  <textarea id="ngaTkResolution" ref={resolutionRef} value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Required before resolving — shown to the person who raised this ticket"
                    rows={2} />
                </div>
              )}

              {(isActiveDetail || (!isActiveDetail && canResolveDetail)) && (
                <div className="nga-tk-actions">
                  {isActiveDetail && canResolveDetail && (
                    <button type="button" className="nga-tk-btn nga-tk-btn-primary nga-tk-btn-flex"
                      onClick={handleResolve} disabled={savingStatus}>
                      {savingStatus ? 'Saving…' : 'Mark Resolved'}
                    </button>
                  )}
                  {isActiveDetail && (
                    <button type="button" className="nga-tk-btn nga-tk-btn-ghost nga-tk-btn-flex"
                      onClick={() => {
                        replyRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                        replyRef.current?.focus();
                      }}>
                      Reply
                    </button>
                  )}
                  {!isActiveDetail && canResolveDetail && (
                    <button type="button" className="nga-tk-btn nga-tk-btn-primary nga-tk-btn-flex"
                      onClick={handleReopen} disabled={savingStatus}>
                      <RotateCcw size={14} />
                      <span>{savingStatus ? 'Reopening…' : 'Reopen Ticket'}</span>
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </aside>
      </section>

      {showRaise && (
        <div className="nga-tk-modal-overlay" onClick={() => !submitting && setShowRaise(false)}>
          <div className="nga-tk-modal" role="dialog" aria-modal="true" aria-labelledby="ngaTkRaiseTitle"
            onClick={(e) => e.stopPropagation()}>
            <div className="nga-tk-modal-head">
              <h2 id="ngaTkRaiseTitle">Raise New Ticket</h2>
              <button type="button" className="nga-tk-modal-close" onClick={() => !submitting && setShowRaise(false)}
                aria-label="Close modal">
                <X size={17} />
              </button>
            </div>
            <div className="nga-tk-modal-body">
              {formErrors._general && (
                <div className="nga-tk-error">
                  <AlertCircle size={14} />
                  <span>{formErrors._general}</span>
                </div>
              )}

              <label className="nga-tk-field">
                <span>Subject <em>*</em></span>
                <input type="text" value={form.subject}
                  placeholder="Short summary of the issue..."
                  className={formErrors.subject ? 'is-invalid' : ''}
                  onChange={(e) => {
                    setForm((p) => ({ ...p, subject: e.target.value }));
                    if (formErrors.subject) setFormErrors((p) => { const n = { ...p }; delete n.subject; return n; });
                  }} />
                {formErrors.subject && <small className="nga-tk-field-err">{formErrors.subject}</small>}
              </label>

              <div className="nga-tk-field-row">
                <label className="nga-tk-field">
                  <span>Desk # <em>*</em></span>
                  <input type="text" value={form.desk_number}
                    placeholder={deskLoading ? 'Fetching your desk...' : 'e.g. DESK-1 (AFLF)'}
                    className={formErrors.desk_number ? 'is-invalid' : ''}
                    onChange={(e) => {
                      setForm((p) => ({ ...p, desk_number: e.target.value }));
                      if (formErrors.desk_number) setFormErrors((p) => { const n = { ...p }; delete n.desk_number; return n; });
                    }} />
                  {formErrors.desk_number && <small className="nga-tk-field-err">{formErrors.desk_number}</small>}
                </label>
                <label className="nga-tk-field">
                  <span>NGO</span>
                  <input type="text" value={form.ngo} placeholder="e.g. AFLF Cabin"
                    onChange={(e) => setForm((p) => ({ ...p, ngo: e.target.value }))} />
                </label>
              </div>
              <div className="nga-tk-asset-hint">
                {deskLoading ? 'Fetching your asset info...' : 'Desk and NGO auto-fill from your assigned asset when available.'}
              </div>

              <div className="nga-tk-field-row">
                <label className="nga-tk-field">
                  <span>Category</span>
                  <select value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}>
                    {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </label>
                <label className="nga-tk-field">
                  <span>Priority</span>
                  <select value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
                    {PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="nga-tk-route-hint">Routed to: <strong>{routeLabel(form.category)}</strong></div>

              <label className="nga-tk-field">
                <span>Description</span>
                <div className="nga-tk-textarea-wrap">
                  <textarea value={form.description} maxLength={200} rows={3}
                    placeholder="Describe the issue in detail..."
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
                  <span className={`nga-tk-counter${form.description.length > 180 ? ' is-warn' : ''}`}>
                    {form.description.length}/200
                  </span>
                </div>
              </label>
            </div>
            <div className="nga-tk-modal-foot">
              <button type="button" className="nga-tk-btn nga-tk-btn-ghost" onClick={() => setShowRaise(false)}
                disabled={submitting}>Cancel</button>
              <button type="button" className="nga-tk-btn nga-tk-btn-primary" onClick={handleRaise} disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit Ticket'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
