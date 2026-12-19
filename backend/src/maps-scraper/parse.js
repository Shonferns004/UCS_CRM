/**
 * Pure parsing helpers: Google Maps batch entities -> lead rows, and the text rules for
 * emails, socials, ad pixels and website ownership. No browser or network calls here, so
 * everything in this file is unit-testable.
 */
import {
  ABOUT_PATH, ACTIONS_PATH, ADDRESS_PARTS, ADDRESS_PATH, COLUMNS, EMAIL_HOST_LOOKUP,
  END_MARKERS, ENTRIES_INDEX, EXTRA_COLUMNS, FIELD_PATHS, FORMULA_RE, HISTOGRAM_PATH,
  HOURS_PATH, IMAGES_MAX, IMAGE_URL_MAX, LIST_PATHS, MENU_PATH, ORDER_GROUP, ORDER_ITEM,
  PANEL_FIELDS, RESERVATIONS_PATH, REVIEWS_PATH, RENAME, SOCIAL_COLUMNS,
} from './constants.js';

export function dig(node, path) {
  let cur = node;
  for (const i of path) {
    if (!Array.isArray(cur) || i >= cur.length || cur[i] === null || cur[i] === undefined) return null;
    cur = cur[i];
  }
  return cur;
}

export function asList(node, path) {
  const v = dig(node, path);
  return Array.isArray(v) ? v : [];
}

function cleanText(v) {
  return typeof v === 'string' ? v.replace(/\u202f/g, ' ').trim() : '';
}

export function searchUrl(query, lat, lon, zoom = 15, lang = 'en', country = '') {
  const q = encodeURIComponent(query);
  const hasGeo = lat !== null && lat !== undefined && lat !== '' && lon !== null && lon !== undefined && lon !== '';
  const at = hasGeo ? `/@${lat},${lon},${zoom}z` : '';
  return `https://www.google.com/maps/search/${q}${at}?hl=${encodeURIComponent(lang)}${country ? `&gl=${encodeURIComponent(country)}` : ''}`;
}

export function isEnded(feed) {
  if (!feed || typeof feed !== 'object') return false;
  if (feed.cls) return true;
  const text = feed.text || '';
  return END_MARKERS.some((m) => text.includes(m));
}

const CID_RE = /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/;
const LAT_LON_RE = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/;
const PLACE_ID_RE = /!19s(ChIJ[\w-]+)/;

export function parseLink(href, label = '') {
  let pathname = '';
  try { pathname = new URL(href).pathname; } catch { /* keep empty */ }
  let name = '';
  if (pathname.includes('/maps/place/')) {
    const part = pathname.split('/maps/place/')[1].split('/')[0];
    try { name = decodeURIComponent(part.replace(/\+/g, ' ')); } catch { name = part; }
  }
  const m = CID_RE.exec(href);
  const ll = LAT_LON_RE.exec(href);
  const pid = PLACE_ID_RE.exec(href);
  return {
    link: href,
    title: label || name,
    data_id: m ? m[1] : '',
    latitude: ll ? ll[1] : '',
    longitude: ll ? ll[2] : '',
    place_id: pid ? pid[1] : '',
  };
}

