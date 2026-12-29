/**
 * Automatic CSR report discovery — no manual seeds.
 *
 * Runs DuckDuckGo HTML searches (through ego(lite)) built from the NGO profile
 * sectors, extracts direct PDF results, filters out aggregator/publication
 * PDFs, extracts CSR fields with Gemini and upserts output/index.json.
 *
 * Usage:
 *   node backend/scripts/csr-proof/auto.mjs
 *   node backend/scripts/csr-proof/auto.mjs --max-companies=2 --max-queries=2
 *   node backend/scripts/csr-proof/auto.mjs --query="CSR annual report 2024-25 skill development filetype:pdf India"
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  HERE,
  OUTPUT_DIR,
  extractWithGemini,
  fetchPage,
  fetchWithHttp,
  findEgoBrowser,
  sizeNote,
  slugify,
} from './lib.mjs';

function parseArgs(argv) {
  const opts = {
    maxCompanies: 2,
    maxQueries: 3,
    profile: path.join(HERE, 'ngo-profile.json'),
    queries: [],
    dryRun: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--max-companies=')) opts.maxCompanies = Math.max(1, Number(arg.split('=')[1]) || 1);
    else if (arg.startsWith('--max-queries=')) opts.maxQueries = Math.max(1, Number(arg.split('=')[1]) || 1);
    else if (arg.startsWith('--profile=')) opts.profile = path.resolve(arg.split('=')[1]);
    else if (arg.startsWith('--query=')) opts.queries.push(arg.slice('--query='.length));
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

const AGGREGATOR_RE =
  /(factbook|handbook|survey|directory|landscape|guide|journal|magazine|toolkit|tool-kit|whitepaper|white-paper|newsletter)/i;
const CSR_RE = /(csr|corporate[-_ ]?social|sustainability|brsr|annual[-_ ]?report)/i;

function loadProfile() {
  try {
    const profile = JSON.parse(fs.readFileSync(opts.profile, 'utf8'));
    return {
      sectors: Array.isArray(profile.sectors) ? profile.sectors.filter(Boolean) : [],
      states: Array.isArray(profile.states) ? profile.states.filter(Boolean) : [],
    };
  } catch {
    return { sectors: [], states: [] };
  }
}

function buildQueries() {
  if (opts.queries.length) return opts.queries.slice(0, opts.maxQueries);
  const { sectors, states } = loadProfile();
  const candidates = [
    'annual CSR report 2024-25 filetype:pdf India',
    'annual report on CSR activities 2024-25 filetype:pdf India',
    'corporate social responsibility annual report 2023-24 filetype:pdf India',
    'CSR annual report FY 2024-25 company filetype:pdf India',
  ];
  for (const sector of sectors) {
    candidates.push(`CSR annual report 2024-25 ${sector} filetype:pdf India`);
  }
  for (const sector of sectors) {
    candidates.push(`CSR report 2023-24 ${sector} filetype:pdf India`);
  }
  for (const state of states) {
    candidates.push(`CSR annual report 2024-25 ${state} filetype:pdf India`);
  }
  for (const sector of sectors.slice(0, 3)) {
    candidates.push(`"annual report on CSR activities" ${sector} 2024-25 pdf India`);
  }
  const unique = [...new Set(candidates)];
  return unique.slice(0, opts.maxQueries);
}

const ATTEMPTED_FILE = path.join(OUTPUT_DIR, 'attempted.json');

function loadAttempted() {
  try {
    const data = JSON.parse(fs.readFileSync(ATTEMPTED_FILE, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function markAttempted(attempted, url, reason) {
  attempted[url] = { reason: String(reason || '').slice(0, 240), at: new Date().toISOString() };
  try {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(ATTEMPTED_FILE, JSON.stringify(attempted, null, 2));
  } catch {
    // best effort
  }
}

function loadIndex() {
  const file = path.join(OUTPUT_DIR, 'index.json');
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function upsertIndex(record) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = path.join(OUTPUT_DIR, 'index.json');
  const arr = loadIndex().filter((r) => r.sourceUrl !== record.sourceUrl);
  arr.push(record);
  fs.writeFileSync(file, JSON.stringify(arr, null, 2));
  return arr.length;
}

function decodeDdgHref(href) {
  try {
    const u = new URL(href);
    if (/duckduckgo\.com$/i.test(u.hostname) && u.pathname.startsWith('/l/')) {
      const target = u.searchParams.get('uddg');
      if (target) return decodeURIComponent(target);
    }
    return href;
  } catch {
    return null;
  }
}

function cleanTitle(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^PDF\s*/i, '')
    .trim();
}

function scorePdfUrl(url, title) {
  let hay;
  try {
    hay = `${decodeURIComponent(url)} ${title}`.toLowerCase();
  } catch {
    hay = `${url} ${title}`.toLowerCase();
  }
  let score = 0;
  if (/csr|corporate[-_ ]?social/.test(hay)) score += 5;
  if (/annual[-_ ]?report/.test(hay)) score += 3;
  if (/sustainability|esg|brsr|integrated/.test(hay)) score += 2;
  if (/report/.test(hay)) score += 1;
  const years = (hay.match(/20(?:1\d|2\d)/g) || []).map(Number);
  if (years.length) score += Math.max(...years) - 2020;
  if (AGGREGATOR_RE.test(hay)) score -= 10;
  if (/(policy|guideline|charter|notice|resolution|agm|voting|appointment|financial[-_ ]?result)/.test(hay)) score -= 5;
  return score;
}

