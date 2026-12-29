import express from 'express';
import { AppError } from './errors.js';
import { logError } from './logger.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { workspaceRouter } from './routes/workspace.js';
import { wa } from './whatsapp/manager.js';
import { config } from './config.js';

const router = express.Router();

// Workspace data is live data: never let a shared/proxy cache replay a stale
// directory, chat list, QR status or message payload.
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.get('/health', (_req, res) => {
  const accounts = wa.getStatuses();
  const connected = accounts.filter((a) => a.status === 'connected').length;
  res.json({
    ok: true,
    service: 'wa-emp',
    mountedAt: '/api/wa-emp',
    socketPath: config.socketPath,
    whatsapp: connected ? 'connected' : (accounts[0]?.status || 'disconnected'),
    accounts: accounts.length,
    connectedAccounts: connected,
    time: new Date().toISOString(),
  });
});

router.use('/auth', authRouter);
router.use('/admin', adminRouter);
router.use('/', workspaceRouter);

router.use((_req, res) => {
  res.status(404).json({ error: 'WaEmp API route not found.' });
});

// Every WaEmp API error leaves as JSON with a readable message.
router.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);

  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `The file is too large. Maximum size is ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB.` });
  }
  if (err?.code === 'LIMIT_UNEXPECTED_FILE' || err?.code === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({ error: 'Only one attachment can be sent at a time.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request is too large.' });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err?.isBoom) {
    const code = err.output?.statusCode;
    const status = code === 408 || code === 428 ? 503 : 502;
    const message = status === 503
      ? 'WhatsApp did not respond in time. Please try again.'
      : (err.message || 'WhatsApp rejected the request.');
    return res.status(status).json({ error: message, code: 'whatsapp_error' });
  }
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'That record already exists.' });
  }
  if (err?.code === '22P02') {
    return res.status(400).json({ error: 'Invalid identifier.' });
  }

  logError('Unhandled WaEmp API error:', err?.stack || err?.message || err);
  return res.status(500).json({ error: 'Something went wrong in the WaEmp workspace. Please try again.' });
});

export default router;
