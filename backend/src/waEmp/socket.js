import { Server as SocketIOServer } from 'socket.io';
import { authenticateToken } from './auth.js';
import { config } from './config.js';
import { setIO } from './realtime.js';
import { wa } from './whatsapp/manager.js';
import { logInfo } from './logger.js';
import { phoneKey } from './visibility.js';

function accountsFor(user) {
  const statuses = wa.getStatuses();
  if (user.role === 'admin') return statuses;
  return statuses
    .filter((s) => s.hasSession || s.status === 'connected')
    .map(({ qrDataUrl: _qr, ...safe }) => safe);
}

/**
 * Attaches WaEmp's own Socket.IO endpoint to the main backend HTTP server on a
 * dedicated path, so it coexists with the CRM's existing realtime transport
 * without touching its channels.
 */
export function initWaEmpSockets(server) {
  const io = new SocketIOServer(server, {
    path: config.socketPath,
    serveClient: false,
    maxHttpBufferSize: 1_000_000,
    cors: { origin: true, credentials: true },
  });

  setIO(io);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || '';
    authenticateToken(token)
      .then((user) => {
        if (!user) return next(new Error('unauthorized'));
        socket.user = user;
        return next();
      })
      .catch(() => next(new Error('unauthorized')));
  });

  io.on('connection', (socket) => {
    const { user } = socket;
    socket.join('waemp:workspace');
    socket.join(`waemp:user:${user.id}`);
    if (user.role === 'admin') {
      socket.join('waemp:admins');
    } else {
      // Employees receive direct-chat realtime events only for their own number.
      const key = phoneKey(user.phone);
      if (key) socket.join(`waemp:dm:${key}`);
    }

    socket.emit('wa:accounts', accountsFor(user));

    socket.on('typing', (payload) => {
      const jid = typeof payload?.jid === 'string' ? payload.jid : '';
      const accountId = typeof payload?.accountId === 'string' ? payload.accountId : '';
      const state = payload?.state;
      if (!jid || !accountId || !['composing', 'paused', 'recording'].includes(state)) return;
      wa.getSession(accountId)?.sendPresence(state, jid).catch(() => {});
    });

    socket.on('presence:subscribe', (payload) => {
      const jid = typeof payload?.jid === 'string' ? payload.jid : '';
      const accountId = typeof payload?.accountId === 'string' ? payload.accountId : '';
      if (jid && accountId) wa.getSession(accountId)?.presenceSubscribe(jid).catch(() => {});
    });
  });

  logInfo(`Socket.IO endpoint ready at ${config.socketPath}`);
  return io;
}
