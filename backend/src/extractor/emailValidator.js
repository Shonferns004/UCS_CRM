import dns from 'node:dns/promises';
import net from 'node:net';
import db from '../config/db.js';
import { leadVisibilitySql } from '../utils/socialAccess.js';

const WORKSPACE = 'default';
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const DISPOSABLE = new Set([
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'guerrillamail.com', '10minutemail.com',
  'yopmail.com', 'throwawaymail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com',
  'trashmail.com', 'maildrop.cc', 'fakeinbox.com', 'mintemail.com', 'mytemp.email',
  'spamgourmet.com', 'mailnesia.com', 'tempr.email', 'moakt.com', 'emailondeck.com',
  'mail.tm', 'cock.li', 'riseup.net',
]);

const DNS_TIMEOUT_MS = Number(process.env.EXTRACTOR_DNS_TIMEOUT_MS || 5000);
const SMTP_TIMEOUT_MS = Number(process.env.EXTRACTOR_SMTP_TIMEOUT_MS || 6000);
const SMTP_FROM = process.env.EXTRACTOR_SMTP_FROM || 'verify@ucscrm.local';
const SMTP_HELO = process.env.EXTRACTOR_SMTP_HELO || 'ucs-crm.local';
const SMTP_MAX_HOSTS = 2;
const VALIDATION_CONCURRENCY = Math.min(8, Math.max(1, Number(process.env.EXTRACTOR_VALIDATE_CONCURRENCY || 4)));

const mxCache = new Map();
const mxCacheAt = new Map();
const MX_TTL_MS = 10 * 60 * 1000;
let running = false;
let lastRun = null;
let autoTimer = null;
let autoDraining = false;

function withTimeout(promise, ms = DNS_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('DNS timeout')), ms)),
  ]);
}

/**
 * MX hosts for a domain, sorted by priority. Returns [] when the domain has
 * no MX record: an A-only domain is rejected because many such domains do not
 * accept mail and sending to them produces bounces.
 */
async function resolveMailHosts(domain) {
  const key = domain.toLowerCase();
  const cachedAt = mxCacheAt.get(key) || 0;
  if (mxCache.has(key) && Date.now() - cachedAt < MX_TTL_MS) return mxCache.get(key);
  let hosts = [];
  try {
    const records = await withTimeout(dns.resolveMx(key));
    hosts = (Array.isArray(records) ? records : [])
      .filter((record) => record && record.exchange)
      .sort((a, b) => Number(a.priority) - Number(b.priority))
      .map((record) => record.exchange.replace(/\.$/, ''))
      .slice(0, SMTP_MAX_HOSTS);
  } catch {
    hosts = [];
  }
  mxCache.set(key, hosts);
  mxCacheAt.set(key, Date.now());
  return hosts;
}

/**
 * Talk SMTP to one MX host and check whether it accepts RCPT TO for this
 * mailbox. A server that rejects the recipient or does not answer at all is
 * treated as unusable, which is exactly what caused the delivery failures.
 */
