/**
 * Google Maps search in a headless Chrome tab: open the Maps search URL, pass the consent
 * wall, scroll the result feed and collect places from the result batches the page itself
 * downloads (`/search?tbm=map`). Mirrors the behaviour of the standalone scraper kit.
 */
import {
  BATCH_URL_RE, CONSENT_COOKIES, JS_CONSENT, JS_END, JS_FEED, JS_LINKS, JS_SCROLL,
  PLACE_URL_RE, SETTLE_SECONDS, SLOW_BATCH_SECONDS,
} from './constants.js';
import { isEnded, parseBatch, parseLink, parsePlace } from './parse.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class BatchCollector {
  constructor(page) {
    this.page = page;
    this.pending = new Map(); // Response -> retry count
    this.inflight = new Set(); // Request objects
    this.asked = 0;
    this.count = 0;
    this.limited = 0;
    this._onRequest = (req) => {
      try {
        if (BATCH_URL_RE.test(req.url())) {
          this.inflight.add(req);
          this.asked += 1;
        }
      } catch { /* ignore */ }
    };
    this._onResponse = (res) => {
      try {
        if (!BATCH_URL_RE.test(res.url())) return;
        let req = null;
        try { req = res.request(); } catch { /* ignore */ }
        if (req) this.inflight.delete(req);
        if (res.status() === 429) {
          this.limited += 1;
          return;
        }
        const headers = res.headers() || {};
        const ct = String(headers['content-type'] || '').toLowerCase();
        if (ct.includes('json') || ct.includes('javascript') || ct.includes('text/html')) {
          this.pending.set(res, 0);
        }
      } catch { /* ignore */ }
    };
    this._onFailed = (req) => {
      try { this.inflight.delete(req); } catch { /* ignore */ }
    };
    page.on('request', this._onRequest);
    page.on('response', this._onResponse);
    page.on('requestfailed', this._onFailed);
  }

  async drain() {
    let rows = [];
    for (const res of [...this.pending.keys()]) {
      let body;
      try {
        body = await res.text();
      } catch {
        const tries = (this.pending.get(res) || 0) + 1;
        if (tries > 25) this.pending.delete(res);
        else this.pending.set(res, tries);
        continue;
      }
      this.pending.delete(res);
      this.count += 1;
      rows = rows.concat(parseBatch(body));
    }
    return rows;
  }

  close() {
    try {
      this.page.off('request', this._onRequest);
      this.page.off('response', this._onResponse);
      this.page.off('requestfailed', this._onFailed);
    } catch { /* ignore */ }
  }
}

async function safeEval(page, script) {
  try { return await page.evaluate(script); } catch { return null; }
}

/**
 * Open `url`, scroll the feed to `depth` batches and return
 * { places, reason, stats }, where reason is one of: depth | end-of-list | blocked |
 * no-growth | timeout | stopped | single | no-feed | error: … (+dom-fallback).
 */