function plainUrl(url, schemes = ['https']) {
  if (typeof url !== 'string' || url.length > IMAGE_URL_MAX) return false;
  if (/\s/.test(url) || /[\u0000-\u001f]/.test(url)) return false;
  try {
    const u = new URL(url);
    return schemes.includes(u.protocol.replace(/:$/, '')) && Boolean(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

function imagesJson(entity) {
  const found = [];
  const seen = new Set();
  const groups = [
    [dig(entity, [171, 0]), [3, 0, 6, 0], [2]],
    [dig(entity, [37, 0]), [6, 0], []],
    [dig(entity, [72, 0]), [6, 0], []],
  ];
  for (const [items, path, titlePath] of groups) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const url = dig(item, path);
      if (!plainUrl(url) || seen.has(url)) continue;
      seen.add(url);
      const title = titlePath.length ? cleanText(dig(item, titlePath)) : '';
      found.push({ title, image: url });
      if (found.length === IMAGES_MAX) return JSON.stringify(found);
    }
  }
  return found.length ? JSON.stringify(found) : '';
}

function openHoursJson(days) {
  if (!Array.isArray(days)) return '';
  const week = new Map();
  for (const d of days) {
    if (!(Array.isArray(d) && d.length > 3 && typeof d[0] === 'string' && Number.isInteger(d[1]))) continue;
    const spans = asList(d, [3])
      .filter((x) => Array.isArray(x) && x.length && cleanText(x[0]))
      .map((x) => cleanText(x[0]));
    week.set(d[1], { name: d[0], spans });
  }
  if (week.size < 7) return '';
  const out = {};
  for (const idx of [...week.keys()].sort((a, b) => a - b)) out[week.get(idx).name] = week.get(idx).spans;
  return JSON.stringify(out);
}

function completeAddressJson(entity) {
  const parts = dig(entity, ADDRESS_PATH);
  if (!Array.isArray(parts)) return '';
  const out = {};
  for (const [key, idx] of Object.entries(ADDRESS_PARTS)) {
    out[key] = idx < parts.length ? cleanText(parts[idx]) : '';
  }
  return Object.values(out).some(Boolean) ? JSON.stringify(out) : '';
}

function aboutJson(entity) {
  const groups = [];
  const cards = [];
  for (const g of asList(entity, ABOUT_PATH)) {
    if (!Array.isArray(g)) continue;
    const gid = cleanText(dig(g, [0]));
    const opts = [];
    for (const o of asList(g, [2])) {
      const name = cleanText(dig(o, [1]));
      if (!name) continue;
      let values = [];
      for (const x of asList(o, [2, 4, 1, 0, 0])) {
        const v = cleanText(dig(x, [2])) || cleanText(dig(x, [3]));
        if (v) values.push(v);
      }
      const on = dig(o, [2, 1, 0, 0]) === 1;
      const same = opts.find((x) => x.name === name);
      if (same) {
        same.enabled = same.enabled || on;
        values = values.filter((v) => !(same.values || []).includes(v));
        if (values.length) same.values = (same.values || []).concat(values);
      } else {
        const opt = { name, enabled: on };
        if (values.length) opt.values = values;
        opts.push(opt);
      }
      if (gid === 'payments' && name === 'Credit cards') {
        for (const v of values) if (!cards.includes(v)) cards.push(v);
      }
    }
    if (gid || opts.length) {
      groups.push({ id: gid, name: cleanText(dig(g, [1])), options: opts });
    }
  }
  return [groups.length ? JSON.stringify(groups) : '', cards.join(', ')];
}

function linkSources(nodes, linkPath, sourcePath) {
  const out = [];
  for (const it of Array.isArray(nodes) ? nodes : []) {
    const url = dig(it, linkPath);
    const src = cleanText(dig(it, sourcePath));
    if (src && plainUrl(url, ['https', 'http']) && !out.some((x) => x.link === url)) {
      out.push({ link: url, source: src });
    }
  }
  return out.length ? JSON.stringify(out) : '';
}

function menuJson(entity) {
  const url = dig(entity, [...MENU_PATH, 0]);
  const src = cleanText(dig(entity, [...MENU_PATH, 1]));
  return plainUrl(url, ['https', 'http']) ? JSON.stringify({ link: url, source: src }) : '';
}

export function parseEntity(entity) {
  const out = {};
  for (const [name, path] of Object.entries(FIELD_PATHS)) {
    const v = dig(entity, path);
    if ((typeof v === 'string' || typeof v === 'number') && v !== '') out[name] = v;
  }
  for (const [name, path] of Object.entries(LIST_PATHS)) {
    const v = dig(entity, path);
    if (Array.isArray(v)) {
      const items = v.filter((x) => typeof x === 'string' && x);
      if (items.length) out[name] = items.join(' | ');
    }
  }
  const hours = openHoursJson(dig(entity, HOURS_PATH));
  if (hours) out.open_hours = hours;
  const photos = imagesJson(entity);
  if (photos) out.images = photos;
  const [about, cards] = aboutJson(entity);
  const orders = asList(entity, ACTIONS_PATH).find((g) => dig(g, [2]) !== null && dig(g, [0]) === ORDER_GROUP);
  const ordersNode = orders ? dig(orders, [2]) : null;
  const found = {
    complete_address: completeAddressJson(entity),
    about,
    credit_cards_accepted: cards,
    reservations: linkSources(dig(entity, RESERVATIONS_PATH), [0], [1]),
    order_online: linkSources(ordersNode, ORDER_ITEM[0], ORDER_ITEM[1]),
    menu: menuJson(entity),
  };
  for (const [k, v] of Object.entries(found)) if (v) out[k] = v;
  if (typeof out.data_id === 'string' && out.data_id.includes(':')) {
    try {
      const hex = out.data_id.split(':')[1];
      out.cid = BigInt(/^0x/i.test(hex) ? hex : `0x${hex}`).toString();
    } catch { /* leave cid empty */ }
  }
  return out;
}

export function parseBatch(body) {
  if (typeof body !== 'string') return [];
  let text = body;
  if (text.startsWith(")]}'")) text = text.split('\n').slice(1).join('\n');
  let data;
  try { data = JSON.parse(text); } catch { return []; }
  const entries = dig(data, [ENTRIES_INDEX]);
  if (!Array.isArray(entries)) return [];
  const out = [];
  for (const e of entries) {
    const entity = dig(e, [1]);
    if (!Array.isArray(entity)) continue;
    try {
      const row = parseEntity(entity);
      if (row.title) out.push(row);
    } catch { /* one odd entity does not drop the batch */ }
  }
  return out;
}

export function parsePlace(body, limit = 5) {
  if (typeof body !== 'string' || !body) return {};
  let text = body;
  if (text.startsWith(")]}'")) text = text.split('\n').slice(1).join('\n');
  let data;
  try { data = JSON.parse(text); } catch { return {}; }
  const entity = dig(data, [6]);
  if (!Array.isArray(entity)) return {};
  const parsed = parseEntity(entity);
  const out = {};
  for (const [k, v] of Object.entries(parsed)) if (PANEL_FIELDS.includes(k)) out[k] = v;
  const hist = dig(entity, HISTOGRAM_PATH);
  if (Array.isArray(hist) && hist.length === 5 && hist.every((n) => Number.isInteger(n))) {
    out.reviews_per_rating = JSON.stringify(Object.fromEntries(hist.map((n, i) => [String(i + 1), n])));
  }
  const reviews = [];
  for (const r of asList(entity, REVIEWS_PATH)) {
    const rating = dig(r, [0, 2, 0, 0]);
    if (Number.isInteger(rating)) {
      reviews.push({
        Rating: rating,
        When: cleanText(dig(r, [0, 1, 6])),
        Description: cleanText(dig(r, [0, 2, 15, 0, 0])),
      });
    }
    if (reviews.length >= limit) break;
  }
  if (reviews.length) out.user_reviews = JSON.stringify(reviews);
  return out;
}

const OLC = '23456789CFGHJMPQRVWX';

export function plusCode(lat, lon) {
  const flat = Number(lat);
  const flon = Number(lon);
  if (!Number.isFinite(flat) || !Number.isFinite(flon) || String(lat).trim() === '' || String(lon).trim() === '') return '';
  const r6 = (n) => Math.round(n * 1e6) / 1e6;
  let y = Math.min(Math.floor(r6((Math.min(Math.max(flat, -90), 90) + 90) * 8000)), 180 * 8000 - 1);
  let x = Math.floor(r6((((flon + 180) % 360) + 360) % 360 * 8000)) % (360 * 8000);
  let code = '';
  for (let i = 0; i < 5; i += 1) {
    code = OLC[y % 20] + OLC[x % 20] + code;
    y = Math.floor(y / 20);
    x = Math.floor(x / 20);
  }
  return `${code.slice(0, 8)}+${code.slice(8)}`;
}

export function placeKey(p) {
  return p.data_id || p.place_id || p.link || p.title;
}

export function toRow(place, keyword) {
  const row = {};
  for (const c of [...COLUMNS, ...EXTRA_COLUMNS]) row[c] = '';
  for (const [rawKey, rawVal] of Object.entries(place)) {
    const key = RENAME[rawKey] || rawKey;
    if (key in row) row[key] = String(rawVal).replace(/\u0000/g, '');
  }
  row.input_id = keyword || '';
  if (!row.plus_code) row.plus_code = plusCode(row.latitude, row.longitude);
  if (place.place_id) {
    row.link = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.title)}&query_place_id=${encodeURIComponent(place.place_id)}`;
  }
  return row;
}

export function csvSafe(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return FORMULA_RE.test(s) ? `'${s}` : s;
}

