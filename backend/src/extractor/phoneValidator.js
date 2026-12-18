import db from '../config/db.js';
import { leadVisibilitySql } from '../utils/socialAccess.js';

/**
 * WhatsApp number validation for captured leads.
 *
 * Uses the connected OpenWA/Baileys gateway session (the same WhatsApp Web
 * engine the panel logs in with) to ask whether each number is registered on
 * WhatsApp. Checks run in the background after a capture, and only touch
 * numbers that have never been checked (`whatsapp_valid IS NULL`).
 */

const WORKSPACE = 'default';
const CHECK_CONCURRENCY = Math.min(6, Math.max(1, Number(process.env.EXTRACTOR_WA_CHECK_CONCURRENCY || 5)));

let running = false;
let lastRun = null;
let autoTimer = null;

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeNumber(value) {
  let d = digits(value);
  if (d.length === 10) d = `91${d}`;
  if (d.length === 11 && d.startsWith('0')) d = `91${d.slice(1)}`;
  return d;
}

function gatewayConfig() {
  return {
    baseUrl: String(process.env.OPENWA_GATEWAY_URL || process.env.OPENWA_URL || '').replace(/\/+$/, ''),
    apiKey: String(process.env.OPENWA_GATEWAY_API_KEY || process.env.OPENWA_API_KEY || ''),
  };
}

async function gatewayGet(path, timeoutMs = 30000) {
  const { baseUrl, apiKey } = gatewayConfig();
  if (!baseUrl) {
    throw Object.assign(new Error('WhatsApp gateway is not configured on the backend.'), { status: 503 });
  }
  const headers = { Accept: 'application/json' };
  if (apiKey) headers['X-API-Key'] = apiKey;
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = text; }
  }
  if (!response.ok) {
    const raw = payload && typeof payload === 'object' ? payload.message ?? payload.error : payload;
    const message = Array.isArray(raw) ? raw.join(', ') : raw || `WhatsApp gateway responded ${response.status}`;
    throw Object.assign(new Error(String(message)), { status: response.status || 502 });
  }
  return payload;
}

async function resolveReadySession(requestedId) {
  const payload = await gatewayGet('/sessions', 15000);
  const sessions = Array.isArray(payload) ? payload : payload?.data ?? [];
  if (requestedId) {
    const picked = sessions.find((s) => String(s.id) === String(requestedId));
    if (!picked) throw Object.assign(new Error('Selected WhatsApp session was not found.'), { status: 404 });
    if (picked.status !== 'ready') {
      throw Object.assign(new Error('Selected WhatsApp session is not connected. Scan its QR and try again.'), { status: 409 });
    }
    return picked;
  }
  const ready = sessions.filter((s) => s.status === 'ready');
  if (!ready.length) {
    throw Object.assign(
      new Error('No connected Baileys WhatsApp session is ready. Connect a session in the WhatsApp gateway.'),
      { status: 409 },
    );
  }
  return ready[0];
}

async function checkOneNumber(sessionId, number) {
  const path = `/sessions/${encodeURIComponent(sessionId)}/contacts/check/${encodeURIComponent(number)}`;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await gatewayGet(path, 30000);
      return Boolean(result?.exists);
    } catch (err) {
      lastError = err;
      if (err?.status === 400 || err?.status === 401 || err?.status === 403 || err?.status === 404) break;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw lastError || new Error(`WhatsApp check failed for ${number}`);
}

export async function readPhoneValidationStats(ownerScope = null) {
  const params = [WORKSPACE];
  let ownerClause = '';
  if (ownerScope) { params.push(ownerScope); ownerClause = ` AND ${leadVisibilitySql('', '$2')}`; }
  const { rows } = await db._pool.query(
    `SELECT
        COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '')::int AS total,
        COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS TRUE)::int AS valid,
        COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS FALSE)::int AS invalid,
        COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS NULL)::int AS unchecked,
        MAX(whatsapp_checked_at) AS last_checked_at
      FROM extractor_leads
      WHERE workspace_id = $1${ownerClause}`,
    params,
  );
  const r = rows[0] || {};
  return {
    total: r.total || 0,
    valid: r.valid || 0,
    invalid: r.invalid || 0,
    unchecked: r.unchecked || 0,
    lastCheckedAt: r.last_checked_at || null,
  };
}