export async function collect(page, url, options = {}) {
  const {
    depth = 1,
    maxSeconds = 180,
    stop = () => false,
    onBatch = null,
    log = () => {},
  } = options;

  for (const [name, value] of Object.entries(CONSENT_COOKIES)) {
    try { await page.setCookie({ name, value, domain: '.google.com' }); } catch { /* ignore */ }
  }

  const batches = new BatchCollector(page);
  const seen = new Map();
  const started = Date.now();
  let reason = 'depth';
  let stale = 0;
  let links = [];

  try {
    let gotoError = '';
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (err) {
      // timeout: the page may still be usable; a proxy/DNS failure is not
      gotoError = String(err?.message || err || '');
    }

    let current = '';
    try { current = page.url(); } catch { /* ignore */ }
    if (current.includes('/sorry/')) {
      return { places: [], reason: 'blocked', stats: { batches: 0, dom_links: 0 } };
    }
    if (/ERR_(?:PROXY|SOCKS|TUNNEL)_|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_ADDRESS_UNREACHABLE/i.test(gotoError)) {
      return { places: [], reason: `error: ${gotoError.split('\n')[0]}`, stats: { batches: 0, dom_links: 0 } };
    }
    if (current.includes('consent.google')) {
      await safeEval(page, JS_CONSENT);
      try {
        await page.waitForFunction("!location.href.includes('consent.google')", { timeout: 15000 });
      } catch { /* continue */ }
    }

    let hasFeed = true;
    try {
      await page.waitForFunction(JS_FEED, { timeout: 15000 });
    } catch {
      hasFeed = false;
    }
    if (!hasFeed) {
      try { current = page.url(); } catch { current = ''; }
      if (current.includes('/maps/place/')) {
        return { places: [parseLink(current)], reason: 'single', stats: { batches: 0, dom_links: 1 } };
      }
      return { places: [], reason: 'no-feed', stats: { batches: 0, dom_links: 0 } };
    }

    const take = async () => {
      const rows = await batches.drain();
      const fresh = [];
      for (const row of rows) {
        const key = row.data_id || row.place_id || row.title;
        if (key && !seen.has(key)) {
          seen.set(key, row);
          fresh.push(row);
        }
      }
      if (fresh.length && onBatch) await onBatch(fresh, batches.count);
      return fresh.length;
    };

    try {
      // The first batch arrives with the page.
      let deadline = Date.now() + 10000;
      while (Date.now() < deadline && batches.count === 0 && !batches.limited) {
        await take();
        await sleep(400);
      }
      log(`batch ${batches.count}: ${seen.size} places`);

      while (batches.count < depth && Date.now() - started < maxSeconds * 1000 && !stop()) {
        const ended = isEnded(await safeEval(page, JS_END));
        if (ended) { reason = 'end-of-list'; break; }
        try { current = page.url(); } catch { current = ''; }
        if (batches.limited || current.includes('/sorry/')) { reason = 'blocked'; break; }

        const before = batches.count;
        const asked = batches.asked;
        let height = await safeEval(page, JS_SCROLL);
        let scrolled = Date.now();
        deadline = scrolled + SETTLE_SECONDS * 1000;

        while (Date.now() < deadline && batches.count === before && !stop()) {
          await sleep(400);
          await take();
          if (batches.inflight.size > 0) {
            deadline = scrolled + SLOW_BATCH_SECONDS * 1000;
          } else if (batches.count === before) {
            if (batches.asked > asked && batches.pending.size === 0) break;
            const h = await safeEval(page, JS_SCROLL);
            if (h !== height) {
              height = h;
              scrolled = Date.now();
              deadline = scrolled + SETTLE_SECONDS * 1000;
            }
          }
        }

        if (batches.count === before) {
          if (batches.limited) { reason = 'blocked'; break; }
          stale += 1;
          if (batches.asked === asked) {
            if (stale >= 2) { reason = 'end-of-list'; break; }
          } else if (stale >= 2) {
            reason = 'no-growth'; break;
          }
        } else {
          stale = 0;
          log(`batch ${batches.count}: ${seen.size} places`);
        }
      }

      if (reason === 'depth' && batches.count < depth) {
        if (stop()) reason = 'stopped';
        else if (Date.now() - started >= maxSeconds * 1000) reason = 'timeout';
        else if (batches.count === 0 && batches.limited) reason = 'blocked';
      }

      await take();
      const rawLinks = await safeEval(page, JS_LINKS);
      links = Array.isArray(rawLinks) ? rawLinks : [];
    } catch (err) {
      if (seen.size === 0) throw err;
      return { places: [...seen.values()], reason: `error: ${err?.message || err}`, stats: { batches: batches.count, dom_links: 0 } };
    }

    if (seen.size === 0 && reason !== 'blocked') {
      for (const a of links) {
        try {
          const p = parseLink(a.href, a.label);
          const key = p.data_id || p.link;
          if (!seen.has(key)) seen.set(key, p);
        } catch { /* ignore malformed link */ }
      }
      reason = `${reason}+dom-fallback`;
    }
    return { places: [...seen.values()], reason, stats: { batches: batches.count, dom_links: links.length } };
  } finally {
    batches.close();
  }
}

/**
 * Open one place's panel and return the body of the `/maps/preview/place` response.
 * Returns "blocked" for Google's unusual-traffic page, "" when none arrived.
 */
export async function placePanel(page, url, timeoutSeconds = 10) {
  const responses = [];
  const onResponse = (res) => {
    try {
      if (PLACE_URL_RE.test(res.url())) {
        const ct = String((res.headers() || {})['content-type'] || '').toLowerCase();
        if (ct.includes('json')) responses.push(res);
      }
    } catch { /* ignore */ }
  };
  page.on('response', onResponse);
  try {
    try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch { /* ignore */ }
    let cur = '';
    try { cur = page.url(); } catch { /* ignore */ }
    if (cur.includes('/sorry/')) return 'blocked';
    const deadline = Date.now() + timeoutSeconds * 1000;
    while (Date.now() < deadline) {
      for (const res of responses.splice(0)) {
        try { return await res.text(); } catch { /* still downloading */ }
      }
      await sleep(300);
    }
    for (const res of responses.splice(0)) {
      try { return await res.text(); } catch { /* ignore */ }
    }
    return '';
  } finally {
    try { page.off('response', onResponse); } catch { /* ignore */ }
  }
}

export { parsePlace };