// ---------------------------------------------------------------------------
// Website text rules: emails, socials, ad pixels, ownership.
// ---------------------------------------------------------------------------
const LOCAL_CHARS = '[A-Za-z0-9._%+-]';
export const EMAIL_RE = new RegExp(`(?:^|[^A-Za-z0-9._%+-])(${LOCAL_CHARS}{1,64}@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,24})`, 'g');
export const MAILTO_RE = /mailto:([^"'>\s?]+)/gi;
const HREF_RE = /<a\s[^>]{0,1000}?href\s*=\s*["']([^"']{1,2000})["'][^>]{0,1000}>([\s\S]{0,5000}?)<\/a>/gi;
const JUNK_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.css', '.js'];
const JUNK_DOMAIN = [
  'example', 'sentry', 'wixpress', 'wix.com', 'godaddy', 'squarespace', 'wordpress',
  'domain.com', 'email.com', 'yourdomain', 'mysite.com', 'schema.org', 'w3.org', 'sentry.io',
  'linktr.ee', 'linkin.bio', 'beacons.ai', 'officite',
  'gov', 'mil', 'hubspot', 'mailchimp', 'constantcontact', 'sendgrid', 'yext', 'birdeye', 'podium', 'zocdoc',
];
const JUNK_LOCAL = new Set([
  'name', 'email', 'user', 'you', 'someone', 'example', 'username',
  'youremail', 'yourname', 'firstname', 'lastname', 'sample',
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'mailer-daemon', 'postmaster',
  'abuse', 'phishing', 'spoof', 'spam', 'fraud', 'dmca', 'hostmaster',
]);
const TOKEN_RE = /^[0-9a-f]{16,}$/;
const ESCAPE_PREFIX_RE = /^(?:u00(?:3c|3e|22|27|26))+/;
const TRACKING_PARAMS = ['utm_', 'gclid', 'fbclid', 'msclkid', 'mc_cid', 'mc_eid'];

const AT_RX = '(?:\\[\\s*at\\s*\\]|\\(\\s*at\\s*\\)|\\{\\s*at\\s*\\})';
const DOT_RX = '(?:\\[\\s*dot\\s*\\]|\\(\\s*dot\\s*\\)|\\{\\s*dot\\s*\\}|\\s+dot\\s+)';
const TLD_RX = '(?:com|net|org|co|io|biz|info|us|uk|ca|au|de|fr|es|it|nl|eu|edu|gov|me|app|dev|shop|online|store|xyz|ai)';
const DEOBF_RE = new RegExp(`(?:^|[^A-Za-z0-9._%+-])(${LOCAL_CHARS}+)\\s*${AT_RX}\\s*([A-Za-z0-9.\\-]+?)\\s*${DOT_RX}\\s*(${TLD_RX})\\b`, 'gi');
const CFEMAIL_RE = /data-cfemail="([0-9a-fA-F]+)"|\/cdn-cgi\/l\/email-protection#([0-9a-fA-F]+)/g;

export function hostOf(url) {
  if (!url) return '';
  let s = String(url).trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    const h = (new URL(s).hostname || '').toLowerCase();
    return h.startsWith('www.') ? h.slice(4) : h;
  } catch {
    return '';
  }
}

export function cleanWebsite(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    const kept = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.some((p) => k.toLowerCase().startsWith(p)));
    const frag = u.hash && (u.hash.startsWith('#/') || u.hash.startsWith('#!')) ? u.hash : '';
    if (kept.length === u.searchParams.size && frag === (u.hash || '')) return url;
    const params = new URLSearchParams();
    for (const [k, v] of kept) params.append(k, v);
    const q = params.toString();
    return `${u.origin}${u.pathname}${q ? `?${q}` : ''}${frag}`;
  } catch {
    return url;
  }
}

