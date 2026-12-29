import db from '../config/db.js';
import {
  bulkMailboxAction,
  createMailboxLabel,
  deleteMailboxLabel,
  getMailboxAttachment,
  getMailboxMessage,
  listMailboxLabels,
  listMailboxMessages,
  listMailboxSubscriptions,
  muteMailboxSender,
  scheduleMailboxMessage,
  sendMailboxMessage,
  sendMailboxReply,
  setMailboxMessageLabels,
  setMailboxMessageRead,
  syncMailbox,
  updateMailboxLabel,
} from '../services/mailboxService.js';
import { assignedSenderIdsFor } from '../utils/socialAccess.js';

// ---------------------------------------------------------------------------
// Bulk Email > Mailbox tab. Read-only mailbox mirror: list, open, mark read and
// download attachments. Sending from here is deliberately out of scope; the
// campaign flow owns outgoing mail.
// ---------------------------------------------------------------------------

function safeFilename(value) {
  return String(value || 'attachment').replace(/["\r\n\\]/g, '_').slice(0, 180) || 'attachment';
}

async function mailboxScope(req) {
  const ids = await assignedSenderIdsFor(req.user);
  if (ids === null) return { restricted: false, idSet: null, emails: null, list: null };
  let emails = [];
  if (ids.length) {
    try {
      const { rows } = await db._pool.query(
        `SELECT lower(email) AS email FROM bulk_email_senders
          WHERE id = ANY($1::bigint[])
          ORDER BY created_at ASC, id ASC`,
        [ids],
      );
      emails = rows.map((r) => String(r.email || '').toLowerCase()).filter(Boolean);
    } catch { /* ignore */ }
  }
  return { restricted: true, idSet: new Set(ids), emails, emailSet: new Set(emails) };
}

const EMPTY_LIST = (limit) => ({
  messages: [],
  folder: 'INBOX',
  category: 'all',
  category_counts: { primary: 0, promotions: 0, social: 0, updates: 0, forums: 0, purchases: 0 },
  category_unread: { primary: 0, promotions: 0, social: 0, updates: 0, forums: 0, purchases: 0 },
  label_name: null,
  page: 1,
  limit: Number(limit) || 50,
  total: 0,
  inbox_total: 0,
  sent_total: 0,
  failed_total: 0,
  failed_unread: 0,
  starred_total: 0,
  important_total: 0,
  scheduled_total: 0,
  all_total: 0,
  spam_total: 0,
  bin_total: 0,
  unread: 0,
  last_synced_at: null,
  last_error: null,
});

async function denyUnlessMailbox(req, res, scope, email) {
  if (!scope.restricted) return false;
  const normalized = String(email || '').toLowerCase().trim();
  if (!normalized || !scope.emailSet.has(normalized)) {
    res.status(403).json({ message: 'This mailbox is not assigned to you.' });
    return true;
  }
  return false;
}

async function messageAllowed(req, res, scope, id) {
  const message = await getMailboxMessage(id);
  if (!message) {
    res.status(404).json({ message: 'Message not found' });
    return null;
  }
  if (scope.restricted && !scope.emailSet.has(String(message.account_email || '').toLowerCase())) {
    res.status(403).json({ message: 'This message is not in a mailbox assigned to you.' });
    return null;
  }
  return message;
}

export async function listMessages(req, res) {
  try {
    const scope = await mailboxScope(req);
    let email = req.query?.email;
    if (scope.restricted) {
      if (!scope.emails.length) return res.json(EMPTY_LIST(req.query?.limit));
      email = email || scope.emails[0];
      if (await denyUnlessMailbox(req, res, scope, email)) return undefined;
    }
    const data = await listMailboxMessages({
      email,
      folder: req.query?.folder,
      search: req.query?.search,
      unreadOnly: String(req.query?.unread || '') === '1',
      readOnly: String(req.query?.read || '') === '1',
      category: req.query?.category,
      labelId: req.query?.labelId || req.query?.label_id,
      page: req.query?.page,
      limit: req.query?.limit,
    });
    return res.json(data);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function getMessage(req, res) {
  try {
    const scope = await mailboxScope(req);
    const message = await messageAllowed(req, res, scope, req.params.id);
    if (!message) return undefined;
    return res.json(message);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function downloadAttachment(req, res) {
  try {
    const scope = await mailboxScope(req);
    const message = await messageAllowed(req, res, scope, req.params.id);
    if (!message) return undefined;
    const file = await getMailboxAttachment(req.params.id, req.params.index);
    if (!file) return res.status(404).json({ message: 'Attachment not found on the mail server' });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(file.filename)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(file.content);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function sync(req, res) {
  try {
    const email = String(req.body?.email || '').trim();
    if (!email) return res.status(400).json({ message: 'Mailbox email is required' });
    const scope = await mailboxScope(req);
    if (await denyUnlessMailbox(req, res, scope, email)) return undefined;
    const result = await syncMailbox(email);
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function markRead(req, res) {
  try {
    const scope = await mailboxScope(req);
    const message = await messageAllowed(req, res, scope, req.params.id);
    if (!message) return undefined;
    const read = req.body?.read !== false;
    const updated = await setMailboxMessageRead(req.params.id, read);
    if (!updated) return res.status(404).json({ message: 'Message not found' });
    return res.json(updated);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function bulk(req, res) {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const action = String(req.body?.action || '').trim();
    const scope = await mailboxScope(req);
    if (scope.restricted) {
      if (!scope.emails.length) return res.status(403).json({ message: 'No mailbox is assigned to you.' });
      if (!ids.length) return res.status(400).json({ message: 'Select at least one message.' });
      const numeric = [...new Set(ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0))];
      if (!numeric.length) return res.status(400).json({ message: 'Select at least one message.' });
      const { rows } = await db._pool.query(
        'SELECT id, lower(account_email) AS email FROM email_messages WHERE id = ANY($1::bigint[])',
        [numeric],
      );
      const foundIds = new Set(rows.map((r) => Number(r.id)));
      const missing = numeric.some((id) => !foundIds.has(id));
      const foreign = rows.some((r) => !scope.emailSet.has(String(r.email || '')));
      if (missing || foreign) {
        return res.status(403).json({ message: 'One or more messages are not in a mailbox assigned to you.' });
      }
    }
    const result = await bulkMailboxAction(ids, action);
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function compose(req, res) {
  try {
    const scope = await mailboxScope(req);
    let accountEmail = req.body?.email;
    if (scope.restricted) {
      accountEmail = accountEmail || scope.emails?.[0];
      if (!accountEmail) return res.status(403).json({ message: 'No mailbox is assigned to you.' });
      if (await denyUnlessMailbox(req, res, scope, accountEmail)) return undefined;
    }
    const files = Array.isArray(req.files)
      ? req.files.map((file) => ({
        filename: file.originalname,
        content: file.buffer,
        contentType: file.mimetype,
      }))
      : [];

    const scheduledAt = req.body?.scheduled_at || '';
    const result = scheduledAt
      ? await scheduleMailboxMessage({
        accountEmail,
        to: req.body?.to,
        cc: req.body?.cc,
        bcc: req.body?.bcc,
        subject: req.body?.subject,
        text: req.body?.text,
        html: req.body?.html,
        attachments: files,
        scheduledAt,
      })
      : await sendMailboxMessage({
        accountEmail,
        to: req.body?.to,
        cc: req.body?.cc,
        bcc: req.body?.bcc,
        subject: req.body?.subject,
        text: req.body?.text,
        html: req.body?.html,
        attachments: files,
      });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function reply(req, res) {
  try {
    const scope = await mailboxScope(req);
    const message = await messageAllowed(req, res, scope, req.params.id);
    if (!message) return undefined;
    const files = Array.isArray(req.files)
      ? req.files.map((file) => ({
        filename: file.originalname,
        content: file.buffer,
        contentType: file.mimetype,
      }))
      : [];

    const result = await sendMailboxReply(req.params.id, {
      text: req.body?.text || '',
      html: req.body?.html || '',
      to: req.body?.to || '',
      cc: req.body?.cc || '',
      bcc: req.body?.bcc || '',
      subject: req.body?.subject || '',
      attachments: files,
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

// ---------------------------------------------------------------------------
// Mailbox labels, subscriptions (muted senders)
// ---------------------------------------------------------------------------

async function resolveMailboxEmail(req, res, scope) {
  let email = req.query?.email || req.body?.email;
  if (scope.restricted) {
    if (!scope.emails.length) {
      res.json({ labels: [] });
      return null;
    }
    email = email || scope.emails[0];
    if (await denyUnlessMailbox(req, res, scope, email)) return null;
  }
  return email;
}

export async function listLabels(req, res) {
  try {
    const scope = await mailboxScope(req);
    const email = await resolveMailboxEmail(req, res, scope);
    if (!email) return undefined;
    const labels = await listMailboxLabels(email);
    return res.json({ labels });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function createLabel(req, res) {
  try {
    const scope = await mailboxScope(req);
    if (scope.restricted) {
      const email = await resolveMailboxEmail(req, res, scope);
      if (!email) return undefined;
      req.body = { ...(req.body || {}), email };
    }
    const label = await createMailboxLabel({
      email: req.body?.email,
      name: req.body?.name,
      color: req.body?.color || null,
    });
    return res.status(201).json(label);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

async function labelAllowed(req, res, scope, id) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    res.status(404).json({ message: 'Label not found' });
    return null;
  }
  const { rows } = await db._pool.query(
    'SELECT id, account_email FROM email_labels WHERE id = $1',
    [numeric],
  );
  const label = rows[0];
  if (!label) {
    res.status(404).json({ message: 'Label not found' });
    return null;
  }
  if (scope.restricted && !scope.emailSet.has(String(label.account_email || '').toLowerCase())) {
    res.status(403).json({ message: 'This label is not in a mailbox assigned to you.' });
    return null;
  }
  return label;
}

export async function renameLabel(req, res) {
  try {
    const scope = await mailboxScope(req);
    const label = await labelAllowed(req, res, scope, req.params.id);
    if (!label) return undefined;
    const updated = await updateMailboxLabel(label.id, { name: req.body?.name, color: req.body?.color });
    return res.json(updated);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function removeLabel(req, res) {
  try {
    const scope = await mailboxScope(req);
    const label = await labelAllowed(req, res, scope, req.params.id);
    if (!label) return undefined;
    const result = await deleteMailboxLabel(label.id);
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function updateMessageLabels(req, res) {
  try {
    const scope = await mailboxScope(req);
    const message = await messageAllowed(req, res, scope, req.params.id);
    if (!message) return undefined;
    const ids = Array.isArray(req.body?.label_ids)
      ? req.body.label_ids
      : (Array.isArray(req.body?.labelIds) ? req.body.labelIds : []);
    const labels = await setMailboxMessageLabels(message.id, ids);
    return res.json({ labels });
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function listSubscriptions(req, res) {
  try {
    const scope = await mailboxScope(req);
    let email = req.query?.email;
    if (scope.restricted) {
      if (!scope.emails.length) return res.json({ senders: [], muted: [] });
      email = email || scope.emails[0];
      if (await denyUnlessMailbox(req, res, scope, email)) return undefined;
    }
    const data = await listMailboxSubscriptions(email);
    return res.json(data);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}

export async function muteSubscription(req, res) {
  try {
    const scope = await mailboxScope(req);
    let email = req.body?.email;
    if (scope.restricted) {
      email = email || scope.emails?.[0];
      if (!email) return res.status(403).json({ message: 'No mailbox is assigned to you.' });
      if (await denyUnlessMailbox(req, res, scope, email)) return undefined;
    }
    const result = await muteMailboxSender({ email, senderEmail: req.body?.sender_email || req.body?.senderEmail });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
}
