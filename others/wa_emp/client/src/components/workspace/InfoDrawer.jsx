import {
  Bell, BellOff, FileText, Image as ImageIcon, Info, LogOut, Mic, Phone, Trash2, Users, X, ShieldCheck,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { formatChatTime, phoneFromJid, senderColor } from '../../utils.js';

function chatMeta(chat) {
  if (chat.type === 'group') return `${chat.participantsCount || (chat.participants || []).length || 0} participants`;
  if (chat.type === 'channel') return 'Channel · read-only';
  if (chat.type === 'broadcast') return 'Broadcast list';
  return 'WhatsApp contact';
}

export default function InfoDrawer({ chat, messages = [], open, onClose, onToggleMute, onRequestClear, onCloseChat }) {
  if (!chat) return null;

  const mediaCount = messages.filter((m) => ['image', 'video', 'sticker'].includes(m.type)).length;
  const docCount = messages.filter((m) => m.type === 'document').length;
  const audioCount = messages.filter((m) => ['audio', 'ptt'].includes(m.type)).length;
  const starredCount = messages.filter((m) => m.starred).length;
  const phone = phoneFromJid(chat.jid);
  const participants = chat.participants || [];

  return (
    <>
      {open && <button type="button" className="info-scrim" aria-label="Close chat info" onClick={onClose} />}
      <aside className={`info-drawer ${open ? 'is-open' : ''}`} aria-hidden={!open} aria-label="Chat info">
        <div className="info-head">
          <h2>Chat info</h2>
          <button type="button" className="wa-icon-btn" onClick={onClose} aria-label="Close chat info"><X size={21} /></button>
        </div>

        <div className="info-scroll">
          <div className="info-profile">
            <Avatar name={chat.name} seed={chat.jid} size={112} square={chat.type !== 'dm'} />
            <h3>{chat.name}</h3>
            <p>{chatMeta(chat)}</p>
          </div>

          <div className="info-facts">
            {chat.type === 'dm' && phone && (
              <div className="info-fact"><span><Phone size={17} /></span><div><small>Phone</small><strong>{phone}</strong></div></div>
            )}
            {chat.about && (
              <div className="info-fact"><span><Info size={17} /></span><div><small>About</small><strong>{chat.about}</strong></div></div>
            )}
            <div className="info-fact">
              <span><ShieldCheck size={17} /></span>
              <div><small>Workspace</small><strong>Shared with active employees</strong></div>
            </div>
          </div>

          {(mediaCount + docCount + audioCount + starredCount) > 0 && (
            <div className="info-media-summary">
              {mediaCount > 0 && <span><ImageIcon size={15} /> {mediaCount} media</span>}
              {docCount > 0 && <span><FileText size={15} /> {docCount} docs</span>}
              {audioCount > 0 && <span><Mic size={15} /> {audioCount} audio</span>}
              {starredCount > 0 && <span>★ {starredCount} starred</span>}
            </div>
          )}

          {chat.type === 'group' && participants.length > 0 && (
            <div className="info-section">
              <div className="info-section-title"><Users size={16} /> Participants <small>{participants.length}</small></div>
              <ul className="info-participants">
                {participants.slice(0, 40).map((p) => (
                  <li key={p.jid}>
                    <Avatar name={p.name || phoneFromJid(p.jid) || 'Member'} seed={p.jid} size={34} />
                    <div>
                      <strong style={{ color: senderColor(p.jid) }}>{p.name || phoneFromJid(p.jid) || 'Group member'}</strong>
                      <small>{p.admin ? (p.admin === 'superadmin' ? 'Group creator' : 'Group admin') : 'Participant'}</small>
                    </div>
                  </li>
                ))}
              </ul>
              {participants.length > 40 && <p className="info-more">+{participants.length - 40} more participants</p>}
            </div>
          )}

          {chat.lastMessageAt && (
            <div className="info-section info-last">
              <div className="info-section-title">Last activity</div>
              <p>{formatChatTime(chat.lastMessageAt)} · {chat.lastMessageAt ? new Date(chat.lastMessageAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</p>
              {chat.lastMessageText && <p className="info-last-text">{chat.lastMessageText}</p>}
            </div>
          )}

          <div className="info-actions">
            <button type="button" className="info-action" onClick={() => onToggleMute?.(!chat.muted)}>
              <span>{chat.muted ? <Bell size={18} /> : <BellOff size={18} />}</span>
              <div><strong>{chat.muted ? 'Unmute notifications' : 'Mute notifications'}</strong><small>Applies to this workspace view</small></div>
            </button>
            <button type="button" className="info-action" onClick={onRequestClear}>
              <span><Trash2 size={18} /></span>
              <div><strong>Clear chat</strong><small>Remove this chat&apos;s messages from the workspace only</small></div>
            </button>
            <button type="button" className="info-action is-danger" onClick={onCloseChat}>
              <span><LogOut size={18} /></span>
              <div><strong>Close chat</strong><small>Return to the chat list</small></div>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
