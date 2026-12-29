import crypto from 'crypto';
import { simpleParser } from 'mailparser';
import { closeImapClient, createImapClient } from './imapClient.js';
import db from '../config/db.js';
import { emitDbChange } from '../socket.js';
import { getSenderByEmail, listActiveSenders } from '../models/bulkEmailSenderModel.js';
import { validateEmailForDelivery } from '../extractor/emailValidator.js';
import {
  buildSenderFromHeader,
  getTransportForSender,
  normalizeAppPassword,
} from './bulkEmailSenderService.js';
import {
  classifyMailboxMessage,
  isMailboxCategory,
  MAILBOX_CATEGORIES,
} from './mailboxCategory.js';

// ---------------------------------------------------------------------------
// Inbound mailbox mirror for the Bulk Email "Mailbox" tab.
//
// Senders are mailboxes in bulk_email_senders, so the same credentials that
// authenticate SMTP are reused for IMAP. Sync is incremental: email_mailbox_state
// remembers the highest UID already stored, so a poll only asks IMAP for what is
// new. Messages are mirrored into email_messages; attachments stay on the server
// and are fetched on demand.
//
// This module is self-contained on purpose (its own campaign matcher and lead
// upsert) so it can be called from the scheduler without importing the reply
// importer, which would create a cycle.
// ---------------------------------------------------------------------------

const INBOX = 'INBOX';
const MAX_BODY_CHARS = 500 * 1024;
const DEFAULT_SINCE_DAYS = 15;
const DEFAULT_FETCH_LIMIT = 100;

// Delivery failure / bounce notices from mailer-daemon, postmaster and Mail
// Delivery Subsystem belong in the Mailbox "Failed" folder, never in Inbox.
const BOUNCE_SQL = `(
  lower(COALESCE(from_name, '')) LIKE '%mail delivery subsystem%'
  OR lower(COALESCE(from_name, '')) LIKE '%mail delivery system%'
  OR lower(COALESCE(from_email, '')) LIKE 'mailer-daemon@%'
  OR lower(COALESCE(from_email, '')) LIKE 'mail-daemon@%'
  OR lower(COALESCE(from_email, '')) LIKE 'postmaster@%'
  OR lower(COALESCE(subject, '')) LIKE '%delivery status notification%'
  OR lower(COALESCE(subject, '')) LIKE '%undelivered mail%'
  OR lower(COALESCE(subject, '')) LIKE '%returned mail%'
  OR lower(COALESCE(subject, '')) LIKE '%delivery has failed%'
  OR lower(COALESCE(subject, '')) LIKE '%delivery failure%'
  OR lower(COALESCE(subject, '')) LIKE '%mail delivery failed%'
  OR lower(COALESCE(subject, '')) LIKE '%failure notice%'
)`;

const normalizeEmail = (value) => String(value || '').toLowerCase().trim();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How long a mailbox socket may stay completely silent before it is treated as
 * dead. ImapFlow defaults to 5 minutes; IMAP_SOCKET_TIMEOUT_MS raises it for
 * very large mailboxes (a slow local loop can starve the socket) or lowers it
 * when a dead host should fail fast.
 */
function imapSocketTimeoutMs() {
  const value = Number(process.env.IMAP_SOCKET_TIMEOUT_MS);
  if (Number.isFinite(value) && value >= 15000) return Math.floor(value);
  return 5 * 60 * 1000;
}

/**
 * IMAP endpoint for a sender. The SMTP host already tells us the provider, so
 * a Hostinger mailbox maps to imap.hostinger.com instead of Gmail (which is
 * what the old reply importer assumed for every sender).
 */
export function imapConfigForSender(sender) {
  const smtpHost = String(sender?.smtp_host || '').trim().toLowerCase();
  const email = normalizeEmail(sender?.email);

  let host = 'imap.gmail.com';
  if (smtpHost.includes('hostinger')) host = 'imap.hostinger.com';
  else if (smtpHost.includes('gmail') || smtpHost.includes('googlemail')) host = 'imap.gmail.com';
  else if (smtpHost.includes('outlook') || smtpHost.includes('office365')) host = 'outlook.office365.com';
  else if (smtpHost.includes('zoho')) host = 'imap.zoho.com';
  else {
    const domain = email.split('@')[1];
    if (domain) host = `imap.${domain}`;
  }

  return {
    host,
    port: 993,
    secure: true,
    auth: {
      user: email,
      pass: normalizeAppPassword(sender?.app_password, sender?.smtp_host),
    },
    tls: true,
    tlsOptions: { rejectUnauthorized: false },
    socketTimeout: imapSocketTimeoutMs(),
  };
}