export function junkDomain(dom) {
  const labels = dom.split('.');
  return JUNK_DOMAIN.some((j) => (j.includes('.') ? dom === j || dom.endsWith(`.${j}`) : labels.includes(j)));
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return _; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return _; } })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'");
}

function cfDecode(hexstr) {
  try {
    const key = parseInt(hexstr.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hexstr.length - 1; i += 2) {
      out += String.fromCharCode(parseInt(hexstr.slice(i, i + 2), 16) ^ key);
    }
    return out;
  } catch {
    return '';
  }
}

export function isRealEmail(e) {
  const local = e.slice(0, e.lastIndexOf('@'));
  const dom = e.slice(e.lastIndexOf('@') + 1);
  if (!/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/.test(e)) return false;
  if (JUNK_EXT.some((x) => e.endsWith(x))) return false;
  if (TOKEN_RE.test(local)) return false;
  if (JUNK_LOCAL.has(local)) return false;
  return !junkDomain(dom);
}

export function extractEmails(html, site) {
  const text = decodeEntities(html || '').slice(0, 400000);
  const host = hostOf(site || '');
  const found = [];
  const deobf = [];
  DEOBF_RE.lastIndex = 0;
  let m;
  while ((m = DEOBF_RE.exec(text)) !== null) deobf.push(`${m[1]}@${m[2]}.${m[3]}`);
  CFEMAIL_RE.lastIndex = 0;
  while ((m = CFEMAIL_RE.exec(text)) !== null) {
    const decoded = cfDecode(m[1] || m[2] || '');
    if (decoded) deobf.push(decoded);
  }
  const mailtos = [];
  MAILTO_RE.lastIndex = 0;
  while ((m = MAILTO_RE.exec(text)) !== null) mailtos.push(m[1]);
  EMAIL_RE.lastIndex = 0;
  const plain = [];
  while ((m = EMAIL_RE.exec(text)) !== null) plain.push(m[1]);
  for (let e of [...mailtos, ...plain, ...deobf]) {
    e = e.trim().toLowerCase();
    try { e = decodeURIComponent(e); } catch { /* keep */ }
    e = e.replace(ESCAPE_PREFIX_RE, '');
    if (!isRealEmail(e) || found.includes(e)) continue;
    found.push(e);
  }
  const onSite = (e) => Boolean(host) && (e.endsWith(`@${host}`) || e.endsWith(`.${host}`));
  return found.sort((a, b) => Number(onSite(b)) - Number(onSite(a))).slice(0, 3);
}

