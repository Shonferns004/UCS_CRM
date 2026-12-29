/**
 * CSR discovery proof-of-concept.
 *
 * For each company seed: open its CSR / investor page (ego(lite) or HTTP),
 * follow a few related CSR/sustainability links, rank the PDF links found
 * (annual CSR reports first), download the top PDFs and extract CSR fields
 * with Gemini, then update output/index.json for ranking.
 *
 * Usage (from anywhere):
 *   node backend/scripts/csr-proof/discover.mjs
 *   node backend/scripts/csr-proof/discover.mjs --mode=ego --max-pdfs=1
 *   node backend/scripts/csr-proof/discover.mjs --seed-file=seeds.json --dry-run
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
    mode: 'auto',
    maxPdfs: 1,
    follow: 1,
    seedFile: path.join(HERE, 'seeds.json'),
    dryRun: false,
    only: null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--mode=')) opts.mode = arg.split('=')[1];
    else if (arg.startsWith('--max-pdfs=')) opts.maxPdfs = Math.max(1, Number(arg.split('=')[1]) || 1);
    else if (arg.startsWith('--follow=')) opts.follow = Math.max(0, Number(arg.split('=')[1]) || 0);
    else if (arg.startsWith('--seed-file=')) opts.seedFile = path.resolve(arg.split('=')[1]);
    else if (arg.startsWith('--only=')) opts.only = arg.split('=')[1].toLowerCase();
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

function loadSeeds() {
  const raw = fs.readFileSync(opts.seedFile, 'utf8');
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('seeds.json must be an array of { company, urls }');
  return list
    .filter((s) => s && typeof s.company === 'string' && Array.isArray(s.urls) && s.urls.length)
    .filter((s) => !opts.only || s.company.toLowerCase().includes(opts.only));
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

const PDF_RE = /\.pdf(\?|#|$)/i;
const FOLLOW_RE = /(csr|corporate[- ]?social|sustainability|brsr|esg|annual[- ]?report|investor)/i;
const NON_REPORT_RE = /(policy|guideline|charter|composition|committee)/i;
const OTHER_PDF_RE = /(resolution|notice|agm|voting|appointment|financial[- ]?result|transcript|presentation|proposal)/i;

function scorePdf(href, anchorText) {
  let hay;
  try {
    hay = `${decodeURIComponent(href)} ${anchorText || ''}`.toLowerCase();
  } catch {
    hay = `${href} ${anchorText || ''}`.toLowerCase();
  }
  let score = 0;
  if (/csr|corporate[-_ ]?social/.test(hay)) score += 6;
  if (/annual[-_ ]?report/.test(hay)) score += 3;
  if (/sustainability|esg|brsr|integrated/.test(hay)) score += 2;
  if (/report/.test(hay)) score += 1;
  if (NON_REPORT_RE.test(hay)) score -= 5;
  if (OTHER_PDF_RE.test(hay)) score -= 4;
  const years = (hay.match(/20(?:1\d|2\d)/g) || []).map(Number);
  if (years.length) score += Math.max(...years) - 2020;
  return score;
}

function collectCandidates(pages) {
  const map = new Map(); // href -> { href, text, foundOn, score }
  for (const { page, pageUrl } of pages) {
    for (const link of page.links || []) {
      if (!link || !link.href || !PDF_RE.test(link.href)) continue;
      const href = link.href.split('#')[0];
      if (map.has(href)) continue;
      map.set(href, {
        href,
        text: (link.text || '').trim(),
        foundOn: pageUrl,
        score: scorePdf(href, link.text || ''),
      });
    }
  }
  return [...map.values()].sort((a, b) => b.score - a.score || b.href.localeCompare(a.href));
}

function followLinks(pages, limit) {
  if (limit <= 0) return [];
  const seen = new Set(pages.map((p) => p.pageUrl));
  const picked = [];
  for (const { page } of pages) {
    for (const link of page.links || []) {
      if (picked.length >= limit) return picked;
      if (!link || !link.href) continue;
      if (PDF_RE.test(link.href)) continue;
      if (seen.has(link.href)) continue;
      let origin;
      try {
        origin = new URL(link.href).origin;
      } catch {
        continue;
      }
      const baseOrigin = new URL(page.url || '').origin;
      if (origin !== baseOrigin) continue;
      if (!FOLLOW_RE.test(`${link.href} ${link.text || ''}`)) continue;
      if (NON_REPORT_RE.test(`${link.href} ${link.text || ''}`)) continue;
      seen.add(link.href);
      picked.push({ url: link.href, from: page.url });
    }
  }
  return picked;
}

async function discoverCompany(seed, egoPath) {
  console.log(`\n=== ${seed.company} ===`);
  const pages = [];
  for (const url of seed.urls) {
    try {
      console.log(`[fetch] ${url}`);
      const page = await fetchPage(url, { mode: opts.mode, egoPath });
      console.log(`        "${page.title}" — ${sizeNote(page)} [${page.fetchMode}], ${page.links.length} links`);
      pages.push({ page, pageUrl: url });
    } catch (err) {
      console.error(`        FAILED ${url}: ${err.message}`);
    }
  }
  if (!pages.length) return { company: seed.company, extracted: 0, failed: true };

  const toFollow = followLinks(pages, opts.follow);
  for (const item of toFollow) {
    try {
      console.log(`[follow] ${item.url}`);
      const page = await fetchPage(item.url, { mode: opts.mode, egoPath });
      console.log(`         "${page.title}" — ${page.links.length} links`);
      pages.push({ page, pageUrl: item.url });
    } catch (err) {
      console.error(`         FAILED ${item.url}: ${err.message}`);
    }
  }

  const candidates = collectCandidates(pages);
  console.log(`[candidates] ${candidates.length} PDF links`);
  for (const c of candidates.slice(0, 6)) {
    console.log(`   ${String(c.score).padStart(3)}  ${c.href}`);
  }
  if (!candidates.length) {
    console.log('   No PDF links found.');
    return { company: seed.company, extracted: 0 };
  }

  if (opts.dryRun) {
    return { company: seed.company, extracted: 0, dryRun: true, candidates: candidates.length };
  }

  let extractedCount = 0;
  for (const candidate of candidates) {
    if (extractedCount >= opts.maxPdfs) break;
    console.log(`\n[extract] ${candidate.href}`);
    try {
      const pdfPage = await fetchWithHttp(candidate.href);
      console.log(`          ${sizeNote(pdfPage)} [${pdfPage.fetchMode}]`);
      const extracted = await extractWithGemini(pdfPage);
      const record = {
        fetchedAt: new Date().toISOString(),
        companySeed: seed.company,
        seedUrl: seed.urls[0],
        discoveredFrom: candidate.foundOn,
        sourceUrl: candidate.href,
        fetchMode: pdfPage.fetchMode,
        pageTitle: pdfPage.title,
        extracted,
      };
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const outFile = path.join(OUTPUT_DIR, `${slugify(candidate.href)}-${stamp}.json`);
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(record, null, 2));
      const total = upsertIndex(record);
      extractedCount += 1;
      const e = extracted;
      const spend = e.csr_spend_inr != null ? `₹${(e.csr_spend_inr / 1e7).toFixed(2)} cr` : 'not stated';
      console.log(
        `          OK: ${e.company_name || seed.company} | ${e.financial_year || 'FY?'} | CSR spend ${spend} | sectors: ${(e.sectors || []).slice(0, 4).join(', ') || 'n/a'}`,
      );
      console.log(`          Saved ${path.basename(outFile)}; index now has ${total} companies`);
    } catch (err) {
      console.error(`          SKIPPED: ${err.message}`);
    }
  }
  return { company: seed.company, extracted: extractedCount, candidates: candidates.length };
}

async function main() {
  const egoPath = findEgoBrowser();
  if (opts.mode !== 'http' && !egoPath) {
    console.log('ego-browser not found; falling back to plain HTTP for HTML pages.');
  }
  const seeds = loadSeeds();
  console.log(`Seeds: ${seeds.length} from ${opts.seedFile}`);
  const summary = [];
  for (const seed of seeds) {
    try {
      summary.push(await discoverCompany(seed, egoPath));
    } catch (err) {
      console.error(`FAILED ${seed.company}: ${err.message}`);
      summary.push({ company: seed.company, extracted: 0, failed: true });
    }
  }
  console.log('\n=== Summary ===');
  for (const s of summary) {
    console.log(
      `${s.company}: ${s.extracted} extracted${s.candidates != null ? ` (${s.candidates} candidates)` : ''}${s.failed ? ' [failed]' : ''}`,
    );
  }
  console.log(`Index: ${path.join(OUTPUT_DIR, 'index.json')}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
