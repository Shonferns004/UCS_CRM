import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import db from '../config/db.js';
import {
  addBulkEmailTemplateAttachments,
  cancelBulkEmailCampaign,
  createBulkEmailCampaign,
  createBulkEmailTemplate,
  deleteBulkEmailTemplate,
  deleteBulkEmailTemplateAttachment,
  duplicateBulkEmailTemplate,
  getBulkEmailInsights,
  getBulkEmailLog,
  getBulkEmailTemplate,
  getBulkEmailTemplateAttachment,
  getBulkEmailTemplateAttachments,
  getBulkEmailSenderUsage,
  PER_SENDER_LIMIT,
  listBulkEmailLogs,
  listBulkEmailRecipients,
  listBulkEmailReplies,
  listBulkEmailTemplates,
  recordBulkEmailOpen,
  runBulkEmailCampaign,
  updateBulkEmailTemplate,
} from '../services/bulkEmailService.js';
import {
  applyPersonalization,
  escapeHtml,
  renderEmailTemplate,
  validateDesign,
} from '../services/emailTemplateRenderer.js';
import {
  normalizePublicBaseUrl,
  recordUnsubscribe,
  verifyUnsubscribeToken,
} from '../services/bulkEmailUnsubscribe.js';
import {
  deleteCloudinaryImage,
  isCloudinaryConfigured,
  listCloudinaryImages,
  uploadImageToCloudinary,
} from '../services/cloudinaryService.js';
import { pollBulkEmailReplies } from '../services/bulkEmailReplyImporter.js';
import {
  createSender as createSenderRecord,
  deleteSender as deleteSenderRecord,
  getSenderById,
  listPublicSenders,
  updateSender as updateSenderRecord,
} from '../models/bulkEmailSenderModel.js';
import {
  isValidSenderEmail,
  normalizeAppPassword,
  normalizeSenderEmail,
  normalizeSmtpHost,
  normalizeSmtpPort,
  verifySenderLogin,
} from '../services/bulkEmailSenderService.js';
import { assignedSenderIdsFor, extractorOwnerScope, resolveSocialAccess } from '../utils/socialAccess.js';

async function emailScope(req) {
  const ids = await assignedSenderIdsFor(req.user);
  if (ids === null) return { restricted: false, ids: null, idSet: null, emails: null };
  let emails = new Set();
  if (ids.length) {
    try {
      const { rows } = await db._pool.query(
        'SELECT lower(email) AS email FROM bulk_email_senders WHERE id = ANY($1::bigint[])',
        [ids],
      );
      emails = new Set(rows.map((r) => String(r.email || '').toLowerCase()).filter(Boolean));
    } catch { /* ignore */ }
  }
  return { restricted: true, ids, idSet: new Set(ids.map(Number)), emails };
}

function logBelongsToScope(log, scope) {
  if (!scope.restricted) return true;
  if (!log) return false;
  const id = Number(log.sender_id);
  if (Number.isInteger(id) && id > 0) return scope.idSet.has(id);
  const email = String(log.sender_email || '').toLowerCase().trim();
  return Boolean(email && scope.emails?.has(email));
}

