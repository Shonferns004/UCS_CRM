/**
 * CSR proof-of-concept: one URL -> structured CSR JSON.
 *
 * Usage (from anywhere):
 *   node backend/scripts/csr-proof/run.mjs [url ...]
 *   node backend/scripts/csr-proof/run.mjs --mode=ego <url>
 *   node backend/scripts/csr-proof/run.mjs --mode=http <url>
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  HERE,
  OUTPUT_DIR,
  extractWithGemini,
  fetchPage,
  findEgoBrowser,
  sizeNote,
  slugify,
} from './lib.mjs';

const DEFAULT_URLS = ['https://www.tatamotors.com/sustainability/csr/'];

const args = process.argv.slice(2);
const modeArg = args.find((a) => a.startsWith('--mode='));
const mode = modeArg ? modeArg.split('=')[1] : 'auto';
const urls = args.filter((a) => !a.startsWith('--'));
const targets = urls.length ? urls : DEFAULT_URLS;

async function processUrl(url) {
  const egoPath = findEgoBrowser();
  const isPdfUrl = /\.pdf(\?|$)/i.test(url);
  const useEgo = !isPdfUrl && (mode === 'ego' || (mode === 'auto' && Boolean(egoPath)));
  console.log(
    useEgo
      ? `[1/3] Fetching with ego(lite): ${url}`
      : `[1/3] Fetching with plain HTTP (${isPdfUrl ? 'PDF' : 'ego-browser not found'}): ${url}`,
  );
  const page = await fetchPage(url, { mode, egoPath });
  console.log(`      "${page.title}" — ${sizeNote(page)} [${page.fetchMode}]`);

  console.log('[2/3] Extracting CSR fields with Gemini...');
  const extracted = await extractWithGemini(page);

  console.log('[3/3] Saving result...');
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = path.join(OUTPUT_DIR, `${slugify(url)}-${stamp}.json`);
  const record = {
    fetchedAt: new Date().toISOString(),
    sourceUrl: url,
    fetchMode: page.fetchMode,
    pageTitle: page.title,
    extracted,
  };
  fs.writeFileSync(outFile, JSON.stringify(record, null, 2));
  console.log(`      Saved: ${outFile}`);
  console.log(JSON.stringify(extracted, null, 2));
}

for (const url of targets) {
  try {
    await processUrl(url);
  } catch (err) {
    console.error(`FAILED ${url}: ${err.message}`);
    process.exitCode = 1;
  }
}
