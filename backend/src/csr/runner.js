/**
 * Local CSR discovery runner + optional scheduler.
 *
 * Spawns backend/scripts/csr-proof/auto.mjs (which drives ego(lite) and Gemini)
 * and syncs its output/index.json into csr_reports when it finishes.
 */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import { syncIndexToDb } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, '../..');
const AUTO_SCRIPT = path.resolve(BACKEND_DIR, 'scripts/csr-proof/auto.mjs');
const MAX_LOG_LINES = 250;
const MAX_RUNTIME_MS = 3 * 60 * 60 * 1000; // large batches (up to 100 PDFs) can take a while

let currentJob = null;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pushLine(job, line) {
  if (!line) return;
  for (const part of String(line).split(/\r?\n/)) {
    const trimmed = part.trimEnd();
    if (!trimmed) continue;
    job.log.push(trimmed);
    if (job.log.length > MAX_LOG_LINES) job.log.splice(0, job.log.length - MAX_LOG_LINES);
  }
}

export function getDiscoveryJob() {
  if (!currentJob) return { status: 'idle', log: [] };
  return { ...currentJob, log: [...currentJob.log] };
}

export function startDiscovery({ maxQueries, maxCompanies } = {}) {
  if (currentJob && currentJob.status === 'running') {
    return { started: false, job: getDiscoveryJob() };
  }

  const queries = clampInt(maxQueries, 2, 1, 25);
  const companies = clampInt(maxCompanies, 2, 1, 100);
  const job = {
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    maxQueries: queries,
    maxCompanies: companies,
    log: [],
    error: null,
    synced: null,
  };
  currentJob = job;
  pushLine(job, `Starting CSR discovery (max-queries=${queries}, max-companies=${companies})...`);

  const child = spawn(
    process.execPath,
    [AUTO_SCRIPT, `--max-queries=${queries}`, `--max-companies=${companies}`],
    {
      cwd: BACKEND_DIR,
      env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'development' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let finished = false;
  const timer = setTimeout(() => {
    if (finished) return;
    pushLine(job, 'Discovery timed out after 3 hours; stopping.');
    try {
      child.kill();
    } catch {
      // ignore
    }
  }, MAX_RUNTIME_MS);

  child.stdout.on('data', (chunk) => pushLine(job, chunk.toString()));
  child.stderr.on('data', (chunk) => pushLine(job, chunk.toString()));

  child.on('error', (err) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    job.status = 'failed';
    job.error = `Failed to start discovery: ${err.message}`;
    job.finishedAt = new Date().toISOString();
  });

  child.on('close', async (code) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (code === 0) {
      try {
        const result = await syncIndexToDb();
        job.synced = result;
        job.status = 'done';
        pushLine(job, `Synced ${result.synced} report(s); ${result.total} total in database.`);
      } catch (err) {
        job.status = 'failed';
        job.error = `Discovery finished but syncing to the database failed: ${err.message}`;
      }
    } else {
      job.status = 'failed';
      job.error = `Discovery exited with code ${code}.`;
    }
    job.finishedAt = new Date().toISOString();
  });

  return { started: true, job: getDiscoveryJob() };
}

const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

/**
 * Optional automatic schedule. Off unless CSR_AUTO_ENABLED is truthy.
 * CSV of http(s):// URLs found in discovery output are never trusted; only the
 * fixed auto.mjs script is run. CSR_AUTO_CRON defaults to weekly Monday 06:00.
 */
export function startCsrScheduler() {
  if (!TRUTHY.has(String(process.env.CSR_AUTO_ENABLED || '').toLowerCase())) return;
  const expression = String(process.env.CSR_AUTO_CRON || '0 6 * * 1').trim();
  if (!cron.validate(expression)) {
    console.warn(`[csr] invalid CSR_AUTO_CRON "${expression}"; scheduler not started.`);
    return;
  }
  const maxQueries = clampInt(process.env.CSR_AUTO_MAX_QUERIES, 2, 1, 25);
  const maxCompanies = clampInt(process.env.CSR_AUTO_MAX_COMPANIES, 2, 1, 100);
  cron.schedule(expression, () => {
    const { started } = startDiscovery({ maxQueries, maxCompanies });
    if (started) console.log(`[csr] scheduled discovery started (max-queries=${maxQueries}, max-companies=${maxCompanies})`);
  });
  console.log(`[csr] automatic discovery scheduled: "${expression}"`);
}
