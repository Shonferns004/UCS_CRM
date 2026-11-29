import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Inbox, Loader2, MessageSquare, RefreshCw, Send, ShieldOff, UserPlus } from 'lucide-react';
import { api } from '../../../../../api/auth';
import { messageApi, type ChatMessage } from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useToast } from '../hooks/useToast';
import './Leads.css';

type Lead = {
  id: string;
  chat_key: string;
  chat_id: string | null;
  chat_phone: string | null;
  chat_name: string | null;
  is_group: boolean;
  last_message_at: number | null;
  last_message: string | null;
  last_message_type: string | null;
  ignored_at: string | null;
  created_at: string;
  number_id: string;
  number_phone: string | null;
  number_label: string | null;
  session_id: string | null;
  session_status: string | null;
};

type Station = { ngo_id: string; station: string; ngo_name: string | null };

const SYNC_THROTTLE_MS = 5 * 60 * 1000;

function displayPhone(value: string | null | undefined) {
  const digits = String(value || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length > 10) {
    const country = digits.slice(0, digits.length - 10);
    const rest = digits.slice(-10);
    return `+${country} ${rest.slice(0, 5)} ${rest.slice(5)}`;
  }
  return `+${digits}`;
}

function displayTime(seconds: number | null) {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

export function Leads() {
  useDocumentTitle('Leads');
  const toast = useToast();
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [assigning, setAssigning] = useState<Lead | null>(null);
  const [stations, setStations] = useState<Station[]>([]);
  const [stationsLoading, setStationsLoading] = useState(false);
  const [pickedStation, setPickedStation] = useState('');
  const [saving, setSaving] = useState(false);
  const [replying, setReplying] = useState<Lead | null>(null);
  const [replyMessages, setReplyMessages] = useState<ChatMessage[]>([]);
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api(`/openwa-leads?limit=300${showAll ? '&all=1' : ''}`);
      setLeads(Array.isArray(data?.leads) ? data.leads : []);
      setTotal(Number(data?.total) || 0);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Could not load the leads queue.');
    } finally {
      setLoading(false);
    }
  }, [showAll]);

  const sync = useCallback(async ({ silent = false } = {}) => {
    setSyncing(true);
    try {
      const result = await api('/openwa-leads/sync', { method: 'POST', body: JSON.stringify({}) });
      if (!silent) {
        const failed = Array.isArray(result?.failures) ? result.failures.length : 0;
        toastRef.current.success(
          `Checked ${result?.sessions ?? 0} number(s), ${result?.registered ?? 0} chat(s)` +
            (failed ? `, ${failed} number(s) could not be read` : ''),
        );
      }
      await load();
      try {
        sessionStorage.setItem('openwa_leads_synced_at', String(Date.now()));
      } catch {
        /* storage unavailable */
      }
    } catch (err: any) {
      if (!silent) toastRef.current.error(err?.message || 'Could not sync WhatsApp chats.');
    } finally {
      setSyncing(false);
    }
  }, [load]);

  useEffect(() => {
    void load();
    let last = 0;
    try {
      last = Number(sessionStorage.getItem('openwa_leads_synced_at') || 0);
    } catch {
      /* storage unavailable */
    }
    if (Date.now() - last > SYNC_THROTTLE_MS) void sync({ silent: true });
  }, [load, sync]);

  // Keep the queue current while the page is open: refresh the list every minute
  // and ask the gateway for new chats every two.
  useEffect(() => {
    const refresh = setInterval(() => void load(), 60_000);
    const scan = setInterval(() => void sync({ silent: true }), 120_000);
    return () => {
      clearInterval(refresh);
      clearInterval(scan);
    };
  }, [load, sync]);

  const openAssign = async (lead: Lead) => {
    setAssigning(lead);
    setPickedStation('');
    setStations([]);
    setStationsLoading(true);
    try {
      const data = await api(`/openwa-leads/stations?numberId=${encodeURIComponent(lead.number_id)}`);
      setStations(Array.isArray(data?.stations) ? data.stations : []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load this number’s stations.');
      setAssigning(null);
    } finally {
      setStationsLoading(false);
    }
  };

  const assign = async () => {
    if (!assigning || !pickedStation) return;
    const [ngoId, station] = pickedStation.split('\u0000');
    if (!ngoId || !station) return;
    setSaving(true);
    try {
      await api(`/openwa-leads/${encodeURIComponent(assigning.id)}/assign`, {
        method: 'POST',
        body: JSON.stringify({ ngoId, station }),
      });
      toast.success('Chat assigned to the station.');
      setAssigning(null);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not assign the chat.');
    } finally {
      setSaving(false);
    }
  };

  const ignore = async (lead: Lead) => {
    try {
      await api(`/openwa-leads/${encodeURIComponent(lead.id)}/ignore`, {
        method: 'POST',
        body: JSON.stringify({ ignored: true }),
      });
      setLeads((prev) => prev.filter((row) => row.id !== lead.id));
      setTotal((prev) => Math.max(0, prev - 1));
      toast.success('Lead ignored.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not ignore the lead.');
    }
  };

  const replyChatId = (lead: Lead) => lead.chat_id || lead.chat_key;

  // Read the conversation from the gateway's stored messages. `getChatHistory` is the
  // whatsapp-web.js path and is unsupported by the Baileys engine, so this uses the
  // DB-backed list instead.
  const loadThread = async (lead: Lead) => {
    if (!lead.session_id) return;
    const { messages } = await messageApi.getChatMessages(lead.session_id, replyChatId(lead), 60, 0);
    const timeOf = (message: ChatMessage) =>
      Number(message.timestamp) || new Date(message.createdAt).getTime() / 1000 || 0;
    setReplyMessages([...(messages || [])].sort((a, b) => timeOf(a) - timeOf(b)));
  };

  const openReply = async (lead: Lead) => {
    if (!lead.session_id) {
      toast.error('This number is not connected, so it cannot reply right now.');
      return;
    }
    setReplying(lead);
    setReplyText('');
    setReplyMessages([]);
    setReplyLoading(true);
    try {
      await loadThread(lead);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load this conversation.');
    } finally {
      setReplyLoading(false);
    }
  };

  const sendReply = async () => {
    const text = replyText.trim();
    if (!replying || !replying.session_id || !text || replySending) return;
    setReplySending(true);
    try {
      await messageApi.sendText(replying.session_id, replyChatId(replying), text);
      setReplyText('');
      await loadThread(replying);
      await load();
      toast.success('Reply sent.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not send the reply.');
    } finally {
      setReplySending(false);
    }
  };

  const stationsByNgo = useMemo(() => {
    const map = new Map<string, { id: string; name: string; stations: Station[] }>();
    for (const station of stations) {
      const key = station.ngo_id;
      const entry = map.get(key) || { id: key, name: station.ngo_name || 'NGO', stations: [] };
      entry.stations.push(station);
      map.set(key, entry);
    }
    return [...map.values()];
  }, [stations]);

  return (
    <div className="leads-page">
      <PageHeader
        title="Leads"
        subtitle="New WhatsApp chats that could not be matched to a station. Assign one and it appears in that station's inbox."
        badge={<span className="leads-count">{total}</span>}
        actions={
          <button className="leads-btn primary" onClick={() => void sync()} disabled={syncing || loading}>
            {syncing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
            {syncing ? 'Checking chats…' : 'Check for new chats'}
          </button>
        }
      />

      {error ? (
        <div className="leads-error">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button className="leads-btn" onClick={() => void load()}>Retry</button>
        </div>
      ) : loading ? (
        <div className="leads-state">
          <Loader2 size={24} className="spin" />
          <span>Loading leads…</span>
        </div>
      ) : leads.length === 0 ? (
        <div className="leads-state">
          <Inbox size={34} />
          <strong>No unassigned chats</strong>
          <span>Every new chat was matched to a station. Press “Check for new chats” after a message arrives.</span>
        </div>
      ) : (
        <>
          <label className="leads-toggle">
            <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
            Show older chats too
          </label>
          <div className="leads-table-wrap">
            <table className="leads-table">
            <thead>
              <tr>
                <th>Contact</th>
                <th>Number</th>
                <th>Received on</th>
                <th>Last message</th>
                <th>When</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <div className="leads-contact">
                      <span className="leads-avatar">{(lead.chat_name || lead.chat_phone || '?').trim()[0]?.toUpperCase()}</span>
                      <div>
                        <strong>{lead.chat_name || (lead.is_group ? 'Group' : 'Unknown contact')}</strong>
                        <small>{lead.is_group ? 'Group chat' : 'Direct chat'}</small>
                      </div>
                    </div>
                  </td>
                  <td className="leads-mono">
                    {lead.is_group ? 'Group' : (displayPhone(lead.chat_phone || lead.chat_key) || '—')}
                  </td>
                  <td>
                    <div className="leads-number">
                      <strong>{lead.number_label || displayPhone(lead.number_phone) || 'WhatsApp number'}</strong>
                      <small>{lead.session_status || '—'}</small>
                    </div>
                  </td>
                  <td className="leads-preview">{lead.last_message || '—'}</td>
                  <td className="leads-time">{displayTime(lead.last_message_at) || '—'}</td>
                  <td>
                    <div className="leads-actions">
                      <button
                        className="leads-btn"
                        title="Reply without assigning"
                        onClick={() => void openReply(lead)}
                      >
                        <MessageSquare size={14} />
                        Reply
                      </button>
                      <button className="leads-btn primary" onClick={() => void openAssign(lead)}>
                        <UserPlus size={14} />
                        Assign
                      </button>
                      <button className="leads-btn ghost" title="Ignore this chat" onClick={() => void ignore(lead)}>
                        <ShieldOff size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > leads.length && (
            <p className="leads-foot">Showing {leads.length} of {total}. Assign or ignore the oldest ones to see more.</p>
          )}
          </div>
        </>
      )}

      {assigning && (
        <div className="leads-modal-overlay" onClick={() => !saving && setAssigning(null)}>
          <div className="leads-modal" onClick={(event) => event.stopPropagation()}>
            <h2>Assign chat</h2>
            <p className="leads-modal-sub">
              {assigning.chat_name || displayPhone(assigning.chat_phone) || 'This chat'} · received on{' '}
              {assigning.number_label || displayPhone(assigning.number_phone) || 'this number'}
            </p>

            {stationsLoading ? (
              <div className="leads-state compact">
                <Loader2 size={18} className="spin" /> Loading stations…
              </div>
            ) : stations.length === 0 ? (
              <div className="leads-error compact">
                <AlertCircle size={16} />
                <span>This number has no stations assigned yet. Assign a station to the number first.</span>
              </div>
            ) : (
              <label className="leads-field">
                <span>Station</span>
                <select value={pickedStation} onChange={(event) => setPickedStation(event.target.value)}>
                  <option value="">Choose a station…</option>
                  {stationsByNgo.map((group) => (
                    <optgroup key={group.id} label={group.name}>
                      {group.stations.map((station) => (
                        <option key={`${station.ngo_id}\u0000${station.station}`} value={`${station.ngo_id}\u0000${station.station}`}>
                          {station.ngo_name ? `${station.ngo_name} · ` : ''}{station.station}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            )}

            <div className="leads-modal-actions">
              <button className="leads-btn" onClick={() => setAssigning(null)} disabled={saving}>Cancel</button>
              <button className="leads-btn primary" onClick={() => void assign()} disabled={!pickedStation || saving || stations.length === 0}>
                {saving ? <Loader2 size={14} className="spin" /> : <UserPlus size={14} />}
                {saving ? 'Assigning…' : 'Assign to station'}
              </button>
            </div>
          </div>
        </div>
      )}

      {replying && (
        <div className="leads-modal-overlay" onClick={() => !replySending && setReplying(null)}>
          <div className="leads-modal leads-reply-modal" onClick={(event) => event.stopPropagation()}>
            <h2>Reply · {replying.chat_name || displayPhone(replying.chat_phone) || 'Lead'}</h2>
            <p className="leads-modal-sub">
              From {replying.number_label || displayPhone(replying.number_phone) || 'this number'} — the chat
              stays in Leads until it is assigned.
            </p>

            {replyLoading ? (
              <div className="leads-state compact">
                <Loader2 size={18} className="spin" /> Loading conversation…
              </div>
            ) : (
              <div className="leads-reply-thread">
                {replyMessages.length === 0 ? (
                  <span className="leads-reply-empty">No messages to show.</span>
                ) : (
                  replyMessages.map((message) => (
                    <div
                      key={message.id}
                      className={`leads-reply-bubble ${message.direction === 'outgoing' ? 'out' : 'in'}`}
                    >
                      <span>{message.body || `[${message.type}]`}</span>
                      <time>
                        {(message.timestamp
                          ? new Date(Number(message.timestamp) * 1000)
                          : new Date(message.createdAt)
                        ).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </div>
                  ))
                )}
              </div>
            )}

            <div className="leads-reply-composer">
              <textarea
                value={replyText}
                onChange={(event) => setReplyText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void sendReply();
                  }
                }}
                placeholder="Type a reply…"
                rows={2}
                disabled={replySending}
              />
              <button
                className="leads-btn primary"
                onClick={() => void sendReply()}
                disabled={!replyText.trim() || replySending}
              >
                {replySending ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                {replySending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