export async function startPhoneValidation({ sessionId, limit = 5000 } = {}) {
  if (running) return { started: false, running: true, message: 'WhatsApp validation is already running.' };
  const session = await resolveReadySession(sessionId);

  const safeLimit = Math.min(20000, Math.max(1, Number(limit) || 5000));
  const { rows } = await db._pool.query(
    `SELECT id, phone_e164
       FROM extractor_leads
      WHERE workspace_id = $1
        AND phone_e164 IS NOT NULL AND phone_e164 <> ''
        AND whatsapp_valid IS NULL
      ORDER BY captured_at ASC NULLS LAST, id
      LIMIT $2`,
    [WORKSPACE, safeLimit],
  );
  if (!rows.length) {
    return { started: false, queued: 0, message: 'No unchecked WhatsApp numbers found.' };
  }

  // Group lead ids by normalised number so duplicate leads are checked once.
  const byNumber = new Map();
  for (const row of rows) {
    const key = normalizeNumber(row.phone_e164);
    if (!key) continue;
    if (!byNumber.has(key)) byNumber.set(key, []);
    byNumber.get(key).push(row.id);
  }
  const entries = [...byNumber.entries()];

  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  running = true;
  lastRun = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    queued: entries.length,
    processed: 0,
    valid: 0,
    invalid: 0,
    errors: 0,
    sessionId: session.id,
    sessionName: session.name || session.id,
  };

  void (async () => {
    try {
      let cursor = 0;
      let fatalError = null;
      const worker = async () => {
        while (cursor < entries.length && !fatalError) {
          const index = cursor;
          cursor += 1;
          const [key, ids] = entries[index];
          try {
            const exists = await checkOneNumber(session.id, key);
            await db._pool.query(
              `UPDATE extractor_leads
                  SET whatsapp_valid = $2, whatsapp_checked_at = NOW()
                WHERE workspace_id = $1 AND id = ANY($3::uuid[])`,
              [WORKSPACE, exists, ids],
            );
            lastRun.processed += 1;
            if (exists) lastRun.valid += 1;
            else lastRun.invalid += 1;
          } catch (err) {
            fatalError = err;
            lastRun.errors += 1;
            lastRun.message = err?.message || 'WhatsApp check failed.';
            return;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(CHECK_CONCURRENCY, entries.length) }, () => worker()),
      );
    } catch (err) {
      lastRun.message = err?.message || 'WhatsApp check failed.';
    } finally {
      lastRun.finishedAt = new Date().toISOString();
      running = false;
      resolveDone();
    }
  })();

  return { started: true, queued: entries.length, done, sessionName: session.name || session.id };
}

/**
 * Capture-time enrichment: soon after new leads arrive, validate their phone
 * numbers in the background. Debounced so multi-row/multi-page captures do not
 * start several workers at once.
 */
export function scheduleWhatsAppValidation({ delayMs = 9000, limit = 5000 } = {}) {
  if (String(process.env.EXTRACTOR_AUTO_WHATSAPP_VALIDATION || 'true').toLowerCase() === 'false') return;
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    autoTimer = null;
    void startPhoneValidation({ limit }).catch((error) => {
      // No connected session is not fatal for the capture; skip silently.
      if (error?.status !== 409) console.error('extractor auto WhatsApp validation:', error?.message || error);
    });
  }, Math.max(1000, delayMs));
  if (typeof autoTimer.unref === 'function') autoTimer.unref();
}

export async function phoneValidationStatus(ownerScope = null) {
  const stats = await readPhoneValidationStats(ownerScope);
  return { ...stats, running, lastRun };
}
