import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, BellOff, CheckCheck, ChevronDown, MessageCircle, MoreVertical, Pin, Plus, RefreshCw, Search,
  Smartphone, SquarePen, UsersRound, X,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { formatChatTime } from '../../utils.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'groups', label: 'Groups' },
];

export default function ChatListPanel({
  chats, loading, activeJid, onSelect, onNewChat, onMarkAllRead, syncing, syncStats,
  accounts = [], activeAccountId, onSwitchAccount,
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const unreadTotal = useMemo(() => chats.reduce((sum, chat) => sum + (chat.unreadCount || 0), 0), [chats]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/[^\d]/g, '');
    return chats.filter((chat) => {
      if (filter === 'unread' && !(chat.unreadCount > 0)) return false;
      if (filter === 'groups' && chat.type !== 'group') return false;
      if (!q) return true;
      return String(chat.name || '').toLowerCase().includes(q)
        || String(chat.lastMessageText || '').toLowerCase().includes(q)
        || (digits.length >= 3 && String(chat.jid || '').includes(digits));
    });
  }, [chats, search, filter]);

  const hasActiveFilter = Boolean(search.trim()) || filter !== 'all';

  const clearFilters = () => {
    setSearch('');
    setFilter('all');
  };

  return (
    <section className="side-panel chats-panel" aria-label="Chats">
      <header className="side-head">
        <h1>Chats</h1>
        <div className="side-head-actions">
          <button type="button" className="wa-icon-btn" onClick={onNewChat} aria-label="New chat" title="New chat (start a conversation)"><SquarePen size={20} /></button>
          <div className="side-menu-wrap" ref={menuRef}>
            <button type="button" className="wa-icon-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="Chat menu" aria-expanded={menuOpen}><MoreVertical size={20} /></button>
            {menuOpen && (
              <div className="side-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onNewChat(); }}><Plus size={16} /> New chat</button>
                <button type="button" role="menuitem" disabled={unreadTotal === 0} onClick={() => { setMenuOpen(false); onMarkAllRead(); }}>
                  <CheckCheck size={16} /> Mark all as read{unreadTotal > 0 ? ` (${unreadTotal})` : ''}
                </button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setFilter('all'); setSearch(''); }}><Archive size={16} /> Show all chats</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {accounts.length > 0 && (
        <div className="wa-account-switch">
          {accounts.length > 1 ? (
            <label className="wa-account-select">
              <Smartphone size={15} aria-hidden="true" />
              <select
                value={activeAccountId || ''}
                onChange={(event) => onSwitchAccount?.(event.target.value)}
                aria-label="Switch WhatsApp account"
              >
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.label}{account.me?.phone ? ` · +${account.me.phone}` : ''}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </label>
          ) : (
            <div className="wa-account-static">
              <Smartphone size={14} aria-hidden="true" />
              <span>{accounts[0].label}</span>
              {accounts[0].me?.phone && <small>+{accounts[0].me.phone}</small>}
            </div>
          )}
        </div>
      )}

      <div className="side-search">
        <Search size={17} aria-hidden="true" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
        {search && <button type="button" className="side-search-clear" onClick={() => setSearch('')} aria-label="Clear chat search"><X size={15} /></button>}
      </div>

      <div className="chat-filters" role="tablist" aria-label="Filter chats">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            className={filter === item.id ? 'is-active' : ''}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
            {item.id === 'unread' && unreadTotal > 0 ? <span className="filter-count">{unreadTotal}</span> : null}
          </button>
        ))}
      </div>

      {syncing && chats.length === 0 && (
        <div className="sync-banner">
          <RefreshCw size={14} className="spin" />
          <span>
            Loading your chats from WhatsApp…
            {syncStats?.messages ? ` ${Number(syncStats.messages).toLocaleString()} messages processed` : ''}
          </span>
        </div>
      )}

      <div className="chat-list" role="list">
        {loading && chats.length === 0 ? (
          Array.from({ length: 7 }).map((_, index) => (
            <div className="chat-item chat-item-skeleton" key={index}>
              <span className="chat-skel-avatar" />
              <span className="chat-skel-lines"><i /><i /></span>
            </div>
          ))
        ) : chats.length === 0 ? (
          <div className="side-empty">
            <span className="side-empty-ico"><MessageCircle size={30} /></span>
            <strong>{syncing ? 'Bringing in your chats…' : 'No chats yet'}</strong>
            <p>{syncing ? 'WhatsApp is syncing your history. Chats will appear here as they arrive.' : 'Start a conversation with a phone number, or wait for messages to arrive on your linked number.'}</p>
            {!syncing && <button type="button" className="btn-wa-soft" onClick={onNewChat}><Plus size={16} /> Start a new chat</button>}
          </div>
        ) : filtered.length === 0 ? (
          <div className="side-empty">
            <span className="side-empty-ico"><Search size={26} /></span>
            <strong>No chats found</strong>
            <p>{filter === 'unread' ? 'You’re all caught up — no unread chats.' : filter === 'groups' && !search ? 'No group chats have synced yet.' : 'Try a different name or keyword.'}</p>
            {hasActiveFilter && <button type="button" className="btn-wa-soft" onClick={clearFilters}>Clear filters</button>}
          </div>
        ) : (
          filtered.map((chat) => {
            const active = chat.jid === activeJid;
            const isGroup = chat.type === 'group';
            return (
              <button
                key={chat.jid}
                type="button"
                role="listitem"
                className={`chat-item ${active ? 'is-active' : ''} ${chat.unreadCount > 0 ? 'has-unread' : ''}`}
                onClick={() => onSelect(chat)}
                aria-current={active ? 'true' : undefined}
                title={chat.name}
              >
                <Avatar name={chat.name} seed={chat.jid} size={50} square={isGroup} />
                <span className="chat-item-main">
                  <span className="chat-item-top">
                    <strong className="chat-item-name">{chat.name}</strong>
                    <span className="chat-item-side">
                      {chat.muted && <BellOff size={13} aria-label="Muted" />}
                      <time className={chat.unreadCount > 0 ? 'is-unread' : ''}>{formatChatTime(chat.lastMessageAt)}</time>
                    </span>
                  </span>
                  <span className="chat-item-bottom">
                    <span className="chat-item-preview">
                      {chat.lastMessageFromMe && <CheckCheck size={15} className="preview-ticks" aria-hidden="true" />}
                      <span className={chat.lastMessageText === 'This message was deleted' ? 'deleted-preview' : ''}>
                        {chat.lastMessageText || (isGroup ? 'Group chat' : 'Message')}
                      </span>
                    </span>
                    <span className="chat-item-badges">
                      {chat.pinned && <Pin size={14} className="pin-ico" aria-label="Pinned" />}
                      {chat.unreadCount > 0 && <span className="chat-unread">{chat.unreadCount > 99 ? '99+' : chat.unreadCount}</span>}
                    </span>
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
      {chats.length > 0 && (
        <div className="side-foot">
          {syncing ? (
            <><RefreshCw size={12} className="spin" /> Loading older history in background — new messages are live</>
          ) : (
            <><UsersRound size={13} /> {chats.length} chat{chats.length === 1 ? '' : 's'} in this shared workspace</>
          )}
        </div>
      )}
    </section>
  );
}
