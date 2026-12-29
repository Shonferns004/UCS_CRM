/**
 * Shared helpers for the CSR discovery proof-of-concept.
 * Fetch (ego(lite) or HTTP) + Gemini CSR extraction.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_DIR = path.resolve(HERE, '..', '..');
export const OUTPUT_DIR = path.join(HERE, 'output');
dotenv.config({ path: path.join(BACKEND_DIR, '.env') });

export const MARKER = '__CSR_PAGE_JSON__';
export const MAX_TEXT_CHARS = 90000;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_PDF_BYTES = 200 * 1024 * 1024;

let pdfjsModule = null;
async function getPdfjs() {
  if (!pdfjsModule) pdfjsModule = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsModule;
}

/** Extract text from a PDF buffer locally (pdfjs-dist), so large reports don't hit the 15 MB inline limit. */
export async function extractPdfText(buf, maxChars = 300000) {
  try {
    const pdfjs = await getPdfjs();
    const bytes = buf.length <= MAX_PDF_BYTES ? Uint8Array.from(buf) : new Uint8Array(buf);
    const doc = await pdfjs.getDocument({
      data: bytes,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
    }).promise;
    const chunks = [];
    let total = 0;
    const pageLimit = Math.min(doc.numPages, 400);
    for (let i = 1; i <= pageLimit; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => item.str || '')
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) {
        chunks.push(`--- Page ${i} ---\n${pageText}`);
        total += pageText.length;
      }
      page.cleanup();
      if (total >= maxChars) break;
    }
    await doc.destroy();
    return chunks.join('\n');
  } catch {
    return '';
  }
}

/** Locate ego-browser on PATH, or fall back to the Windows install location. */
export function findEgoBrowser() {
  const lookup = process.platform === 'win32'
    ? spawnSync('where', ['ego-browser'], { encoding: 'utf8' })
    : spawnSync('which', ['ego-browser'], { encoding: 'utf8' });
  if (lookup.status === 0 && (lookup.stdout || '').trim()) {
    return (lookup.stdout || '').trim().split(/\r?\n/)[0].trim();
  }
  if (process.platform === 'win32') {
    const base = 'C:/Program Files/Citro Labs/ego lite/Application';
    try {
      const versions = fs
        .readdirSync(base, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of versions) {
        const exe = `${base}/${v}/ego-browser.exe`;
        if (fs.existsSync(exe)) return exe;
      }
    } catch {
      // not installed at the default location
    }
  }
  return null;
}

/**
 * Drive ego(lite) via `ego-browser nodejs -e "await import(...)"`.
 * Windows has no heredoc, so the round script is written to a UTF-8 .mjs file.
 */
