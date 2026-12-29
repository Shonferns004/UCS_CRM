import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, Check, CheckCheck, ChevronDown, Clock, Copy, CornerUpLeft, Download, ExternalLink,
  FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Image as ImageIcon,
  MapPin, Mic, Pause, Play, Star, Trash2, UserRound,
} from 'lucide-react';
import { mediaUrl } from '../../api.js';
import {
  formatBytes, formatClock, formatTime, quotedPreview, senderColor,
} from '../../utils.js';
import Avatar from '../Avatar.jsx';
import { QUICK_REACTIONS } from './constants.js';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderText(text, query) {
  const value = String(text || '');
  if (query) {
    const parts = value.split(new RegExp(`(${escapeRegExp(query)})`, 'ig'));
    return parts.map((part, index) => (
      part.toLowerCase() === query.toLowerCase()
        ? <mark key={index} className="search-hit">{part}</mark>
        : <span key={index}>{part}</span>
    ));
  }
  const urlRegex = /(https?:\/\/[^\s<>"']+|(?:www\.)[^\s<>"']+)/gi;
  const parts = [];
  let lastIndex = 0;
  let match;
  while ((match = urlRegex.exec(value)) !== null) {
    if (match.index > lastIndex) parts.push(value.slice(lastIndex, match.index));
    const raw = match[0];
    const href = raw.startsWith('http') ? raw : `https://${raw}`;
    parts.push(
      <a key={`${match.index}-${raw}`} href={href} target="_blank" rel="noopener noreferrer" className="bubble-link" onClick={(e) => e.stopPropagation()}>
        {raw}
      </a>,
    );
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < value.length) parts.push(value.slice(lastIndex));
  return parts;
}

function Ticks({ status }) {
  if (status === 'pending') return <Clock size={13} className="tick tick-gray" aria-label="Pending" />;
  if (status === 'error' || status === 'failed') return <AlertCircle size={13} className="tick tick-error" aria-label="Failed" />;
  if (status === 'sent') return <Check size={14} className="tick tick-gray" aria-label="Sent" />;
  if (status === 'delivered') return <CheckCheck size={15} className="tick tick-gray" aria-label="Delivered" />;
  return <CheckCheck size={15} className={`tick ${status === 'read' || status === 'played' ? 'tick-read' : 'tick-gray'}`} aria-label={status === 'played' ? 'Played' : 'Read'} />;
}

function FileTypeIcon({ name = '', mime = '' }) {
  const ext = String(name).split('.').pop().toLowerCase();
  const props = { size: 24 };
  if (mime.includes('pdf') || ext === 'pdf') return <FileText {...props} />;
  if (mime.includes('sheet') || mime.includes('excel') || ['xls', 'xlsx', 'csv'].includes(ext)) return <FileSpreadsheet {...props} />;
  if (mime.includes('zip') || mime.includes('rar') || ['zip', 'rar', '7z'].includes(ext)) return <FileArchive {...props} />;
  if (mime.startsWith('image/')) return <FileImage {...props} />;
  if (mime.startsWith('video/')) return <FileVideo {...props} />;
  if (mime.startsWith('audio/')) return <FileAudio {...props} />;
  return <FileText {...props} />;
}

function docTone(name = '', mime = '') {
  const ext = String(name).split('.').pop().toLowerCase();
  if (mime.includes('pdf') || ext === 'pdf') return 'tone-red';
  if (mime.includes('sheet') || mime.includes('excel') || ['xls', 'xlsx', 'csv'].includes(ext)) return 'tone-green';
  if (mime.includes('zip') || mime.includes('rar')) return 'tone-amber';
  if (mime.startsWith('image/')) return 'tone-blue';
  return 'tone-violet';
}

const VOICE_BARS = [6, 10, 15, 8, 18, 12, 20, 14, 9, 16, 22, 11, 17, 8, 13, 20, 10, 15, 7, 12, 18, 9, 14, 6, 11, 16, 8, 13, 19, 7];

function VoiceNotePlayer({ src, message }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(Number(message.duration) || 0);
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio || failed) return;
    if (playing) {
      audio.pause();
      return;
    }
    audio.play().catch(() => setFailed(true));
  };

  const seek = (event) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(ratio * duration);
  };

  const cycleRate = () => {
    const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const progress = duration ? Math.min(100, (current / duration) * 100) : 0;
  const displaySeconds = playing || current > 0 ? current : duration;

  if (failed) {
    return (
      <div className="voice-note voice-failed">
        <span className="voice-play" aria-hidden="true"><Mic size={18} /></span>
        <div><strong>Voice message unavailable</strong><small>It may have expired on WhatsApp.</small></div>
      </div>
    );
  }

  return (
    <div className="voice-note">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime || 0)}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); }}
        onError={() => setFailed(true)}
      />
      <button type="button" className="voice-play" onClick={toggle} aria-label={playing ? 'Pause voice message' : 'Play voice message'}>
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      <div className="voice-body">
        <div className="voice-wave" onClick={seek} role="slider" aria-label="Voice message progress" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(current)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'ArrowRight' && audioRef.current) audioRef.current.currentTime = Math.min(duration, current + 2); }}>
          <div className="voice-bars" aria-hidden="true">
            {VOICE_BARS.map((h, i) => <i key={i} style={{ height: `${h}px` }} />)}
          </div>
          <div className="voice-bars voice-bars-played" style={{ width: `${progress}%` }} aria-hidden="true">
            {VOICE_BARS.map((h, i) => <i key={i} style={{ height: `${h}px` }} />)}
          </div>
        </div>
        <div className="voice-meta">
          <span>{formatClock(displaySeconds)}{!playing && Number(message.duration) > 0 ? '' : ''}</span>
          <span className="voice-dot">·</span>
          <button type="button" className="voice-rate" onClick={cycleRate} aria-label="Change playback speed">{rate}x</button>
        </div>
      </div>
    </div>
  );
}

