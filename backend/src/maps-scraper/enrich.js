/**
 * Website enrichment for Maps leads:
 *  - SSRF-safe HTTP fetch (public IPs only, redirects re-checked, size/time capped)
 *  - emails from homepage + contact/about pages (mailto, plain text, obfuscated, Cloudflare)
 *  - social profile links (Instagram, Facebook, LinkedIn, TikTok, YouTube, X)
 *  - ad pixels / CMS / mobile-friendly signals for the lead score
 *  - optional MX check over dns.google
 */
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import {
  MAX_EMAILS, SEARCH_UA, SITE_HARD_MS, SITE_MAX_BYTES, SITE_TIMEOUT_MS, SITE_WORKERS, SOCIAL_COLUMNS,
} from './constants.js';
import {
  contactLinks, extractEmails, extractPhones, findSocials, findTech, hostOf, intentScore, isRealEmail,
  isSocialUrl, mxHost, ownsSite, TECH_FIELDS,
} from './parse.js';
import { validateEmailList } from '../services/emailSmtpVerifier.js';

// ---------------------------------------------------------------------------
// Public-IP guard
// ---------------------------------------------------------------------------
function isPublicIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && parts[2] === 0) return false;
  if (a === 192 && b === 0 && parts[2] === 2) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && parts[2] === 100) return false;
  if (a === 203 && b === 0 && parts[2] === 113) return false;
  if (a >= 224) return false; // multicast + reserved
  return true;
}

function expandIPv6(ip) {
  const clean = ip.split('%')[0].toLowerCase();
  const [head, tail] = clean.includes('::') ? clean.split('::') : [clean, null];
  const headGroups = head ? head.split(':').filter(Boolean) : [];
  const tailGroups = tail !== null && tail !== '' ? tail.split(':').filter(Boolean) : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  if (missing < 0) return null;
  const groups = [
    ...headGroups,
    ...Array(tail !== null ? missing : 0).fill('0'),
    ...tailGroups,
  ].map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((n) => !Number.isFinite(n))) return null;
  return groups;
}

function isPublicIp(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '');
  if (!ip) return false;
  if (ip.includes(':')) {
    const g = expandIPv6(ip);
    if (!g) return false;
    const embedded = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
    const isMapped = g.slice(0, 5).every((n) => n === 0) && (g[5] === 0xffff || g[5] === 0);
    const isNat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0);
    if (isMapped || isNat64) return isPublicIPv4(embedded);
    if (g.every((n) => n === 0)) return false; // ::
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return false; // ::1
    if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
    if ((g[0] & 0xffc0) === 0xfe80) return false; // link local
    if ((g[0] & 0xff00) === 0xff00) return false; // multicast
    return true;
  }
  return isPublicIPv4(ip);
}

async function resolvePublicAll(hostname) {
  const addrs = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addrs.length) throw new Error('no address');
  if (addrs.some((a) => !isPublicIp(a.address))) throw new Error('refused a non-public address');
  return addrs;
}

async function resolvePublic(hostname) {
  const addrs = await resolvePublicAll(hostname);
  return addrs[0];
}

// Node calls the custom lookup with `options.all: true` (happy eyeballs) on modern versions,
// expecting the full array back; older callers expect (err, address, family).
function publicLookup(hostname, options, callback) {
  resolvePublicAll(hostname)
    .then((addrs) => {
      if (options && options.all) callback(null, addrs);
      else callback(null, addrs[0].address, addrs[0].family);
    })
    .catch((err) => callback(err));
}

function rawGet(urlObj, timeoutMs, maxBytes) {
  return new Promise((resolve) => {
    const mod = urlObj.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(value);
    };
    let req;
    const hardTimer = setTimeout(() => {
      try { req?.destroy(); } catch { /* ignore */ }
      finish({ status: 0, headers: {}, body: '' });
    }, SITE_HARD_MS);
    if (hardTimer.unref) hardTimer.unref();
    try {
      req = mod.request(urlObj, {
        method: 'GET',
        lookup: publicLookup,
        timeout: timeoutMs || SITE_TIMEOUT_MS,
        headers: {
          'User-Agent': SEARCH_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.7',
          'Accept-Encoding': 'identity',
          Connection: 'close',
        },
      }, (res) => {
        const status = res.statusCode || 0;
        const headers = res.headers || {};
        if (status >= 300 && status < 400 && headers.location) {
          res.resume();
          finish({ status, headers, body: '' });
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size <= maxBytes) chunks.push(chunk);
          else { try { res.destroy(); } catch { /* ignore */ } finish({ status, headers, body: Buffer.concat(chunks).toString('utf8') }); }
        });
        res.on('end', () => finish({ status, headers, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', () => finish({ status: 0, headers: {}, body: '' }));
      });
      req.on('timeout', () => { try { req.destroy(); } catch { /* ignore */ } finish({ status: 0, headers: {}, body: '' }); });
      req.on('error', () => finish({ status: 0, headers: {}, body: '' }));
      req.end();
    } catch {
      finish({ status: 0, headers: {}, body: '' });
    }
  });
}

/** Fetch a public web page as text; returns '' on any failure or non-public target. */
export async function fetchHtml(url, { timeoutMs = SITE_TIMEOUT_MS, maxBytes = SITE_MAX_BYTES } = {}) {
  let current;
  try {
    current = new URL(/^https?:\/\//i.test(url) ? url : `http://${url}`);
  } catch {
    return '';
  }
  for (let hop = 0; hop < 5; hop += 1) {
    if (!['http:', 'https:'].includes(current.protocol)) return '';
    const host = current.hostname;
    try {
      const addr = await resolvePublic(host);
      // Pin the validated address into the URL host lookup below (the lookup callback re-checks too).
      if (!isPublicIp(addr.address)) return '';
    } catch {
      return '';
    }
    const res = await rawGet(current, timeoutMs, maxBytes);
    if (!res.status) return '';
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      try { current = new URL(String(res.headers.location), current); } catch { return ''; }
      continue;
    }
    if (res.status < 200 || res.status >= 300) return '';
    return res.body || '';
  }
  return '';
}