export async function fetchWithEgo(egoPath, url) {
  const spaceName = `csr-proof-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const script = [
    `const task = await createTaskSpace(${JSON.stringify(spaceName)});`,
    `const page = task.page('p1');`,
    `try {`,
    `  await page.goto(${JSON.stringify(url)});`,
    `  const data = await page.evaluate(() => ({`,
    `    title: document.title,`,
    `    url: location.href,`,
    `    text: (document.body && document.body.innerText) || '',`,
    `    links: Array.from(document.querySelectorAll('a[href]'))`,
    `      .slice(0, 400)`,
    `      .map((a) => ({ text: (a.innerText || '').trim().slice(0, 160), href: a.href })),`,
    `  }));`,
    `  console.log(${JSON.stringify(MARKER)} + JSON.stringify(data));`,
    `} finally {`,
    `  await task.finish({ keep: [] });`,
    `}`,
    '',
  ].join('\n');

  const tmpDir = path.join(os.tmpdir(), 'csr-proof');
  fs.mkdirSync(tmpDir, { recursive: true });
  const scriptPath = path.join(tmpDir, `round-${Date.now()}.mjs`);
  fs.writeFileSync(scriptPath, script, 'utf8');
  const importUrl = pathToFileURL(scriptPath).href.replace(/\\/g, '/');

  // Async spawn (not spawnSync): when called from the backend API this must not
  // block the Node event loop for other requests.
  const result = await new Promise((resolve) => {
    const child = spawn(egoPath, ['nodejs', '-e', `await import(${JSON.stringify(importUrl)})`], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({ error: new Error('ego-browser timed out after 180s'), status: 1, stdout, stderr });
    }, 180_000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => finish({ error, status: 1, stdout, stderr }));
    child.on('close', (status) => finish({ status, stdout, stderr }));
  });
  try {
    fs.unlinkSync(scriptPath);
  } catch {
    // best-effort cleanup
  }

  if (result.error) throw new Error(`ego-browser failed to start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`ego-browser exited ${result.status}: ${(result.stderr || result.stdout || '').toString().slice(-500)}`);
  }
  const stdout = (result.stdout || '').toString();
  const idx = stdout.lastIndexOf(MARKER);
  if (idx === -1) {
    throw new Error(`ego-browser returned no page payload. Output tail: ${stdout.slice(-400)}`);
  }
  const line = stdout.slice(idx + MARKER.length).split(/\r?\n/)[0];
  const data = JSON.parse(line);
  return {
    title: data.title || '',
    url: data.url || url,
    text: String(data.text || ''),
    links: Array.isArray(data.links) ? data.links : [],
    fetchMode: 'ego',
  };
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function extractLinks(html, baseUrl) {
  const links = [];
  const anchors = html.match(/<a\b[\s\S]*?<\/a>/gi) || [];
  for (const a of anchors) {
    const hrefMatch = /href\s*=\s*["']([^"']+)["']/i.exec(a);
    if (!hrefMatch) continue;
    const rawHref = decodeEntities(hrefMatch[1]).trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;
    let abs;
    try {
      abs = new URL(rawHref, baseUrl).href;
    } catch {
      continue;
    }
    const text = decodeEntities(a.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 160);
    links.push({ text, href: abs });
    if (links.length >= 400) break;
  }
  return links;
}

/**
 * Plain HTTP fetch. HTML -> text + links. PDF -> base64 for inline Gemini input.
 */
export async function fetchWithHttp(url) {
  const resp = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/pdf',
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  const contentType = resp.headers.get('content-type') || '';
  const isPdf = contentType.includes('pdf') || /\.pdf(\?|$)/i.test(url);
  if (isPdf) {
    const chunked = await resp.arrayBuffer();
    const buf = Buffer.from(chunked);
    if (buf.length > MAX_TEXT_PDF_BYTES) {
      throw new Error(`PDF is ${(buf.length / 1048576).toFixed(1)} MB; local text-extraction limit is ${MAX_TEXT_PDF_BYTES / 1048576} MB.`);
    }
    const name = decodeURIComponent(url.split('/').pop().split('?')[0] || 'document.pdf');

    // Prefer local text extraction (handles large PDFs, far fewer tokens).
    const pdfText = await extractPdfText(buf);
    if (pdfText.length >= 300) {
      return {
        title: name,
        url,
        text: pdfText,
        links: [],
        pdfBytes: buf.length,
        fetchMode: 'http-pdf-text',
      };
    }

    if (buf.length > MAX_PDF_BYTES) {
      throw new Error(
        `PDF is ${(buf.length / 1048576).toFixed(1)} MB with no extractable text (scanned?); inline Gemini input limit is ${MAX_PDF_BYTES / 1048576} MB.`,
      );
    }
    return {
      title: name,
      url,
      text: '',
      links: [],
      pdfBase64: buf.toString('base64'),
      pdfMime: 'application/pdf',
      pdfBytes: buf.length,
      fetchMode: 'http-pdf',
    };
  }
  const html = await resp.text();
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return {
    title: titleMatch ? decodeEntities(titleMatch[1]).trim() : '',
    url,
    text: htmlToText(html),
    links: extractLinks(html, url),
    fetchMode: 'http',
  };
}

