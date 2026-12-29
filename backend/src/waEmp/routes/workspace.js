import fs from 'node:fs';
import express from 'express';
import multer from 'multer';
import { requireAuth, requireMediaAuth } from '../auth.js';
import { config } from '../config.js';
import { AppError, asyncRoute } from '../errors.js';
import { wa } from '../whatsapp/manager.js';
import {
  getChatRow,
  getRecentMessages,
  listCalls,
  listChannelChats,
  listChats,
  listContacts,
  listGroupChats,
  listStatusUpdates,
} from '../store.js';
import {
  canSeeChat,
  isAdminUser,
  ownChatJids,
  phoneKey,
} from '../visibility.js';

export const workspaceRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

function detectKind(file) {
  const mime = file?.mimetype || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function visibleAccounts(req) {
  const statuses = wa.getStatuses();
  const list = req.user.role === 'admin'
    ? statuses
    : statuses.filter((s) => s.hasSession || s.status === 'connected');
  // Workspace never needs QR payloads (Admin console fetches those separately).
  return list.map(({ qrDataUrl: _qr, ...safe }) => safe);
}

function pickAccountId(req) {
  const fromRequest = String(req.headers['x-wa-account'] || req.query.accountId || '').trim();
  if (fromRequest) return fromRequest;
  const statuses = wa.getStatuses();
  const preferred = statuses.find((s) => s.status === 'connected')
    || statuses.find((s) => s.hasSession)
    || statuses[0];
  return preferred?.id || null;
}

/** Resolves the account selected by the request (X-WA-Account header or ?accountId=). */
function resolveAccount(req, _res, next) {
  const accountId = pickAccountId(req);
  const session = accountId ? wa.getSession(accountId) : null;
  if (!session) return next(new AppError(404, 'WhatsApp account not found.', 'account_not_found'));
  req.accountId = accountId;
  req.session = session;
  return next();
}

/**
 * Employees may only touch group chats (shared with everyone) and their own
 * direct chats (the DM with their registered phone number). Admins see all.
 */
function guardChatAccess(req, _res, next) {
  (async () => {
    if (isAdminUser(req.user)) return;
    const jid = String(req.params.jid || '');
    const own = await ownChatJids(req.accountId, req.user);
    if (canSeeChat({ jid }, req.user, own)) return;
    const row = await getChatRow(jid, req.accountId);
    if (row && canSeeChat({ jid: row.jid, type: row.type }, req.user, own)) return;
    throw new AppError(403, 'This chat belongs to another team member. You can only open your own chats and group chats.', 'chat_forbidden');
  })().then(() => next(), next);
}

/* --------------------------- Accounts list -------------------------- */

workspaceRouter.get('/wa/accounts', requireAuth, (req, res) => {
  res.json({ accounts: visibleAccounts(req) });
});

/* ----------------------------- Chats ------------------------------ */

workspaceRouter.get('/chats', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  const chats = await listChats(req.accountId);
  if (isAdminUser(req.user)) {
    res.json({ chats, accountId: req.accountId });
    return;
  }
  const own = await ownChatJids(req.accountId, req.user);
  res.json({ chats: chats.filter((chat) => canSeeChat(chat, req.user, own)), accountId: req.accountId });
}));

workspaceRouter.post('/chats/start', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  if (!isAdminUser(req.user)) {
    const ownKey = phoneKey(req.user.phone);
    const requestedKey = phoneKey(req.body?.phone);
    if (!ownKey || !requestedKey || requestedKey !== ownKey) {
      throw new AppError(403, 'You can only start a chat with your own registered phone number. Group chats are shared automatically.', 'chat_forbidden');
    }
  }
  const chat = await req.session.startChat(req.body?.phone);
  res.status(201).json({ chat });
}));

workspaceRouter.patch('/chats/:jid', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const { archived, pinned, muted } = req.body || {};
  const flags = {};
  if (typeof archived === 'boolean') flags.archived = archived;
  if (typeof pinned === 'boolean') flags.pinned = pinned;
  if (typeof muted === 'boolean') flags.muted = muted;
  if (!Object.keys(flags).length) throw new AppError(400, 'No chat settings were provided.');
  const chat = await req.session.updateLocalChatFlags(req.params.jid, flags);
  res.json({ chat });
}));

