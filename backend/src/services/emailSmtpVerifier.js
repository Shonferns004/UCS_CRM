/**
 * Built-in SMTP email verification (no external service / Docker required).
 *
 * Same technique as reacherhq/check-if-email-exists:
 *   1. syntax + disposable-domain check
 *   2. resolve MX records for the domain
 *   3. connect to the mail server on SMTP port 25, EHLO, MAIL FROM:<>, RCPT TO:<email>
 *   4. 250/251/252 = mailbox accepted (valid)
 *      550/551/552/553/554 = mailbox rejected (invalid)
 *      4xx = temporary / unknown
 *   5. if the mailbox is accepted, probe a random address at the same domain to
 *      detect catch-all servers (accepted-everything = risky, not certain valid)
 *
 * If outbound port 25 is blocked/unreachable, callers fall back to MX validation.
 */
import net from 'node:net';
import dns from 'node:dns/promises';
import { mxHost } from '../maps-scraper/parse.js';

const SMTP_PORT = Math.max(1, Number(process.env.EMAIL_VERIFY_SMTP_PORT) || 25);
const TIMEOUT_MS = Math.max(3000, Number(process.env.EMAIL_VERIFY_TIMEOUT_MS) || 8000);
const HELO_NAME = String(process.env.EMAIL_VERIFY_HELO || 'ucs-crm.local').slice(0, 80);
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map();

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.info', 'guerrillamail.biz', 'guerrillamail.org',
  'sharklasers.com', 'grr.la', '10minutemail.com', '10minutemail.net', 'tempmail.com', 'temp-mail.org',
  'temp-mail.io', 'throwawaymail.com', 'trashmail.com', 'yopmail.com', 'getnada.com', 'dispostable.com',
  'maildrop.cc', 'fakeinbox.com', 'mailnesia.com', 'spam4.me', 'mintemail.com', 'mohmal.com',
  'emailondeck.com', 'mailsac.com', 'burnermail.io', 'getairmail.com', 'moakt.com',
]);

let failureStreak = 0;
let smtpCooldownUntil = 0;
let lastError = '';

const norm = (value) => String(value || '').trim().toLowerCase();
const isDisposable = (domain) => DISPOSABLE_DOMAINS.has(domain) || [...DISPOSABLE_DOMAINS].some((d) => domain.endsWith(`.${d}`));

function providerOf(mxHost) {
  const h = String(mxHost || '').toLowerCase();
  if (h.includes('google') || h.includes('gmail')) return 'google_workspace';
  if (h.includes('outlook') || h.includes('microsoft')) return 'microsoft_365';
  if (h.includes('yahoo')) return 'yahoo';
  if (h.includes('zoho')) return 'zoho';
  return h || 'other';
}

function memory(key, value) {
  if (cache.size > 8000) cache.clear();
  cache.set(key, { value, at: Date.now() });
  return value;
}

/** Minimal buffered SMTP line reader. */
function createSmtpReader(socket) {
  let buffer = '';
  let waiter = null;

  const tryResolve = () => {
    if (!waiter) return;
    // Wait for at least one complete line.
    if (!buffer.includes('\n')) return;
    const parts = buffer.split(/\r?\n/);
    // Last element is the incomplete remainder after the final newline.
    let finalIndex = -1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (/^\d{3} /.test(parts[i])) { finalIndex = i; break; }
    }
    if (finalIndex < 0) return;
    const lines = parts.slice(0, finalIndex + 1);
    const code = Number(lines[finalIndex].slice(0, 3));
    buffer = parts.slice(finalIndex + 1).join('\r\n');
    const pending = waiter;
    waiter = null;
    pending.resolve({ code, lines, text: lines.join('\n') });
    // If another full reply was buffered, leave it for the next read.
  };

  const onData = (chunk) => { buffer += chunk.toString('utf8'); tryResolve(); };
  const onError = (err) => {
    if (waiter) { const p = waiter; waiter = null; p.reject(err); }
  };
  const onClose = () => {
    if (waiter) { const p = waiter; waiter = null; p.reject(new Error('SMTP connection closed')); }
  };
  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);

  return {
    read() {
      return new Promise((resolve, reject) => {
        waiter = { resolve, reject };
        tryResolve();
      });
    },
    detach() {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    },
  };
}