/** Fetch any URL: ego(lite) when available/asked for HTML, HTTP for PDFs or fallback. */
export async function fetchPage(url, { mode = 'auto', egoPath = null } = {}) {
  const isPdf = /\.pdf(\?|$)/i.test(url);
  const useEgo = !isPdf && (mode === 'ego' || (mode === 'auto' && Boolean(egoPath)));
  if (useEgo) {
    if (!egoPath) throw new Error('ego-browser was not found. Install ego(lite) and finish onboarding.');
    return fetchWithEgo(egoPath, url);
  }
  return fetchWithHttp(url);
}

export const EXTRACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    company_name: { type: 'STRING', nullable: true },
    cin: { type: 'STRING', nullable: true },
    website: { type: 'STRING', nullable: true },
    financial_year: { type: 'STRING', nullable: true },
    csr_obligation_inr: { type: 'NUMBER', nullable: true },
    csr_spend_inr: { type: 'NUMBER', nullable: true },
    csr_spend_as_reported: { type: 'STRING', nullable: true },
    sectors: { type: 'ARRAY', items: { type: 'STRING' } },
    states: { type: 'ARRAY', items: { type: 'STRING' } },
    implementing_agencies: { type: 'ARRAY', items: { type: 'STRING' } },
    company_emails: { type: 'ARRAY', items: { type: 'STRING' } },
    csr_focus_summary: { type: 'STRING', nullable: true },
    evidence_quotes: { type: 'ARRAY', items: { type: 'STRING' } },
    confidence: { type: 'NUMBER', nullable: true },
  },
  required: ['company_name', 'sectors', 'states', 'evidence_quotes', 'confidence'],
};

function buildPrompt(page) {
  return [
    'You extract Corporate Social Responsibility (CSR) facts about an Indian company from the page text below.',
    'Only use facts stated on the page. Never guess or fill from memory.',
    'Return one JSON object matching this schema:',
    '{"company_name":string,"cin":string|null,"website":string|null,"financial_year":string|null,"csr_obligation_inr":number|null,"csr_spend_inr":number|null,"csr_spend_as_reported":string|null,"sectors":string[],"states":string[],"implementing_agencies":string[],"company_emails":string[],"csr_focus_summary":string|null,"evidence_quotes":string[],"confidence":number}',
    'Rules:',
    '- Amount fields must be in Indian rupees as plain numbers. Convert crore (1 crore = 10000000) and lakh (1 lakh = 100000).',
    '- Put the original figure text in csr_spend_as_reported, e.g. "Rs 100.5 crore".',
    '- financial_year like "FY2024-25" only if the page states it.',
    '- sectors: standard CSR sectors such as education, healthcare, environment, livelihood, skill development, women empowerment, sports, culture, rural development, sanitation, disaster relief.',
    '- states: Indian states/UTs mentioned as where work happens.',
    '- company_emails: lowercase email addresses shown on the report as contact for the company itself (CSR team, sustainability, company secretary, investor relations, corporate communications). Never include emails of implementing agencies/NGOs or personal addresses unless they are explicitly the company CSR contact.',
    '- evidence_quotes: 1-4 short verbatim quotes from the page supporting the figures or focus areas.',
    '- confidence: 0-100, how well the page supports the extracted values.',
    '- If something is not stated, use null or an empty array.',
    '',
    `PAGE URL: ${page.url}`,
    `PAGE TITLE: ${page.title}`,
    'PAGE TEXT:',
    String(page.text || '').slice(0, MAX_TEXT_CHARS),
  ].join('\n');
}

function stripFences(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  return start !== -1 && end > start ? body.slice(start, end + 1) : body.trim();
}

