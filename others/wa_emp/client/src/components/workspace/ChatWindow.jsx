import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, LockKeyhole, MessageCircle, MoreVertical, Phone, Search, Users,
  Video, X,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { useToast } from '../Toast.jsx';
import Composer from './Composer.jsx';
import MessageBubble from './MessageBubble.jsx';
import {
  formatChatTime, formatDateDivider, groupMessagesForRender, jidUser, phoneFromJid,
} from '../../utils.js';

function typingText(chat, presence) {
  if (!presence || !['composing', 'recording'].includes(presence.state)) return '';
  const verb = presence.state === 'recording' ? 'recording audio' : 'typing';
  if (chat.type === 'group') {
    const member = (chat.participants || []).find((p) => p.jid === presence.participant);
    const label = member?.name || 'Someone';
    return `${label} is ${verb}…`;
  }
  return `${verb}…`;
}

function subtitleFor(chat, presence) {
  const typing = typingText(chat, presence);
  if (typing) return { text: typing, typing: true };
  if (chat.type === 'group') {
    const count = chat.participantsCount || (chat.participants || []).length;
    return { text: count ? `${count} participant${count === 1 ? '' : 's'}` : 'Group chat' };
  }
  if (chat.type === 'channel') return { text: 'Channel · read-only' };
  if (chat.type === 'broadcast') return { text: 'Broadcast list · read-only' };
  if (presence?.state === 'available') return { text: 'online' };
  if (presence?.lastSeen) return { text: `last seen ${formatChatTime(presence.lastSeen)}` };
  const phone = phoneFromJid(chat.jid);
  return { text: chat.about || chat.contactName || phone || (chat.jid.endsWith('@lid') ? 'WhatsApp contact' : jidUser(chat.jid) || 'WhatsApp contact') };
}

function ChatSkeleton() {
  return (
    <div className="msg-skeletons" aria-label="Loading messages">
      <div className="msg-skeleton in w-60" />
      <div className="msg-skeleton out w-45" />
      <div className="msg-skeleton in w-75" />
      <div className="msg-skeleton out w-35" />
      <div className="msg-skeleton in w-50" />
    </div>
  );
}

