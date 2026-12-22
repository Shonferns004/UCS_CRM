import db from '../config/db.js';
import { validateEmailValue } from './emailValidator.js';

/**
 * Website email finder for captured leads.
 *
 * Google Maps place pages usually expose a phone and a website, not an email.
 * This worker visits the lead's own website (homepage + contact/about pages)
 * and stores the first usable public business email it finds.
 *
 * It is deliberately conservative: only public pages, a small page budget,
 * short timeouts and an allowlist of real-looking addresses. It never invents
 * an email and never treats a platform address (linktr.ee, wixpress, sentry)
 * as the business contact.
 */

const WORKSPACE = 'default';
const MAX_PAGES = 4;
const FETCH_TIMEOUT_MS = 8000;
const MAX_HTML_BYTES = 1_500_000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 UCS-EmailFinder/1.0';

const EMAIL_RE = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;
const BLOCKED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'domain.com',
  'email.com',
  'yourdomain.com',
  'sentry.io',
  'wixpress.com',
  'linktr.ee',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'youtube.com',
  'google.com',
  'gstatic.com',
]);
const BLOCKED_LOCAL = /^(noreply|no-reply|donotreply|do-not-reply|postmaster|webmaster|abuse|privacy|legal|support|info@example)$/i;
const BLOCKED_TLDS = /\.(png|jpg|jpeg|gif|webp|svg|css|js|ico|woff2?|ttf|eot)$/i;

let running = false;
let lastRun = null;
let autoTimer = null;
let autoDraining = false;

function normalizeWebsite(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  }
  return false;
}

function cleanEmail(value) {
  return String(value || '')
    .replace(/^mailto:/i, '')
    .split('?')[0]
    .replace(/[),.;:'"<>]+$/g, '')
    .trim()
    .toLowerCase();
}

function isUsableEmail(email) {
  if (!email || email.length > 320) return false;
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return false;
  const [local, domain] = email.split('@');
  if (!local || !domain) return false;
  if (BLOCKED_LOCAL.test(local)) return false;
  if (BLOCKED_TLDS.test(email)) return false;
  const root = domain.replace(/^www\./, '');
  if (BLOCKED_DOMAINS.has(root)) return false;
  if (/(^|\.)wixpress\.com$|(^|\.)sentry\.io$|(^|\.)linktr\.ee$/.test(root)) return false;
  return true;
}

function extractEmails(html, pageUrl) {
  const found = new Map();
  const add = (value) => {
    const email = cleanEmail(value);
    if (!isUsableEmail(email)) return;
    if (!found.has(email)) found.set(email, pageUrl);
  };

  const mailtoRe = /href\s*=\s*["']mailto:([^"']+)["']/gi;
  let match;
  while ((match = mailtoRe.exec(html)) !== null) add(match[1]);

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const scanCandidate = (candidate) => {
    EMAIL_RE.lastIndex = 0;
    let m;
    while ((m = EMAIL_RE.exec(candidate)) !== null) {
      add(m[0]);
      if (EMAIL_RE.lastIndex === m.index) EMAIL_RE.lastIndex += 1;
    }
  };

  // Scan whitespace-delimited tokens instead of running the email regex over
  // the whole page text. A single huge token (base64 data URI, inline JSON,
  // minified script residue) made the unbounded quantifiers backtrack for
  // minutes and blocked Node's event loop -- freezing every API/login request.
  // Tokens containing '@' are bounded; long tokens are checked only in a small
  // window around each '@'.
  for (const token of text.split(/\s+/)) {
    if (!token.includes('@')) continue;
    if (token.length <= 512) {
      scanCandidate(token);
      continue;
    }
    let from = 0;
    let at;
    while ((at = token.indexOf('@', from)) !== -1) {
      const start = Math.max(0, at - 320);
      const end = Math.min(token.length, at + 321);
      scanCandidate(token.slice(start, end));
      from = at + 1;
    }
  }

  return [...found.entries()].map(([email, source]) => ({ email, source }));
}

function linkCandidates(html, baseUrl) {
  const urls = [];
  const seen = new Set();
  const add = (value) => {
    try {
      const url = new URL(value, baseUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      if (isPrivateHost(url.hostname)) return;
      url.hash = '';
      const key = url.toString();
      if (seen.has(key)) return;
      seen.add(key);
      urls.push(key);
    } catch {
      // ignore malformed links
    }
  };

  const anchorRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(html)) !== null) {
    const href = match[1];
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (/(contact|about|reach|support|enquir|inquir|connect)/i.test(`${href} ${label}`)) {
      add(href);
    }
  }

  for (const path of ['/contact', '/contact-us', '/about', '/about-us']) add(path);
  return urls.slice(0, MAX_PAGES - 1);
}