function writeCommand(socket, command) {
  return new Promise((resolve, reject) => {
    try {
      socket.write(`${command}\r\n`, (err) => (err ? reject(err) : resolve()));
    } catch (err) { reject(err); }
  });
}

async function connectSocket(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      reject(new Error('SMTP connect timeout'));
    }, timeoutMs);
    if (timer.unref) timer.unref();
    socket.once('connect', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.setTimeout(timeoutMs);
      resolve(socket);
    });
    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * SMTP RCPT probe against one MX host.
 * Returns { result: 'valid'|'risky'|'invalid'|'unknown'|'error', detail, mx }.
 */
async function smtpProbe(email, mxHosts) {
  let lastTransportError = null;
  for (const mx of mxHosts.slice(0, 2)) {
    let socket = null;
    let reader = null;
    try {
      socket = await connectSocket(mx, SMTP_PORT, TIMEOUT_MS);
      socket.on('timeout', () => { try { socket.destroy(new Error('SMTP timeout')); } catch { /* ignore */ } });
      reader = createSmtpReader(socket);

      const greeting = await reader.read();
      if (greeting.code !== 220) throw new Error(`SMTP greeting ${greeting.code}`);

      await writeCommand(socket, `EHLO ${HELO_NAME}`);
      let ehlo = await reader.read();
      if (ehlo.code < 200 || ehlo.code >= 300) {
        await writeCommand(socket, `HELO ${HELO_NAME}`);
        ehlo = await reader.read();
        if (ehlo.code < 200 || ehlo.code >= 300) throw new Error(`SMTP HELO ${ehlo.code}`);
      }

      await writeCommand(socket, 'MAIL FROM:<>');
      let mailFrom = await reader.read();
      if (mailFrom.code < 200 || mailFrom.code >= 300) {
        const domain = email.slice(email.lastIndexOf('@') + 1);
        await writeCommand(socket, `MAIL FROM:<verify@${domain}>`);
        mailFrom = await reader.read();
        if (mailFrom.code < 200 || mailFrom.code >= 300) {
          throw new Error(`SMTP MAIL FROM ${mailFrom.code}`);
        }
      }

      await writeCommand(socket, `RCPT TO:<${email}>`);
      const rcpt = await reader.read();
      let outcome;
      if (rcpt.code === 250 || rcpt.code === 251 || rcpt.code === 252) {
        // Accepted — check whether the server accepts literally every address.
        const domain = email.slice(email.lastIndexOf('@') + 1);
        const randomLocal = `zz-nonexistent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        await writeCommand(socket, `RCPT TO:<${randomLocal}@${domain}>`);
        const randomRcpt = await reader.read();
        const catchAll = randomRcpt.code === 250 || randomRcpt.code === 251 || randomRcpt.code === 252;
        outcome = catchAll
          ? { result: 'risky', detail: 'catch-all domain accepts unknown mailboxes', mx }
          : { result: 'valid', detail: 'mailbox accepted by mail server', mx };
      } else if ([550, 551, 552, 553, 554, 501, 503].includes(rcpt.code)) {
        outcome = { result: 'invalid', detail: `mailbox rejected (${rcpt.code})`, mx };
      } else if (rcpt.code >= 400 && rcpt.code < 500) {
        outcome = { result: 'unknown', detail: `mail server temporary reply (${rcpt.code})`, mx };
      } else {
        outcome = { result: 'unknown', detail: `unexpected RCPT reply (${rcpt.code})`, mx };
      }

      try { await writeCommand(socket, 'QUIT'); } catch { /* ignore */ }
      try { socket.end(); } catch { /* ignore */ }
      failureStreak = 0;
      return outcome;
    } catch (err) {
      lastTransportError = err;
      try { socket?.destroy(); } catch { /* ignore */ }
    } finally {
      try { reader?.detach(); } catch { /* ignore */ }
      try { socket?.destroy(); } catch { /* ignore */ }
    }
  }
  failureStreak += 1;
  if (failureStreak >= 6) {
    smtpCooldownUntil = Date.now() + 10 * 60 * 1000;
    failureStreak = 0;
  }
  lastError = lastTransportError?.message || 'SMTP unreachable';
  return { result: 'error', detail: lastError };
}

export async function verifyEmailMailbox(email, { skipCache = false } = {}) {
  const key = norm(email);
  if (!key) return { status: 'invalid', reason: 'empty' };
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}$/i.test(key)) {
    return { status: 'invalid', reason: 'invalid syntax' };
  }

  if (!skipCache) {
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  }

  const domain = key.slice(key.lastIndexOf('@') + 1);
  if (isDisposable(domain)) {
    return memory(key, { status: 'invalid', reason: 'disposable domain', mx: '' });
  }

  let mxRecords;
  try {
    mxRecords = await dns.resolveMx(domain);
  } catch (error) {
    const code = String(error?.code || '');
    if (code === 'ENODATA' || code === 'ENOTFOUND' || code === 'ENODOMAIN') {
      return memory(key, { status: 'invalid', reason: 'domain has no MX mail server', mx: '' });
    }
    return { status: 'error', error: error?.message || 'MX lookup failed' };
  }
  const mxList = (mxRecords || [])
    .filter((record) => record && record.exchange)
    .sort((a, b) => Number(a.priority) - Number(b.priority))
    .map((record) => String(record.exchange).replace(/\.$/, '').toLowerCase());
  if (!mxList.length) {
    return memory(key, { status: 'invalid', reason: 'domain has no MX mail server', mx: '' });
  }

  if (Date.now() < smtpCooldownUntil) {
    return { status: 'error', error: lastError || 'SMTP port unavailable (cooling down)' };
  }

  const probe = await smtpProbe(key, mxList);
  const mx = providerOf(probe.mx || mxList[0]);
  if (probe.result === 'error') {
    // Do not cache errors long: caller falls back to MX validation.
    return { status: 'error', error: probe.detail, mx };
  }
  if (probe.result === 'valid') {
    return memory(key, { status: 'valid', deliverable: true, catch_all: false, mx, detail: probe.detail });
  }
  if (probe.result === 'risky') {
    return memory(key, { status: 'risky', deliverable: true, catch_all: true, mx, detail: probe.detail });
  }
  if (probe.result === 'invalid') {
    return memory(key, { status: 'invalid', deliverable: false, catch_all: false, mx, detail: probe.detail });
  }
  return memory(key, { status: 'unknown', deliverable: null, catch_all: null, mx, detail: probe.detail });
}

/**
 * Validate and bucket a row's extracted emails (shared by the scraper and the
 * background re-validation sweeper).
 * Returns { emails, emailStatus, emailValid, emailHost } for the emails column.
 */
export async function validateEmailList(rawEmails, { mxCache = new Map() } = {}) {
  const emails = (Array.isArray(rawEmails) ? rawEmails : String(rawEmails || '').split(','))
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean);
  const buckets = { valid: [], risky: [], mx: [], unverified: [] };
  const hosts = new Map();
  const mxLookup = async (domain) => {
    const h = await mxHost(domain, mxCache);
    return h && h !== 'nxdomain' && h !== 'none' ? h : '';
  };

  for (const e of emails) {
    const domain = e.slice(e.lastIndexOf('@') + 1);
    const rc = await verifyEmailMailbox(e);
    if (rc && rc.status && rc.status !== 'error') {
      if (rc.status === 'valid') {
        buckets.valid.push(e);
        hosts.set(e, rc.mx || 'other');
      } else if (rc.status === 'risky') {
        buckets.risky.push(e);
        hosts.set(e, rc.mx || '');
      } else if (rc.status === 'unknown') {
        const h = await mxLookup(domain);
        if (h) { buckets.unverified.push(e); hosts.set(e, h); }
      }
      // invalid / disabled / disposable are dropped
    } else {
      // SMTP blocked/unreachable: keep valid-MX domain addresses.
      const h = await mxLookup(domain);
      if (h) { buckets.mx.push(e); hosts.set(e, h); }
    }
  }

  const chosen = ['valid', 'mx', 'risky', 'unverified'].find((b) => buckets[b].length);
  const kept = chosen ? buckets[chosen] : [];
  const emailStatus = chosen || (emails.length ? 'invalid' : 'no_email');
  const emailValid = emailStatus === 'valid' || emailStatus === 'mx'
    ? true
    : emailStatus === 'unverified' ? null : false;
  return {
    emails: kept.join(', '),
    emailStatus,
    emailValid,
    emailHost: kept.length ? (hosts.get(kept[0]) || '') : '',
  };
}

export default verifyEmailMailbox;