export default function ChatWindow({
  chat, messages, loading, hasMore, onLoadOlder, onSendText, onSendMedia, onTyping,
  onReact, onDelete, onStar, onCopy, onOpenMedia, onJumpToQuoted,
  replyTo, onReply, onCancelReply, presence, online, onToggleInfo, onBack,
}) {
  const { toast } = useToast();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showJump, setShowJump] = useState(false);
  const [newBelow, setNewBelow] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const scrollRef = useRef(null);
  const searchInputRef = useRef(null);
  const initialScrollRef = useRef(true);
  const prevCountRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const nearBottomRef = useRef(true);

  const isGroup = chat.type === 'group';
  const readOnly = chat.type === 'channel' || chat.type === 'broadcast';
  const subtitle = useMemo(() => subtitleFor(chat, presence), [chat, presence]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => (
      String(m.body || '').toLowerCase().includes(q)
      || String(m.senderName || '').toLowerCase().includes(q)
      || String(m.mediaFilename || '').toLowerCase().includes(q)
      || String(m.quoted?.body || '').toLowerCase().includes(q)
    ));
  }, [messages, searchQuery]);

  const renderItems = useMemo(() => groupMessagesForRender(filteredMessages), [filteredMessages]);

  // Reset scroll/search state whenever the active chat changes.
  useEffect(() => {
    setSearchOpen(false);
    setSearchQuery('');
    setShowJump(false);
    setNewBelow(0);
    setLoadingOlder(false);
    initialScrollRef.current = true;
    prevCountRef.current = 0;
    loadingOlderRef.current = false;
    nearBottomRef.current = true;
  }, [chat.jid]);

  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [searchOpen]);

  // Keep the view anchored to the newest message unless the reader scrolled up.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || loading) return;
    if (initialScrollRef.current) {
      // Wait for actual content: a freshly mounted ChatWindow renders once with
      // loading=false / messages=[] just before the parent flips loading=true.
      if (messages.length === 0) return;
      initialScrollRef.current = false;
      prevCountRef.current = messages.length;
      el.scrollTop = el.scrollHeight;
      return;
    }
    const previous = prevCountRef.current;
    prevCountRef.current = messages.length;
    if (loadingOlderRef.current || searchQuery.trim()) return;
    if (messages.length > previous) {
      const last = messages[messages.length - 1];
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 220;
      if (near || last?.fromMe) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        setShowJump(false);
        setNewBelow(0);
      } else {
        setShowJump(true);
        setNewBelow((count) => count + (messages.length - previous));
      }
    }
  }, [messages, loading, searchQuery]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    nearBottomRef.current = near;
    setShowJump(!near);
    if (near) setNewBelow(0);
  };

  const scrollToBottom = (smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setShowJump(false);
    setNewBelow(0);
    nearBottomRef.current = true;
  };

  const handleLoadOlder = async () => {
    if (loadingOlder || !hasMore) return;
    const el = scrollRef.current;
    const prevHeight = el?.scrollHeight || 0;
    const prevTop = el?.scrollTop || 0;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      await onLoadOlder();
      window.requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = node.scrollHeight - prevHeight + prevTop;
      });
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery('');
    window.requestAnimationFrame(() => scrollToBottom(false));
  };

  const unavailable = () => toast('Voice and video calls aren’t available from the workspace yet. Start calls from your phone.', 'info');

  const disabledReason = readOnly
    ? (chat.type === 'channel' ? 'Channels are read-only in this workspace.' : 'Broadcast lists are read-only in this workspace.')
    : !online
      ? 'Connecting to WhatsApp… You can read chats, and sending will resume when the link is back.'
      : '';

  const searchActive = searchQuery.trim().length > 0;

  return (
    <section className="chat-panel" aria-label={`Chat with ${chat.name}`}>
      <header className={`chat-header ${searchOpen ? 'is-searching' : ''}`}>
        {searchOpen ? (
          <div className="chat-search-inline">
            <Search size={18} aria-hidden="true" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search in chat…"
              aria-label="Search in chat"
              onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }}
            />
            {searchActive && <span className="chat-search-count">{filteredMessages.length} found</span>}
            <button type="button" className="chat-head-btn" onClick={closeSearch} aria-label="Close search"><X size={20} /></button>
          </div>
        ) : (
          <>
            <button type="button" className="chat-head-btn chat-back" onClick={onBack} aria-label="Back to chats"><ArrowLeft size={22} /></button>
            <button type="button" className="chat-identity" onClick={onToggleInfo} title="Open chat info">
              <Avatar name={chat.name} seed={chat.jid} size={40} square={chat.type === 'channel' || chat.type === 'group'} />
              <span className="chat-identity-copy">
                <strong>{chat.name}</strong>
                <small className={subtitle.typing ? 'is-typing' : ''}>{subtitle.text}</small>
              </span>
            </button>
            <div className="chat-head-actions">
              <button type="button" className="chat-head-btn" onClick={unavailable} aria-label="Voice call unavailable" title="Voice call"><Phone size={19} /></button>
              <button type="button" className="chat-head-btn" onClick={unavailable} aria-label="Video call unavailable" title="Video call"><Video size={20} /></button>
              <button type="button" className="chat-head-btn" onClick={() => setSearchOpen(true)} aria-label="Search in chat" title="Search"><Search size={19} /></button>
              <button type="button" className="chat-head-btn" onClick={onToggleInfo} aria-label="Chat info and options" title="Chat info"><MoreVertical size={20} /></button>
            </div>
          </>
        )}
      </header>

      <div className="chat-body-wrap">
        <div className="chat-body" ref={scrollRef} onScroll={handleScroll} onClick={() => { /* clicks inside the thread should not bubble into row actions */ }}>
          <div className="chat-body-inner">
            {!searchActive && hasMore && !loading && (
              <div className="load-older-row">
                <button type="button" className="load-older-btn" onClick={handleLoadOlder} disabled={loadingOlder}>
                  {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
                </button>
              </div>
            )}

            {loading && messages.length === 0 ? (
              <ChatSkeleton />
            ) : messages.length === 0 ? (
              <div className="chat-empty-thread">
                <span className="chat-empty-ico"><MessageCircle size={30} /></span>
                <strong>No messages yet</strong>
                <p>{readOnly ? 'Updates from this chat will appear here.' : 'Say hello — the first message starts the conversation.'}</p>
              </div>
            ) : searchActive && filteredMessages.length === 0 ? (
              <div className="chat-empty-thread">
                <span className="chat-empty-ico"><Search size={28} /></span>
                <strong>No messages found</strong>
                <p>No messages matching “{searchQuery.trim()}” in this chat.</p>
                <button type="button" className="load-older-btn" onClick={() => setSearchQuery('')}>Clear search</button>
              </div>
            ) : (
              <>
                {!searchActive && (
                  <div className="e2e-note">
                    <LockKeyhole size={13} />
                    <span>Messages are synced live from your linked WhatsApp account. Only people in this workspace can read them here.</span>
                  </div>
                )}
                {searchActive && (
                  <div className="search-note">{filteredMessages.length} message{filteredMessages.length === 1 ? '' : 's'} matching “{searchQuery.trim()}”</div>
                )}
                {renderItems.map((item) => {
                  if (item.kind === 'date') {
                    return <div className="date-chip-row" key={item.key}><span className="date-chip">{formatDateDivider(item.timestamp)}</span></div>;
                  }
                  if (item.kind === 'system') {
                    return (
                      <div className="system-row" key={item.key}>
                        <span className="system-chip"><LockKeyhole size={12} /> {item.message.body || 'System message'}</span>
                      </div>
                    );
                  }
                  return (
                    <MessageBubble
                      key={item.key}
                      message={item.message}
                      chat={chat}
                      isFirst={item.isFirst}
                      isLast={item.isLast}
                      isGroup={isGroup}
                      searchQuery={searchQuery.trim()}
                      onReply={onReply}
                      onReact={onReact}
                      onDelete={onDelete}
                      onStar={onStar}
                      onCopy={onCopy}
                      onOpenMedia={onOpenMedia}
                      onJumpToQuoted={onJumpToQuoted}
                    />
                  );
                })}
              </>
            )}
            <div className="messages-end" />
          </div>
        </div>

        {showJump && !searchActive && (
          <button type="button" className="chat-jump" onClick={() => scrollToBottom(true)} aria-label="Jump to latest messages">
            <ArrowDown size={16} />
            {newBelow > 0 ? `${newBelow} new message${newBelow > 1 ? 's' : ''}` : 'Jump to latest'}
          </button>
        )}
      </div>

      <Composer
        key={chat.jid}
        chat={chat}
        replyTo={replyTo}
        onCancelReply={onCancelReply}
        onSendText={onSendText}
        onSendMedia={onSendMedia}
        onTyping={onTyping}
        disabledReason={disabledReason}
      />
    </section>
  );
}