async function rejectRestrictedManager(req, res) {
  const access = await resolveSocialAccess(req.user);
  if (!access.restricted) return false;
  res.status(403).json({ message: 'Only the Digital Head can manage email senders and templates.' });
  return true;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EMAIL_ASSET_DIR = path.resolve(__dirname, '../../uploads/email-assets');
const EMAIL_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
const EMAIL_IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

function parseDesign(value) {
  if (value === undefined || value === null || value === '') return null;
  let design = value;
  if (typeof value === 'string') {
    try {
      design = JSON.parse(value);
    } catch {
      throw new Error('Invalid email design JSON');
    }
  }
  return validateDesign(design);
}

function publicBaseUrl(req) {
  // Never put localhost / LAN origins into outgoing email: spam filters flag
  // them and the tracking/unsubscribe links are useless to recipients. An
  // empty return tells the campaign service to omit the open pixel and fall
  // back to a mailto unsubscribe link.
  const configured = normalizePublicBaseUrl(process.env.PUBLIC_API_URL || process.env.EMAIL_ASSET_BASE_URL);
  if (configured) return configured;
  const host = String(req.get('host') || '').trim();
  if (!host) return '';
  return normalizePublicBaseUrl(`${req.protocol}://${host}`);
}

export async function listRecipients(req, res) {
  try {
    const { source = 'donors', search = '', limit, folderId = '', subcategory = '' } = req.query;
    const ownerUserId = await extractorOwnerScope(req.user);
    const data = await listBulkEmailRecipients({ source, search, limit, folderId, subcategory, ownerUserId });
    return res.json(data);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function listEmailInsights(req, res) {
  try {
    const scope = await emailScope(req);
    if (scope.restricted) {
      if (!scope.ids.length) {
        return res.json({ accepted: 0, sent: 0, delivered: 0, read: 0, failed: 0, total: 0 });
      }
      const requested = req.query?.senderId !== undefined && req.query?.senderId !== ''
        ? Number(req.query.senderId)
        : null;
      if (requested !== null && !scope.idSet.has(requested)) {
        return res.status(403).json({ message: 'This email sender is not assigned to you.' });
      }
      const insights = await getBulkEmailInsights({ senderIds: requested ? [requested] : scope.ids });
      return res.json(insights);
    }
    const insights = await getBulkEmailInsights({ senderId: req.query?.senderId });
    return res.json(insights);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

// Public 1x1 tracking pixel embedded in bulk emails. Always returns a GIF so
// mail clients never show a broken image, even for stale/invalid tokens.
export async function trackEmailOpen(req, res) {
  const logId = req.params?.logId;
  const email = req.query?.email;
  try {
    await recordBulkEmailOpen({ logId, email });
  } catch { /* best effort */ }
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  res.setHeader('Content-Type', 'image/gif');
  res.setHeader('Content-Length', String(gif.length));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  return res.status(200).end(gif);
}

export async function send(req, res) {
  try {
    const { subject, text, html, source, sender_id, sender_ids } = req.body || {};
    let { recipients } = req.body || {};
    let requestedSenderIds = [];
    if (sender_ids !== undefined && sender_ids !== null && String(sender_ids).trim() !== '') {
      try {
        const parsed = typeof sender_ids === 'string' ? JSON.parse(sender_ids) : sender_ids;
        requestedSenderIds = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        requestedSenderIds = String(sender_ids).split(/[,\s]+/).filter(Boolean);
      }
    } else if (sender_id !== undefined && sender_id !== null && String(sender_id).trim() !== '') {
      requestedSenderIds = [sender_id];
    }
    const senderIdList = [...new Set(
      requestedSenderIds
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0),
    )];
    const scope = await emailScope(req);
    if (scope.restricted) {
      if (!senderIdList.length || senderIdList.some((id) => !scope.idSet.has(id))) {
        return res.status(403).json({ message: 'Select one or more email senders assigned to you before sending.' });
      }
    }
    const ownerUserId = await extractorOwnerScope(req.user);
    if (typeof recipients === 'string') {
      try {
        recipients = JSON.parse(recipients);
      } catch {
        recipients = [];
      }
    }
const attachment = req.files && req.files.length
  ? req.files.map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }))
  : null;
const attachments = attachment || [];
const createdBy = req.user?.name || req.user?.email || req.user?.login_id || null;
const campaign = await createBulkEmailCampaign({
  subject,
  text,
  html,
  recipients,
  source,
  attachments,
  createdBy,
  senderId: senderIdList[0] || sender_id,
  senderIds: senderIdList,
  ownerUserId,
});

    // Send in the background and reply immediately. A 300-400 recipient
    // campaign runs for several minutes; blocking the HTTP request caused the
    // client timeout to fire while emails were still going out.
    runBulkEmailCampaign(campaign.id, { unsubscribeBaseUrl: publicBaseUrl(req) })
      .catch((error) => console.error(`Bulk email campaign ${campaign.id} failed:`, error?.message || error));

    return res.status(202).json({
      log_id: campaign.id,
      total: campaign.total,
      skipped: campaign.skipped,
      capacity: campaign.capacity,
      unsent: campaign.unsent,
      senders: campaign.senders,
      status: campaign.status,
    });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function resumeCampaign(req, res) {
  try {
    const log = await getBulkEmailLog(req.params.id);
    if (!log) return res.status(404).json({ message: 'Log not found' });
    const scope = await emailScope(req);
    if (!logBelongsToScope(log, scope)) {
      return res.status(403).json({ message: 'This campaign is not from an email sender assigned to you.' });
    }
    if (log.status === 'processing') {
      return res.status(409).json({ message: 'This campaign is already sending.' });
    }
    runBulkEmailCampaign(log.id, { unsubscribeBaseUrl: publicBaseUrl(req) })
      .catch((error) => console.error(`Bulk email campaign ${log.id} resume failed:`, error?.message || error));
    return res.status(202).json({ log_id: log.id, status: 'processing' });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function cancelCampaign(req, res) {
  try {
    const scope = await emailScope(req);
    if (scope.restricted) {
      const existing = await getBulkEmailLog(req.params.id);
      if (!existing) return res.status(404).json({ message: 'Log not found' });
      if (!logBelongsToScope(existing, scope)) {
        return res.status(403).json({ message: 'This campaign is not from an email sender assigned to you.' });
      }
    }
    const cancelled = await cancelBulkEmailCampaign(req.params.id);
    if (!cancelled) return res.status(404).json({ message: 'No active campaign to cancel' });
    return res.json({ message: 'Campaign cancelled' });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function listLogs(req, res) {
  try {
    const { page, limit } = req.query;
    const scope = await emailScope(req);
    if (scope.restricted && !scope.ids.length) {
      return res.json({ logs: [], total: 0, page: Number(page) || 1, limit: Number(limit) || 20 });
    }
    const data = await listBulkEmailLogs({
      page,
      limit,
      senderIds: scope.restricted ? scope.ids : undefined,
      senderEmails: scope.restricted ? [...(scope.emails || [])] : undefined,
    });
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function getLog(req, res) {
  try {
    const log = await getBulkEmailLog(req.params.id);
    if (!log) return res.status(404).json({ message: 'Log not found' });
    const scope = await emailScope(req);
    if (!logBelongsToScope(log, scope)) {
      return res.status(403).json({ message: 'This campaign is not from an email sender assigned to you.' });
    }
    return res.json(log);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function listTemplates(req, res) {
  try {
    const templates = await listBulkEmailTemplates();
    return res.json({ templates });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function createTemplate(req, res) {
  try {
    const { name, subject, body: rawBody, design: rawDesign } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ message: 'Template name is required' });
    if (!String(subject || '').trim()) return res.status(400).json({ message: 'Template subject is required' });

    const design = parseDesign(rawDesign);
    const rendered = design ? renderEmailTemplate(design) : null;
    const body = String(rawBody || '').trim() || rendered?.text || (design ? 'Email template' : '');
    if (!body) return res.status(400).json({ message: 'Template body is required' });

    const createdBy = req.user?.name || req.user?.email || req.user?.login_id || null;
const attachments = req.files && req.files.length
  ? req.files.map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }))
  : null;
const template = await createBulkEmailTemplate({
  name: String(name).trim(),
  subject: String(subject).trim(),
  body,
  createdBy,
  attachments: attachments || [],
  design,
  html: rendered?.html || null,
  company_id: req.body?.company_id,
});
    return res.status(201).json(template);
  } catch (error) {
    const message = String(error.message || '');
    if (message.includes('duplicate key') || message.includes('unique')) {
      return res.status(409).json({ message: 'A template with this name already exists' });
    }
    return res.status(400).json({ message: error.message });
  }
}

export async function updateTemplate(req, res) {
  try {
    const { name, subject, body: rawBody, design: rawDesign } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ message: 'Template name is required' });
    if (!String(subject || '').trim()) return res.status(400).json({ message: 'Template subject is required' });

    const hasDesignField = Object.prototype.hasOwnProperty.call(req.body || {}, 'design');
    const designProvided = hasDesignField || rawDesign !== undefined;
    const design = designProvided ? parseDesign(rawDesign) : undefined;
    const rendered = design ? renderEmailTemplate(design) : null;

    let body = String(rawBody || '').trim();
    if (designProvided) {
      body = body || rendered?.text || 'Email template';
    } else if (!body) {
      return res.status(400).json({ message: 'Template body is required' });
    }

const attachments = req.files && req.files.length
  ? req.files.map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }))
  : null;
const removeAttachments = String(req.body?.remove_attachments || '') === 'true';
const template = await updateBulkEmailTemplate(req.params.id, {
  name: String(name).trim(),
  subject: String(subject).trim(),
  body,
  attachments: attachments || undefined,
  removeAttachments,
  design: designProvided ? design : undefined,
  html: designProvided ? (rendered?.html || null) : undefined,
  company_id: Object.prototype.hasOwnProperty.call(req.body || {}, 'company_id') ? req.body.company_id : undefined,
});
    if (!template) return res.status(404).json({ message: 'Template not found' });
    return res.json(template);
  } catch (error) {
    const message = String(error.message || '');
    if (message.includes('duplicate key') || message.includes('unique')) {
      return res.status(409).json({ message: 'A template with this name already exists' });
    }
    return res.status(400).json({ message: error.message });
  }
}

export async function getTemplate(req, res) {
  try {
    const template = await getBulkEmailTemplate(req.params.id);
    if (!template) return res.status(404).json({ message: 'Template not found' });
    return res.json(template);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function previewTemplate(req, res) {
  try {
    const design = parseDesign(req.body?.design ?? req.body);
    const { html, text } = renderEmailTemplate(design);
    const data = {
      name: req.body?.name ?? req.body?.sample?.name ?? '',
      email: req.body?.email ?? req.body?.sample?.email ?? '',
    };
    let previewHtml = applyPersonalization(html, data, { html: true });
    try {
      const { inlineLocalEmailAssetsForPreview } = await import('../services/emailImageAssets.js');
      previewHtml = await inlineLocalEmailAssetsForPreview(previewHtml);
    } catch { /* preview still renders without inlined assets */ }
    return res.json({
      html: previewHtml,
      text: applyPersonalization(text, data),
    });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function listAssets(req, res) {
  try {
    if (!isCloudinaryConfigured()) {
      return res.status(400).json({ message: 'Cloudinary is not configured on the server.' });
    }
    const assets = await listCloudinaryImages({ maxResults: req.query.limit });
    return res.json({ assets, provider: 'cloudinary' });
  } catch (error) {
    return res.status(502).json({ message: error?.message || 'Could not load image gallery.' });
  }
}

export async function deleteAsset(req, res) {
  try {
    if (!isCloudinaryConfigured()) {
      return res.status(400).json({ message: 'Cloudinary is not configured on the server.' });
    }
    const publicId = req.body?.publicId || req.query?.publicId;
    const result = await deleteCloudinaryImage(publicId);
    return res.json({ ok: true, ...result });
  } catch (error) {
    const message = error?.message || 'Could not delete image.';
    const status = /required|outside/i.test(message) ? 400 : 502;
    return res.status(status).json({ message });
  }
}

export async function uploadAsset(req, res) {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
    if (!EMAIL_IMAGE_TYPES.has(req.file.mimetype)) {
      return res.status(400).json({ message: 'Only PNG, JPG, WEBP or GIF images are allowed' });
    }

    // Preferred path: host the image on Cloudinary and return its public URL so
    // the email builder gets a permanent https link that works in every inbox.
    if (isCloudinaryConfigured()) {
      try {
        const uploaded = await uploadImageToCloudinary(req.file);
        return res.status(201).json({
          path: uploaded.url,
          url: uploaded.url,
          relativeUrl: uploaded.url,
          name: req.file.originalname,
          type: req.file.mimetype,
          size: uploaded.bytes,
          provider: 'cloudinary',
          publicId: uploaded.publicId,
          width: uploaded.width,
          height: uploaded.height,
        });
      } catch (error) {
        return res.status(502).json({ message: error?.message || 'Could not upload image to Cloudinary' });
      }
    }

    const ext = EMAIL_IMAGE_EXT[req.file.mimetype] || 'png';
    const fileName = `email_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    await fs.promises.mkdir(EMAIL_ASSET_DIR, { recursive: true });
    await fs.promises.writeFile(path.join(EMAIL_ASSET_DIR, fileName), req.file.buffer);
    const relativePath = `/uploads/email-assets/${fileName}`;
    const base = publicBaseUrl(req);
    // A localhost/LAN image URL is unreachable for recipients on other
    // networks. For local installs return a self-contained data URL instead:
    // the builder preview works everywhere and outgoing mail converts it to an
    // inline CID attachment. A configured public origin still gets a normal URL.
    const isPrivateOrigin = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(base);
    const mime = /^image\/jpe?g$/i.test(req.file.mimetype) ? 'image/jpeg' : req.file.mimetype;
    const dataUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
    return res.status(201).json({
      path: relativePath,
      url: isPrivateOrigin ? dataUrl : `${base}${relativePath}`,
      relativeUrl: relativePath,
      name: req.file.originalname,
      type: req.file.mimetype,
      size: req.file.size,
      provider: 'local',
    });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Could not save the image' });
  }
}

function unsubscribePage({ heading, message, email, token, showForm }) {
  const action = `/api/unsubscribe?token=${encodeURIComponent(token || '')}`;
  const emailLine = email
    ? `<p style="margin:0 0 18px;font-size:14px;color:#334155;">Address: <strong>${escapeHtml(email)}</strong></p>`
    : '';
  const form = showForm
    ? `<form method="post" action="${escapeHtml(action)}" style="margin:0;">`
      + '<button type="submit" style="display:inline-block;padding:13px 28px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-family:inherit;font-size:15px;font-weight:700;cursor:pointer;">Unsubscribe me</button>'
      + '</form>'
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#eef2f1;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#1f2937;">
<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;">
  <div style="width:100%;max-width:460px;background:#fff;border-radius:14px;box-shadow:0 18px 50px rgba(15,23,42,.12);padding:32px;box-sizing:border-box;">
    <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#0f766e;margin-bottom:10px;">Being Sevak</div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${escapeHtml(heading)}</h1>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.65;color:#475569;">${escapeHtml(message)}</p>
    ${emailLine}
    ${form}
    <p style="margin:22px 0 0;font-size:11.5px;line-height:1.6;color:#94a3b8;">If you did not request this, you can ignore this page.</p>
  </div>
</div>
</body>
</html>`;
}

export async function unsubscribeInfo(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = String(req.query?.token || '');
  const email = verifyUnsubscribeToken(token);
  if (!email) {
    return res.status(400).send(unsubscribePage({
      heading: 'Invalid unsubscribe link',
      message: 'This link is invalid or incomplete. Please use the unsubscribe link from the email you received.',
      showForm: false,
    }));
  }
  return res.send(unsubscribePage({
    heading: 'Unsubscribe from emails?',
    message: 'You will stop receiving bulk emails from Being Sevak. You can ask us to re-subscribe you at any time.',
    email,
    token,
    showForm: true,
  }));
}

export async function unsubscribeOneClick(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = String(req.query?.token || req.body?.token || '');
  const email = verifyUnsubscribeToken(token);
  if (!email) {
    return res.status(400).send(unsubscribePage({
      heading: 'Invalid unsubscribe link',
      message: 'This link is invalid or incomplete. Please use the unsubscribe link from the email you received.',
      showForm: false,
    }));
  }
  try {
    await recordUnsubscribe({ email, source: 'bulk-email', reason: 'one-click' });
    return res.send(unsubscribePage({
      heading: 'You are unsubscribed',
      message: 'You have been removed from our bulk email list and will not receive future campaigns.',
      email,
      showForm: false,
    }));
  } catch (error) {
    return res.status(500).send(unsubscribePage({
      heading: 'Could not unsubscribe',
      message: 'Something went wrong while processing your request. Please try again later.',
      showForm: false,
    }));
  }
}

export async function listTemplateAttachments(req, res) {
  try {
    const attachments = await getBulkEmailTemplateAttachments(req.params.id);
    return res.json({ attachments });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function getTemplateAttachment(req, res) {
  try {
    const attachmentId = req.params.aid || null;
    const attachment = await getBulkEmailTemplateAttachment(req.params.id, attachmentId);
    if (!attachment) return res.status(404).json({ message: 'This template has no attachment' });
    res.setHeader('Content-Type', attachment.contentType);
    res.setHeader('Content-Disposition', `inline; filename="${String(attachment.filename).replace(/"/g, '')}"`);
    return res.send(attachment.content);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function addTemplateAttachments(req, res) {
  try {
    const template = await getBulkEmailTemplate(req.params.id);
    if (!template) return res.status(404).json({ message: 'Template not found' });
    const files = req.files && req.files.length
      ? req.files.map((f) => ({ filename: f.originalname, content: f.buffer, contentType: f.mimetype }))
      : [];
    if (!files.length) return res.status(400).json({ message: 'Choose at least one file to attach.' });
    const attachments = await addBulkEmailTemplateAttachments(req.params.id, files);
    if (!attachments) return res.status(404).json({ message: 'Template not found' });
    return res.status(201).json({ attachments });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function duplicateTemplate(req, res) {
  try {
    const createdBy = req.user?.name || req.user?.email || req.user?.login_id || null;
    const template = await duplicateBulkEmailTemplate(req.params.id, createdBy);
    if (!template) return res.status(404).json({ message: 'Template not found' });
    return res.status(201).json(template);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function deleteTemplateAttachment(req, res) {
  try {
    const removed = await deleteBulkEmailTemplateAttachment(req.params.id, req.params.aid);
    if (!removed) return res.status(404).json({ message: 'Attachment not found' });
    return res.json({ message: 'Attachment removed' });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function deleteTemplate(req, res) {
  try {
    const removed = await deleteBulkEmailTemplate(req.params.id);
    if (!removed) return res.status(404).json({ message: 'Template not found' });
    return res.json({ message: 'Template deleted' });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function pollReplies(req, res) {
  try {
    const result = await pollBulkEmailReplies();
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function listReplies(req, res) {
  try {
    const scope = await emailScope(req);
    if (scope.restricted && !scope.ids.length) return res.json([]);
    const replies = await listBulkEmailReplies({
      search: req.query.search,
      limit: req.query.limit,
      senderIds: scope.restricted ? scope.ids : undefined,
    });
    return res.json(replies);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

// ---------------------------------------------------------------------------
// Sender mailboxes (bulk_email_senders). The app password is write-only: it is
// accepted here, stored in the database and never returned to the client.
// ---------------------------------------------------------------------------

export async function listSenders(req, res) {
  try {
    const scope = await emailScope(req);
    const senders = await listPublicSenders();
    const visible = scope.restricted
      ? (senders || []).filter((s) => scope.idSet.has(Number(s.id)))
      : (senders || []);
    const usage = await getBulkEmailSenderUsage(visible.map((sender) => sender.email));
    const withUsage = visible.map((sender) => {
      const entry = usage.get(String(sender.email || '').toLowerCase()) || { sent: 0, reserved: 0, used: 0, remaining: PER_SENDER_LIMIT };
      return {
        ...sender,
        daily_limit: PER_SENDER_LIMIT,
        sent_today: entry.sent,
        reserved_today: entry.reserved,
        used_today: entry.used,
        remaining_today: entry.remaining,
      };
    });
    return res.json({ senders: withUsage });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

export async function createSender(req, res) {
  try {
    if (await rejectRestrictedManager(req, res)) return;
    const { display_name, email, app_password, smtp_host, smtp_port, company_id } = req.body || {};
    const normalizedEmail = normalizeSenderEmail(email);
    if (!normalizedEmail) return res.status(400).json({ message: 'Email address is required' });
    if (!isValidSenderEmail(normalizedEmail)) return res.status(400).json({ message: 'Enter a valid email address' });

    // Validated before the password so a typo in the server name is reported as
    // such, not as a bad password.
    const host = normalizeSmtpHost(smtp_host);
    const port = normalizeSmtpPort(smtp_port);
    const password = normalizeAppPassword(app_password, host);
    if (!password) return res.status(400).json({ message: 'Email password is required' });

    const sender = await createSenderRecord({
      display_name,
      email: normalizedEmail,
      app_password: password,
      smtp_host: host,
      smtp_port: port,
      company_id,
    });
    // Saved first, then verified: a temporary SMTP outage must not lose the
    // account, but the UI still needs to know the login was not confirmed.
    const verification = await verifySenderLogin(sender);

    return res.status(201).json({
      ...sender,
      verified: verification.ok,
      verify_message: verification.message,
    });
  } catch (error) {
    const message = String(error.message || 'Could not add the sender');
    if (message.includes('already added')) return res.status(409).json({ message });
    return res.status(400).json({ message });
  }
}

export async function updateSender(req, res) {
  try {
    if (await rejectRestrictedManager(req, res)) return;
    const { display_name, email, app_password, smtp_host, smtp_port, is_active, company_id } = req.body || {};
    if (email !== undefined && !isValidSenderEmail(email)) {
      return res.status(400).json({ message: 'Enter a valid email address' });
    }

    const sender = await updateSenderRecord(req.params.id, {
      display_name,
      email,
      app_password,
      smtp_host,
      smtp_port,
      is_active,
      company_id,
    });
    if (!sender) return res.status(404).json({ message: 'Sender not found' });

    // A login check is worth running whenever the credentials or the mail server
    // changed — switching to a different provider is exactly when it matters.
    const passwordChanged = app_password !== undefined && String(app_password || '').trim() !== '';
    const connectionChanged = passwordChanged || smtp_host !== undefined || smtp_port !== undefined;
    const verification = connectionChanged
      ? await verifySenderLogin(sender)
      : { ok: true, message: 'Saved' };

    return res.json({
      ...sender,
      verified: verification.ok,
      verify_message: verification.message,
    });
  } catch (error) {
    const message = String(error.message || 'Could not update the sender');
    if (message.includes('already added')) return res.status(409).json({ message });
    return res.status(400).json({ message });
  }
}

export async function deleteSender(req, res) {
  try {
    if (await rejectRestrictedManager(req, res)) return;
    const removed = await deleteSenderRecord(req.params.id);
    if (!removed) return res.status(404).json({ message: 'Sender not found' });
    return res.json({ message: 'Sender deleted' });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function testSender(req, res) {
  try {
    if (await rejectRestrictedManager(req, res)) return;
    const sender = await getSenderById(req.params.id);
    if (!sender) return res.status(404).json({ message: 'Sender not found' });
    // Always 200 with an ok flag: a failed login is a result, not a bad request.
    const verification = await verifySenderLogin(sender);
    return res.json({ ok: verification.ok, message: verification.message });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}
