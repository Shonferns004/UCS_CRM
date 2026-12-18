import { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw, MessageSquareText, Megaphone, Mail, Globe, Plus, Sparkles,
  Trash2, Search, CheckCircle2, ArrowRight, TriangleAlert,
} from 'lucide-react';
import { api } from '../../../api/auth';
import { parseLeadNotes } from '../../../utils/leadNotes';
import './leadsHubNew.css';

const SUGGESTION = {
  interested: { label: 'Interested' },
  review: { label: 'Review' },
  low: { label: 'Low' },
};
const CHANNELS = [
  { key: 'whatsapp', label: 'WhatsApp', icon: MessageSquareText, hint: 'Chat' },
  { key: 'meta', label: 'Meta', icon: Megaphone, hint: 'FB & IG' },
  { key: 'email', label: 'Email', icon: Mail, hint: 'Replies' },
  { key: 'google', label: 'Google', icon: Globe, hint: 'Search' },
];
const NGO_PILLS = [
  { key: 'all', label: 'All' },
  { key: 'BSCT', label: 'BSCT', tone: 'bsct', dot: 'bg-blue-600' },
  { key: 'AFLF', label: 'AFLF', tone: 'aflf', dot: 'bg-emerald-600' },
  { key: 'MANN', label: 'MANN', tone: 'mann', dot: 'bg-pink-600' },
];

function parseNotes(notes) {
  const parsed = parseLeadNotes(notes);
  return {
    message: parsed.message,
    template: parsed.template,
    account: parsed.account,
    platform: parsed.platform,
    campaign: parsed.campaign,
    form: parsed.form,
  };
}
const isMetaLead = (lead) => lead?.source === 'Meta Lead Ad';
const platformOf = (lead) => {
  const fromColumn = String(lead?.meta_platform || '').toLowerCase();
  if (fromColumn) return fromColumn;
  const fromNotes = parseNotes(lead?.notes).platform.toLowerCase();
  if (fromNotes) return fromNotes;
  return isMetaLead(lead) ? 'meta' : 'whatsapp';
};
const platformMeta = (platform, sourceKey) => {
  if (sourceKey === 'whatsapp') return { label: 'WhatsApp' };
  if (sourceKey === 'email') return { label: 'Email' };
  if (sourceKey === 'google') return { label: 'Google Ads' };
  const p = String(platform || '').toLowerCase();
  if (p === 'ig' || p.includes('instagram')) return { label: 'Instagram' };
  return { label: 'Facebook' };
};
const isValidIndianMobile = (value) => {
  const digits = String(value || '').replace(/[^0-9]/g, '');
  return digits.length === 10
    || (digits.length === 12 && digits.startsWith('91'))
    || (digits.length === 11 && digits.startsWith('0'));
};
function ngoNameOf(account) {
  const key = String(account || '').toLowerCase();
  if (key.startsWith('bsct')) return 'BSCT';
  if (key.startsWith('aflf')) return 'AFLF';
  if (key.startsWith('mann')) return 'MANN';
  if (!key || key === 'unknown') return 'Unmapped';
  return account || 'Unmapped';
}
const ngoToneOf = (ngo) => (ngo === 'BSCT' ? 'bsct' : ngo === 'AFLF' ? 'aflf' : ngo === 'MANN' ? 'mann' : 'other');
const sourceKeyOfLead = (lead) => {
  const src = String(lead?.source_key || lead?.lead_source || '').toLowerCase();
  if (src === 'meta' || src === 'whatsapp' || src === 'email' || src === 'google') return src;
  return platformOf(lead) === 'whatsapp' ? 'whatsapp' : 'meta';
};
const ngoOfLead = (lead) => ngoNameOf(lead.account_ngo || parseNotes(lead.notes).account);
function formatPhone(p) {
  const s = String(p || '').replace(/[^0-9]/g, '');
  return s.length === 12 && s.startsWith('91') ? `+${s}` : s;
}
function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function initialsOf(name) {
  const src = String(name || '?').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : src.slice(0, 2)).toUpperCase();
}
const suggestionOf = (lead) => {
  const raw = lead?.suggestion || {};
  const key = String(raw.label || 'low').toLowerCase();
  const tone = SUGGESTION[key] || SUGGESTION.low;
  const pct = Math.max(0, Math.min(100, Number(raw.score) || 0));
  const aiTag = raw.source === 'ai' ? 'AI' : 'RULES';
  return { key: SUGGESTION[key] ? key : 'low', tone, pct, aiTag };
};