function smtpCheckMailbox(host, email, timeoutMs = SMTP_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let done = false;
    let buffer = '';
    let pendingLines = [];
    const queuedReplies = [];
    let replyResolvers = [];

    const socket = net.createConnection({ host, port: 25 });
    const totalTimer = setTimeout(() => finish({ outcome: 'timeout' }), Math.max(8000, timeoutMs * 4));

    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(totalTimer);
      for (const resolver of replyResolvers.splice(0)) resolver(null);
      try {
        socket.destroy();
      } catch {
        // Socket already closed.
      }
      resolve(result);
    }

    function dispatchReply(reply) {
      const resolver = replyResolvers.shift();
      if (resolver) resolver(reply);
      else queuedReplies.push(reply);
    }

    function waitReply() {
      if (queuedReplies.length) return Promise.resolve(queuedReplies.shift());
      if (done) return Promise.resolve(null);
      return new Promise((resolveReply) => {
        let active = true;
        const localTimer = setTimeout(() => {
          if (!active) return;
          active = false;
          const index = replyResolvers.indexOf(handler);
          if (index >= 0) replyResolvers.splice(index, 1);
          resolveReply(null);
        }, timeoutMs);
        const handler = (reply) => {
          if (!active) return;
          active = false;
          clearTimeout(localTimer);
          resolveReply(reply);
        };
        replyResolvers.push(handler);
      });
    }

    async function sendCommand(command) {
      if (done) return null;
      try {
        socket.write(`${command}\r\n`);
      } catch {
        return null;
      }
      return waitReply();
    }

    socket.setEncoding('utf8');
    socket.setTimeout(timeoutMs, () => finish({ outcome: 'timeout' }));
    socket.on('data', (chunk) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        pendingLines.push(line);
        if (/^\d{3} /.test(line)) {
          const reply = pendingLines.join('\n');
          pendingLines = [];
          dispatchReply(reply);
        }
        newline = buffer.indexOf('\n');
      }
    });
    socket.on('error', (error) => finish({ outcome: 'connect_error', code: error?.code || 'error' }));
    socket.on('close', () => {
      if (!done) finish({ outcome: 'closed' });
    });

    socket.on('connect', async () => {
      const greeting = await waitReply();
      if (done) return;
      if (!greeting) return finish({ outcome: 'timeout' });
      const greetCode = Number(greeting.slice(0, 3));
      if (greetCode >= 400) return finish({ outcome: 'server_error', code: greetCode });

      const ehlo = await sendCommand(`EHLO ${SMTP_HELO}`);
      if (done) return;
      const ehloCode = Number(ehlo?.slice(0, 3) || 0);
      if (ehloCode >= 400 || !ehlo) {
        const helo = await sendCommand(`HELO ${SMTP_HELO}`);
        if (done) return;
        const heloCode = Number(helo?.slice(0, 3) || 0);
        if (!helo || heloCode >= 400) {
          return finish({ outcome: 'server_error', code: heloCode || ehloCode || 0 });
        }
      }

      const mailFrom = await sendCommand(`MAIL FROM:<${SMTP_FROM}>`);
      if (done) return;
      if (!mailFrom) return finish({ outcome: 'timeout' });
      const fromCode = Number(mailFrom.slice(0, 3));
      if (fromCode >= 400) return finish({ outcome: 'server_error', code: fromCode });

      const rcpt = await sendCommand(`RCPT TO:<${email}>`);
      if (done) return;
      if (!rcpt) return finish({ outcome: 'timeout' });
      const rcptCode = Number(rcpt.slice(0, 3));
      if (rcptCode === 250 || rcptCode === 251 || rcptCode === 252) {
        return finish({ outcome: 'accepted', code: rcptCode });
      }
      if (rcptCode >= 500) return finish({ outcome: 'rejected', code: rcptCode });
      if (rcptCode >= 400) return finish({ outcome: 'temporary', code: rcptCode });
      return finish({ outcome: 'unexpected', code: rcptCode });
    });
  });
}

// Syntax, disposable-domain and domain-shape checks shared by the extractor
// probe (validateEmailValue) and the pre-send check (validateEmailForDelivery).
function checkEmailShape(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || email.length > 320) {
    return { valid: false, reason: 'invalid_syntax' };
  }
  const [local, domain] = email.split('@');
  if (!local || !domain || local.length > 64) return { valid: false, reason: 'invalid_syntax' };
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) {
    return { valid: false, reason: 'invalid_syntax' };
  }
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) {
    return { valid: false, reason: 'invalid_syntax' };
  }
  const root = domain.replace(/^www\./, '');
  if (DISPOSABLE.has(root)) return { valid: false, reason: 'disposable_domain' };
  return { valid: true, email, root };
}

/**
 * Pre-send check for bulk campaigns and mailbox compose/reply: syntax,
 * disposable domain, and a real MX record. It deliberately skips the port-25
 * SMTP RCPT probe: corporate gateways (Microsoft 365, Proofpoint, Trend Micro,
 * bank mail servers) reject probes from an unknown host even when the mailbox
 * is real, and cloud hosts often cannot reach port 25 at all. Treating those
 * responses as "mailbox does not exist" blocked valid HDFC/ICICI/Kotak
 * addresses before they were ever sent. The authenticated sender's SMTP
 * response is the authoritative final check instead.
 */
export async function validateEmailForDelivery(value, { resolveHosts = resolveMailHosts } = {}) {
  const shape = checkEmailShape(value);
  if (!shape.valid) return { valid: false, reason: shape.reason };
  const hosts = await resolveHosts(shape.root);
  if (hosts.length === 0) return { valid: false, reason: 'no_mail_server' };
  return { valid: true, reason: 'mx_ok' };
}