export function extractPhones(html) {
  const text = decodeEntities(html || '').slice(0, 400000);
  const out = [];
  const normalize = (raw) => {
    let s = String(raw || '').trim();
    try { s = decodeURIComponent(s); } catch { /* keep */ }
    const digits = s.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 12) return '';
    if (/^(\d)\1+$/.test(digits)) return '';
    if (digits.length === 10) {
      if (!/^[6-9]/.test(digits)) return '';
      return `+91${digits}`;
    }
    if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
      return `+91${digits.slice(1)}`;
    }
    if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
      return `+${digits}`;
    }
    return '';
  };
  const push = (raw) => {
    const phone = normalize(raw);
    if (!phone || out.includes(phone)) return;
    out.push(phone);
  };
  const telRe = /href\s*=\s*["']tel:([^"']+)["']/gi;
  let m;
  while ((m = telRe.exec(text)) !== null && out.length < 3) push(m[1]);
  const textRe = /(?:\+?\d[\d\s().-]{8,16}\d)/g;
  while ((m = textRe.exec(text)) !== null && out.length < 3) {
    // Skip long digit strings that are GSTINs / IDs / years ranges.
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 13) push(m[0]);
  }
  return out;
}

const CONTACT_RANK = [
  /contact|kontakt|impressum/i,
  /about|team|staff|leadership|management/i,
  /support|location|reach/i,
  /privacy|terms|legal/i,
];