async function fetchPage(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-IN,en;q=0.9',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Website returned ${response.status}`);
  const type = String(response.headers.get('content-type') || '').toLowerCase();
  if (type && !type.includes('text/html') && !type.includes('application/xhtml')) {
    throw new Error(`Not an HTML page (${type.split(';')[0]})`);
  }
  const buffer = await response.arrayBuffer();
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer.slice(0, MAX_HTML_BYTES));
}

function chooseBest(candidates, hostname) {
  if (!candidates.length) return null;
  const host = hostname.replace(/^www\./, '').toLowerCase();
  const sameDomain = candidates.find((row) => row.email.endsWith(`@${host}`));
  return sameDomain || candidates[0];
}

async function findEmailForLead(lead) {
  const website = normalizeWebsite(lead.website);
  if (!website) {
    return { status: 'not_found', reason: 'No usable website URL.' };
  }
  if (isPrivateHost(website.hostname)) {
    return { status: 'not_found', reason: 'Website is a local or private address.' };
  }

  const pages = [website.toString()];
  let homeHtml = '';
  try {
    homeHtml = await fetchPage(website.toString());
  } catch (error) {
    return { status: 'error', reason: error instanceof Error ? error.message : 'Homepage could not be fetched.' };
  }

  for (const url of linkCandidates(homeHtml, website.toString())) {
    if (!pages.includes(url)) pages.push(url);
  }

  const candidates = [];
  const errors = [];
  for (const page of pages) {
    try {
      const html = page === website.toString() ? homeHtml : await fetchPage(page);
      candidates.push(...extractEmails(html, page));
      if (candidates.length > 0) break;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Page failed.');
    }
  }

  const best = chooseBest(candidates, website.hostname);
  if (best) {
    const check = await validateEmailValue(best.email);
    if (check.valid) return { status: 'found', email: best.email, reason: `Found on ${best.source}` };
    return { status: 'not_found', reason: `Candidate email was invalid (${check.reason}).` };
  }
  return {
    status: 'not_found',
    reason: errors.length ? `No email found. ${errors[0]}` : 'No public email on the website pages checked.',
  };
}

async function markLead(leadId, result) {
  const now = new Date().toISOString();
  if (result.status === 'found') {
    // One email belongs to one lead: shared business/website emails must not
    // be copied onto multiple branch leads, otherwise bulk email shows
    // duplicates (e.g. 201 valid rows vs 194 unique recipients).
    const duplicate = await db._pool.query(
      `SELECT id FROM extractor_leads
        WHERE workspace_id = $1 AND id <> $2 AND lower(email) = lower($3)
        LIMIT 1`,
      [WORKSPACE, leadId, result.email],
    );
    if (duplicate.rows[0]) {
      await db._pool.query(
        `UPDATE extractor_leads
            SET email_status = 'duplicate',
                email_checked_at = $2,
                email_attempts = COALESCE(email_attempts, 0) + 1,
                email_reason = $3,
                updated_at = NOW()
          WHERE id = $1 AND workspace_id = $4`,
        [leadId, now, 'Duplicate email already assigned to another lead.', WORKSPACE],
      );
      return;
    }
    await db._pool.query(
      `UPDATE extractor_leads
          SET email = $2,
              email_status = 'found',
              email_checked_at = $3,
              email_attempts = COALESCE(email_attempts, 0) + 1,
              email_reason = $4,
              email_valid = TRUE,
              email_validated_at = NOW(),
              email_validation_reason = 'smtp_ok',
              updated_at = NOW()
        WHERE id = $1 AND workspace_id = $5`,
      [leadId, result.email, now, result.reason, WORKSPACE],
    );
    return;
  }
  await db._pool.query(
    `UPDATE extractor_leads
        SET email_status = $2,
            email_checked_at = $3,
            email_attempts = COALESCE(email_attempts, 0) + 1,
            email_reason = $4,
            updated_at = NOW()
      WHERE id = $1 AND workspace_id = $5`,
    [leadId, result.status, now, result.reason, WORKSPACE],
  );
}