function truncate(value, max) {
  const text = String(value || '');
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeSubject(subject) {
  let s = String(subject || '').toLowerCase().trim().replace(/\s+/g, ' ');
  for (let i = 0; i < 4; i += 1) {
    const next = s.replace(/^(re|fwd?|aw|sv)\s*:\s*/i, '').trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

function snippetFrom(text, html) {
  const raw = String(text || '').trim()
    || String(html || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function flagsToArray(flags) {
  if (!flags) return [];
  if (Array.isArray(flags)) return flags;
  if (flags instanceof Set) return Array.from(flags);
  try { return Array.from(flags); } catch { return []; }
}

async function readState(accountEmail) {
  const { rows } = await db._pool.query(
    'SELECT * FROM email_mailbox_state WHERE account_email = $1',
    [accountEmail],
  );
  return rows[0] || null;
}

async function writeState(accountEmail, { uidValidity, lastUid, error }) {
  await db._pool.query(
    `INSERT INTO email_mailbox_state (account_email, folder, uid_validity, last_uid, last_synced_at, last_error)
     VALUES ($1, $2, $3, $4, NOW(), $5)
     ON CONFLICT (account_email) DO UPDATE
       SET folder = EXCLUDED.folder,
           uid_validity = COALESCE(EXCLUDED.uid_validity, email_mailbox_state.uid_validity),
           last_uid = COALESCE(EXCLUDED.last_uid, email_mailbox_state.last_uid),
           last_synced_at = NOW(),
           last_error = EXCLUDED.last_error`,
    [accountEmail, INBOX, uidValidity || null, lastUid || null, error || null],
  );
}

/** Campaign lookup reused for tagging inbound mail with the campaign it answers. */
async function loadCampaignMaps() {
  const { rows } = await db._pool.query(
    `SELECT id, subject, recipients, created_at
       FROM bulk_email_logs
      WHERE created_at > NOW() - INTERVAL '180 days'
      ORDER BY created_at DESC`,
  );
  const byEmail = new Map();
  const bySubject = new Map();
  for (const campaign of rows) {
    const recipients = Array.isArray(campaign.recipients) ? campaign.recipients : [];
    const subjectKey = normalizeSubject(campaign.subject);
    if (subjectKey && !bySubject.has(subjectKey)) bySubject.set(subjectKey, campaign);
    for (const recipient of recipients) {
      const email = normalizeEmail(recipient?.email);
      if (!email || byEmail.has(email)) continue;
      byEmail.set(email, { campaign, recipientName: recipient?.name || null });
    }
  }
  return { byEmail, bySubject };
}

function replySnippet(text) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return '';
  const kept = [];
  for (const line of clean.split('\n')) {
    if (/^\s*>/.test(line)) break;
    if (/^on .*wrote:\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*original message\s*-{2,}/i.test(line)) break;
    kept.push(line);
  }
  return (kept.join('\n').trim() || clean).slice(0, 2000);
}

/** One lead per replying address; the reply text is appended to its notes. */
async function upsertLeadForReply({ campaign, senderEmail, senderName, receivedAt, body }) {
  const ref = `Bulk email campaign #${campaign.id}: ${campaign.subject}`;
  const at = receivedAt ? new Date(receivedAt).toISOString() : new Date().toISOString();
  const replyBlock = `--- Reply received ${at.slice(0, 16).replace('T', ' ')} UTC ---\n${body || '(no text)'}`;

  const { rows: existing } = await db._pool.query(
    `SELECT id, notes
       FROM leads
      WHERE lower(email) = lower($1) AND source = 'Bulk Email'
      ORDER BY (notes LIKE $2) DESC, created_at DESC
      LIMIT 1`,
    [senderEmail, `%campaign #${campaign.id}%`],
  );

  if (existing.length) {
    const lead = existing[0];
    const nextNotes = `${lead.notes || ref}\n\n${replyBlock}`.slice(0, 8000);
    await db._pool.query(
      `UPDATE leads SET status = 'replied', notes = $2, updated_at = NOW() WHERE id = $1`,
      [lead.id, nextNotes],
    );
    return { leadId: lead.id, created: false };
  }

  const name = (senderName && String(senderName).trim()) || senderEmail.split('@')[0];
  const notes = `${ref}\n\n${replyBlock}`.slice(0, 8000);
  const { rows: inserted } = await db._pool.query(
    `INSERT INTO leads (name, email, phone, source, status, notes, created_by, created_by_name)
     VALUES ($1, $2, NULL, 'Bulk Email', 'replied', $3, NULL, NULL)
     RETURNING id`,
    [name, senderEmail, notes],
  );
  return { leadId: inserted[0].id, created: true };
}

/**
 * Pull new messages for one sender mailbox. Returns a summary instead of
 * throwing for IMAP problems, so the sync button always has something to show.
 */
async function runMailboxSync(accountEmail, { sinceDays = DEFAULT_SINCE_DAYS, limit = DEFAULT_FETCH_LIMIT } = {}) {
  const sender = await getSenderByEmail(accountEmail);
  if (!sender) throw new Error(`${accountEmail} is not added as a sender email`);
  if (sender.is_active === false) throw new Error(`${accountEmail} is inactive`);
  if (!sender.app_password) throw new Error(`Password is missing for ${accountEmail}`);

  const state = await readState(accountEmail);
  const since = new Date(Date.now() - Math.max(1, sinceDays) * 24 * 3600 * 1000);

  const client = createImapClient(imapConfigForSender(sender), `mailbox:${accountEmail}`);
  const stats = { account: accountEmail, synced: 0, skipped: 0, error: null };

  try {
    await client.connect();
  } catch (error) {
    const message = `Could not connect to the mail server: ${error?.message || error}`;
    await writeState(accountEmail, { uidValidity: state?.uid_validity, lastUid: state?.last_uid, error: message }).catch(() => {});
    await closeImapClient(client);
    return { ...stats, error: message };
  }

  let lock = null;
  try {
    lock = await client.getMailboxLock(INBOX);
    const mailbox = client.mailbox || {};
    const uidValidity = Number(mailbox.uidValidity) || Number(state?.uid_validity) || null;
    const sameServerSession = !state?.uid_validity || !uidValidity
      || String(state.uid_validity) === String(uidValidity);
    const startUid = state?.last_uid && sameServerSession ? Number(state.last_uid) + 1 : null;

    let uids = [];
    try {
      uids = startUid
        ? await client.search({ uid: `${startUid}:*` }, { uid: true })
        : await client.search({ since }, { uid: true });
    } catch {
      uids = [];
    }
    if (!Array.isArray(uids)) uids = [];
    uids = uids.filter((uid) => Number.isFinite(Number(uid)));
    if (uids.length > limit) uids = uids.slice(-limit);

    if (uids.length) {
      const maps = await loadCampaignMaps();
      const mutedRows = await db._pool.query(
        'SELECT sender_email FROM email_mailbox_muted_senders WHERE account_email = $1',
        [accountEmail],
      );
      const mutedSenders = new Set(mutedRows.rows.map((r) => String(r.sender_email || '').toLowerCase()));
      // A changed UIDVALIDITY means the server renumbered the mailbox, so the
      // stored bookmark is meaningless and counting starts from zero.
      let highestUid = sameServerSession ? (Number(state?.last_uid) || 0) : 0;

      for await (const msg of client.fetch(uids, { source: true, flags: true, size: true }, { uid: true })) {
        try {
          const uid = Number(msg.uid) || null;
          if (uid && uid > highestUid) highestUid = uid;

          const parsed = await simpleParser(msg.source);
          const messageId = String(parsed.messageId || `uid-${uid}@${accountEmail}`);
          const from = parsed.from?.value?.[0] || {};
          const fromEmail = normalizeEmail(from.address);
          const flags = flagsToArray(msg.flags);
          const isRead = flags.includes('\\Seen');

          const attachments = (parsed.attachments || []).map((file, index) => ({
            index,
            filename: file.filename || `attachment-${index + 1}`,
            contentType: file.contentType || 'application/octet-stream',
            size: Number(file.size) || (file.content?.length || 0),
          }));

          const subject = String(parsed.subject || '');
          const bodyText = truncate(parsed.text, MAX_BODY_CHARS);
          const bodyHtml = truncate(parsed.html, MAX_BODY_CHARS);
          const snippet = snippetFrom(bodyText, bodyHtml);
          const receivedAt = parsed.date ? new Date(parsed.date) : new Date();

          const byEmail = fromEmail ? maps.byEmail.get(fromEmail) : null;
          const bySubject = maps.bySubject.get(normalizeSubject(subject));
          const match = byEmail || (bySubject ? { campaign: bySubject, recipientName: null } : null);
          const campaignId = match?.campaign?.id || null;
          const category = classifyMailboxMessage({
            fromEmail,
            fromName: from.name || null,
            subject,
            bodyText,
            snippet,
            headers: parsed.headers,
            accountEmail,
            campaignId,
          });
          const deliveryFolder = fromEmail && mutedSenders.has(fromEmail) ? 'Spam' : INBOX;
          const isImportant = category === 'primary';

          const saved = await db._pool.query(
            `INSERT INTO email_messages
               (account_email, folder, uid, uid_validity, message_id, from_email, from_name,
                to_email, subject, snippet, body_text, body_html, has_attachments, attachments,
                size_bytes, received_at, is_read, campaign_id, category, is_important)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, $18, $19, $20)
             ON CONFLICT (account_email, message_id) DO UPDATE
               SET uid = EXCLUDED.uid,
                   is_read = email_messages.is_read OR EXCLUDED.is_read,
                   campaign_id = COALESCE(email_messages.campaign_id, EXCLUDED.campaign_id),
                   category = COALESCE(NULLIF(email_messages.category, ''), EXCLUDED.category),
                   is_important = email_messages.is_important OR EXCLUDED.is_important
             RETURNING id, (xmax = 0) AS is_new`,
            [
              accountEmail,
              deliveryFolder,
              uid,
              uidValidity,
              messageId,
              fromEmail || null,
              from.name || null,
              String(parsed.to?.value?.[0]?.address || accountEmail),
              subject || '(no subject)',
              snippet,
              bodyText,
              bodyHtml || null,
              attachments.length > 0,
              JSON.stringify(attachments),
              Number(msg.size) || null,
              receivedAt,
              isRead,
              campaignId,
              category,
              isImportant,
            ],
          );
          stats.synced += 1;

          // Push the new mail to open tabs. Only genuine inserts are broadcast
          // (xmax = 0) so a re-sync of the same message never re-notifies.
          const insertedRow = saved.rows[0];
          if (insertedRow?.is_new) {
            try {
              emitDbChange({
                table: 'email_messages',
                schema: 'public',
                eventType: 'INSERT',
                new: {
                  id: insertedRow.id,
                  account_email: accountEmail,
                  folder: deliveryFolder,
                  message_id: messageId,
                  from_email: fromEmail || null,
                  from_name: from.name || null,
                  to_email: String(parsed.to?.value?.[0]?.address || accountEmail),
                  subject: subject || '(no subject)',
                  snippet,
                  has_attachments: attachments.length > 0,
                  attachments,
                  size_bytes: Number(msg.size) || null,
                  received_at: receivedAt,
                  is_read: isRead,
                  campaign_id: campaignId,
                  lead_id: null,
                  category,
                  is_important: isImportant,
                },
                old: null,
              });
            } catch (emitError) {
              console.error('[mailbox] realtime emit failed:', emitError?.message || emitError);
            }
          }

          // A reply to a campaign is also mirrored into bulk_email_replies so the
          // existing Email Leads view and the reply importer stay in sync. The
          // insert is the dedupe gate: only the first path writes the lead note.
          if (match?.campaign) {
            const inserted = await db._pool.query(
              `INSERT INTO bulk_email_replies (message_id, campaign_id, from_email, from_name, subject, received_at, body)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (message_id) DO NOTHING
               RETURNING message_id`,
              [
                messageId,
                match.campaign.id,
                fromEmail || null,
                from.name || null,
                subject || null,
                receivedAt,
                replySnippet(bodyText) || null,
              ],
            );
            if (inserted.rowCount > 0) {
              try {
                const lead = await upsertLeadForReply({
                  campaign: match.campaign,
                  senderEmail: fromEmail,
                  senderName: match.recipientName || from.name || null,
                  receivedAt,
                  body: replySnippet(bodyText),
                });
                if (lead?.leadId) {
                  await db._pool.query(
                    'UPDATE bulk_email_replies SET lead_id = $2 WHERE message_id = $1',
                    [messageId, lead.leadId],
                  );
                  await db._pool.query(
                    'UPDATE email_messages SET lead_id = $2 WHERE account_email = $1 AND message_id = $3',
                    [accountEmail, lead.leadId, messageId],
                  );
                }
              } catch (leadError) {
                console.error('[mailbox] lead upsert failed:', leadError?.message || leadError);
              }
            }
          }
        } catch (messageError) {
          stats.skipped += 1;
          console.error('[mailbox] message error:', messageError?.message || messageError);
        }
      }

      await writeState(accountEmail, { uidValidity, lastUid: highestUid, error: null });
    } else {
      await writeState(accountEmail, { uidValidity, lastUid: state?.last_uid, error: null });
    }

    return stats;
  } catch (error) {
    const message = error?.message || 'Mailbox sync failed';
    await writeState(accountEmail, { uidValidity: state?.uid_validity, lastUid: state?.last_uid, error: message }).catch(() => {});
    return { ...stats, error: message };
  } finally {
    try { lock?.release(); } catch { /* best effort */ }
    await closeImapClient(client);
  }
}

// The 2 minute scheduler and the "Sync" button can fire at the same moment.
// Two overlapping IMAP sessions for the same mailbox is what makes one of them
// sit idle until the 5 minute socket timeout (and, before the error listener
// existed, kill the process). One sync per mailbox at a time; a second caller
// simply waits for the run that is already going.
const inFlightSyncs = new Map();

export function syncMailbox(email, options = {}) {
  const accountEmail = normalizeEmail(email);
  if (!accountEmail) return Promise.reject(new Error('Mailbox email is required'));

  const running = inFlightSyncs.get(accountEmail);
  if (running) return running;

  const task = runMailboxSync(accountEmail, options).finally(() => {
    if (inFlightSyncs.get(accountEmail) === task) inFlightSyncs.delete(accountEmail);
  });
  inFlightSyncs.set(accountEmail, task);
  return task;
}

/** Senders are polled one at a time so a shared mailbox never opens 4 sessions. */
export async function syncAllMailboxes() {
  let senders = [];
  try {
    senders = await listActiveSenders();
  } catch (error) {
    console.error('[mailbox] could not load senders:', error?.message || error);
    return [];
  }

  const results = [];
  for (const sender of senders) {
    if (!sender?.email) continue;
    try {
      results.push(await syncMailbox(sender.email));
    } catch (error) {
      results.push({ account: sender.email, synced: 0, skipped: 0, error: error?.message || 'Sync failed' });
    }
    await sleep(500);
  }
  return results;
}

export async function listMailboxMessages({ email, folder = 'INBOX', search = '', unreadOnly = false, readOnly = false, category = 'all', labelId = null, page = 1, limit = 50 } = {}) {
  const accountEmail = normalizeEmail(email);
  if (!accountEmail) throw new Error('Mailbox email is required');

  const NOT_TRASHED = 'COALESCE(is_trashed, FALSE) = FALSE';
  const requestedFolder = String(folder || '').toLowerCase();
  const baseParams = [accountEmail];
  let folderName = INBOX;
  let folderClause = `folder = 'INBOX' AND NOT ${BOUNCE_SQL} AND ${NOT_TRASHED}`;
  let applyCategory = true;
  let labelName = null;

  if (requestedFolder === 'sent') {
    folderName = 'Sent';
    folderClause = `folder = 'Sent' AND ${NOT_TRASHED}`;
    applyCategory = false;
  } else if (requestedFolder === 'failed' || requestedFolder === 'bounce' || requestedFolder === 'bounces') {
    folderName = 'Failed';
    folderClause = `folder = 'INBOX' AND ${BOUNCE_SQL} AND ${NOT_TRASHED}`;
    applyCategory = false;
  } else if (requestedFolder === 'starred') {
    folderName = 'Starred';
    folderClause = `COALESCE(is_starred, FALSE) = TRUE AND ${NOT_TRASHED} AND folder IN ('INBOX','Sent') AND NOT (folder = 'INBOX' AND ${BOUNCE_SQL})`;
    applyCategory = false;
  } else if (requestedFolder === 'important') {
    folderName = 'Important';
    folderClause = `COALESCE(is_important, FALSE) = TRUE AND ${NOT_TRASHED} AND folder = 'INBOX' AND NOT ${BOUNCE_SQL}`;
    applyCategory = false;
  } else if (requestedFolder === 'scheduled') {
    folderName = 'Scheduled';
    folderClause = `folder = 'Scheduled' AND ${NOT_TRASHED}`;
    applyCategory = false;
  } else if (requestedFolder === 'all' || requestedFolder === 'allmail' || requestedFolder === 'all_mail') {
    folderName = 'All Mail';
    folderClause = `${NOT_TRASHED} AND folder NOT IN ('Spam','Scheduled')`;
    applyCategory = false;
  } else if (requestedFolder === 'spam' || requestedFolder === 'junk') {
    folderName = 'Spam';
    folderClause = `folder = 'Spam' AND ${NOT_TRASHED}`;
    applyCategory = false;
  } else if (requestedFolder === 'bin' || requestedFolder === 'trash' || requestedFolder === 'deleted') {
    folderName = 'Bin';
    folderClause = `COALESCE(is_trashed, FALSE) = TRUE`;
    applyCategory = false;
  } else if (requestedFolder === 'label') {
    const numericLabel = Number(labelId);
    if (!Number.isInteger(numericLabel) || numericLabel <= 0) throw new Error('Label is required');
    const labelRes = await db._pool.query(
      'SELECT id, name FROM email_labels WHERE id = $1 AND account_email = $2',
      [numericLabel, accountEmail],
    );
    if (!labelRes.rows[0]) throw new Error('Label not found');
    baseParams.push(numericLabel);
    labelName = labelRes.rows[0].name;
    folderName = 'Label';
    folderClause = `${NOT_TRASHED} AND folder NOT IN ('Spam','Scheduled') AND EXISTS (
      SELECT 1 FROM email_message_labels ml
       WHERE ml.message_id = email_messages.id AND ml.label_id = $${baseParams.length}
    )`;
    applyCategory = false;
  }

  // Categories only partition the Inbox. Older clients that omit `category`
  // keep seeing the whole Inbox (`all`); the Gmail-style UI sends an explicit
  // primary/promotions/social/updates/forums/purchases filter.
  const requestedCategory = String(category || '').trim().toLowerCase();
  const categoryFilter = applyCategory && isMailboxCategory(requestedCategory)
    ? requestedCategory
    : null;

  const baseFilters = [];
  const term = String(search || '').trim();
  let searchFilter = '';
  if (term) {
    baseParams.push(`%${term.replace(/[%_\\]/g, '\\$&')}%`);
    searchFilter = `(subject ILIKE $${baseParams.length} OR from_email ILIKE $${baseParams.length}
                 OR to_email ILIKE $${baseParams.length} OR to_name ILIKE $${baseParams.length}
                 OR from_name ILIKE $${baseParams.length} OR snippet ILIKE $${baseParams.length})`;
    baseFilters.push(searchFilter);
  }
  if (unreadOnly) baseFilters.push('is_read = FALSE');
  else if (readOnly) baseFilters.push('is_read = TRUE');

  const params = [...baseParams];
  const where = ['account_email = $1', folderClause, ...baseFilters];
  if (categoryFilter) {
    params.push(categoryFilter);
    where.push(`COALESCE(NULLIF(category, ''), 'primary') = $${params.length}`);
  }

  const limitNum = Math.min(200, Math.max(1, Number(limit) || 50));
  const pageNum = Math.max(1, Math.floor(Number(page) || 1));
  const offset = (pageNum - 1) * limitNum;
  const listParams = [...params, limitNum, offset];
  // Category counts use their own parameter list because `baseParams` may
  // already carry a label id for folder=label.
  const categoryParams = [accountEmail];
  let categorySearchFilter = '';
  if (term) {
    categoryParams.push(`%${term.replace(/[%_\\]/g, '\\$&')}%`);
    categorySearchFilter = `AND (subject ILIKE $${categoryParams.length} OR from_email ILIKE $${categoryParams.length}
                 OR to_email ILIKE $${categoryParams.length} OR to_name ILIKE $${categoryParams.length}
                 OR from_name ILIKE $${categoryParams.length} OR snippet ILIKE $${categoryParams.length})`;
  }

  const [{ rows }, { rows: counts }, { rows: filtered }, { rows: categoryRows }] = await Promise.all([
    db._pool.query(
      `SELECT id, account_email, folder, from_email, from_name, to_email, to_name, subject, snippet,
              has_attachments, attachments, size_bytes, received_at, is_read, is_starred,
              COALESCE(is_important, FALSE) AS is_important, COALESCE(is_trashed, FALSE) AS is_trashed,
              scheduled_at, scheduled_error,
              campaign_id, lead_id, COALESCE(NULLIF(category, ''), 'primary') AS category
         FROM email_messages
        WHERE ${where.join(' AND ')}
        ORDER BY received_at DESC NULLS LAST, id DESC
        LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    ),
    db._pool.query(
      `SELECT COUNT(*) FILTER (WHERE folder = 'INBOX' AND NOT ${BOUNCE_SQL} AND ${NOT_TRASHED})::int AS inbox_total,
              COUNT(*) FILTER (WHERE folder = 'INBOX' AND NOT ${BOUNCE_SQL} AND ${NOT_TRASHED} AND is_read = FALSE)::int AS unread,
              COUNT(*) FILTER (WHERE folder = 'INBOX' AND ${BOUNCE_SQL} AND ${NOT_TRASHED})::int AS failed_total,
              COUNT(*) FILTER (WHERE folder = 'INBOX' AND ${BOUNCE_SQL} AND ${NOT_TRASHED} AND is_read = FALSE)::int AS failed_unread,
              COUNT(*) FILTER (WHERE folder = 'Sent' AND ${NOT_TRASHED})::int AS sent_total,
              COUNT(*) FILTER (WHERE COALESCE(is_starred, FALSE) = TRUE AND ${NOT_TRASHED} AND folder IN ('INBOX','Sent') AND NOT (folder = 'INBOX' AND ${BOUNCE_SQL}))::int AS starred_total,
              COUNT(*) FILTER (WHERE COALESCE(is_important, FALSE) = TRUE AND ${NOT_TRASHED} AND folder = 'INBOX' AND NOT ${BOUNCE_SQL})::int AS important_total,
              COUNT(*) FILTER (WHERE folder = 'Scheduled' AND ${NOT_TRASHED})::int AS scheduled_total,
              COUNT(*) FILTER (WHERE ${NOT_TRASHED} AND folder NOT IN ('Spam','Scheduled'))::int AS all_total,
              COUNT(*) FILTER (WHERE folder = 'Spam' AND ${NOT_TRASHED})::int AS spam_total,
              COUNT(*) FILTER (WHERE COALESCE(is_trashed, FALSE) = TRUE)::int AS bin_total
         FROM email_messages
        WHERE account_email = $1`,
      [accountEmail],
    ),
    db._pool.query(
      `SELECT COUNT(*)::int AS total FROM email_messages WHERE ${where.join(' AND ')}`,
      params,
    ),
    db._pool.query(
      `SELECT COALESCE(NULLIF(category, ''), 'primary') AS category,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_read = FALSE)::int AS unread
         FROM email_messages
        WHERE account_email = $1 AND folder = 'INBOX' AND NOT ${BOUNCE_SQL} AND ${NOT_TRASHED} ${categorySearchFilter}
        GROUP BY 1`,
      categoryParams,
    ),
  ]);

  const categoryCounts = Object.fromEntries(MAILBOX_CATEGORIES.map((key) => [key, 0]));
  const categoryUnread = Object.fromEntries(MAILBOX_CATEGORIES.map((key) => [key, 0]));
  for (const row of categoryRows) {
    const key = MAILBOX_CATEGORIES.includes(row.category) ? row.category : 'primary';
    categoryCounts[key] = Number(row.total) || 0;
    categoryUnread[key] = Number(row.unread) || 0;
  }

  const state = await readState(accountEmail);
  return {
    messages: rows,
    folder: folderName,
    label_name: labelName,
    category: categoryFilter || 'all',
    category_counts: categoryCounts,
    category_unread: categoryUnread,
    page: pageNum,
    limit: limitNum,
    total: filtered[0]?.total || 0,
    inbox_total: counts[0]?.inbox_total || 0,
    sent_total: counts[0]?.sent_total || 0,
    failed_total: counts[0]?.failed_total || 0,
    failed_unread: counts[0]?.failed_unread || 0,
    starred_total: counts[0]?.starred_total || 0,
    important_total: counts[0]?.important_total || 0,
    scheduled_total: counts[0]?.scheduled_total || 0,
    all_total: counts[0]?.all_total || 0,
    spam_total: counts[0]?.spam_total || 0,
    bin_total: counts[0]?.bin_total || 0,
    unread: counts[0]?.unread || 0,
    last_synced_at: state?.last_synced_at || null,
    last_error: state?.last_error || null,
  };
}

export async function getMailboxMessage(id) {
  const numeric = Number(id);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const { rows } = await db._pool.query('SELECT * FROM email_messages WHERE id = $1', [numeric]);
  const message = rows[0];
  if (!message) return null;

  // Sent rows are created per recipient without duplicating the body, so the
  // reading pane borrows the campaign copy. Attachments already point at
  // bulk_email_attachments via their metadata.
  if (message.folder === 'Sent' && !message.body_html && !message.body_text && message.campaign_id) {
    try {
      const { rows: campaigns } = await db._pool.query(
        'SELECT body, html FROM bulk_email_logs WHERE id = $1::bigint',
        [message.campaign_id],
      );
      const campaign = campaigns[0];
      if (campaign) {
        message.body_text = campaign.body || message.body_text || null;
        message.body_html = campaign.html || message.body_html || null;
      }
    } catch (error) {
      console.error('[mailbox] campaign body lookup failed:', error?.message || error);
    }
  }

  try {
    const { rows: labels } = await db._pool.query(
      `SELECT l.id, l.name, l.color
         FROM email_message_labels ml
         JOIN email_labels l ON l.id = ml.label_id
        WHERE ml.message_id = $1
        ORDER BY lower(l.name)`,
      [numeric],
    );
    message.labels = labels;
  } catch {
    message.labels = [];
  }

  return message;
}

async function withImapFor(accountEmail, run) {
  const sender = await getSenderByEmail(accountEmail);
  if (!sender) throw new Error(`${accountEmail} is not added as a sender email`);
  const client = createImapClient(imapConfigForSender(sender), `mailbox:${accountEmail}`);
  let lock = null;
  try {
    await client.connect();
    lock = await client.getMailboxLock(INBOX);
    return await run(client);
  } finally {
    try { lock?.release(); } catch { /* best effort */ }
    await closeImapClient(client);
  }
}

/** Attachment bytes are pulled from IMAP on demand, never stored in Postgres. */
export async function getMailboxAttachment(id, index) {
  const message = await getMailboxMessage(id);
  if (!message) return null;

  const wanted = Number(index);
  if (!Number.isInteger(wanted) || wanted < 0) throw new Error('Invalid attachment');

  const meta = Array.isArray(message.attachments) ? message.attachments : [];

  // Sent mail was composed in the CRM, so its attachment bytes already live in
  // bulk_email_attachments — no IMAP round trip needed.
  if (message.folder === 'Sent') {
    const entry = meta[wanted];
    if (!entry?.campaignAttachmentId) return null;
    const { rows } = await db._pool.query(
      'SELECT filename, content_type, data FROM bulk_email_attachments WHERE id = $1::bigint',
      [entry.campaignAttachmentId],
    );
    const row = rows[0];
    if (!row?.data) return null;
    return {
      filename: row.filename || entry.filename || `attachment-${wanted + 1}`,
      contentType: row.content_type || entry.contentType || 'application/octet-stream',
      content: row.data,
    };
  }

  if (!message.uid) throw new Error('This message has no server reference any more');

  return withImapFor(message.account_email, async (client) => {
    const uid = Number(message.uid);
    for await (const msg of client.fetch(`${uid}`, { source: true }, { uid: true })) {
      const parsed = await simpleParser(msg.source);
      const file = (parsed.attachments || [])[wanted];
      if (!file) return null;
      return {
        filename: file.filename || `attachment-${wanted + 1}`,
        contentType: file.contentType || 'application/octet-stream',
        content: file.content,
      };
    }
    return null;
  });
}

/** Mirror the read flag to IMAP so webmail and the CRM agree. */
export async function setMailboxMessageRead(id, read = true) {
  const message = await getMailboxMessage(id);
  if (!message) return null;

  const { rows } = await db._pool.query(
    'UPDATE email_messages SET is_read = $2 WHERE id = $1 RETURNING id, is_read',
    [message.id, read !== false],
  );

  if (message.uid) {
    try {
      await withImapFor(message.account_email, async (client) => {
        const uid = Number(message.uid);
        if (read === false) await client.messageFlagsRemove(`${uid}`, ['\\Seen'], { uid: true });
        else await client.messageFlagsAdd(`${uid}`, ['\\Seen'], { uid: true });
      });
    } catch (error) {
      // The local flag is already saved; a dead IMAP session must not fail the
      // request. The next sync re-reads the server flag.
      console.error('[mailbox] could not sync read flag:', error?.message || error);
    }
  }

  return rows[0] || null;
}

/** Gmail-style reply subject: only prefix when it is not already a reply. */
export function replySubject(subject) {
  const text = String(subject || '').trim();
  if (!text) return 'Re: (no subject)';
  return /^re\s*:/i.test(text) ? text : `Re: ${text}`;
}

function textToReplyHtml(text) {
  const escaped = String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  return `<div style="font-family:'Segoe UI',Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;">${escaped.replace(/\n/g, '<br />')}</div>`;
}

/** Apply a bulk action (read/unread/star/unstar/delete) to message ids. */
export async function bulkMailboxAction(ids, action) {
  const list = (Array.isArray(ids) ? ids : [])
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!list.length) throw new Error('Select at least one message');

  const allowed = new Set([
    'read', 'unread', 'star', 'unstar', 'delete', 'delete_forever',
    'restore', 'spam', 'notspam', 'important', 'unimportant',
  ]);
  if (!allowed.has(action)) throw new Error('Unknown action');

  if (action === 'read' || action === 'unread') {
    const read = action === 'read';
    const { rows } = await db._pool.query(
      `UPDATE email_messages SET is_read = $2 WHERE id = ANY($1::bigint[])
       RETURNING id, account_email, folder, uid`,
      [list, read],
    );
    await syncSeenFlags(rows, read);
    return { action, updated: rows.length };
  }

  if (action === 'star' || action === 'unstar') {
    const { rowCount } = await db._pool.query(
      'UPDATE email_messages SET is_starred = $2 WHERE id = ANY($1::bigint[])',
      [list, action === 'star'],
    );
    return { action, updated: rowCount };
  }

  if (action === 'important' || action === 'unimportant') {
    const { rowCount } = await db._pool.query(
      'UPDATE email_messages SET is_important = $2 WHERE id = ANY($1::bigint[])',
      [list, action === 'important'],
    );
    return { action, updated: rowCount };
  }

  if (action === 'delete_forever') {
    const { rowCount } = await db._pool.query(
      'DELETE FROM email_messages WHERE id = ANY($1::bigint[])',
      [list],
    );
    return { action, deleted: rowCount };
  }

  if (action === 'restore') {
    const { rowCount } = await db._pool.query(
      'UPDATE email_messages SET is_trashed = FALSE, trashed_at = NULL WHERE id = ANY($1::bigint[])',
      [list],
    );
    return { action, updated: rowCount };
  }

  if (action === 'notspam') {
    const { rowCount } = await db._pool.query(
      `UPDATE email_messages
          SET folder = 'INBOX', is_trashed = FALSE, trashed_at = NULL
        WHERE id = ANY($1::bigint[]) AND folder = 'Spam'`,
      [list],
    );
    return { action, updated: rowCount };
  }

  const { rows } = await db._pool.query(
    'SELECT id, account_email, folder, uid FROM email_messages WHERE id = ANY($1::bigint[])',
    [list],
  );

  const grouped = new Map();
  for (const row of rows) {
    if (row.folder === 'Sent' || row.folder === 'Scheduled' || !row.uid) continue;
    if (!grouped.has(row.account_email)) grouped.set(row.account_email, []);
    grouped.get(row.account_email).push(row);
  }

  if (action === 'spam') {
    for (const [accountEmail, items] of grouped) {
      try {
        await withImapFor(accountEmail, async (client) => {
          const spamFolder = await findSpamFolder(client);
          for (const item of items) {
            await client.messageMove(String(item.uid), spamFolder, { uid: true });
          }
        });
      } catch (error) {
        console.error('[mailbox] could not move to Spam on IMAP:', error?.message || error);
      }
    }
    const { rowCount } = await db._pool.query(
      `UPDATE email_messages
          SET folder = 'Spam', is_trashed = FALSE, trashed_at = NULL
        WHERE id = ANY($1::bigint[])`,
      [list],
    );
    return { action, updated: rowCount };
  }

  // Delete (Bin): move real mailbox messages to Trash first, then keep a local
  // soft-deleted copy so the Bin folder can list/restore them.
  for (const [accountEmail, items] of grouped) {
    try {
      await withImapFor(accountEmail, async (client) => {
        const trash = await findTrashFolder(client);
        for (const item of items) {
          await client.messageMove(String(item.uid), trash, { uid: true });
        }
      });
    } catch (error) {
      console.error('[mailbox] could not move to Trash on IMAP:', error?.message || error);
    }
  }
  const { rowCount } = await db._pool.query(
    'UPDATE email_messages SET is_trashed = TRUE, trashed_at = NOW() WHERE id = ANY($1::bigint[])',
    [list],
  );
  return { action, deleted: rowCount, updated: rowCount };
}

async function syncSeenFlags(rows, read) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row.uid || row.folder === 'Sent') continue;
    if (!grouped.has(row.account_email)) grouped.set(row.account_email, []);
    grouped.get(row.account_email).push(row.uid);
  }

  for (const [accountEmail, uids] of grouped) {
    try {
      await withImapFor(accountEmail, async (client) => {
        for (const uid of uids) {
          if (read) await client.messageFlagsAdd(`${uid}`, ['\\Seen'], { uid: true });
          else await client.messageFlagsRemove(`${uid}`, ['\\Seen'], { uid: true });
        }
      });
    } catch (error) {
      // Local flag is already saved; the next sync re-reads the server flag.
      console.error('[mailbox] could not sync seen flags:', error?.message || error);
    }
  }
}

async function findTrashFolder(client) {
  try {
    const boxes = await client.list();
    const special = boxes.find((box) => String(box.specialUse || '').toLowerCase() === '\\trash');
    if (special) return special.path;
    const named = boxes.find((box) => /trash|deleted/i.test(box.path || ''));
    if (named) return named.path;
  } catch { /* fall through */ }
  return 'Trash';
}

async function findSpamFolder(client) {
  try {
    const boxes = await client.list();
    const special = boxes.find((box) => String(box.specialUse || '').toLowerCase() === '\\junk');
    if (special) return special.path;
    const named = boxes.find((box) => /spam|junk/i.test(box.path || ''));
    if (named) return named.path;
  } catch { /* fall through */ }
  return 'Spam';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EMAIL_VALIDATION_REASON = {
  invalid_syntax: 'invalid email format',
  disposable_domain: 'disposable email domain',
  no_mail_server: 'domain has no mail server',
  mailbox_rejected: 'mailbox does not exist',
  mailbox_temp_rejected: 'mailbox temporarily rejected',
  mail_server_unreachable: 'mail server unreachable',
  validation_error: 'validation check failed',
};

/**
 * Validate To/Cc/Bcc syntax and domain MX before a message is handed to SMTP.
 * The port-25 RCPT probe is intentionally skipped: corporate gateways reject
 * probes from unknown hosts even for existing mailboxes, so the authenticated
 * SMTP send is the authoritative check for whether the mailbox exists.
 */
async function validateRecipientAddresses(addresses, fieldLabel = 'recipient') {
  if (!addresses.length) return;
  const results = await Promise.all(addresses.map(async (email) => {
    try {
      return { email, result: await validateEmailForDelivery(email) };
    } catch (error) {
      return { email, result: { valid: false, reason: 'validation_error', error } };
    }
  }));
  const bad = results.find(({ result }) => !result.valid);
  if (!bad) return;
  const reason = EMAIL_VALIDATION_REASON[bad.result.reason] || bad.result.reason || 'invalid email';
  throw new Error(`"${bad.email}" is not a valid ${fieldLabel} address (${reason})`);
}

/** Split "a@x.com, b@y.com" into validated addresses. */
export function parseAddressList(value, fieldLabel = 'recipient') {
  const list = String(value || '')
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const bad = list.find((email) => !EMAIL_RE.test(email));
  if (bad) throw new Error(`"${bad}" is not a valid ${fieldLabel} address`);
  return list;
}

/**
 * Reply to an inbound message from the CRM. Sends over the same SMTP sender the
 * campaign used, threads with In-Reply-To/References, and mirrors the outgoing
 * mail into the Sent folder so the mailbox stays a complete record. To, Cc, Bcc
 * and Subject are all editable, like a normal mail client.
 */
export async function sendMailboxReply(id, { text, html, attachments, to, cc, bcc, subject } = {}) {
  const message = await getMailboxMessage(id);
  if (!message) throw new Error('Message not found');
  if (message.folder === 'Sent') throw new Error('You cannot reply to a sent message');
  if (!message.from_email) throw new Error('This message has no reply address');

  const body = String(text || '').trim();
  const bodyHtml = String(html || '').trim();
  if (!body && !bodyHtml) throw new Error('Write a reply before sending');

  const toList = parseAddressList(to || message.from_email, 'recipient');
  if (!toList.length) throw new Error('Add at least one recipient');
  const ccList = parseAddressList(cc, 'Cc');
  const bccList = parseAddressList(bcc, 'Bcc');
  await validateRecipientAddresses([...toList, ...ccList, ...bccList], 'recipient');

  const sender = await getSenderByEmail(message.account_email);
  if (!sender) throw new Error(`${message.account_email} is not added as a sender email`);
  if (!sender.app_password) throw new Error(`Password is missing for ${message.account_email}`);

  const files = (Array.isArray(attachments) ? attachments : []).filter((file) => file?.content);
  const headers = {};
  if (message.message_id) {
    const ref = String(message.message_id);
    headers['In-Reply-To'] = ref.startsWith('<') ? ref : `<${ref}>`;
    headers.References = headers['In-Reply-To'];
  }

  const finalSubject = String(subject || '').trim() || replySubject(message.subject);
  const transport = getTransportForSender(sender);
  await transport.sendMail({
    from: buildSenderFromHeader(sender),
    to: toList.join(', '),
    cc: ccList.length ? ccList.join(', ') : undefined,
    bcc: bccList.length ? bccList.join(', ') : undefined,
    subject: finalSubject,
    text: body || bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    html: bodyHtml || textToReplyHtml(body),
    headers,
    attachments: files.map((file) => ({
      filename: file.filename || 'attachment',
      content: file.content,
      contentType: file.contentType || 'application/octet-stream',
    })),
  });

  const primaryTo = toList[0];
  const toName = toList.length === 1
    && message.from_email
    && primaryTo.toLowerCase() === String(message.from_email).toLowerCase()
    ? message.from_name || null
    : null;

  return recordSentMessage({
    accountEmail: message.account_email,
    senderName: sender.display_name || null,
    toList,
    ccList,
    bccList,
    subject: finalSubject,
    text: body || null,
    html: bodyHtml || textToReplyHtml(body),
    files,
    campaignId: message.campaign_id || null,
    toName,
    prefix: 'reply',
  });
}

/**
 * Mirror a mail we just sent into the sender's Sent folder, storing attachment
 * metadata and pointing at the binary in bulk_email_attachments. Shared by the
 * reply and the new-message paths.
 */
async function recordSentMessage({
  accountEmail,
  senderName,
  toList,
  ccList = [],
  bccList = [],
  subject,
  text,
  html,
  files = [],
  campaignId = null,
  toName = null,
  prefix = 'sent',
}) {
  const domain = String(accountEmail).split('@')[1] || 'ucs-crm';
  const messageId = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}@${domain}`;
  const snippet = (text || String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim().slice(0, 240);

  const { rows } = await db._pool.query(
    `INSERT INTO email_messages
       (account_email, folder, message_id, from_email, from_name, to_email, to_name, cc, bcc,
        subject, snippet, body_text, body_html, has_attachments, attachments, received_at, is_read, campaign_id)
     VALUES ($1, 'Sent', $2, $1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '[]'::jsonb, NOW(), TRUE, $13)
     ON CONFLICT (account_email, message_id) DO NOTHING
     RETURNING id`,
    [
      accountEmail,
      messageId,
      senderName,
      toList.join(', '),
      toName,
      ccList.join(', ') || null,
      bccList.join(', ') || null,
      subject,
      snippet,
      text || null,
      html || null,
      files.length > 0,
      campaignId,
    ],
  );

  const sentId = rows[0]?.id || null;

  if (sentId && files.length) {
    const meta = [];
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const saved = await db._pool.query(
        `INSERT INTO bulk_email_attachments (owner_type, owner_id, filename, content_type, data, sort_order)
         VALUES ('message', $1, $2, $3, $4, $5)
         RETURNING id`,
        [
          sentId,
          file.filename || `attachment-${i + 1}`,
          file.contentType || 'application/octet-stream',
          file.content,
          i,
        ],
      );
      meta.push({
        index: i,
        filename: file.filename || `attachment-${i + 1}`,
        contentType: file.contentType || 'application/octet-stream',
        size: file.content?.length || 0,
        campaignAttachmentId: saved.rows[0]?.id || null,
      });
    }
    await db._pool.query(
      'UPDATE email_messages SET attachments = $2::jsonb WHERE id = $1',
      [sentId, JSON.stringify(meta)],
    );
  }

  if (sentId) {
    try {
      emitDbChange({
        table: 'email_messages',
        schema: 'public',
        eventType: 'INSERT',
        new: {
          id: sentId,
          account_email: accountEmail,
          folder: 'Sent',
          message_id: messageId,
          to_email: toList.join(', '),
          to_name: toName,
          cc: ccList.join(', ') || null,
          subject,
          snippet,
          received_at: new Date(),
          is_read: true,
        },
        old: null,
      });
    } catch { /* best effort */ }
  }

  return { id: sentId, to: toList.join(', '), cc: ccList.join(', ') || null, subject };
}

/**
 * Send a brand new message (not a reply) from a sender mailbox and mirror it
 * into Sent so the Mailbox list stays a complete record.
 */
export async function sendMailboxMessage({
  accountEmail,
  to,
  cc,
  bcc,
  subject,
  text,
  html,
  attachments,
} = {}) {
  const email = String(accountEmail || '').trim().toLowerCase();
  if (!email) throw new Error('Choose the mailbox to send from');

  const sender = await getSenderByEmail(email);
  if (!sender) throw new Error(`${email} is not added as a sender email`);
  if (!sender.app_password) throw new Error(`Password is missing for ${email}`);

  const toList = parseAddressList(to, 'recipient');
  if (!toList.length) throw new Error('Add at least one recipient');
  const ccList = parseAddressList(cc, 'Cc');
  const bccList = parseAddressList(bcc, 'Bcc');
  await validateRecipientAddresses([...toList, ...ccList, ...bccList], 'recipient');

  const body = String(text || '').trim();
  const bodyHtml = String(html || '').trim();
  if (!body && !bodyHtml) throw new Error('Write a message before sending');

  const finalSubject = String(subject || '').trim();
  if (!finalSubject) throw new Error('Subject is required');

  const files = (Array.isArray(attachments) ? attachments : []).filter((file) => file?.content);

  await getTransportForSender(sender).sendMail({
    from: buildSenderFromHeader(sender),
    to: toList.join(', '),
    cc: ccList.length ? ccList.join(', ') : undefined,
    bcc: bccList.length ? bccList.join(', ') : undefined,
    subject: finalSubject,
    text: body || bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    html: bodyHtml || textToReplyHtml(body),
    attachments: files.map((file) => ({
      filename: file.filename || 'attachment',
      content: file.content,
      contentType: file.contentType || 'application/octet-stream',
    })),
  });

  return recordSentMessage({
    accountEmail: email,
    senderName: sender.display_name || null,
    toList,
    ccList,
    bccList,
    subject: finalSubject,
    text: body || null,
    html: bodyHtml || textToReplyHtml(body),
    files,
    campaignId: null,
    toName: null,
    prefix: 'mail',
  });
}

/**
 * Classify inbox rows that predate the category column (or force a re-run for
 * every inbox row) and persist the Gmail-style tabs buckets.
 */
export async function backfillMailboxCategories({ force = false } = {}) {
  const { rows } = await db._pool.query(
    `SELECT id, account_email, from_email, from_name, subject, snippet, body_text, campaign_id, lead_id, category
       FROM email_messages
      WHERE folder = 'INBOX' AND NOT ${BOUNCE_SQL}
        ${force ? '' : "AND (category IS NULL OR category = '')"}`,
  );
  if (!rows.length) {
    await db._pool.query(
      `UPDATE email_messages
          SET is_important = TRUE
        WHERE folder = 'INBOX'
          AND NOT ${BOUNCE_SQL}
          AND COALESCE(NULLIF(category, ''), 'primary') = 'primary'
          AND COALESCE(is_important, FALSE) = FALSE`,
    );
    return { scanned: 0, updated: 0 };
  }
  const updates = Object.fromEntries(MAILBOX_CATEGORIES.map((key) => [key, []]));
  for (const row of rows) {
    const category = classifyMailboxMessage({
      fromEmail: row.from_email,
      fromName: row.from_name,
      subject: row.subject,
      snippet: row.snippet,
      bodyText: row.body_text,
      accountEmail: row.account_email,
      campaignId: row.campaign_id,
      leadId: row.lead_id,
    });
    if (category !== row.category) updates[category].push(row.id);
  }
  let updated = 0;
  for (const [category, ids] of Object.entries(updates)) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const { rowCount } = await db._pool.query(
        'UPDATE email_messages SET category = $1 WHERE id = ANY($2::bigint[])',
        [category, chunk],
      );
      updated += rowCount || 0;
    }
  }
  // Primary inbox mail (personal + campaign replies) is Gmail's "Important".
  await db._pool.query(
    `UPDATE email_messages
        SET is_important = TRUE
      WHERE folder = 'INBOX'
        AND NOT ${BOUNCE_SQL}
        AND COALESCE(NULLIF(category, ''), 'primary') = 'primary'
        AND COALESCE(is_important, FALSE) = FALSE`,
  );
  return { scanned: rows.length, updated };
}

/* ---------------- Mailbox labels ---------------- */

function cleanLabelName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

export async function listMailboxLabels(email) {
  const accountEmail = normalizeEmail(email);
  if (!accountEmail) throw new Error('Mailbox email is required');
  const { rows } = await db._pool.query(
    `SELECT l.id, l.name, l.color, COUNT(m.id)::int AS total
       FROM email_labels l
       LEFT JOIN email_message_labels ml ON ml.label_id = l.id
       LEFT JOIN email_messages m
         ON m.id = ml.message_id
        AND COALESCE(m.is_trashed, FALSE) = FALSE
        AND m.folder NOT IN ('Spam', 'Scheduled')
      WHERE l.account_email = $1
      GROUP BY l.id
      ORDER BY lower(l.name)`,
    [accountEmail],
  );
  return rows;
}

export async function createMailboxLabel({ email, name, color = null } = {}) {
  const accountEmail = normalizeEmail(email);
  const cleanName = cleanLabelName(name);
  if (!accountEmail) throw new Error('Mailbox email is required');
  if (!cleanName) throw new Error('Label name is required');
  try {
    const { rows } = await db._pool.query(
      `INSERT INTO email_labels (account_email, name, color)
       VALUES ($1, $2, $3)
       RETURNING id, name, color`,
      [accountEmail, cleanName, color || null],
    );
    return { ...rows[0], total: 0 };
  } catch (error) {
    if (String(error?.message || '').includes('duplicate key')) throw new Error('A label with this name already exists');
    throw error;
  }
}

export async function updateMailboxLabel(id, { name, color } = {}) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) throw new Error('Label not found');
  const cleanName = cleanLabelName(name);
  if (!cleanName) throw new Error('Label name is required');
  try {
    const { rows } = await db._pool.query(
      `UPDATE email_labels SET name = $2, color = COALESCE($3, color)
        WHERE id = $1
        RETURNING id, name, color`,
      [numeric, cleanName, color ?? null],
    );
    if (!rows[0]) throw new Error('Label not found');
    return rows[0];
  } catch (error) {
    if (String(error?.message || '').includes('duplicate key')) throw new Error('A label with this name already exists');
    throw error;
  }
}

export async function deleteMailboxLabel(id) {
  const numeric = Number(id);
  if (!Number.isInteger(numeric) || numeric <= 0) throw new Error('Label not found');
  const { rowCount } = await db._pool.query('DELETE FROM email_labels WHERE id = $1', [numeric]);
  if (!rowCount) throw new Error('Label not found');
  return { deleted: true };
}

export async function setMailboxMessageLabels(id, labelIds = []) {
  const message = await getMailboxMessage(id);
  if (!message) throw new Error('Message not found');
  const numericIds = [...new Set(
    (Array.isArray(labelIds) ? labelIds : []).map((value) => Number(value)).filter((n) => Number.isInteger(n) && n > 0),
  )];
  const validIds = [];
  if (numericIds.length) {
    const { rows } = await db._pool.query(
      'SELECT id FROM email_labels WHERE account_email = $1 AND id = ANY($2::bigint[])',
      [message.account_email, numericIds],
    );
    validIds.push(...rows.map((r) => Number(r.id)));
  }
  await db._pool.query('DELETE FROM email_message_labels WHERE message_id = $1', [message.id]);
  for (const labelId of validIds) {
    await db._pool.query(
      'INSERT INTO email_message_labels (message_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [message.id, labelId],
    );
  }
  if (!validIds.length) return [];
  const { rows } = await db._pool.query(
    `SELECT l.id, l.name, l.color
       FROM email_labels l
      WHERE l.id = ANY($1::bigint[])
      ORDER BY lower(l.name)`,
    [validIds],
  );
  return rows;
}

/* ---------------- Manage subscriptions ---------------- */

export async function listMailboxSubscriptions(email) {
  const accountEmail = normalizeEmail(email);
  if (!accountEmail) throw new Error('Mailbox email is required');
  const [{ rows }, { rows: mutedRows }] = await Promise.all([
    db._pool.query(
      `SELECT lower(from_email) AS sender_email,
              MAX(from_name) AS sender_name,
              COUNT(*)::int AS total,
              MAX(received_at) AS last_received_at,
              MAX(COALESCE(NULLIF(category, ''), 'primary')) AS category
         FROM email_messages
        WHERE account_email = $1
          AND folder = 'INBOX'
          AND NOT ${BOUNCE_SQL}
          AND COALESCE(is_trashed, FALSE) = FALSE
          AND COALESCE(from_email, '') <> ''
          AND COALESCE(NULLIF(category, ''), 'primary') <> 'primary'
        GROUP BY lower(from_email)
        ORDER BY total DESC, last_received_at DESC NULLS LAST
        LIMIT 200`,
      [accountEmail],
    ),
    db._pool.query(
      'SELECT sender_email, created_at FROM email_mailbox_muted_senders WHERE account_email = $1 ORDER BY created_at DESC',
      [accountEmail],
    ),
  ]);
  return { senders: rows, muted: mutedRows };
}

export async function muteMailboxSender({ email, senderEmail } = {}) {
  const accountEmail = normalizeEmail(email);
  const sender = normalizeEmail(senderEmail);
  if (!accountEmail) throw new Error('Mailbox email is required');
  if (!sender) throw new Error('Sender email is required');
  await db._pool.query(
    `INSERT INTO email_mailbox_muted_senders (account_email, sender_email)
     VALUES ($1, $2)
     ON CONFLICT (account_email, sender_email) DO NOTHING`,
    [accountEmail, sender],
  );
  const { rowCount } = await db._pool.query(
    `UPDATE email_messages
        SET folder = 'Spam', is_trashed = FALSE, trashed_at = NULL
      WHERE account_email = $1
        AND lower(from_email) = $2
        AND folder = 'INBOX'
        AND NOT ${BOUNCE_SQL}
        AND COALESCE(is_trashed, FALSE) = FALSE`,
    [accountEmail, sender],
  );
  return { sender_email: sender, moved: rowCount };
}

/** Gmail-style "Scheduled" send: store now, the mailbox scheduler sends when due. */
export async function scheduleMailboxMessage({
  accountEmail,
  to,
  cc,
  bcc,
  subject,
  text,
  html,
  attachments = [],
  scheduledAt,
} = {}) {
  const email = normalizeEmail(accountEmail);
  if (!email) throw new Error('Mailbox email is required');
  const sender = await getSenderByEmail(email);
  if (!sender) throw new Error(`${email} is not added as a sender email`);
  if (sender.is_active === false) throw new Error(`${email} is inactive`);
  if (!sender.app_password) throw new Error(`Password is missing for ${email}`);

  const toList = parseAddressList(to, 'recipient');
  if (!toList.length) throw new Error('Add at least one recipient');
  const ccList = parseAddressList(cc, 'Cc');
  const bccList = parseAddressList(bcc, 'Bcc');
  await validateRecipientAddresses([...toList, ...ccList, ...bccList], 'recipient');

  const body = String(text || '').trim();
  const bodyHtml = String(html || '').trim();
  if (!body && !bodyHtml) throw new Error('Write a message before scheduling');
  const finalSubject = String(subject || '').trim();
  if (!finalSubject) throw new Error('Subject is required');

  const when = scheduledAt ? new Date(scheduledAt) : null;
  if (!when || Number.isNaN(when.getTime())) throw new Error('Pick a valid date and time');
  if (when.getTime() <= Date.now() - 60000) throw new Error('Pick a future date and time');

  const files = (Array.isArray(attachments) ? attachments : []).filter((file) => file?.content);
  const domain = email.split('@')[1] || 'ucs-crm';
  const messageId = `scheduled-${crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(8).toString('hex')}@${domain}`;
  const attachmentMeta = files.map((file, index) => ({
    index,
    filename: file.filename || `attachment-${index + 1}`,
    contentType: file.contentType || 'application/octet-stream',
    size: file.content?.length || 0,
  }));
  const { rows } = await db._pool.query(
    `INSERT INTO email_messages
       (account_email, folder, message_id, from_email, from_name, to_email, cc, bcc, subject,
        snippet, body_text, body_html, has_attachments, attachments, received_at, is_read,
        scheduled_at, category, is_important)
     VALUES ($1, 'Scheduled', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb,
             $14, TRUE, $14, 'primary', TRUE)
     RETURNING id, scheduled_at`,
    [
      email,
      messageId,
      email,
      sender.display_name || null,
      toList.join(', '),
      ccList.length ? ccList.join(', ') : null,
      bccList.length ? bccList.join(', ') : null,
      finalSubject,
      snippetFrom(body, bodyHtml || textToReplyHtml(body)),
      body || null,
      bodyHtml || textToReplyHtml(body),
      files.length > 0,
      JSON.stringify(attachmentMeta),
      when,
    ],
  );
  const message = rows[0];
  for (let i = 0; i < files.length; i += 1) {
    await db._pool.query(
      `INSERT INTO email_scheduled_files (message_id, filename, content_type, data, sort_order)
       VALUES ($1, $2, $3, $4, $5)`,
      [message.id, files[i].filename || `attachment-${i + 1}`, files[i].contentType || 'application/octet-stream', files[i].content, i],
    );
  }
  return { scheduled: true, id: message.id, scheduled_at: message.scheduled_at };
}

export async function sendDueScheduledMessages() {
  const { rows } = await db._pool.query(
    `SELECT *
       FROM email_messages
      WHERE folder = 'Scheduled'
        AND COALESCE(is_trashed, FALSE) = FALSE
        AND scheduled_at IS NOT NULL
        AND scheduled_at <= NOW()
        AND scheduled_error IS NULL
      ORDER BY scheduled_at ASC
      LIMIT 20`,
  );
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const { rows: fileRows } = await db._pool.query(
        'SELECT filename, content_type, data FROM email_scheduled_files WHERE message_id = $1 ORDER BY sort_order, id',
        [row.id],
      );
      await sendMailboxMessage({
        accountEmail: row.account_email,
        to: row.to_email,
        cc: row.cc || '',
        bcc: row.bcc || '',
        subject: row.subject || '',
        text: row.body_text || '',
        html: row.body_html || '',
        attachments: fileRows.map((f) => ({
          filename: f.filename,
          contentType: f.content_type || 'application/octet-stream',
          content: Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data || ''),
        })),
      });
      await db._pool.query('DELETE FROM email_messages WHERE id = $1', [row.id]);
      sent += 1;
    } catch (error) {
      failed += 1;
      await db._pool.query(
        'UPDATE email_messages SET scheduled_error = $2 WHERE id = $1',
        [row.id, String(error?.message || 'Scheduled send failed').slice(0, 500)],
      ).catch(() => {});
    }
  }
  return { sent, failed };
}