export function contactLinks(html, baseUrl, maxLinks = 3) {
  let base = baseUrl;
  if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
  const host = hostOf(base);
  const out = [];
  const seen = new Set();
  if (!host) return out;
  const found = [];
  HREF_RE.lastIndex = 0;
  let m;
  while ((m = HREF_RE.exec(html || '')) !== null) {
    const href = m[1];
    const label = m[2] || '';
    const rank = CONTACT_RANK.findIndex((rx) => rx.test(`${href} ${label}`));
    if (rank < 0) continue;
    let url;
    try { url = new URL(href.trim(), base); } catch { continue; }
    url.hash = '';
    const candidate = url.toString();
    if (/^https?:\/\//i.test(candidate) && hostOf(candidate) === host) found.push({ rank, url: candidate });
  }
  found.sort((a, b) => a.rank - b.rank);
  const fallbacks = ['/contact', '/contact-us', '/about', '/about-us', '/team', '/support']
    .map((p) => { try { return new URL(p, base).toString(); } catch { return ''; } })
    .filter(Boolean);
  for (const url of [...found.map((f) => f.url), ...fallbacks]) {
    const key = url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
    if (out.length < maxLinks && !seen.has(key)) { seen.add(key); out.push(url); }
  }
  return out;
}

export const SOCIAL_PATTERNS = {
  instagram: /https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9_.]+)/i,
  facebook: /https?:\/\/(?:www\.|m\.|web\.)?facebook\.com\/(profile\.php\?id=\d+|[A-Za-z0-9_.\-]+)/i,
  linkedin: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in|school)\/([A-Za-z0-9_.\-%]+)/i,
  tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]+)/i,
  youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/|user\/)([A-Za-z0-9_.\-]+)/i,
  x: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/([A-Za-z0-9_]{1,15})\b/i,
};

const SKIP_HANDLES = new Set([
  '', 'home', 'pages', 'people', 'help', 'about', 'policies', 'policy', 'legal', 'tos', 'privacy',
  'settings', 'sharer', 'tr', 'profile.php', 'plugins', 'dialog', 'intent', 'login', 'share.php',
  'permalink.php', 'p', 'reel', 'reels', 'explore', 'stories', 'tv', 'watch', 'events', 'groups',
  'marketplace', 'gaming', 'photo', 'hashtag', 'search', 'share', 'i',
  'squarespace', 'wix', 'wixsite', 'shopify', 'wordpress', 'wordpressdotcom', 'godaddy', 'weebly',
  'webflow', 'hubspot', 'mailchimp', 'yelp', 'tripadvisor', 'opentable', 'doordash', 'ubereats',
  'grubhub', 'toasttab', 'squareup',
]);

