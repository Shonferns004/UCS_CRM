/**
 * Rank extracted CSR companies against an NGO profile (CLI on output/index.json).
 *
 * Usage:
 *   node backend/scripts/csr-proof/rank.mjs
 *   node backend/scripts/csr-proof/rank.mjs --profile=ngo-profile.json --top=10
 *
 * Reads output/index.json (written by auto.mjs / discover.mjs) and writes output/ranked.json.
 * The same scoring logic is served in the CRM API (backend/src/csr/ranking.js).
 */

import fs from 'node:fs';
import path from 'node:path';
import { HERE, OUTPUT_DIR } from './lib.mjs';
import { formatInr, scoreReport } from '../../src/csr/ranking.js';

function parseArgs(argv) {
  const opts = {
    profile: path.join(HERE, 'ngo-profile.json'),
    index: path.join(OUTPUT_DIR, 'index.json'),
    top: 20,
  };
  for (const arg of argv) {
    if (arg.startsWith('--profile=')) opts.profile = path.resolve(arg.split('=')[1]);
    else if (arg.startsWith('--index=')) opts.index = path.resolve(arg.split('=')[1]);
    else if (arg.startsWith('--top=')) opts.top = Math.max(1, Number(arg.split('=')[1]) || 20);
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));

function main() {
  if (!fs.existsSync(opts.index)) {
    console.error(`No index found at ${opts.index}. Run auto.mjs or discover.mjs first.`);
    process.exitCode = 1;
    return;
  }
  const index = JSON.parse(fs.readFileSync(opts.index, 'utf8'));
  if (!Array.isArray(index) || !index.length) {
    console.error('Index is empty. Run auto.mjs or discover.mjs first.');
    process.exitCode = 1;
    return;
  }
  const profile = JSON.parse(fs.readFileSync(opts.profile, 'utf8'));

  const ranked = index
    .map((record) => {
      const e = record.extracted || {};
      const { score, reasons, matchedSectors, matchedStates } = scoreReport(e, profile);
      return {
        score,
        company_name: e.company_name || record.companySeed || 'Unknown',
        financial_year: e.financial_year || null,
        csr_spend_inr: e.csr_spend_inr ?? null,
        csr_spend: formatInr(e.csr_spend_inr),
        sectors: e.sectors || [],
        states: e.states || [],
        matched_sectors: matchedSectors,
        matched_states: matchedStates,
        confidence: e.confidence ?? null,
        source_url: record.sourceUrl,
        discovered_from: record.discoveredFrom || record.seedUrl || null,
        reasons,
        extracted: e,
      };
    })
    .sort((a, b) => b.score - a.score);

  const top = ranked.slice(0, opts.top);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const outFile = path.join(OUTPUT_DIR, 'ranked.json');
  fs.writeFileSync(
    outFile,
    JSON.stringify({ generatedAt: new Date().toISOString(), profile, profileFile: opts.profile, ranked: top }, null, 2),
  );

  console.log(
    `Profile: ${profile.ngo_name || '(unnamed)'} | sectors: ${(profile.sectors || []).join(', ') || 'any'} | states: ${(profile.states || []).join(', ') || 'any'}`,
  );
  console.log('');
  for (const r of top) {
    console.log(`${String(r.score).padStart(5)}  ${r.company_name} | ${r.financial_year || 'FY?'} | ${r.csr_spend}`);
    console.log(`       sectors: ${r.sectors.slice(0, 5).join(', ') || 'n/a'}`);
    console.log(`       ${r.reasons.join(' • ')}`);
    console.log(`       source: ${r.source_url}`);
  }
  console.log(`\nRanked list saved: ${outFile}`);
}

main();