const Sk = ({ w, h = 12, r, style }) => (
  <span className="nga-sk" style={{ width: w, height: h, borderRadius: r ?? Math.min(6, h / 2), ...style }} />
);

export default function LeadsHubNew() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [rerunId, setRerunId] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [source, setSource] = useState('whatsapp');
  const [ngoFilter, setNgoFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [placingUnplaced, setPlacingUnplaced] = useState(false);
  const [fetchingGoogle, setFetchingGoogle] = useState(false);
  const [tab, setTab] = useState('inbox');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [crmLeads, setCrmLeads] = useState([]);
  const [crmLoading, setCrmLoading] = useState(true);
  const [crmError, setCrmError] = useState('');
  const [pollingReplies, setPollingReplies] = useState(false);
  const [pollNotice, setPollNotice] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/ngo-admin/ss-leads');
      setLeads(Array.isArray(data) ? data : (data?.data || []));
    } catch (e) {
      setError(e?.message || 'Failed to load leads');
    } finally {
      setLoading(false);
    }
  };

  const loadCrm = async () => {
    setCrmLoading(true);
    setCrmError('');
    try {
      const data = await api('/accounts/bulk-email/replies?limit=200');
      setCrmLeads(Array.isArray(data) ? data : (data?.data || []));
    } catch (e) {
      setCrmError(e?.message || 'Failed to load email replies');
      setCrmLeads([]);
    } finally {
      setCrmLoading(false);
    }
  };

  useEffect(() => { load(); }, []);
  useEffect(() => { loadCrm(); }, []);
  useEffect(() => { setSelectedIndex(0); }, [source, ngoFilter, tab, query]);

  const sourceLeads = useMemo(() => leads.filter((lead) => sourceKeyOfLead(lead) === source), [leads, source]);
  const ngoLeads = useMemo(
    () => (ngoFilter === 'all' ? sourceLeads : sourceLeads.filter((lead) => ngoOfLead(lead) === ngoFilter)),
    [sourceLeads, ngoFilter],
  );
  const inboxLeads = useMemo(() => ngoLeads.filter((lead) => !lead.in_station), [ngoLeads]);
  const queueLeads = useMemo(() => ngoLeads.filter((lead) => lead.in_station), [ngoLeads]);

  const counts = useMemo(() => {
    const bySource = { whatsapp: 0, meta: 0, email: crmLeads.length, google: 0 };
    leads.forEach((lead) => {
      const s = sourceKeyOfLead(lead);
      if (bySource[s] != null) bySource[s] += 1;
    });
    bySource.email = crmLeads.length;
    return { bySource };
  }, [leads, crmLeads.length]);

  const ngoCounts = useMemo(() => {
    const c = { all: sourceLeads.length, BSCT: 0, AFLF: 0, MANN: 0 };
    sourceLeads.forEach((lead) => {
      const n = ngoOfLead(lead);
      if (c[n] != null) c[n] += 1;
    });
    return c;
  }, [sourceLeads]);

  const shown = useMemo(() => {
    const base = tab === 'queue' ? queueLeads : inboxLeads;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((lead) => (
      String(lead.name || '').toLowerCase().includes(q)
      || String(lead.phone || '').toLowerCase().includes(q)
    ));
  }, [tab, queueLeads, inboxLeads, query]);

  const safeIndex = Math.min(selectedIndex, Math.max(0, shown.length - 1));
  const selectedLead = shown[safeIndex] || null;
  const aiPending = leads.filter((lead) => !lead.in_station && !lead.ai_at).length;
  const waInbox = leads.filter((lead) => sourceKeyOfLead(lead) === 'whatsapp' && !lead.in_station).length;
  const isEmail = source === 'email';
  const isRefreshing = loading || crmLoading || pollingReplies || fetchingGoogle;

  const addToStation = async (lead) => {
    if (!lead) return;
    setAdding(lead.id);
    setError('');
    setNotice('');
    try {
      const res = await api(`/ngo-admin/ss-leads/${lead.id}/add`, { method: 'POST', body: JSON.stringify({}) });
      setLeads((prev) => prev.map((item) => (
        item.id === lead.id
          ? {
            ...item,
            in_station: true,
            placed_station: res.station || item.suggested_station,
            placed_fro_name: res.fro_name || item.station_owner_name || null,
            placed_status: 'pending',
          }
          : item
      )));
      setNotice(res.message || 'Added to station');
    } catch (e) {
      setError(e?.message || 'Could not add this lead');
    } finally {
      setAdding(null);
    }
  };

  const addAllShown = async () => {
    const ids = shown.filter((lead) => !lead.in_station).slice(0, 50).map((lead) => lead.id);
    if (!ids.length) return;
    setBulkBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api('/ngo-admin/ss-leads/add-bulk', { method: 'POST', body: JSON.stringify({ ids }) });
      await load();
      setNotice(`Added ${res.placed || 0} lead${res.placed === 1 ? '' : 's'} to stations${res.already ? ` · ${res.already} already placed` : ''}`);
    } catch (e) {
      setError(e?.message || 'Bulk add failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const placeUnplacedMeta = async () => {
    if (placingUnplaced) return;
    setPlacingUnplaced(true);
    setError('');
    setNotice('');
    try {
      const res = await api('/meta-ads/leads/place-unplaced', {
        method: 'POST',
        body: JSON.stringify({ days: 180, limit: 500 }),
      });
      await load();
      setNotice(`Placed ${res.placed || 0} lead(s)${res.skipped ? ` · ${res.skipped} skipped (invalid phone)` : ''}`);
    } catch (e) {
      setError(e?.message || 'Could not place leads');
    } finally {
      setPlacingUnplaced(false);
    }
  };

  const fetchGoogleLeads = async () => {
    setFetchingGoogle(true);
    try {
      const res = await api('/google-ads/leads/sync', {
        method: 'POST',
        body: JSON.stringify({ days: 30 }),
      });
      setNotice(`Fetched ${res.ingested || 0} Google lead(s)${res.backfilled ? ` · ${res.backfilled} placed` : ''}${res.duplicates ? ` · ${res.duplicates} already present` : ''}`);
    } catch (e) {
      setError(e?.message || 'Could not fetch Google leads');
    } finally {
      setFetchingGoogle(false);
    }
  };

  const runAi = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api('/ngo-admin/ss-leads/ai-batch', { method: 'POST', body: JSON.stringify({ limit: 12 }) });
      await load();
      setNotice(
        `AI scored ${res.scored || 0} lead(s)`
        + (res.failed ? ` · ${res.failed} failed` : '')
        + (res.remaining ? ` · ${res.remaining} left — run again` : ' · all scored'),
      );
    } catch (e) {
      setError(e?.message || 'AI scoring failed');
    } finally {
      setAiBusy(false);
    }
  };

  const rerunAi = async (lead) => {
    if (!lead || rerunId) return;
    setRerunId(lead.id);
    setError('');
    setNotice('');
    try {
      const res = await api(`/ngo-admin/ss-leads/${lead.id}/ai`, { method: 'POST', body: JSON.stringify({}) });
      const sug = res?.suggestion || {};
      const label = String(sug.label || 'low').toLowerCase();
      setLeads((prev) => prev.map((item) => (
        item.id === lead.id
          ? {
            ...item,
            ai_at: new Date().toISOString(),
            suggestion: {
              ...sug,
              label: SUGGESTION[label] ? label : 'low',
              score: Number(sug.score) || 0,
              reasons: Array.isArray(sug.reasons) ? sug.reasons : (sug.reasons ? [sug.reasons] : []),
              source: sug.source === 'rules' ? 'rules' : 'ai',
            },
          }
          : item
      )));
      setNotice('AI score updated');
    } catch (e) {
      setError(e?.message || 'AI scoring failed');
    } finally {
      setRerunId(null);
    }
  };

  const remove = async (leadId) => {
    if (!window.confirm('Delete this lead? It will also be removed from its SS station queue.')) return;
    setDeleting(leadId);
    setError('');
    setNotice('');
    try {
      await api(`/leads/${leadId}`, { method: 'DELETE' });
      setLeads((prev) => prev.filter((lead) => lead.id !== leadId));
      setNotice('Lead deleted');
    } catch (e) {
      setError(e?.message || 'Delete failed');
    } finally {
      setDeleting(null);
    }
  };

  const pollReplies = async () => {
    setPollingReplies(true);
    setPollNotice('');
    setCrmError('');
    try {
      const res = await api('/accounts/bulk-email/replies/poll', { method: 'POST', body: JSON.stringify({}), timeout: 120000 });
      setPollNotice(res?.message || 'Replies checked.');
      await loadCrm();
    } catch (e) {
      setCrmError(e?.message || 'Could not check replies.');
    } finally {
      setPollingReplies(false);
    }
  };

  const refreshAll = async () => {
    setError('');
    setNotice('');
    setPollNotice('');
    if (source === 'email') {
      await pollReplies();
      return;
    }
    if (source === 'google') await fetchGoogleLeads();
    await load();
  };

  const selectChannel = (key) => {
    setSource(key);
    setNgoFilter('all');
    setTab('inbox');
    setSelectedIndex(0);
    setNotice('');
    setError('');
  };

  const goLead = (delta) => {
    if (!shown.length) return;
    setSelectedIndex((idx) => (safeIndex + delta + shown.length) % shown.length);
  };

  const renderInspector = () => {
    if (!selectedLead) {
      if (loading && leads.length === 0) {
        return (
          <aside className="nga-lh-inspector" aria-label="Loading lead details" aria-hidden="true">
            <div className="nga-lh-inspector-head">
              <div className="nga-lh-inspector-id">
                <Sk w={40} h={40} r={999} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <Sk w={138} h={15} />
                  <Sk w={112} h={10} />
                </div>
              </div>
              <Sk w={30} h={30} r={8} />
            </div>
            <div className="nga-lh-chips">
              <Sk w={48} h={20} r={999} />
              <Sk w={66} h={20} r={6} />
              <Sk w={84} h={20} r={6} />
            </div>
            <div className="nga-lh-box">
              <Sk w={84} h={10} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                <Sk w="92%" h={11} />
                <Sk w="74%" h={11} />
              </div>
            </div>
            <div className="nga-lh-box is-white">
              <div className="nga-lh-ai-head">
                <Sk w={94} h={10} />
                <Sk w={92} h={20} r={999} />
              </div>
              <Sk w="100%" h={8} r={999} style={{ display: 'block', marginTop: 12 }} />
            </div>
            <div className="nga-lh-box is-white is-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                <Sk w={74} h={10} />
                <Sk w={128} h={13} />
                <Sk w={96} h={10} />
              </div>
              <Sk w={20} h={20} r={6} />
            </div>
            <div className="nga-lh-inspector-actions">
              <Sk w="100%" h={36} r={10} style={{ flex: 1 }} />
              <Sk w={96} h={36} r={10} />
            </div>
          </aside>
        );
      }
      return (
        <aside className="nga-lh-inspector" aria-label="Selected lead details">
          <div className="nga-lh-select-hint">Select a lead from the queue to inspect details and assign to a station.</div>
        </aside>
      );
    }
    const lead = selectedLead;
    const ngo = ngoOfLead(lead);
    const leadSource = sourceKeyOfLead(lead);
    const platform = platformMeta(platformOf(lead), leadSource);
    const parsed = parseNotes(lead.notes);
    const sug = suggestionOf(lead);
    const invalid = !isValidIndianMobile(lead.phone);
    const station = lead.placed_station || lead.suggested_station || '—';
    const owner = lead.placed_fro_name || lead.station_owner_name || (lead.station_owner_missing ? 'No FRO assigned' : 'Unassigned');
    const isMetaOrGoogle = leadSource === 'meta' || leadSource === 'google';
    const replyText = parsed.message || '—';
    const canAdd = tab === 'inbox' && !lead.in_station && !invalid && !isMetaOrGoogle;
    return (
      <aside className="nga-lh-inspector" aria-label="Selected lead details">
        <div className="nga-lh-inspector-head">
          <div className="nga-lh-inspector-id">
            <div className="nga-lh-avatar" aria-hidden="true">{initialsOf(lead.name || lead.phone)}</div>
            <div style={{ minWidth: 0 }}>
              <h2 className="nga-lh-inspector-name">{lead.name || formatPhone(lead.phone) || 'Unknown'}</h2>
              <div className="nga-lh-inspector-sub">{formatPhone(lead.phone) || '—'} · {formatTime(lead.created_at)}</div>
            </div>
          </div>
          <button type="button" className="nga-lh-del" onClick={() => remove(lead.id)}
            disabled={deleting === lead.id} aria-label={`Delete ${lead.name || 'lead'}`} title="Delete lead">
            <Trash2 size={16} />
          </button>
        </div>

        <div className="nga-lh-chips">
          <span className={`nga-lh-ngo is-${ngoToneOf(ngo)}`}>{ngo}</span>
          <span className="nga-lh-chip">{platform.label}</span>
          {parsed.campaign && <span className="nga-lh-chip is-campaign">{parsed.campaign}</span>}
        </div>

        <div className="nga-lh-box">
          <span className="nga-lh-label">Reply / Answers</span>
          <p className="nga-lh-reply-text">{replyText}</p>
        </div>

        <div className="nga-lh-box is-white">
          <div className="nga-lh-ai-head">
            <span className="nga-lh-label">AI Qualification</span>
            <span className={`nga-lh-ai is-${sug.key}`} title={Array.isArray(lead.suggestion?.reasons) ? lead.suggestion.reasons.join(' · ') : undefined}>
              <span>{sug.tone.label} {sug.pct}%</span>
              <span className="nga-lh-ai-tag">{sug.aiTag}</span>
            </span>
          </div>
          <div className="nga-lh-ai-track">
            <div className={`nga-lh-ai-fill is-${sug.key}`} style={{ width: `${sug.pct}%` }} />
          </div>
        </div>

        <div className="nga-lh-box is-white is-row">
          <div style={{ minWidth: 0 }}>
            <div className="nga-lh-label">Target Station</div>
            <div className="nga-lh-target-name">{station}</div>
            <div className="nga-lh-target-fro">FRO: {owner}</div>
          </div>
          <ArrowRight size={20} className="nga-lh-target-arrow" />
        </div>

        {invalid && (
          <div className="nga-lh-warn">
            <TriangleAlert size={18} style={{ flexShrink: 0 }} />
            <span>Invalid phone format — fix or discard before routing to station.</span>
          </div>
        )}

        <div className="nga-lh-inspector-actions">
          {lead.in_station ? (
            <span className="nga-lh-check"><CheckCircle2 size={15} /> On station</span>
          ) : invalid ? (
            <button type="button" className="nga-lh-btn is-disabled-primary" disabled>Invalid phone</button>
          ) : isMetaOrGoogle ? (
            <button type="button" className="nga-lh-btn is-disabled-primary" disabled title="This source auto-places valid numbers">Auto-place pending</button>
          ) : (
            <button type="button" className="nga-lh-btn is-primary" onClick={() => addToStation(lead)} disabled={adding === lead.id}>
              <Plus size={15} />
              <span>{adding === lead.id ? 'Adding...' : 'Add to station'}</span>
            </button>
          )}
          <button type="button" className="nga-lh-btn" onClick={() => rerunAi(lead)} disabled={rerunId === lead.id}>
            <Sparkles size={14} />
            <span>{rerunId === lead.id ? 'Scoring...' : 'Re-run AI'}</span>
          </button>
        </div>

        {shown.length > 1 && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, paddingTop: 2 }}>
            <button type="button" className="nga-lh-btn" style={{ height: 28, padding: '0 10px', fontSize: 11 }} onClick={() => goLead(-1)}>Prev</button>
            <button type="button" className="nga-lh-btn" style={{ height: 28, padding: '0 10px', fontSize: 11 }} onClick={() => goLead(1)}>Next</button>
          </div>
        )}
      </aside>
    );
  };

  return (
    <div className="nga-lh-page">
      <header className="nga-lh-head">
        <div style={{ minWidth: 0 }}>
          <div className="nga-lh-eyebrow-row">
            <span className="nga-lh-eyebrow">Lead Triage</span>
            <span className="nga-lh-eyebrow-dot">·</span>
            <span className="nga-lh-eyebrow-soft">Auto-routed by NGO &amp; Source</span>
          </div>
          <h1>Leads Hub</h1>
          <p>Review incoming replies, inspect AI intent scores, and assign leads to their NGO station FRO.</p>
        </div>
        <div className="nga-lh-head-actions">
          <button type="button" className="nga-lh-btn is-primary" onClick={runAi}
            disabled={aiBusy || aiPending === 0}
            title={aiPending === 0 ? 'Every inbox lead is already scored' : 'Score the next 12 leads with the AI model'}>
            <Sparkles size={16} />
            <span>{aiBusy ? 'AI scoring...' : `Run AI (${aiPending})`}</span>
          </button>
          <button type="button" className="nga-lh-btn" onClick={placeUnplacedMeta} disabled={placingUnplaced}
            title="Place every Meta lead that is not on a station yet (valid phone only)">
            <Plus size={16} />
            <span>{placingUnplaced ? 'Placing...' : 'Place unplaced'}</span>
          </button>
          <button type="button" className="nga-lh-btn" onClick={refreshAll} disabled={isRefreshing}>
            <RefreshCw size={16} className={isRefreshing ? 'nga-lh-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {error && <div className="nga-lh-banner is-error">{error}</div>}
      {notice && <div className="nga-lh-banner is-success">{notice}</div>}
      {pollNotice && <div className="nga-lh-banner is-info">{pollNotice}</div>}
      {crmError && <div className="nga-lh-banner is-error">{crmError}</div>}

      <section className="nga-lh-channels" role="tablist" aria-label="Lead channels">
        {CHANNELS.map((ch) => {
          const Icon = ch.icon;
          const active = source === ch.key;
          const count = counts.bySource[ch.key] || 0;
          const sub = ch.key === 'whatsapp'
            ? `WhatsApp · ${waInbox} inbox`
            : ch.key === 'meta'
              ? 'Meta Lead Forms'
              : ch.key === 'email'
                ? 'Email Campaigns'
                : 'Google Ads & 80G';
          return (
            <button key={ch.key} type="button" role="tab" aria-selected={active}
              className={`nga-lh-channel${active ? ' is-active' : ''}`}
              onClick={() => selectChannel(ch.key)}>
              <div className="nga-lh-channel-top">
                <span className={`nga-lh-channel-ico is-${ch.key}`}><Icon size={18} /></span>
                {active
                  ? <span className="nga-lh-channel-pill">Active</span>
                  : <span className="nga-lh-channel-hint">{ch.hint}</span>}
              </div>
              <div>
                <div className="nga-lh-channel-count">
                  {(ch.key === 'email' ? (crmLoading && crmLeads.length === 0) : (loading && leads.length === 0))
                    ? <Sk w={38} h={20} />
                    : count.toLocaleString('en-IN')}
                </div>
                <div className="nga-lh-channel-sub">{sub}</div>
              </div>
            </button>
          );
        })}
      </section>

      {isEmail ? (
        crmLoading && crmLeads.length === 0 ? (
          <section className="nga-lh-email-card" aria-label="Loading email replies" aria-hidden="true">
            <div className="nga-lh-queue-head">
              <span>Email Replies</span>
              <Sk w={54} h={10} />
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="nga-lh-email-row">
                <div className="nga-lh-email-top">
                  <Sk w={i % 2 ? 128 : 152} h={13} />
                  <Sk w={52} h={10} />
                </div>
                <div className="nga-lh-chips">
                  <Sk w={172} h={20} r={6} />
                  <Sk w={110} h={20} r={6} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <Sk w="78%" h={11} />
                  <Sk w="52%" h={11} />
                </div>
              </div>
            ))}
          </section>
        ) : crmLeads.length === 0 ? (
          <section className="nga-lh-email-empty">
            <div className="nga-lh-email-ico"><Mail size={24} /></div>
            <h2>No email replies yet</h2>
            <p>Replies to bulk email campaigns will appear here. Use Refresh to poll the inbox.</p>
          </section>
        ) : (
          <section className="nga-lh-email-card">
            <div className="nga-lh-queue-head">
              <span>Email Replies</span>
              <span>{crmLeads.length} shown</span>
            </div>
            {crmLeads.map((r, i) => {
              const email = r.from_email || r.email || '';
              const replyText = String(r.body || '').replace(/\s+/g, ' ').trim();
              return (
                <div key={r.message_id || r.lead_id || i} className="nga-lh-email-row">
                  <div className="nga-lh-email-top">
                    <span className="nga-lh-email-name">{r.lead_name || r.from_name || '—'}</span>
                    <span className="nga-lh-email-addr">{formatTime(r.received_at)}</span>
                  </div>
                  <div className="nga-lh-chips">
                    <span className="nga-lh-chip">{email || '—'}</span>
                    {(r.campaign_subject || r.subject) && <span className="nga-lh-chip is-campaign">{r.campaign_subject || r.subject}</span>}
                  </div>
                  <p className="nga-lh-email-body">{replyText || '—'}</p>
                </div>
              );
            })}
          </section>
        )
      ) : (
        <>
          <section className="nga-lh-toolbar">
            <div className="nga-lh-queue-tabs">
              <button type="button" className={`nga-lh-queue-tab${tab === 'inbox' ? ' is-active' : ''}`}
                onClick={() => setTab('inbox')}>
                Inbox <span className="nga-lh-queue-count">
                  {loading && leads.length === 0 ? <Sk w={12} h={9} /> : inboxLeads.length}
                </span>
              </button>
              <button type="button" className={`nga-lh-queue-tab${tab === 'queue' ? ' is-active' : ''}`}
                onClick={() => setTab('queue')}>
                On station <span className="nga-lh-queue-count">
                  {loading && leads.length === 0 ? <Sk w={12} h={9} /> : queueLeads.length}
                </span>
              </button>
            </div>

            <div className="nga-lh-ngo-pills" role="tablist" aria-label="NGO filter">
              {NGO_PILLS.map((ngo) => (
                <button key={ngo.key} type="button" role="tab" aria-selected={ngoFilter === ngo.key}
                  className={`nga-lh-ngo-pill${ngo.tone ? ` is-${ngo.tone}` : ''}${ngoFilter === ngo.key ? ' is-active' : ''}`}
                  onClick={() => setNgoFilter(ngo.key)}>
                  {ngo.key !== 'all' && <span className={`nga-lh-ngo-dot is-${ngo.tone}`} aria-hidden="true" />}
                  <span>
                    {ngo.label} {loading && leads.length === 0 ? <Sk w={12} h={9} /> : (ngoCounts[ngo.key] || 0)}
                  </span>
                </button>
              ))}
            </div>

            <div className="nga-lh-toolbar-right">
              <label className="nga-lh-search">
                <Search size={16} />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name or phone..." aria-label="Search name or phone" />
              </label>
              {tab === 'inbox' && (
                <button type="button" className="nga-lh-addall" onClick={addAllShown}
                  disabled={bulkBusy || shown.length === 0 || source === 'meta' || source === 'google'}
                  title={source === 'meta' || source === 'google' ? 'Meta and Google leads are placed automatically' : 'Add up to 50 visible leads to their stations'}>
                  <Plus size={15} />
                  <span>{bulkBusy ? 'Adding...' : `Add all (${Math.min(shown.length, 50)})`}</span>
                </button>
              )}
            </div>
          </section>

          <section className="nga-lh-split">
            <div className="nga-lh-queue-card">
              <div className="nga-lh-queue-head">
                <span>Incoming Queue</span>
                <span>{shown.length} shown</span>
              </div>
              <div className="nga-lh-list">
                {loading && leads.length === 0 ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <div key={`lead-skel-${i}`} className="nga-lh-row" style={{ cursor: 'default' }} aria-hidden="true">
                      <div className="nga-lh-row-main">
                        <div className="nga-lh-row-top">
                          <Sk w={i % 2 ? 112 : 138} h={13} />
                          <Sk w={34} h={16} r={999} />
                          <Sk w={78} h={10} />
                        </div>
                        <p className="nga-lh-row-reply">
                          <Sk w={`${i % 2 ? 62 : 78}%`} h={11} style={{ display: 'block' }} />
                        </p>
                        <div className="nga-lh-row-meta">
                          <Sk w={58} h={9} />
                          <Sk w={40} h={9} />
                        </div>
                      </div>
                      <div className="nga-lh-row-side">
                        <Sk w={68} h={20} r={999} />
                        <Sk w={58} h={16} r={999} />
                      </div>
                    </div>
                  ))
                ) : shown.length === 0 ? (
                  <div className="nga-lh-empty">
                    {tab === 'inbox'
                      ? (source === 'meta'
                        ? 'No Meta leads waiting. Every valid number is placed automatically; only invalid phone numbers stay here.'
                        : source === 'google'
                          ? 'No Google leads waiting. Every valid number is placed automatically; only invalid phone numbers stay here.'
                          : 'No leads match this filter.')
                      : 'Nothing on station for this filter yet.'}
                  </div>
                ) : shown.map((lead, idx) => {
                  const ngo = ngoOfLead(lead);
                  const sug = suggestionOf(lead);
                  const parsed = parseNotes(lead.notes);
                  const invalid = !isValidIndianMobile(lead.phone);
                  const station = lead.placed_station || lead.suggested_station || '—';
                  const selected = idx === safeIndex;
                  return (
                    <button key={lead.id} type="button"
                      className={`nga-lh-row${selected ? ' is-selected' : ''}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedIndex(idx)}>
                      <div className="nga-lh-row-main">
                        <div className="nga-lh-row-top">
                          <span className="nga-lh-row-name">{lead.name || formatPhone(lead.phone) || 'Unknown'}</span>
                          <span className={`nga-lh-ngo is-${ngoToneOf(ngo)}`}>{ngo}</span>
                          <span className="nga-lh-row-phone">{formatPhone(lead.phone) || '—'}</span>
                        </div>
                        <p className="nga-lh-row-reply">{parsed.message || '—'}</p>
                        <div className="nga-lh-row-meta">
                          <span>{station}</span>
                          <span>·</span>
                          <span>{formatTime(lead.created_at)}</span>
                        </div>
                      </div>
                      <div className="nga-lh-row-side">
                        <span className={`nga-lh-ai is-${sug.key}`}>{sug.tone.label} {sug.pct}%</span>
                        {lead.in_station
                          ? <span className="nga-lh-row-status is-station">On station</span>
                          : invalid
                            ? <span className="nga-lh-row-status is-invalid">Invalid phone</span>
                            : <span className="nga-lh-row-status is-ready">Ready</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {renderInspector()}
          </section>
        </>
      )}
    </div>
  );
}