export function findSocials(text) {
  const out = {};
  for (const col of SOCIAL_COLUMNS) out[col] = '';
  const source = String(text || '');
  for (const [net, rx] of Object.entries(SOCIAL_PATTERNS)) {
    // Walk every match until a real profile link is found (skip login/share/marketing pages).
    const globalRx = new RegExp(rx.source, rx.flags.includes('g') ? rx.flags : `${rx.flags}g`);
    let m;
    while ((m = globalRx.exec(source)) !== null) {
      const handle = (m[1] || '').toLowerCase();
      if (SKIP_HANDLES.has(handle)) continue;
      if (net === 'facebook' && (/^\d+$/.test(handle) || handle.length < 3)) continue;
      out[net] = m[0].replace(/["'/]+$/, '').replace(/\\/g, '');
      break;
    }
  }
  return out;
}

export const TECH_PATTERNS = {
  fb_pixel: /connect\.facebook\.net\/[^"']{0,300}fbevents\.js|fbq\(/i,
  google_ads_tag: /googleadservices\.com|AW-\d{6,}|googleads\.g\.doubleclick\.net/i,
  analytics: /googletagmanager\.com\/gtag|gtag\(|UA-\d{4,}|G-[A-Z0-9]{6,}/i,
  bing_ads: /bat\.bing\.com|window\.uetq/i,
  linkedin_insight: /snap\.licdn\.com|_linkedin_partner_id/i,
  tiktok_pixel: /analytics\.tiktok\.com|ttq\.load\(/i,
};
export const CMS_PATTERNS = [
  ['wordpress', /\/wp-content\/|\/wp-includes\//i],
  ['shopify', /cdn\.shopify\.com|shopify\.theme/i],
  ['wix', /static\.wixstatic\.com|_wixcss|wix\.com/i],
  ['squarespace', /static1\.squarespace|squarespace\.com/i],
  ['webflow', /webflow\.com/i],
];
const VIEWPORT_RE = /<meta[^>]{1,500}name=["']viewport["']/i;
export const TECH_FIELDS = [...Object.keys(TECH_PATTERNS), 'cms', 'mobile_friendly'];

export function findTech(html) {
  if (!html) return Object.fromEntries(TECH_FIELDS.map((k) => [k, '']));
  const out = {};
  for (const [k, rx] of Object.entries(TECH_PATTERNS)) out[k] = rx.test(html) ? 'yes' : 'no';
  const cms = CMS_PATTERNS.find(([, rx]) => rx.test(html));
  out.cms = cms ? cms[0] : '';
  out.mobile_friendly = VIEWPORT_RE.test(html) ? 'yes' : 'no';
  return out;
}

export function toNumber(v, kind = Number) {
  const n = kind(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function intentScore(r) {
  let s = 35 * Number(r.fb_pixel === 'yes') + 25 * Number(r.google_ads_tag === 'yes');
  s += 10 * Number(r.analytics === 'yes');
  const reviews = toNumber(r.review_count, (x) => parseInt(x, 10));
  s += reviews >= 50 ? 15 : reviews >= 10 ? 8 : 0;
  s += 10 * Number(toNumber(r.review_rating) >= 4.0);
  s += 5 * Number(Boolean(r.emails));
  return s;
}

const CATEGORY_STOP = new Set([
  'store', 'shop', 'service', 'services', 'company', 'center', 'centre', 'agency',
  'office', 'business', 'and', 'the', 'for', 'with',
]);
const TAG_RE = /<(script|style)\b[^>]{0,1000}>[\s\S]{0,200000}?<\/\1>|<[^>]{0,2000}>/gi;

export function stripTags(html) {
  return decodeEntities(String(html || '').slice(0, 400000).replace(TAG_RE, ' ')).replace(/\s+/g, ' ').trim().toLowerCase();
}

export function ownsSite(page, row) {
  const raw = String(page || '').slice(0, 400000);
  const text = stripTags(raw);
  if (text.length < 200) return true;
  const digits = String(row.phone || '').replace(/\D/g, '');
  const stems = new Set();
  for (const w of String(row.category || '').toLowerCase().match(/[^\W\d_]{4,}/gu) || []) {
    if (!CATEGORY_STOP.has(w)) stems.add(w.slice(0, 4));
  }
  if (digits.length < 7 && stems.size === 0) return true;
  if (digits.length >= 7 && raw.replace(/\D/g, '').includes(digits.slice(-7))) return true;
  for (const s of stems) if (text.includes(s)) return true;
  return false;
}

const SOCIAL_HOSTS = ['facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'instagr.am', 'linkedin.com', 'lnkd.in', 'twitter.com', 'x.com', 'tiktok.com', 'youtube.com', 'youtu.be'];

export function isSocialUrl(url) {
  const h = hostOf(url);
  return Boolean(h) && SOCIAL_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

// MX lookup over Google's public DNS-over-HTTPS.
export async function mxHost(domain, cache = new Map()) {
  if (cache.has(domain)) return cache.get(domain);
  let host = '';
  try {
    const res = await fetch(`${EMAIL_HOST_LOOKUP}${new URLSearchParams({ name: domain, type: 'MX' })}`, {
      headers: { 'User-Agent': 'UCS-CRM-MapsScraper/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    const ans = await res.json();
    const mx = (ans.Answer || []).filter((a) => a.type === 15).map((a) => a.data || '').join(' ').toLowerCase();
    if (ans.Status === 3) host = 'nxdomain';
    else if (!mx) host = ans.Status === 0 ? 'none' : '';
    else if (mx.includes('google.com') || mx.includes('googlemail.com')) host = 'google_workspace';
    else host = mx.includes('outlook.com') ? 'microsoft_365' : 'other';
  } catch {
    return '';
  }
  if (host) {
    if (cache.size > 4096) cache.clear();
    cache.set(domain, host);
  }
  return host;
}

export function parseMxHostFromAnswer(ans) {
  const mx = (ans.Answer || []).filter((a) => a.type === 15).map((a) => a.data || '').join(' ').toLowerCase();
  if (ans.Status === 3) return 'nxdomain';
  if (!mx) return ans.Status === 0 ? 'none' : '';
  if (mx.includes('google.com') || mx.includes('googlemail.com')) return 'google_workspace';
  return mx.includes('outlook.com') ? 'microsoft_365' : 'other';
}
