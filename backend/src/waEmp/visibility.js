import { q } from './db.js';

/** Digits only, used for phone / JID comparisons. */
export function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '');
}

/**
 * Canonical key for comparing phone numbers across formats:
 * "08767282503", "918767282503", "+91 87672 82503" → "8767282503".
 */
export function phoneKey(value) {
  const digits = digitsOnly(value).replace(/^0+/, '');
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** Phone key of a direct-chat JID (only for @s.whatsapp.net style JIDs). */
export function jidPhoneKey(jid) {
  const raw = String(jid || '');
  if (!raw) return '';
  if (raw.endsWith('@g.us') || raw.endsWith('@newsletter') || raw.endsWith('@broadcast')) return '';
  const local = raw.split('@')[0].split(':')[0];
  return phoneKey(local);
}

export function isAdminUser(user) {
  return user?.role === 'admin';
}

/** Groups, channels, broadcasts and status updates are shared with everyone. */
export function isSharedChat(chat) {
  const type = String(chat?.type || '');
  const jid = String(chat?.jid || chat?.chatJid || '');
  if (['group', 'channel', 'broadcast', 'status'].includes(type)) return true;
  return jid.endsWith('@g.us') || jid.endsWith('@newsletter') || jid.endsWith('@broadcast');
}

/**
 * Contact JIDs on this WhatsApp account that belong to the user's own phone
 * number (covers both @s.whatsapp.net and @lid forms saved in contacts).
 */
export async function ownChatJids(accountId, user) {
  const ownKey = phoneKey(user?.phone);
  const set = new Set();
  if (!ownKey) return set;
  const { rows } = await q(
    "SELECT jid, phone FROM wa_emp_contacts WHERE account_id = $1 AND phone IS NOT NULL AND phone <> ''",
    [accountId],
  );
  for (const row of rows) {
    if (phoneKey(row.phone) === ownKey) set.add(row.jid);
  }
  return set;
}

/**
 * Admins see every chat. Employees see all group/channel/broadcast chats and
 * only the direct chats tied to their own registered phone number.
 */
export function canSeeChat(chat, user, ownJids = null) {
  if (!user || !chat) return false;
  if (isAdminUser(user)) return true;
  if (isSharedChat(chat)) return true;
  const ownKey = phoneKey(user.phone);
  if (!ownKey) return false;
  const jid = String(chat.jid || chat.chatJid || '');
  if (!jid) return false;
  if (ownJids && ownJids.has(jid)) return true;
  if (jid.endsWith('@s.whatsapp.net')) return jidPhoneKey(jid) === ownKey;
  return false;
}