let schedulerTimer = null;
let schedulerRunning = false;
let lastFailureSignature = '';

// How often every sender mailbox is polled. Two minutes keeps the Mailbox tab
// feeling live without holding IMAP connections open (IDLE) on a shared host.
function schedulerIntervalMs() {
  const value = Number(process.env.MAILBOX_SYNC_INTERVAL_MS);
  if (Number.isFinite(value) && value >= 30000) return Math.floor(value);
  return 2 * 60 * 1000;
}

/** Poll every sender mailbox in the background. Safe to call twice. */
export function startMailboxScheduler(intervalMs = schedulerIntervalMs()) {
  if (schedulerTimer) return;
  // Fill categories for inbox rows synced before the feature existed. Runs in
  // the background so boot and the first IMAP poll are not delayed.
  setTimeout(() => {
    backfillMailboxCategories().catch((error) => {
      console.error('[mailbox] category backfill failed:', error?.message || error);
    });
  }, 5000).unref?.();
  const tick = async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      await sendDueScheduledMessages().catch((error) => {
        console.error('[mailbox] scheduled send check failed:', error?.message || error);
      });
      const results = await syncAllMailboxes();
      const failed = results.filter((r) => r.error);
      // Each mailbox stores its own error in mailbox_state, which is what the
      // Mailbox tab reads. Only a *changed* failure set is worth a line; the
      // same 7 accounts failing every 2 minutes is noise.
      const signature = failed.map((r) => `${r.account}: ${r.error}`).join(' | ');
      if (signature && signature !== lastFailureSignature) {
        lastFailureSignature = signature;
        console.warn('[mailbox] sync errors:', signature);
      } else if (!signature) {
        lastFailureSignature = '';
      }
    } catch (error) {
      console.error('[mailbox] scheduler error:', error?.message || error);
    } finally {
      schedulerRunning = false;
    }
  };
  // First run shortly after boot so startup is not slowed down by IMAP.
  setTimeout(() => { tick().catch(() => {}); }, 20 * 1000);
  schedulerTimer = setInterval(() => { tick().catch(() => {}); }, intervalMs);
  schedulerTimer.unref?.();
}

export function stopMailboxScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = null;
}