workspaceRouter.get('/chats/:jid/messages', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));
  const before = req.query.before != null ? Number(req.query.before) : null;
  const beforeId = typeof req.query.beforeId === 'string' ? req.query.beforeId : null;
  const result = await getRecentMessages(req.accountId, req.params.jid, { limit, before, beforeId });
  res.json(result);
}));

workspaceRouter.post('/chats/:jid/read', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const chat = await req.session.markRead(req.params.jid);
  res.json({ chat });
}));

workspaceRouter.delete('/chats/:jid/messages', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const chat = await req.session.clearChatForMe(req.params.jid, req.user);
  res.json({ chat });
}));

workspaceRouter.post('/chats/:jid/messages', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const quotedId = req.body?.quotedId ? String(req.body.quotedId) : null;
  const message = await req.session.sendText(req.params.jid, text, quotedId);
  res.status(201).json({ message });
}));

workspaceRouter.post('/chats/:jid/media', requireAuth, resolveAccount, guardChatAccess, upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw new AppError(400, 'Choose a file to send.');
  const kind = ['image', 'video', 'audio', 'document'].includes(req.body?.kind) ? req.body.kind : detectKind(req.file);
  const message = await req.session.sendMedia(req.params.jid, req.file, {
    kind,
    caption: req.body?.caption || '',
    quotedId: req.body?.quotedId || null,
    ptt: req.body?.ptt === 'true' || req.body?.ptt === '1',
  });
  res.status(201).json({ message });
}));

workspaceRouter.post('/chats/:jid/messages/:messageId/react', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim() : '';
  const reactions = await req.session.sendReaction(req.params.jid, req.params.messageId, emoji, req.user.name);
  res.json({ reactions });
}));

workspaceRouter.patch('/chats/:jid/messages/:messageId/star', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const message = await req.session.setStarred(req.params.jid, req.params.messageId, Boolean(req.body?.starred));
  res.json({ message });
}));

workspaceRouter.delete('/chats/:jid/messages/:messageId', requireAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
  const result = await req.session.deleteMessage(req.params.jid, req.params.messageId, scope, req.user);
  res.json(result);
}));

/* ----------------------------- Media ------------------------------ */

workspaceRouter.get('/media/:jid/:messageId', requireMediaAuth, resolveAccount, guardChatAccess, asyncRoute(async (req, res) => {
  const media = await req.session.resolveMedia(req.params.jid, req.params.messageId);
  if (!media?.absPath || !fs.existsSync(media.absPath)) throw new AppError(404, 'Media not found.');
  const mime = String(media.mime || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  // Only render inherently passive media inline; everything else downloads as an opaque file.
  const inlineSafe = /^(image\/(jpeg|png|webp|gif|avif)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|application\/pdf)$/.test(mime);
  const download = req.query.download === '1' || !inlineSafe;
  const safeName = String(media.filename || 'file').replace(/["\r\n\\]/g, '_').slice(0, 180);
  res.setHeader('Content-Type', download && !inlineSafe ? 'application/octet-stream' : mime);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(media.absPath);
}));

/* --------------------------- Directory ---------------------------- */

workspaceRouter.get('/contacts', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const contacts = await listContacts(req.accountId, search);
  if (isAdminUser(req.user)) {
    res.json({ contacts });
    return;
  }
  const own = await ownChatJids(req.accountId, req.user);
  const ownKey = phoneKey(req.user.phone);
  res.json({
    contacts: contacts.filter((contact) => (
      own.has(contact.jid) || (ownKey && phoneKey(contact.phone) === ownKey)
    )),
  });
}));

workspaceRouter.get('/calls', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  const calls = await listCalls(req.accountId);
  if (isAdminUser(req.user)) {
    res.json({ calls });
    return;
  }
  const own = await ownChatJids(req.accountId, req.user);
  res.json({ calls: calls.filter((call) => canSeeChat({ jid: call.chatJid, type: 'dm' }, req.user, own)) });
}));

workspaceRouter.get('/status-updates', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  res.json({ updates: await listStatusUpdates(req.accountId) });
}));

workspaceRouter.get('/channels', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  res.json({ channels: await listChannelChats(req.accountId) });
}));

workspaceRouter.get('/groups', requireAuth, resolveAccount, asyncRoute(async (req, res) => {
  res.json({ groups: await listGroupChats(req.accountId) });
}));