async function selectLeads({ limit, scope }) {
  const scopes = {
    pending: `COALESCE(email_status, 'pending') IN ('pending', 'not_found')`,
    failed: `COALESCE(email_status, 'pending') = 'error'`,
    all: `TRUE`,
  };
  const scopeSql = scopes[scope] || scopes.pending;
  const { rows } = await db._pool.query(
    `SELECT id, display_name, website
       FROM extractor_leads
      WHERE workspace_id = $1
        AND (email IS NULL OR email = '')
        AND website IS NOT NULL AND website <> ''
        AND COALESCE(email_attempts, 0) < 3
        AND ${scopeSql}
      ORDER BY captured_at ASC NULLS LAST, id
      LIMIT $2`,
    [WORKSPACE, limit],
  );
  return rows;
}

export async function startEmailFinder({ limit = 25, scope = 'pending' } = {}) {
  if (running) return { started: false, running: true, message: 'Email finder is already running.' };

  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const safeScope = ['pending', 'failed', 'all'].includes(scope) ? scope : 'pending';
  const leads = await selectLeads({ limit: safeLimit, scope: safeScope });
  if (leads.length === 0) {
    lastRun = {
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      queued: 0,
      processed: 0,
      found: 0,
      notFound: 0,
      errors: 0,
    };
    return { started: false, queued: 0, message: 'No leads with a website are waiting for an email.' };
  }

  running = true;
  lastRun = {
    startedAt: new Date().toISOString(),
    finishedAt: null,
    queued: leads.length,
    processed: 0,
    found: 0,
    notFound: 0,
    errors: 0,
  };

  void (async () => {
    try {
      for (const lead of leads) {
        let result;
        try {
          result = await findEmailForLead(lead);
          await markLead(lead.id, result);
        } catch (error) {
          result = { status: 'error', reason: error instanceof Error ? error.message : 'Email finder failed.' };
          try {
            await markLead(lead.id, result);
          } catch {
            // DB failure is reported in lastRun only; the loop continues.
          }
        }
        lastRun.processed += 1;
        if (result.status === 'found') lastRun.found += 1;
        else if (result.status === 'error') lastRun.errors += 1;
        else lastRun.notFound += 1;
      }
    } finally {
      lastRun.finishedAt = new Date().toISOString();
      running = false;
    }
  })();

  return { started: true, queued: leads.length };
}

/**
 * Capture-time enrichment: after the last batch of a capture settles, look
 * for emails on the newly captured websites. Debounced so a 50-row batch or a
 * multi-page run does not launch several finders at once.
 */
export function scheduleEmailFinder({ delayMs = 6000 } = {}) {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (autoDraining) return;
    autoDraining = true;
    void (async () => {
      try {
        // Keep draining in small batches until every pending website lead has
        // been attempted, so no manual "Find emails" button is needed.
        while (true) {
          const res = await startEmailFinder({ limit: 25, scope: 'pending' });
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
        console.error('extractor auto email finder:', error?.message || error);
      } finally {
        autoDraining = false;
      }
    })();
  }, Math.max(1000, delayMs));
  if (typeof autoTimer.unref === 'function') autoTimer.unref();
}

import { leadVisibilitySql } from '../utils/socialAccess.js';

export async function emailFinderStatus(ownerScope = null) {
  const params = [WORKSPACE];
  let ownerClause = '';
  if (ownerScope) { params.push(ownerScope); ownerClause = ` AND ${leadVisibilitySql('', '$2')}`; }
  const { rows } = await db._pool.query(
    `SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS with_email,
        COUNT(*) FILTER (WHERE (email IS NULL OR email = '') AND website IS NOT NULL AND website <> '')::int AS waiting,
        COUNT(*) FILTER (WHERE email_status = 'found')::int AS found,
        COUNT(*) FILTER (WHERE email_status = 'not_found')::int AS not_found,
        COUNT(*) FILTER (WHERE email_status = 'error')::int AS errors
      FROM extractor_leads
      WHERE workspace_id = $1${ownerClause}`,
    params,
  );
  return {
    running,
    lastRun,
    counts: rows[0] || {
      total: 0,
      with_email: 0,
      waiting: 0,
      found: 0,
      not_found: 0,
      errors: 0,
    },
  };
}