export async function validateEmailValue(value) {
  const shape = checkEmailShape(value);
  if (!shape.valid) return { valid: false, reason: shape.reason };
  const { email, root } = shape;

  const hosts = await resolveMailHosts(root);
  if (hosts.length === 0) return { valid: false, reason: 'no_mail_server' };

  let sawTemporary = false;
  let sawRejected = false;
  for (const host of hosts) {
    const result = await smtpCheckMailbox(host, email);
    if (result.outcome === 'accepted') return { valid: true, reason: 'smtp_ok' };
    if (result.outcome === 'rejected') sawRejected = true;
    if (result.outcome === 'temporary') sawTemporary = true;
  }
  if (sawRejected) return { valid: false, reason: 'mailbox_rejected' };
  if (sawTemporary) return { valid: false, reason: 'mailbox_temp_rejected' };
  return { valid: false, reason: 'mail_server_unreachable' };
}

async function markValidation(leadId, result) {
  await db._pool.query(
    `UPDATE extractor_leads
        SET email_valid = $2,
            email_validated_at = NOW(),
            email_validation_reason = $3,
            updated_at = NOW()
      WHERE id = $1 AND workspace_id = $4`,
    [leadId, result.valid, result.reason, WORKSPACE],
  );
}

async function selectPending(limit) {
  const { rows } = await db._pool.query(
    `SELECT id, email
       FROM extractor_leads
      WHERE workspace_id = $1
        AND email IS NOT NULL AND email <> ''
        AND email_valid IS NULL
      ORDER BY captured_at ASC NULLS LAST, id
      LIMIT $2`,
    [WORKSPACE, limit],
  );
  return rows;
}

export async function startEmailValidation({ limit = 50 } = {}) {
  if (running) return { started: false, running: true, message: 'Email validation is already running.' };
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 50));
  const leads = await selectPending(safeLimit);
  if (leads.length === 0) {
    return { started: false, queued: 0, message: 'No unchecked email addresses found.' };
  }
  running = true;
  lastRun = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    queued: leads.length,
    processed: 0,
    valid: 0,
    invalid: 0,
  };
  void (async () => {
    try {
      let nextIndex = 0;
      const worker = async () => {
        while (nextIndex < leads.length) {
          const lead = leads[nextIndex];
          nextIndex += 1;
          try {
            const result = await validateEmailValue(lead.email);
            await markValidation(lead.id, result);
            lastRun.processed += 1;
            if (result.valid) lastRun.valid += 1;
            else lastRun.invalid += 1;
          } catch {
            await markValidation(lead.id, { valid: false, reason: 'validation_error' }).catch(() => {});
            lastRun.processed += 1;
            lastRun.invalid += 1;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(VALIDATION_CONCURRENCY, leads.length) }, () => worker()),
      );
    } finally {
      lastRun.finishedAt = new Date().toISOString();
      running = false;
    }
  })();
  return { started: true, queued: leads.length };
}

export function scheduleEmailValidation({ delayMs = 6000 } = {}) {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (autoDraining) return;
    autoDraining = true;
    void (async () => {
      try {
        // Drain every unchecked email so validation is fully automatic.
        while (true) {
          const res = await startEmailValidation({ limit: 100 });
          if (!res.started) {
            if (res.running) {
              await new Promise((resolve) => setTimeout(resolve, 3000));
              continue;
            }
            break;
          }
          while (running) await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      } catch (error) {
        console.error('extractor auto email validation:', error?.message || error);
      } finally {
        autoDraining = false;
      }
    })();
  }, Math.max(1000, delayMs));
  if (typeof autoTimer.unref === 'function') autoTimer.unref();
}

export async function emailValidationStatus(ownerScope = null) {
  const params = [WORKSPACE];
  let ownerClause = '';
  if (ownerScope) { params.push(ownerScope); ownerClause = ` AND ${leadVisibilitySql('', '$2')}`; }
  const { rows } = await db._pool.query(
    `SELECT
        COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS with_email,
        COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS TRUE)::int AS valid,
        COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS FALSE)::int AS invalid,
        COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS NULL)::int AS pending
       FROM extractor_leads
      WHERE workspace_id = $1${ownerClause}`,
    params,
  );
  return {
    running,
    lastRun,
    counts: rows[0] || { with_email: 0, valid: 0, invalid: 0, pending: 0 },
  };
}