async function searchPdfs(query, egoPath) {
  const searchUrl = 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query);
  console.log(`\n[search] ${query}`);
  const page = await fetchPage(searchUrl, { mode: 'ego', egoPath });
  console.log(`         ${page.links.length} links from "${page.title}"`);
  const byUrl = new Map();
  for (const link of page.links || []) {
    const decoded = decodeDdgHref(link.href || '');
    if (!decoded || !/^https?:\/\//i.test(decoded)) continue;
    if (!/\.pdf(\?|#|$)/i.test(decoded)) continue;
    const clean = decoded.split('#')[0];
    const title = cleanTitle(link.text);
    const prev = byUrl.get(clean);
    if (!prev || (title && !/^https?:\/\//i.test(title) && title.length > (prev.title || '').length)) {
      byUrl.set(clean, { url: clean, title: title || prev?.title || '' });
    }
  }
  const results = [...byUrl.values()].map((r) => ({
    ...r,
    score: scorePdfUrl(r.url, r.title),
    query,
    searchUrl,
  }));
  results.sort((a, b) => b.score - a.score);
  for (const r of results.slice(0, 6)) {
    console.log(`   ${String(r.score).padStart(4)}  ${r.url.slice(0, 130)}`);
  }
  return results;
}

async function main() {
  const egoPath = findEgoBrowser();
  if (!egoPath) {
    console.error('ego(lite) is required for automatic search discovery (DuckDuckGo blocks plain HTTP).');
    process.exitCode = 1;
    return;
  }

  const queries = buildQueries();
  console.log(`Queries (${queries.length}):`);
  for (const q of queries) console.log(`  - ${q}`);

  const all = [];
  for (const query of queries) {
    try {
      const results = await searchPdfs(query, egoPath);
      all.push(...results);
    } catch (err) {
      console.error(`search failed for "${query}": ${err.message}`);
    }
  }

  // Merge by URL, keep best score/title; skip existing index entries, attempted URLs and aggregator PDFs.
  const existing = new Set(loadIndex().map((r) => r.sourceUrl));
  const attempted = loadAttempted();
  const attemptedCount = Object.keys(attempted).length;
  const byUrl = new Map();
  for (const r of all) {
    const prev = byUrl.get(r.url);
    if (!prev || r.score > prev.score) byUrl.set(r.url, r);
  }
  const candidates = [...byUrl.values()]
    .filter((r) => !existing.has(r.url))
    .filter((r) => !attempted[r.url])
    .filter((r) => r.score > 0 && !AGGREGATOR_RE.test(`${r.url} ${r.title}`))
    .sort((a, b) => b.score - a.score);

  console.log(
    `\n[candidates] ${candidates.length} usable PDF results (after filters/dedupe; ${existing.size} indexed, ${attemptedCount} previously skipped)`,
  );
  if (!candidates.length) {
    console.log('Nothing new to extract.');
    return;
  }

  if (opts.dryRun) {
    for (const c of candidates.slice(0, 20)) {
      console.log(`  ${String(c.score).padStart(4)}  ${c.url}`);
    }
    return;
  }

  let extractedCount = 0;
  let attemptNo = 0;
  for (const candidate of candidates) {
    if (extractedCount >= opts.maxCompanies) break;
    attemptNo += 1;
    console.log(`\n[extract ${attemptNo}] ${candidate.url}`);
    console.log(`            title: ${candidate.title || '(none)'}`);
    try {
      const pdfPage = await fetchWithHttp(candidate.url);
      console.log(`            ${sizeNote(pdfPage)} [${pdfPage.fetchMode}]`);
      const extracted = await extractWithGemini(pdfPage);
      if (!extracted.company_name) {
        markAttempted(attempted, candidate.url, 'no company name extracted');
        console.log('            SKIPPED: no company name extracted');
        continue;
      }
      if (AGGREGATOR_RE.test(`${extracted.company_name} ${extracted.csr_focus_summary || ''}`)) {
        markAttempted(attempted, candidate.url, `aggregator: ${extracted.company_name}`);
        console.log(`            SKIPPED: looks like an aggregator/publication (${extracted.company_name})`);
        continue;
      }
      const record = {
        fetchedAt: new Date().toISOString(),
        companySeed: extracted.company_name,
        seedUrl: null,
        discoveredFrom: candidate.searchUrl,
        discoveredVia: `duckduckgo: ${candidate.query}`,
        sourceUrl: candidate.url,
        fetchMode: pdfPage.fetchMode,
        pageTitle: pdfPage.title,
        resultTitle: candidate.title || null,
        extracted,
      };
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const outFile = path.join(OUTPUT_DIR, `${slugify(candidate.url)}-${stamp}.json`);
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(record, null, 2));
      const total = upsertIndex(record);
      extractedCount += 1;
      const spend =
        extracted.csr_spend_inr != null ? `₹${(extracted.csr_spend_inr / 1e7).toFixed(2)} cr` : 'not stated';
      console.log(
        `            OK: ${extracted.company_name} | ${extracted.financial_year || 'FY?'} | CSR spend ${spend} | sectors: ${(extracted.sectors || []).slice(0, 4).join(', ') || 'n/a'} | index: ${total}`,
      );
    } catch (err) {
      markAttempted(attempted, candidate.url, err.message);
      console.error(`            SKIPPED: ${err.message}`);
    }
  }

  console.log(
    `\nDone. Extracted ${extractedCount} new company report(s); skipped ${attemptNo - extractedCount} attempted PDF(s). Index: ${path.join(OUTPUT_DIR, 'index.json')}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