export default function MessageBubble({
  message, chat, isFirst, isLast, isGroup, searchQuery = '',
  onReply, onReact, onDelete, onStar, onCopy, onOpenMedia, onJumpToQuoted,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const rootRef = useRef(null);
  const mine = Boolean(message.fromMe);
  const isMediaOnlyImage = message.type === 'image' && !message.body?.trim() && !message.deleted && !mediaFailed;
  const src = mediaUrl(chat.jid, message.id);
  const isGroupIncoming = isGroup && !mine && isFirst;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setMenuOpen(false);
    };
    const handleKey = (event) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  useEffect(() => { setMenuOpen(false); }, [chat.jid]);

  const reactionsSummary = useMemo(() => {
    const map = new Map();
    for (const r of message.reactions || []) {
      const entry = map.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false, names: [] };
      entry.count += 1;
      entry.mine = entry.mine || r.fromMe;
      if (r.senderName) entry.names.push(r.fromMe ? 'You' : r.senderName);
      map.set(r.emoji, entry);
    }
    return Array.from(map.values());
  }, [message.reactions]);

  const quoted = message.quoted;
  const quotedName = quoted
    ? quoted.sender === 'me'
      ? 'You'
      : (quoted.senderName || (chat.type !== 'group' ? (chat.contactName || chat.name || 'Contact') : (chat.participants || []).find((p) => p.jid === quoted.sender)?.name || 'Participant'))
    : '';
  const quotedBody = quoted ? (quoted.body || quotedPreview(quoted)) : '';

  const handleReact = (emoji) => {
    setMenuOpen(false);
    onReact?.(message, emoji);
  };

  const renderContent = () => {
    const body = message.body || '';
    const caption = body.trim() ? <p className="bubble-text">{renderText(body, searchQuery)}</p> : null;

    switch (message.type) {
      case 'text':
        return <p className="bubble-text">{renderText(body, searchQuery) || '\u00A0'}</p>;

      case 'image':
        return (
          <>
            {mediaFailed ? (
              <div className="media-fallback">
                <ImageIcon size={28} />
                <strong>Photo unavailable</strong>
                <small>It may have expired or still be downloading from WhatsApp.</small>
              </div>
            ) : (
              <div className={`bubble-media bubble-image ${imgLoaded ? 'is-loaded' : ''}`} onClick={() => { if (imgLoaded) onOpenMedia?.({ src, message, type: 'image' }); }}>
                {!imgLoaded && <span className="media-shimmer" aria-hidden="true" />}
                <img
                  src={src}
                  alt={body || 'Shared photo'}
                  loading="lazy"
                  onLoad={() => setImgLoaded(true)}
                  onError={() => setMediaFailed(true)}
                />
                {isMediaOnlyImage && (
                  <span className="bubble-meta overlay">
                    <time>{formatTime(message.timestamp)}</time>
                    {message.starred && <Star size={11} fill="currentColor" className="tick-star" />}
                    {mine && <Ticks status={message.status} />}
                  </span>
                )}
              </div>
            )}
            {caption}
          </>
        );

      case 'video':
        return (
          <>
            {mediaFailed ? (
              <div className="media-fallback">
                <FileVideo size={28} />
                <strong>Video unavailable</strong>
                <small>It may have expired or still be downloading from WhatsApp.</small>
              </div>
            ) : (
              <div className="bubble-media bubble-video">
                <video src={src} controls preload="metadata" playsInline onError={() => setMediaFailed(true)} />
              </div>
            )}
            {caption}
          </>
        );

      case 'ptt':
        return (
          <>
            <VoiceNotePlayer src={src} message={message} />
            {caption}
          </>
        );

      case 'audio':
        return (
          <>
            {mediaFailed ? (
              <div className="media-fallback compact">
                <FileAudio size={24} />
                <strong>Audio unavailable</strong>
              </div>
            ) : (
              <div className="audio-note">
                <FileAudio size={18} />
                <audio src={src} controls preload="metadata" onError={() => setMediaFailed(true)} />
              </div>
            )}
            {caption}
          </>
        );

      case 'document':
        return (
          <>
            <a
              className="doc-card"
              href={mediaUrl(chat.jid, message.id, { download: true })}
              download={message.mediaFilename || 'document'}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              <span className={`doc-ico ${docTone(message.mediaFilename, message.mediaMime)}`}><FileTypeIcon name={message.mediaFilename} mime={message.mediaMime} /></span>
              <span className="doc-info">
                <strong>{message.mediaFilename || 'Document'}</strong>
                <small>{message.mediaMime || 'File'}{message.mediaSize ? ` · ${formatBytes(message.mediaSize)}` : ''}</small>
              </span>
              <Download size={18} className="doc-dl" />
            </a>
            {caption}
          </>
        );

      case 'sticker':
        return mediaFailed ? (
          <div className="media-fallback compact"><ImageIcon size={26} /><strong>Sticker unavailable</strong></div>
        ) : (
          <div className="sticker-media" onClick={() => onOpenMedia?.({ src, message, type: 'image' })}>
            <img src={src} alt="Sticker" loading="lazy" onError={() => setMediaFailed(true)} />
          </div>
        );

      case 'location': {
        const lat = Number(message.latitude);
        const lng = Number(message.longitude);
        const href = Number.isFinite(lat) && Number.isFinite(lng)
          ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
          : 'https://www.google.com/maps';
        return (
          <a className="loc-card" href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
            <span className="loc-map"><MapPin size={24} /><i /><i /><i /></span>
            <span className="loc-info">
              <strong>{body || 'Shared location'}</strong>
              <small>{message.meta?.address || (Number.isFinite(lat) && Number.isFinite(lng) ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : 'Open in Maps')}</small>
              <em>Open in Maps <ExternalLink size={11} /></em>
            </span>
          </a>
        );
      }

      case 'contact': {
        const contacts = Array.isArray(message.meta?.contacts) && message.meta.contacts.length ? message.meta.contacts : [{ name: body || 'Contact', phone: '' }];
        return (
          <div className="contact-cards">
            {contacts.map((c, index) => {
              const digits = String(c.phone || '').replace(/[^\d]/g, '');
              return (
                <a key={`${c.phone}-${index}`} className="contact-card" href={digits ? `https://wa.me/${digits}` : undefined} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                  <Avatar name={c.name || 'Contact'} seed={c.phone || c.name} size={38} />
                  <span><strong>{c.name || 'Contact'}</strong>{c.phone && <small>+{digits}</small>}</span>
                  <UserRound size={16} className="contact-card-ico" />
                </a>
              );
            })}
          </div>
        );
      }

      case 'poll':
        return (
          <div className="poll-card">
            <strong>{body || 'Poll'}</strong>
            <ul>
              {(message.meta?.options || []).map((option, index) => <li key={`${option}-${index}`}><span>{String.fromCharCode(65 + index)}</span>{option}</li>)}
            </ul>
            <small>Polls are read-only in the workspace</small>
          </div>
        );

      case 'system':
        return <p className="bubble-text">{body}</p>;

      default:
        return (
          <>
            <p className="bubble-unsupported">This message type isn&apos;t supported in the workspace yet.</p>
            {body ? <p className="bubble-text">{renderText(body, searchQuery)}</p> : null}
          </>
        );
    }
  };

  const showMetaBelow = !isMediaOnlyImage && !(message.type === 'sticker' && !mediaFailed);
  const showMoreButton = !message.deleted;

  return (
    <div
      ref={rootRef}
      className={`msg-row ${mine ? 'out' : 'in'} ${isFirst ? 'is-first' : ''} ${isLast ? 'is-last' : ''} ${menuOpen ? 'menu-open' : ''}`}
      data-msg-id={message.id}
    >
      <div className={`bubble ${mine ? 'bubble-out' : 'bubble-in'} ${isFirst ? 'tail' : ''} ${message.type === 'image' && !message.deleted ? 'has-image' : ''} ${message.type === 'video' ? 'has-video' : ''} ${message.type === 'document' ? 'has-doc' : ''} ${message.type === 'sticker' && !message.deleted ? 'bubble-sticker' : ''} ${message.deleted ? 'bubble-deleted' : ''} ${isMediaOnlyImage ? 'image-only' : ''}`}>
        {isGroupIncoming && (
          <span className="bubble-sender" style={{ color: senderColor(message.senderJid || message.senderName) }}>{message.senderName || 'Participant'}</span>
        )}

        {quoted && !message.deleted && (
          <button
            type="button"
            className={`bubble-quote ${mine ? 'quote-out' : 'quote-in'}`}
            onClick={() => quoted.id && onJumpToQuoted?.(quoted.id)}
            title="Go to quoted message"
          >
            <span className="quote-bar" />
            <span className="quote-copy">
              <strong style={{ color: mine ? '#0b6b52' : senderColor(quoted.sender || quotedName) }}>{quotedName}</strong>
              <small>{quotedBody || quotedPreview(quoted)}</small>
            </span>
          </button>
        )}

        {message.deleted ? (
          <p className="bubble-text deleted-text">This message was deleted</p>
        ) : renderContent()}

        {showMetaBelow && (
          <span className={`bubble-meta ${message.type === 'sticker' ? 'overlay sticker-meta' : ''}`}>
            <time>{formatTime(message.timestamp)}</time>
            {message.starred && <Star size={11} fill="currentColor" className="tick-star" aria-label="Starred" />}
            {mine && <Ticks status={message.status} />}
          </span>
        )}

        {showMoreButton && (
          <button
            type="button"
            className={`bubble-more ${menuOpen ? 'is-open' : ''}`}
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            aria-label="Message actions"
            aria-expanded={menuOpen}
          >
            <ChevronDown size={17} />
          </button>
        )}

        {menuOpen && !message.deleted && (
          <div className={`bubble-menu ${mine ? 'align-right' : 'align-left'}`} role="menu">
            <div className="bubble-menu-emojis" aria-label="React to message">
              {QUICK_REACTIONS.slice(0, 6).map((emoji) => {
                const isMine = (message.reactions || []).some((r) => r.fromMe && r.emoji === emoji);
                return (
                  <button key={emoji} type="button" className={isMine ? 'is-mine' : ''} onClick={() => handleReact(emoji)} aria-label={`React with ${emoji}`}>
                    {emoji}
                  </button>
                );
              })}
            </div>
            <button type="button" role="menuitem" className="bubble-menu-item" onClick={() => { setMenuOpen(false); onReply?.(message); }}>
              <CornerUpLeft size={15} /> Reply
            </button>
            <button type="button" role="menuitem" className="bubble-menu-item" onClick={() => { setMenuOpen(false); onStar?.(message); }}>
              <Star size={15} /> {message.starred ? 'Unstar message' : 'Star message'}
            </button>
            {message.body?.trim() && (
              <button type="button" role="menuitem" className="bubble-menu-item" onClick={() => { setMenuOpen(false); onCopy?.(message); }}>
                <Copy size={15} /> Copy text
              </button>
            )}
            <div className="bubble-menu-sep" />
            <button type="button" role="menuitem" className="bubble-menu-item is-danger" onClick={() => { setMenuOpen(false); onDelete?.(message); }}>
              <Trash2 size={15} /> Delete…
            </button>
          </div>
        )}
      </div>

      {reactionsSummary.length > 0 && (
        <div className={`bubble-reactions ${mine ? 'align-right' : 'align-left'}`}>
          {reactionsSummary.map((r) => (
            <button
              key={r.emoji}
              type="button"
              className={`reaction-pill ${r.mine ? 'is-mine' : ''}`}
              onClick={() => onReact?.(message, r.emoji)}
              title={r.names.length ? r.names.join(', ') : `${r.count} reaction${r.count > 1 ? 's' : ''}`}
              aria-label={`${r.emoji} ${r.count} reaction${r.count > 1 ? 's' : ''}${r.mine ? ', including yours — click to remove' : ''}`}
            >
              <span>{r.emoji}</span>{r.count > 1 && <small>{r.count}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


