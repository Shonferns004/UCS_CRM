import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft, ArrowRight, CircleDashed, Loader2, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing,
  Radio, RefreshCw, UsersRound, Video, X,
} from 'lucide-react';
import { api, mediaUrl } from '../../api.js';
import Avatar from '../Avatar.jsx';
import { colorFor, formatChatTime, formatTime } from '../../utils.js';
import { CALL_STATUS_LABELS } from './constants.js';

function ListSkeleton({ rows = 5 }) {
  return (
    <div className="list-skeleton">
      {Array.from({ length: rows }).map((_, i) => (
        <div className="list-skel-row" key={i}>
          <span className="chat-skel-avatar" />
          <span className="chat-skel-lines"><i /><i /></span>
        </div>
      ))}
    </div>
  );
}

function PanelEmpty({ icon: Icon, title, children, action }) {
  return (
    <div className="side-empty side-empty-tall">
      <span className="side-empty-ico"><Icon size={28} /></span>
      <strong>{title}</strong>
      <p>{children}</p>
      {action}
    </div>
  );
}

/* -------------------------------- Calls -------------------------------- */

export function CallsPanel({ version }) {
  const [calls, setCalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/calls');
      setCalls(data.calls || []);
    } catch (err) {
      setError(err.message || 'Could not load calls.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, version]);

  return (
    <section className="side-panel" aria-label="Calls">
      <header className="side-head">
        <h1>Calls</h1>
        <div className="side-head-actions">
          <button type="button" className="wa-icon-btn" onClick={load} aria-label="Refresh calls" title="Refresh calls"><RefreshCw size={18} className={loading ? 'spin' : ''} /></button>
        </div>
      </header>
      <div className="panel-body">
        {loading && calls.length === 0 ? <ListSkeleton /> : error ? (
          <PanelEmpty icon={Phone} title="Couldn’t load calls">{error}</PanelEmpty>
        ) : calls.length === 0 ? (
          <PanelEmpty icon={Phone} title="No calls yet">
            Incoming call events appear here while the workspace is linked — missed, declined, answered and ended. To start a new voice or video call, use the phone that owns this WhatsApp number.
          </PanelEmpty>
        ) : (
          <ul className="call-list">
            {calls.map((call) => {
              const missed = ['missed', 'declined', 'rejected'].includes(call.status);
              const DirIcon = missed ? PhoneMissed : call.direction === 'outgoing' ? PhoneOutgoing : PhoneIncoming;
              return (
                <li className="call-item" key={call.id}>
                  <Avatar name={call.name} seed={call.chatJid || call.name} size={44} />
                  <div className="call-copy">
                    <strong>{call.name}</strong>
                    <small className={missed ? 'is-missed' : ''}>
                      <DirIcon size={14} /> {missed ? 'Missed' : call.direction === 'outgoing' ? 'Outgoing' : 'Incoming'} {call.video ? 'video' : 'voice'} call{call.status === 'answered' ? ' · Answered' : call.status === 'ended' ? ' · Ended' : call.status === 'ringing' ? ' · Ringing' : ''}
                    </small>
                  </div>
                  <div className="call-side">
                    <time>{formatChatTime(call.timestamp)}</time>
                    {call.video && <Video size={14} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {calls.length > 0 && <p className="panel-footnote">Calls are recorded as events from the linked device. Outgoing calls can’t be started from the workspace.</p>}
      </div>
    </section>
  );
}

/* ------------------------------- Status -------------------------------- */

export function StatusPanel({ version }) {
  const [updates, setUpdates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewerSender, setViewerSender] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/status-updates');
      setUpdates(data.updates || []);
    } catch (err) {
      setError(err.message || 'Could not load status updates.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, version]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const item of updates) {
      const key = item.senderJid || 'unknown';
      if (!map.has(key)) map.set(key, { senderJid: key, name: item.senderName || 'WhatsApp contact', items: [] });
      map.get(key).items.push(item);
    }
    return Array.from(map.values()).map((g) => ({ ...g, items: g.items.slice().sort((a, b) => a.timestamp - b.timestamp) }));
  }, [updates]);

  const activeGroup = viewerSender ? groups.find((g) => g.senderJid === viewerSender) : null;
  const closeViewer = useCallback(() => setViewerSender(null), []);

  return (
    <section className="side-panel" aria-label="Status updates">
      <header className="side-head">
        <h1>Status</h1>
        <div className="side-head-actions">
          <button type="button" className="wa-icon-btn" onClick={load} aria-label="Refresh status updates" title="Refresh status"><RefreshCw size={18} className={loading ? 'spin' : ''} /></button>
        </div>
      </header>

      <div className="panel-body">
        <div className="my-status-card">
          <span className="my-status-plus"><CircleDashed size={26} /></span>
          <div>
            <strong>My status</strong>
            <small>Posting new status updates isn’t supported from the workspace.</small>
          </div>
        </div>

        <div className="panel-section-label">Recent updates</div>
        {loading && updates.length === 0 ? <ListSkeleton rows={4} /> : error ? (
          <PanelEmpty icon={CircleDashed} title="Couldn’t load status updates">{error}</PanelEmpty>
        ) : groups.length === 0 ? (
          <PanelEmpty icon={CircleDashed} title="No status updates yet">
            When contacts share status updates and WhatsApp syncs them, they’ll show up here. Text, photos and videos can be viewed in a full-screen viewer.
          </PanelEmpty>
        ) : (
          <ul className="status-list">
            {groups.map((group) => {
              const latest = group.items[group.items.length - 1];
              return (
                <li key={group.senderJid}>
                  <button type="button" className="status-row" onClick={() => setViewerSender(group.senderJid)}>
                    <span className="status-ring"><Avatar name={group.name} seed={group.senderJid} size={46} /></span>
                    <span className="status-row-copy">
                      <strong>{group.name}</strong>
                      <small>{formatChatTime(latest.timestamp)} · {group.items.length} update{group.items.length === 1 ? '' : 's'}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {activeGroup && <StatusViewer group={activeGroup} onClose={closeViewer} />}
    </section>
  );
}

function StatusViewer({ group, onClose }) {
  const [index, setIndex] = useState(0);
  const item = group.items[index];
  const count = group.items.length;

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight') setIndex((i) => Math.min(count - 1, i + 1));
      if (event.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [count, onClose]);

  if (!item) return null;
  const bg = colorFor(group.senderJid);
  const isText = item.type === 'text';

  return createPortal((
    <div className="status-viewer" role="dialog" aria-modal="true" aria-label={`Status from ${group.name}`}>
      <div className="status-viewer-top">
        <div className="status-progress">
          {group.items.map((entry, i) => <span key={entry.id} className={i <= index ? 'is-seen' : ''} />)}
        </div>
        <div className="status-viewer-head">
          <Avatar name={group.name} seed={group.senderJid} size={38} />
          <div><strong>{group.name}</strong><small>{formatTime(item.timestamp)}</small></div>
          <button type="button" className="status-viewer-close" onClick={onClose} aria-label="Close status viewer"><X size={22} /></button>
        </div>
      </div>

      <div className="status-viewer-content" style={isText ? { background: bg } : undefined}>
        {isText && <p className="status-text">{item.body}</p>}
        {item.type === 'image' && (
          <div className="status-media-wrap">
            <StatusImage item={item} />
            {item.body && <p className="status-caption">{item.body}</p>}
          </div>
        )}
        {item.type === 'video' && (
          <div className="status-media-wrap">
            <video src={mediaUrl(item.chatJid, item.id)} controls autoPlay playsInline />
            {item.body && <p className="status-caption">{item.body}</p>}
          </div>
        )}
        {!isText && item.type !== 'image' && item.type !== 'video' && (
          <div className="status-fallback"><CircleDashed size={36} /><strong>Status preview unavailable</strong><small>This update type can’t be shown here.</small></div>
        )}
      </div>

      <div className="status-viewer-controls">
        <button type="button" onClick={() => setIndex((i) => Math.max(0, i - 1))} disabled={index === 0} aria-label="Previous status"><ArrowLeft size={20} /></button>
        <span>{index + 1} / {count}</span>
        <button type="button" onClick={() => setIndex((i) => Math.min(count - 1, i + 1))} disabled={index >= count - 1} aria-label="Next status"><ArrowRight size={20} /></button>
      </div>
    </div>
  ), document.body);
}

function StatusImage({ item }) {
  const [failed, setFailed] = useState(false);
  const src = mediaUrl(item.chatJid, item.id);
  if (failed) return <div className="status-fallback"><CircleDashed size={36} /><strong>Photo unavailable</strong><small>It may have expired on WhatsApp.</small></div>;
  return <img src={src} alt={item.body || 'Status update'} onError={() => setFailed(true)} />;
}

/* ------------------------------- Channels ------------------------------ */

function ChatLikeList({ items, emptyIcon, emptyTitle, emptyText, onOpenChat, showType }) {
  return (
    <ul className="directory-list">
      {items.map((chat) => (
        <li key={chat.jid}>
          <button type="button" className="directory-row" onClick={() => onOpenChat(chat)}>
            <Avatar name={chat.name} seed={chat.jid} size={48} square />
            <span className="directory-copy">
              <strong>{chat.name}</strong>
              <small>
                {showType === 'channel' ? (chat.about || 'Channel') : `${chat.participantsCount || (chat.participants || []).length || 0} participants${chat.about ? ` · ${chat.about}` : ''}`}
              </small>
              {chat.lastMessageText && <em>{chat.lastMessageText}</em>}
            </span>
            <time>{formatChatTime(chat.lastMessageAt)}</time>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ChannelsPanel({ onOpenChat, version }) {
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/channels');
      setChannels(data.channels || []);
    } catch (err) {
      setError(err.message || 'Could not load channels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, version]);

  return (
    <section className="side-panel" aria-label="Channels">
      <header className="side-head">
        <h1>Channels</h1>
        <div className="side-head-actions">
          <button type="button" className="wa-icon-btn" onClick={load} aria-label="Refresh channels" title="Refresh channels"><RefreshCw size={18} className={loading ? 'spin' : ''} /></button>
        </div>
      </header>
      <div className="panel-body">
        {loading && channels.length === 0 ? <ListSkeleton rows={4} /> : error ? (
          <PanelEmpty icon={Radio} title="Couldn’t load channels">{error}</PanelEmpty>
        ) : channels.length === 0 ? (
          <PanelEmpty icon={Radio} title="No channels yet">
            WhatsApp channels you follow appear here after the linked account syncs them. You can open a channel to read its updates; posting is not available from the workspace.
          </PanelEmpty>
        ) : (
          <>
            <div className="panel-section-label">Channels you follow</div>
            <ChatLikeList items={channels} showType="channel" onOpenChat={onOpenChat} />
            <p className="panel-footnote">Channels open read-only in the WhatsApp screen.</p>
          </>
        )}
      </div>
    </section>
  );
}

export function CommunitiesPanel({ onOpenChat, version }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/groups');
      setGroups(data.groups || []);
    } catch (err) {
      setError(err.message || 'Could not load groups.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, version]);

  return (
    <section className="side-panel" aria-label="Communities and groups">
      <header className="side-head">
        <h1>Communities</h1>
        <div className="side-head-actions">
          <button type="button" className="wa-icon-btn" onClick={load} aria-label="Refresh groups" title="Refresh groups"><RefreshCw size={18} className={loading ? 'spin' : ''} /></button>
        </div>
      </header>
      <div className="panel-body">
        <div className="panel-info-strip"><UsersRound size={17} /><span>Groups from your linked WhatsApp appear here. Open one to jump into its chat in the WhatsApp screen.</span></div>
        {loading && groups.length === 0 ? <ListSkeleton rows={4} /> : error ? (
          <PanelEmpty icon={UsersRound} title="Couldn’t load groups">{error}</PanelEmpty>
        ) : groups.length === 0 ? (
          <PanelEmpty icon={UsersRound} title="No groups yet">
            Group chats linked to this WhatsApp account will show up here once WhatsApp syncs them.
          </PanelEmpty>
        ) : (
          <>
            <div className="panel-section-label">Your groups <span>{groups.length}</span></div>
            <ChatLikeList items={groups} onOpenChat={onOpenChat} />
          </>
        )}
      </div>
    </section>
  );
}

export { Loader2 as PanelLoader };
