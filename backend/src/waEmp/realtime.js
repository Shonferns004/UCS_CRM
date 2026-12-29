let ioInstance = null;

export function setIO(io) {
  ioInstance = io;
}

export function getIO() {
  return ioInstance;
}

/** Broadcast an event to every authenticated WaEmp workspace member (shared inbox). */
export function emitWorkspace(event, payload) {
  if (!ioInstance) return;
  ioInstance.to('waemp:workspace').emit(event, payload);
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