// ---------------------------------------------------------------------------
// Enrichment pass
// ---------------------------------------------------------------------------
function ownEmail(emails, site) {
  const host = hostOf(site);
  return emails.length > 0 && Boolean(host) && (emails[0].endsWith(`@${host}`) || emails[0].endsWith(`.${host}`));
}

function addEmails(found, html, site) {
  const host = hostOf(site);
  const merged = [...new Set([...found, ...extractEmails(html, site)])];
  const onSite = (e) => Boolean(host) && (e.endsWith(`@${host}`) || e.endsWith(`.${host}`));
  return merged.sort((a, b) => Number(onSite(b)) - Number(onSite(a))).slice(0, MAX_EMAILS);
}

async function mapLimit(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const i = index;
      index += 1;
      try {
        await worker(items[i], i);
      } catch { /* one bad site never stops the pass */ }
    }
  });
  await Promise.all(runners);
}

/**
 * Enrich rows in place. Each row needs: website, phone, category, title (snake_case ok).
 * Options: { email, socials, tech, deepEmails, verifyEmails, stop, onProgress, log }.
 * Sets: emails, instagram..x, fb_pixel..mobile_friendly, intent_score, email_host.
 */
export async function enrichRows(rows, options = {}) {
  const {
    email = true, socials = true, tech = false, deepEmails = true, verifyEmails = false,
    crawlWebsite = true, stop = () => false, onProgress = null, log = () => {},
  } = options;

  const cache = new Map();
  const mxCache = new Map();
  const getCached = async (url) => {
    if (cache.has(url)) return cache.get(url);
    const html = await fetchHtml(url);
    if (html) {
      if (cache.size > 400) cache.clear();
      cache.set(url, html);
    }
    return html;
  };

  const todo = rows.filter((r) => r.website && !isSocialUrl(r.website));
  const socialSiteRows = rows.filter((r) => r.website && isSocialUrl(r.website));
  const total = todo.length;
  let done = 0;
  let skippedNotTheirs = 0;

  for (const r of rows) {
    for (const col of SOCIAL_COLUMNS) if (r[col] === undefined || r[col] === null) r[col] = '';
    if (r.emails === undefined || r.emails === null) r.emails = '';
  }

  // A Facebook / Instagram URL in the website slot IS the social profile.
  if (socials) {
    for (const r of socialSiteRows) {
      const found = findSocials(r.website);
      for (const [k, v] of Object.entries(found)) if (v) r[k] = v;
    }
  }

  await mapLimit(todo, SITE_WORKERS, async (r) => {
    if (stop()) return;
    try {
      const site = r.website;
      const home = await getCached(site);
      const theirs = ownsSite(home, r);
      const pagesHtml = [];
      let emails = [];
      if (r.emails === undefined || r.emails === null) r.emails = '';

      if (theirs && home && (email || crawlWebsite)) {
        // Contact/about/team pages are crawled for emails and phone numbers on
        // every website-crawl run; email-only runs use a shorter page list.
        const wantPages = crawlWebsite || (email && deepEmails);
        if (wantPages) {
          const links = contactLinks(home, site, crawlWebsite ? 6 : 3);
          const pages = await Promise.all(links.map((u) => getCached(u)));
          pagesHtml.push(...pages.filter(Boolean));
        }
        if (email) {
          emails = extractEmails(home, site);
          for (const html of pagesHtml) {
            if (emails.length >= MAX_EMAILS) break;
            emails = addEmails(emails, html, site);
          }
        }
        if (crawlWebsite && !r.phone) {
          for (const html of [home, ...pagesHtml]) {
            const phones = extractPhones(html);
            if (phones.length) {
              r.phone = phones[0];
              r.phone_source = 'website';
              break;
            }
          }
        }
      }
      if (!theirs) skippedNotTheirs += 1;

      if (email) {
        const checked = verifyEmails
          ? await validateEmailList(emails, { mxCache })
          : { emails: emails.join(', '), emailStatus: emails.length ? 'unverified' : 'no_email', emailValid: null, emailHost: '' };
        r.emails = checked.emails;
        r.email_status = checked.emailStatus;
        r.email_valid = checked.emailValid;
        r.email_host = checked.emailHost;
      } else if (r.email_valid === undefined) {
        r.email_valid = null;
        r.email_status = r.emails ? 'unverified' : 'disabled';
      }

      if (socials) {
        let found = findSocials(theirs ? home : '');
        if (theirs && !Object.values(found).some(Boolean)) {
          for (const html of pagesHtml) {
            const more = findSocials(html);
            if (Object.values(more).some(Boolean)) { found = more; break; }
          }
        }
        for (const [k, v] of Object.entries(found)) if (v) r[k] = v;
      }

      if (tech) Object.assign(r, findTech(theirs ? home : ''));
    } finally {
      done += 1;
      if (onProgress) onProgress(done, total);
      log(`websites ${done}/${total}`);
    }
  });

  // Rows without any website get blank tech columns (so "unknown" never reads as "no").
  if (tech) {
    for (const r of rows) {
      if (r.fb_pixel === undefined) {
        for (const k of TECH_FIELDS) r[k] = '';
        r.intent_score = intentScore(r);
      }
    }
  }
  if (tech) for (const r of rows) r.intent_score = intentScore(r);
  return { total, skippedNotTheirs };
}

export { isPublicIp, isRealEmail };
