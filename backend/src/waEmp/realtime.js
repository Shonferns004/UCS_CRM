import { phoneKey } from './visibility.js';

let ioInstance = null;

export function setIO(io) {
  ioInstance = io;
}

export function getIO() {
  return ioInstance;
}

/**
 * Broadcast a workspace event with per-user chat privacy:
 *  - group / channel / broadcast / status events reach everyone,
 *  - direct-chat events reach admins and only the employee whose phone matches
 *    the chat's phone number,
 *  - private chats we cannot attribute (e.g. unresolved @lid) go to admins only.
 * Account-wide events (no chat JID attached) reach every workspace member.
 */
export function emitWorkspace(event, payload) {
  if (!ioInstance) return;
  const jid = String(payload?.chatJid || payload?.jid || '');
  if (!jid) {
    ioInstance.to('waemp:workspace').emit(event, payload);
    return;
  }
  const type = String(payload?.type || '');
  const shared = ['group', 'channel', 'broadcast', 'status'].includes(type)
    || jid.endsWith('@g.us')
    || jid.endsWith('@newsletter')
    || jid.endsWith('@broadcast');
  if (shared) {
    ioInstance.to('waemp:workspace').emit(event, payload);
    return;
  }
  if (jid.endsWith('@s.whatsapp.net')) {
    const key = phoneKey(jid.split('@')[0].split(':')[0]);
    if (key) {
      ioInstance.to('waemp:admins').to(`waemp:dm:${key}`).emit(event, payload);
      return;
    }
  }
  ioInstance.to('waemp:admins').emit(event, payload);
}

export function emitAdmins(event, payload) {
  if (!ioInstance) return;
  ioInstance.to('waemp:admins').emit(event, payload);
}

/** Admins receive the full status (including QR); other members never receive the QR payload. */
export function emitAccountStatus(fullStatus, memberStatus) {
  if (!ioInstance) return;
  ioInstance.to('waemp:admins').emit('wa:account:status', fullStatus);
  ioInstance.to('waemp:workspace').except('waemp:admins').emit('wa:account:status', memberStatus);
}

export function emitAccountRemoved(accountId) {
  if (!ioInstance) return;
  ioInstance.to('waemp:admins').emit('wa:account:removed', { accountId });
  ioInstance.to('waemp:workspace').except('waemp:admins').emit('wa:account:removed', { accountId });
}

export function disconnectUser(userId) {
  if (!ioInstance) return;
  ioInstance.in(`waemp:user:${userId}`).disconnectSockets(true);
}