export async function extractWithGemini(page) {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY is not set in backend/.env');
  const model = String(process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim();
  const base = String(process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com')
    .replace(/\/+$/, '');
  const endpoint = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const requestParts = [];
  if (page.pdfBase64) {
    requestParts.push({
      inline_data: { mime_type: page.pdfMime || 'application/pdf', data: page.pdfBase64 },
    });
    requestParts.push({
      text: buildPrompt(page).replace(
        'PAGE TEXT:',
        'PAGE PDF: The attached PDF is the page. Read the relevant sections.\nPAGE TEXT:',
      ),
    });
  } else {
    requestParts.push({ text: buildPrompt(page) });
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: requestParts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: EXTRACTION_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(180_000),
  });

  const body = await resp.text();
  if (!resp.ok) throw new Error(`Gemini returned ${resp.status}: ${body.slice(0, 300)}`);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('Gemini returned an unreadable response.');
  }
  if (payload?.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked the request: ${payload.promptFeedback.blockReason}`);
  }
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('Gemini returned an empty response.');
  let parsed;
  try {
    parsed = JSON.parse(stripFences(text));
  } catch {
    throw new Error(`Gemini returned non-JSON: ${text.slice(0, 300)}`);
  }

  // Emails: AI-extracted + deterministic scan, preferring the company's own domain.
  const website = parsed.website || '';
  const aiEmails = Array.isArray(parsed.company_emails) ? parsed.company_emails : [];
  let emails = finalizeEmails(aiEmails, extractEmailsFromText(page.text || ''), website);
  let emailSource = emails.length ? 'report' : '';
  if (!emails.length && website) {
    try {
      const webEmails = await findWebsiteEmails(website, { companyName: parsed.company_name });
      if (webEmails.length) {
        emails = webEmails;
        emailSource = 'website';
      }
    } catch {
      // best-effort enrichment
    }
  }
  parsed.company_emails = emails;
  if (emailSource) parsed.email_source = emailSource;
  return parsed;
}

// ---------------------------------------------------------------------------
// Company email discovery (public addresses only, never guessed)
// ---------------------------------------------------------------------------

const EMAIL_TOKEN_RE = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+/gi;
const BAD_EMAIL_RE =
  /(example\.com|example\.org|domain\.com|yourdomain\.com|sentry\.io|wixpress\.com|linktr\.ee|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|youtube\.com|google\.com|gstatic\.com)$|\.(png|jpg|jpeg|gif|webp|svg|css|js|ico|woff2?|ttf|eot)$/i;
const BAD_EMAIL_LOCAL_RE = /^(noreply|no-reply|donotreply|do-not-reply|postmaster|webmaster|abuse|privacy|legal)$/i;
const CSR_ROLE_RE = /(csr|corporate|sustainab|esg|company.?secretar|secretarial|investor|foundation|giving|partnership|community|social|communications|info|contact|admin)/i;
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.in',
  'ymail.com',
  'rediffmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'protonmail.com',
  'proton.me',
  'zoho.com',
  'zohomail.com',
  'aol.com',
]);
const COMPANY_NAME_STOPWORDS = new Set([
  'ltd',
  'limited',
  'private',
  'pvt',
  'company',
  'co',
  'the',
  'and',
  'india',
  'corporation',
  'corp',
  'incorporated',
  'inc',
  'llp',
]);

function companyTokens(companyName) {
  return String(companyName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !COMPANY_NAME_STOPWORDS.has(w));
}

/**
 * Allow same-domain addresses, plus public-provider addresses (gmail/yahoo/...)
 * found on the company's OWN website when the local part matches a company name
 * token or a role mailbox. Third-party domains (registrars, agents) are rejected.
 */
function emailAllowedOnCompanySite(email, site, companyName) {
  if (site && sameDomain(email, site)) return true;
  const domain = (email.split('@')[1] || '').toLowerCase();
  if (!PUBLIC_EMAIL_DOMAINS.has(domain)) return false;
  const local = email.split('@')[0] || '';
  if (CSR_ROLE_RE.test(local)) return true;
  return companyTokens(companyName).some((token) => local.includes(token));
}
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cleanEmail(value) {
  const email = String(value || '')
    .replace(/^mailto:/i, '')
    .split('?')[0]
    .replace(/[),.;:'"<>\[\]]+$/g, '')
    .trim()
    .toLowerCase();
  if (!email || email.length > 320 || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return null;
  if (BAD_EMAIL_RE.test(email)) return null;
  const [local] = email.split('@');
  if (BAD_EMAIL_LOCAL_RE.test(local)) return null;
  return email;
}

export function extractEmailsFromText(text) {
  const found = new Set();
  for (const token of String(text || '').split(/\s+/)) {
    if (!token.includes('@')) continue;
    const slice = token.length <= 512 ? token : token.slice(0, 512);
    EMAIL_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = EMAIL_TOKEN_RE.exec(slice)) !== null) {
      const email = cleanEmail(m[0]);
      if (email) found.add(email);
      if (EMAIL_TOKEN_RE.lastIndex === m.index) EMAIL_TOKEN_RE.lastIndex += 1;
    }
  }
  return [...found];
}

function normalizeSite(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (!host || host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
    return url;
  } catch {
    return null;
  }
}

function sameDomain(email, site) {
  if (!site) return false;
  const root = site.hostname.replace(/^www\./i, '').toLowerCase();
  const domain = email.split('@')[1] || '';
  return domain === root || domain.endsWith(`.${root}`) || root.endsWith(`.${domain}`);
}

function emailScore(email) {
  const local = email.split('@')[0] || '';
  let score = 0;
  if (CSR_ROLE_RE.test(local)) score += 3;
  if (/^(info|contact|admin)$/i.test(local)) score += 1;
  if (local.length <= 24) score += 0.5;
  return score;
}

function sortEmails(emails) {
  return [...new Set(emails)].sort((a, b) => emailScore(b) - emailScore(a) || a.localeCompare(b));
}

function finalizeEmails(aiEmails, textEmails, website) {
  const site = website ? normalizeSite(website) : null;
  const ai = (Array.isArray(aiEmails) ? aiEmails : []).map(cleanEmail).filter(Boolean);
  const fromText = (Array.isArray(textEmails) ? textEmails : []).map(cleanEmail).filter(Boolean);
  const all = [...new Set([...ai, ...fromText])];
  if (site) {
    const own = all.filter((email) => sameDomain(email, site));
    if (own.length) return sortEmails(own).slice(0, 8);
  }
  const role = all.filter((email) => CSR_ROLE_RE.test(email.split('@')[0] || ''));
  if (role.length) return sortEmails(role).slice(0, 8);
  return site ? [] : sortEmails(ai).slice(0, 5);
}

/** Emails visible in a report text, preferring the company's own domain. */
export function findCompanyEmailsInText(text, website) {
  return finalizeEmails([], extractEmailsFromText(text || ''), website || '');
}

function emailsFromHtml(html) {
  const set = new Set();
  const mailtoRe = /href\s*=\s*["']mailto:([^"'?#]+)[^"']*["']/gi;
  let m;
  while ((m = mailtoRe.exec(html)) !== null) {
    const email = cleanEmail(m[1]);
    if (email) set.add(email);
  }
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  for (const email of extractEmailsFromText(text)) set.add(email);
  return [...set];
}

/**
 * Plain https.get fallback with rejectUnauthorized:false, used ONLY for public
 * company pages when the site's TLS chain is misconfigured (common on small
 * Indian company websites - browser shows "Not secure"). No credentials sent.
 */
function insecureGetHtml(url, timeoutMs = 8000, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      reject(new Error('bad url'));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error('not https'));
      return;
    }
    const req = https.get(
      parsed,
      {
        rejectUnauthorized: false,
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-IN,en;q=0.9',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && redirects < 5) {
          res.resume();
          const next = new URL(res.headers.location, parsed).href;
          resolve(insecureGetHtml(next, timeoutMs, redirects + 1));
          return;
        }
        const type = String(res.headers['content-type'] || '').toLowerCase();
        if (status < 200 || status >= 300 || (type && !type.includes('text/html') && !type.includes('xhtml'))) {
          res.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
          if (text.length > 1_500_000) {
            text = text.slice(0, 1_500_000);
            res.destroy();
            resolve(text);
          }
        });
        res.on('end', () => resolve(text));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const MOBILE_NUMBER_RE = /(?<!\d)(?:(?:\+|00)?91[\s\-.]?)?(?:0[\s\-.]?)?[6-9](?:[\s\-.]?\d){9}(?!\d)/g;

/** Indian mobile numbers found in text (normalised to 91XXXXXXXXXX). */
export function extractMobileNumbers(text) {
  const out = new Set();
  const src = String(text || '');
  MOBILE_NUMBER_RE.lastIndex = 0;
  let m;
  while ((m = MOBILE_NUMBER_RE.exec(src)) !== null) {
    let digits = m[0].replace(/\D/g, '');
    if (digits.startsWith('0091')) digits = digits.slice(4);
    else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
    if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
    if (digits.length === 10 && /^[6-9]/.test(digits)) out.add(`91${digits}`);
  }
  return [...out];
}

/** Best-effort scan of the company's own website: returns { emails, phones }. */
export async function findWebsiteContacts(website, options = {}) {
  const site = normalizeSite(website);
  if (!site) return [];
  const companyName = options.companyName || '';
  const fetchHtml = async (url) => {
    try {
      const resp = await fetch(url, {
        redirect: 'follow',
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-IN,en;q=0.9' },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const type = String(resp.headers.get('content-type') || '').toLowerCase();
      if (type && !type.includes('text/html') && !type.includes('xhtml')) throw new Error('not html');
      return (await resp.text()).slice(0, 1_500_000);
    } catch (err) {
      // TLS/network failure on small-company sites: retry ignoring the bad certificate chain.
      const msg = `${err?.message || ''} ${err?.cause?.code || ''} ${err?.cause?.message || ''}`;
      if (/CERT|SSL|TLS|self[- ]signed|issuer|fetch failed/i.test(msg)) {
        return insecureGetHtml(url);
      }
      throw err;
    }
  };

  let home;
  try {
    home = await fetchHtml(site.href);
  } catch {
    return [];
  }

  const emails = new Set();
  const phones = new Set();
  const addPhones = (text) => {
    for (const p of extractMobileNumbers(text || '')) phones.add(p);
  };
  const add = (list, { strict = true } = {}) => {
    for (const e of list) {
      if (!e) continue;
      // On contact/CSR/investor subpages accept every valid public email too
      // (e.g. the company's share transfer agent / registrar inbox).
      if (!strict || emailAllowedOnCompanySite(e, site, companyName)) emails.add(e);
    }
  };
  add(emailsFromHtml(home), { strict: true });
  addPhones(htmlToText(home));

  const candidates = [];
  const see = new Set([site.href.split('#')[0]]);
  const addCandidate = (raw) => {
    try {
      const abs = new URL(raw, site.href);
      if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
      if (!sameDomain(`x@${abs.hostname}`, site)) return;
      abs.hash = '';
      const key = abs.href;
      if (!see.has(key) && candidates.length < 16) {
        see.add(key);
        candidates.push(key);
      }
    } catch {
      // ignore
    }
  };
  const anchorRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi;
  let match;
  while ((match = anchorRe.exec(home)) !== null) {
    const hay = `${match[1]} ${match[2].replace(/<[^>]+>/g, ' ')}`;
    if (/(csr|corporate[-_ ]?social|sustainab|responsib|contact|investor|secretar|governance|compliance)/i.test(hay)) {
      addCandidate(match[1]);
    }
  }
  for (const path of ['/csr', '/sustainability', '/contact-us', '/contact', '/contactus.php', '/contact.php']) {
    addCandidate(path);
  }

  let fetched = 0;
  for (const url of candidates) {
    if (fetched >= 6) break;
    fetched += 1;
    try {
      const html = await fetchHtml(url);
      add(emailsFromHtml(html), { strict: false });
      addPhones(htmlToText(html));
    } catch {
      // skip unreachable page
    }
  }
  return {
    emails: pickWebsiteEmails([...emails], site, companyName),
    phones: [...phones].slice(0, 5),
  };
}

export async function findWebsiteEmails(website, options = {}) {
  return (await findWebsiteContacts(website, options)).emails;
}

function pickWebsiteEmails(emails, site, companyName) {
  const tokens = companyTokens(companyName);
  const clean = [...new Set((emails || []).filter(Boolean))];
  const score = (email) => {
    const local = email.split('@')[0] || '';
    let s = 0;
    if (site && sameDomain(email, site)) s += 10;
    if (tokens.some((token) => local.includes(token))) s += 5;
    if (CSR_ROLE_RE.test(local)) s += 4;
    return s;
  };
  return clean.sort((a, b) => score(b) - score(a) || a.localeCompare(b)).slice(0, 8);
}

/** Same as findWebsiteContacts, but through ego(lite) for JS-heavy / bot-protected sites (slower). */
export async function findWebsiteContactsViaEgo(website, options = {}) {
  const egoPath = findEgoBrowser();
  if (!egoPath) return { emails: [], phones: [] };
  const site = normalizeSite(website);
  if (!site) return { emails: [], phones: [] };
  const companyName = options.companyName || '';
  const safeFetch = async (url) => {
    try {
      return await fetchWithEgo(egoPath, url);
    } catch {
      return null;
    }
  };
  const emails = new Set();
  const phones = new Set();
  const addPage = (page, { strict = true } = {}) => {
    if (!page) return;
    for (const email of extractEmailsFromText(page.text || '')) {
      if (!strict || emailAllowedOnCompanySite(email, site, companyName)) emails.add(email);
    }
    const blob = (page.links || []).map((l) => `${l.text || ''} ${l.href || ''}`).join(' ');
    for (const email of extractEmailsFromText(blob)) {
      if (!strict || emailAllowedOnCompanySite(email, site, companyName)) emails.add(email);
    }
    for (const phone of extractMobileNumbers(`${page.text || ''} ${blob}`)) phones.add(phone);
  };

  let home;
  try {
    home = await fetchWithEgo(egoPath, site.href);
  } catch {
    return { emails: [], phones: [] };
  }
  addPage(home, { strict: true });

  const links = [];
  const seen = new Set([site.href.replace(/#.*$/, '')]);
  for (const link of home.links || []) {
    try {
      const u = new URL(link.href);
      if (!sameDomain(`x@${u.hostname}`, site)) continue;
      if (!/(csr|corporate[-_ ]?social|sustainab|responsib|contact|investor|secretar|governance|compliance)/i.test(`${u.pathname} ${link.text || ''}`)) continue;
      const key = u.href.split('#')[0];
      if (seen.has(key)) continue;
      seen.add(key);
      links.push(key);
      if (links.length >= 4) break;
    } catch {
      // ignore
    }
  }
  if (!links.length) {
    links.push(new URL('/contact-us', site.origin).href);
    links.push(new URL('/contactus.php', site.origin).href);
  }

  for (const url of links) {
    const page = await safeFetch(url);
    addPage(page, { strict: false });
  }
  return {
    emails: pickWebsiteEmails([...emails], site, companyName),
    phones: [...phones].slice(0, 5),
  };
}

export async function findWebsiteEmailsViaEgo(website, options = {}) {
  return (await findWebsiteContactsViaEgo(website, options)).emails;
}

export function slugify(url) {
  return url
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .toLowerCase();
}

export function sizeNote(page) {
  if (page.pdfBase64) return `PDF ${(Buffer.from(page.pdfBase64, 'base64').length / 1048576).toFixed(2)} MB (inline)`;
  if (page.pdfBytes) return `PDF ${(page.pdfBytes / 1048576).toFixed(2)} MB -> ${page.text.length} text chars`;
  return `${page.text.length} chars of text`;
}
