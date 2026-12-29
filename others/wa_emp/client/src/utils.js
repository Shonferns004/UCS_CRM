const AVATAR_COLORS = [
  '#0a7c5a', '#2563eb', '#7c3aed', '#c026d3', '#db2777',
  '#dc2626', '#ea580c', '#b7791f', '#4d7c0f', '#0891b2', '#475569',
];

const SENDER_COLORS = ['#e17076', '#7bc862', '#65aadd', '#a695e7', '#ee7aae', '#6ec9cb', '#faa774', '#c48fdf'];

export function hashString(value = '') {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function colorFor(seed = '') {
  return AVATAR_COLORS[hashString(String(seed)) % AVATAR_COLORS.length];
}

export function senderColor(seed = '') {
  return SENDER_COLORS[hashString(String(seed || 'someone')) % SENDER_COLORS.length];
}

export function initials(name = '') {
  const clean = String(name).trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function jidUser(jid = '') {
  return String(jid).split('@')[0].split(':')[0];
}

export function phoneFromJid(jid = '') {
  // LID addresses are internal WhatsApp identifiers, not dialable phone numbers.
  if (String(jid).endsWith('@lid')) return '';
  const user = jidUser(jid);
  if (!/^\d{6,}$/.test(user)) return '';
  return `+${user}`;
}

export function jidLabel(jid = '') {
  return phoneFromJid(jid) || userDisplayName(jid);
}

function userDisplayName(jid = '') {
  if (String(jid).endsWith('@g.us')) return 'Group chat';
  if (String(jid).endsWith('@lid')) return 'WhatsApp contact';
  return jidUser(jid) || 'Unknown';
}

export function sameDay(a, b) {
  const da = new Date(a);
  const dbb = new Date(b);
  return da.getFullYear() === dbb.getFullYear() && da.getMonth() === dbb.getMonth() && da.getDate() === dbb.getDate();
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function dayDiff(ts, now = Date.now()) {
  const a = startOfDay(ts).getTime();
  const b = startOfDay(now).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

export function formatChatTime(ts, now = Date.now()) {
  if (!ts) return '';
  const diff = dayDiff(ts, now);
  const date = new Date(ts);
  if (diff <= 0) return formatTime(ts);
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return date.toLocaleDateString('en-US', { weekday: 'short' });
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getFullYear()}`;
}

export function formatDateDivider(ts, now = Date.now()) {
  if (!ts) return '';
  const diff = dayDiff(ts, now);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const date = new Date(ts);
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getFullYear()}`;
}

export function formatDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function hasText(message) {
  return Boolean(message?.body && message.body.trim());
}

/** Preview text used inside reply quotes and chat-list fallbacks. */
export function messagePreview(message, { forQuote = false } = {}) {
  if (!message) return '';
  if (message.deleted || message.type === 'revoked') return 'This message was deleted';
  const body = (message.body || '').trim();
  switch (message.type) {
    case 'image': return body ? (forQuote ? body : `Photo: ${body}`) : 'Photo';
    case 'video': return body ? (forQuote ? body : `Video: ${body}`) : 'Video';
    case 'audio': return body ? (forQuote ? body : `Audio: ${body}`) : 'Audio';
    case 'ptt': return 'Voice message';
    case 'document': return message.mediaFilename || body || 'Document';
    case 'sticker': return 'Sticker';
    case 'location': return body || 'Location';
    case 'contact': return body || 'Contact';
    case 'poll': return body ? `Poll: ${body}` : 'Poll';
    case 'system': return body || 'System message';
    default: return body || 'Message';
  }
}

export function quotedPreview(quoted) {
  if (!quoted) return '';
  if (quoted.body) return quoted.body;
  switch (quoted.type) {
    case 'image': return 'Photo';
    case 'video': return 'Video';
    case 'audio': return 'Audio';
    case 'ptt': return 'Voice message';
    case 'document': return 'Document';
    case 'sticker': return 'Sticker';
    case 'location': return 'Location';
    default: return 'Message';
  }
}

export function sortChats(list) {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff) return pinDiff;
    const timeDiff = (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
    if (timeDiff) return timeDiff;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

export function upsertById(list, item, key = 'id') {
  const index = list.findIndex((x) => x[key] === item[key]);
  if (index === -1) {
    const next = [...list, item];
    next.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    return next;
  }
  const next = [...list];
  next[index] = { ...next[index], ...item };
  return next;
}

export function groupMessagesForRender(messages) {
  const items = [];
  let lastDateKey = '';
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    const d = new Date(message.timestamp || Date.now());
    const dateKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (dateKey !== lastDateKey) {
      items.push({ kind: 'date', key: `date-${dateKey}-${message.id}`, timestamp: message.timestamp });
      lastDateKey = dateKey;
    }
    if (message.type === 'system') {
      items.push({ kind: 'system', key: message.id, message });
      continue;
    }
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const sameSenderPrev = prev && prev.type !== 'system' && prev.fromMe === message.fromMe && prev.senderJid === message.senderJid
      && Math.abs((message.timestamp || 0) - (prev.timestamp || 0)) < 5 * 60 * 1000 && sameDay(prev.timestamp, message.timestamp);
    const sameSenderNext = next && next.type !== 'system' && next.fromMe === message.fromMe && next.senderJid === message.senderJid
      && Math.abs((next.timestamp || 0) - (message.timestamp || 0)) < 5 * 60 * 1000 && sameDay(next.timestamp, message.timestamp);
    items.push({
      kind: 'message',
      key: message.id,
      message,
      isFirst: !sameSenderPrev,
      isLast: !sameSenderNext,
    });
  }
  return items;
}

export function validatePasswordLocal(password) {
  const value = String(password || '');
  if (value.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'Include at least one letter and one number.';
  return '';
}

export async function copyToClipboard(text) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function generatePasswordClient() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const bytes = new Uint32Array(9);
  crypto.getRandomValues(bytes);
  let out = 'Wa';
  for (let i = 0; i < 6; i += 1) out += letters[bytes[i] % letters.length];
  for (let i = 6; i < 9; i += 1) out += digits[bytes[i] % digits.length];
  return out;
}

export function relativePresence(presence) {
  if (!presence) return '';
  switch (presence.state) {
    case 'composing': return 'typing…';
    case 'recording': return 'recording audio…';
    default: return '';
  }
}
