import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, Loader2, MessageSquare, RefreshCw, Search, ShieldCheck, Smartphone, Trash2,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { api } from '../../api.js';
import { formatDateTime } from '../../utils.js';

const SCOPE_META = {
  everyone: { label: 'Deleted for everyone', cls: 'is-everyone' },
  me: { label: 'Deleted for me', cls: 'is-me' },
  chat_clear: { label: 'Chat cleared', cls: 'is-chat' },
};

function scopeMeta(scope) {
  return SCOPE_META[scope] || SCOPE_META.me;
}

function previewText(log) {
  if (log.scope === 'chat_clear' || log.messageType === 'chat') {
    return log.messageBody || 'Cleared all messages in this chat';
  }
  const body = (log.messageBody || log.messageCaption || '').trim();
  if (body) return body;
  switch (log.messageType) {
    case 'image': return 'Photo';
    case 'video': return 'Video';
    case 'audio':
    case 'ptt': return 'Voice message';
    case 'document': return 'Document';
    case 'sticker': return 'Sticker';
    case 'location': return 'Location';
    case 'revoked': return 'Deleted message';
    default: return `[${log.messageType || 'message'}]`;
  }
}

export default function DeletionLogView({ version = 0 }) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('all');
  const [scopeFilter, setScopeFilter] = useState('all');

  const loadLogs = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const data = await api('/admin/deletion-logs?limit=300');
      setLogs(data.logs || []);
    } catch (err) {
      setError(err.message || 'Could not load the deletion log.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadLogs({ silent: logs.length > 0 }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [version]);

  const accounts = useMemo(() => {
    const map = new Map();
    for (const log of logs) {
      if (!map.has(log.accountId)) map.set(log.accountId, log.accountLabel || log.accountId);
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [logs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (accountFilter !== 'all' && log.accountId !== accountFilter) return false;
      if (scopeFilter !== 'all' && log.scope !== scopeFilter) return false;
      if (!q) return true;
      return [
        log.chatName, log.chatJid, log.messageBody, log.messageCaption, log.messageId,
        log.deletedByName, log.deletedByEmail, log.deletedByRole, log.accountLabel, log.messageSender,
      ].some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [logs, search, accountFilter, scopeFilter]);

  const hasFilters = Boolean(search.trim()) || accountFilter !== 'all' || scopeFilter !== 'all';

  return (
    <div className="admin-view log-view">
      {error && (
        <div className="form-error" role="alert">
          <AlertCircle size={17} /><span>{error}</span>
          <button type="button" className="link-btn" style={{ marginLeft: 'auto' }} onClick={() => loadLogs()}>Retry</button>
        </div>
      )}

      <div className="wa-page-head">
        <div>
          <span className="admin-eyebrow">Audit trail</span>
          <h2>Deleted messages</h2>
          <p>Every message deleted from the workspace — what was deleted, which user deleted it and which WhatsApp account it belonged to.</p>
        </div>
        <div className="wa-page-actions">
          <button type="button" className="btn btn-outline" onClick={() => loadLogs()} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <section className="log-panel">
        <div className="log-toolbar">
          <div className="log-search">
            <Search size={17} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search message, chat, user or account…"
              aria-label="Search deletion log"
            />
          </div>
          <select
            className="log-filter"
            value={accountFilter}
            onChange={(event) => setAccountFilter(event.target.value)}
            aria-label="Filter by WhatsApp account"
          >
            <option value="all">All WhatsApp accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>{account.label}</option>
            ))}
          </select>
          <select
            className="log-filter"
            value={scopeFilter}
            onChange={(event) => setScopeFilter(event.target.value)}
            aria-label="Filter by deletion type"
          >
            <option value="all">All deletion types</option>
            <option value="me">Deleted for me</option>
            <option value="everyone">Deleted for everyone</option>
            <option value="chat_clear">Chat cleared</option>
          </select>
          <span className="log-count">{filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}</span>
        </div>

        {loading && logs.length === 0 ? (
          <div className="log-empty"><Loader2 size={22} className="spin" /><strong>Loading deletion log…</strong></div>
        ) : logs.length === 0 ? (
          <div className="log-empty">
            <span className="log-empty-ico"><Trash2 size={24} /></span>
            <strong>No messages have been deleted yet</strong>
            <p>When someone deletes a message or clears a chat from the workspace, the entry will appear here with the user and WhatsApp account.</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="log-empty">
            <span className="log-empty-ico"><Search size={22} /></span>
            <strong>No entries match your filters</strong>
            <p>Try a different keyword, account or deletion type.</p>
            {hasFilters && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => { setSearch(''); setAccountFilter('all'); setScopeFilter('all'); }}>
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="log-table-wrap">
            <table className="log-table">
              <thead>
                <tr>
                  <th>Deleted message</th>
                  <th>Chat</th>
                  <th>Deleted by</th>
                  <th>WhatsApp account</th>
                  <th>Deleted at</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((log) => {
                  const scope = scopeMeta(log.scope);
                  const chatLabel = log.chatName || log.chatJid || 'Unknown chat';
                  return (
                    <tr key={log.id}>
                      <td data-label="Deleted message">
                        <div className="log-msg">
                          <div className="log-msg-top">
                            <span className={`log-scope ${scope.cls}`}>{scope.label}</span>
                            {log.messageType && log.messageType !== 'text' && log.scope !== 'chat_clear' && (
                              <span className="log-type">{log.messageType}</span>
                            )}
                          </div>
                          <p className="log-msg-text">{previewText(log)}</p>
                          {log.messageSender && log.scope !== 'chat_clear' && (
                            <small className="log-msg-meta">Sent by {log.messageSender}</small>
                          )}
                        </div>
                      </td>
                      <td data-label="Chat">
                        <div className="log-chat">
                          <MessageSquare size={15} aria-hidden="true" />
                          <div>
                            <strong>{chatLabel}</strong>
                            {log.chatName && log.chatJid && log.chatJid !== log.chatName && <small>{log.chatJid}</small>}
                          </div>
                        </div>
                      </td>
                      <td data-label="Deleted by">
                        <div className="log-user">
                          <Avatar name={log.deletedByName || 'User'} seed={log.deletedByEmail || log.deletedByName || 'user'} size={32} />
                          <div>
                            <strong>{log.deletedByName || 'Unknown user'}</strong>
                            <small>
                              {log.deletedByEmail || '—'}
                              {log.deletedByRole ? ` · ${log.deletedByRole === 'admin' ? 'Admin' : 'Employee'}` : ''}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td data-label="WhatsApp account">
                        <div className="log-account">
                          <Smartphone size={15} aria-hidden="true" />
                          <div>
                            <strong>{log.accountLabel || log.accountId}</strong>
                            <small>{log.accountId}</small>
                          </div>
                        </div>
                      </td>
                      <td data-label="Deleted at">
                        <span className="log-time">{log.deletedAt ? formatDateTime(new Date(log.deletedAt)) : '—'}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="log-foot-note">
        <ShieldCheck size={14} /> This log is admin-only. Entries are kept even if a WhatsApp account is later disconnected or removed.
      </p>
    </div>
  );
}
