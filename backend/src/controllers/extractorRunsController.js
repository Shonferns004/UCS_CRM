import db from '../config/db.js';
import { extractorOwnerScope, ownerIdOf } from '../utils/socialAccess.js';
import { parseJobLines, isAutoSite, AUTO_MAX_JOBS } from '../extractor/jobUrls.js';
import { text, WORKSPACE } from '../extractor/ingest.js';

/**
 * CRM-side capture runs.
 *
 * The operator queues searches here; the installed Chrome extension claims the
 * run, drives Map/Bing tabs, and posts per-job progress back. The capture still
 * happens in a real browser (the sites block server-side scraping), but nobody
 * has to leave the CRM to start or watch it.
 */

const STALE_AFTER_SECONDS = 180;
const ONLINE_WINDOW_SECONDS = 120;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function newRunId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normaliseSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    scrollSteps: clampInt(source.scrollSteps, 40, 0, 60),
    settleMs: clampInt(source.settleMs, 2500, 500, 15000),
    gapMs: clampInt(source.gapMs, 8000, 4000, 60000),
    deepMaps: source.deepMaps !== false,
    activeTab: source.activeTab === true,
    targetPhones: clampInt(source.targetPhones, 0, 0, 10000),
    targetEmails: clampInt(source.targetEmails, 0, 0, 10000),
    ultimateScroll: source.ultimateScroll === true,
    aiGenerate: source.aiGenerate === true,
    aiBatchSize: clampInt(source.aiBatchSize, 5, 1, 10),
    autoResume: source.autoResume !== false,
  };
}

function mapRun(row) {
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    raw: row.raw,
    site: row.site,
    region: row.region,
    folderId: row.folder_id || null,
    settings: row.settings || {},
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    deviceId: row.device_id,
    cancelRequested: Boolean(row.cancel_requested),
    totalJobs: row.total_jobs,
    doneJobs: row.done_jobs,
    rowsCaptured: row.rows_captured,
    phonesCaptured: row.phones_captured,
    emailsCaptured: row.emails_captured || 0,
    message: row.message,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    claimedAt: row.claimed_at,
    heartbeatAt: row.heartbeat_at,
  };
}

function mapJob(row) {
  return {
    position: row.position,
    site: row.site,
    label: row.label,
    url: row.url,
    status: row.status,
    rows: row.rows,
    phones: row.phones,
    emails: row.emails || 0,
    duplicates: row.duplicates,
    batchIds: row.batch_ids || [],
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

async function loadRun(runId) {
  const run = await db._pool.query('SELECT * FROM extractor_capture_runs WHERE id = $1', [runId]);
  if (!run.rows[0]) return null;
  const jobs = await db._pool.query(
    'SELECT * FROM extractor_capture_run_jobs WHERE run_id = $1 ORDER BY position ASC',
    [runId],
  );
  return { run: run.rows[0], jobs: jobs.rows.map(mapJob) };
}

async function touchDevice(deviceId, userId, userAgent) {
  if (!deviceId) return;
  await db._pool.query(
    `INSERT INTO extractor_extension_devices (device_id, user_id, user_agent, last_seen_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (device_id) DO UPDATE SET
       user_id = COALESCE(EXCLUDED.user_id, extractor_extension_devices.user_id),
       user_agent = COALESCE(EXCLUDED.user_agent, extractor_extension_devices.user_agent),
       last_seen_at = NOW()`,
    [deviceId, userId ? String(userId) : null, userAgent ? String(userAgent).slice(0, 300) : null],
  );
}

/** A claim whose heartbeat went quiet (Chrome closed/crashed) becomes runnable again. */
async function requeueStale(client) {
  await client.query(
    `UPDATE extractor_capture_runs
        SET status = 'queued', device_id = NULL, claimed_at = NULL, heartbeat_at = NULL,
            message = 'The extension stopped reporting; the run was queued again.'
      WHERE status IN ('claimed', 'running')
        AND COALESCE(heartbeat_at, claimed_at) < NOW() - ($1 || ' seconds')::interval`,
    [String(STALE_AFTER_SECONDS)],
  );
}

// ---------------------------------------------------------------------------
// Panel endpoints
// ---------------------------------------------------------------------------

export const createRun = async (req, res) => {
  const site = text(req.body?.site, 20) || 'google_maps';
  if (!isAutoSite(site)) {
    return res.status(400).json({ message: 'Pick a source: google_maps, bing_search or custom.' });
  }

  const raw = String(req.body?.raw ?? '').trim();
  if (!raw) return res.status(400).json({ message: 'Add at least one search (one per line).' });

  const region = text(req.body?.region, 500) || '';
  const settings = normaliseSettings(req.body?.settings);
  const parsed = parseJobLines(raw, site, region);

  const ownerScope = await extractorOwnerScope(req.user);
  const rawFolderId = text(req.body?.folderId, 64);
  let folderId = null;
  if (rawFolderId && UUID_RE.test(rawFolderId)) {
    const folderParams = [rawFolderId, WORKSPACE];
    let ownerClause = '';
    if (ownerScope) {
      folderParams.push(ownerScope);
      ownerClause = ` AND owner_user_id = $${folderParams.length}`;
    }
    const found = await db._pool.query(
      `SELECT id FROM extractor_folders WHERE id = $1 AND workspace_id = $2${ownerClause}`,
      folderParams,
    );
    if (found.rows.length) folderId = rawFolderId;
  }

  if (parsed.jobs.length === 0) {
    return res.status(400).json({
      message: parsed.errors[0] || 'No usable searches were found in that list.',
      errors: parsed.errors,
    });
  }

  const id = newRunId();
  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO extractor_capture_runs
         (id, workspace_id, requested_by, requested_by_name, status, raw, site, region,
          folder_id, settings, total_jobs, message)
       VALUES ($1, $2, $3, $4, 'queued', $5, $6, $7, $8, $9::jsonb, $10, $11)`,
      [
        id,
        WORKSPACE,
        ownerIdOf(req.user),
        text(req.user?.name || req.user?.email || req.user?.username, 120),
        raw.slice(0, 8000),
        site,
        region,
        folderId,
        JSON.stringify(settings),
        parsed.jobs.length,
        'Waiting for the extension to pick this up.',
      ],
    );

    const chunkSize = 1000;
    for (let start = 0; start < parsed.jobs.length; start += chunkSize) {
      const chunk = parsed.jobs.slice(start, start + chunkSize);
      const values = [];
      const placeholders = [];
      let i = 1;
      chunk.forEach((job, offset) => {
        placeholders.push(`($${i++}, $${i++}, $${i++}, $${i++}, $${i++}, 'pending')`);
        values.push(id, start + offset, job.site, job.label, job.url);
      });
      await client.query(
        `INSERT INTO extractor_capture_run_jobs (run_id, position, site, label, url, status)
         VALUES ${placeholders.join(', ')}`,
        values,
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* dead connection */ }
    throw err;
  } finally {
    client.release();
  }

  const fresh = await loadRun(id);
  return res.status(201).json({
    run: mapRun(fresh.run),
    jobs: fresh.jobs,
    errors: parsed.errors,
  });
};

export const listRuns = async (req, res) => {
  const limit = clampInt(req.query.limit, 30, 1, 100);
  const ownerScope = await extractorOwnerScope(req.user);
  const runs = await db._pool.query(
    `SELECT * FROM extractor_capture_runs
      WHERE ($2::text IS NULL OR requested_by = $2)
      ORDER BY created_at DESC LIMIT $1`,
    [limit, ownerScope],
  );
  const devices = await db._pool.query(
    `SELECT device_id, user_id, user_agent, last_seen_at,
            (last_seen_at > NOW() - ($1 || ' seconds')::interval) AS online
       FROM extractor_extension_devices
      WHERE ($2::text IS NULL OR user_id = $2)
      ORDER BY last_seen_at DESC
      LIMIT 20`,
    [String(ONLINE_WINDOW_SECONDS), ownerScope],
  );

  return res.json({
    runs: runs.rows.map(mapRun),
    devices: devices.rows.map((row) => ({
      deviceId: row.device_id,
      userId: row.user_id,
      userAgent: row.user_agent,
      lastSeenAt: row.last_seen_at,
      online: Boolean(row.online),
    })),
    online: devices.rows.some((row) => row.online),
    maxJobs: AUTO_MAX_JOBS,
  });
};

export const getRun = async (req, res) => {
  const found = await loadRun(req.params.id);
  if (!found) return res.status(404).json({ message: 'Run not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(found.run.requested_by || '') !== ownerScope) {
    return res.status(404).json({ message: 'Run not found.' });
  }
  return res.json({ run: mapRun(found.run), jobs: found.jobs });
};

export const cancelRun = async (req, res) => {
  const found = await loadRun(req.params.id);
  if (!found) return res.status(404).json({ message: 'Run not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(found.run.requested_by || '') !== ownerScope) {
    return res.status(404).json({ message: 'Run not found.' });
  }

  if (found.run.status === 'queued') {
    await db._pool.query(
      `UPDATE extractor_capture_runs
          SET status = 'stopped', cancel_requested = TRUE, finished_at = NOW(),
              message = 'Cancelled before the extension picked it up.'
        WHERE id = $1`,
      [req.params.id],
    );
  } else if (['claimed', 'running'].includes(found.run.status)) {
    await db._pool.query(
      `UPDATE extractor_capture_runs
          SET cancel_requested = TRUE, message = 'Stopping at the next checkpoint…'
        WHERE id = $1`,
      [req.params.id],
    );
  }

  const fresh = await loadRun(req.params.id);
  return res.json({ run: mapRun(fresh.run), jobs: fresh.jobs });
};

export const deleteRun = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  const params = [req.params.id];
  let ownerClause = '';
  if (ownerScope) { params.push(ownerScope); ownerClause = ' AND requested_by = $2'; }
  const removed = await db._pool.query(
    `DELETE FROM extractor_capture_runs WHERE id = $1${ownerClause} RETURNING id`,
    params,
  );
  if (!removed.rows[0]) return res.status(404).json({ message: 'Run not found.' });
  return res.json({ ok: true, id: removed.rows[0].id });
};

// ---------------------------------------------------------------------------
// Extension endpoints
// ---------------------------------------------------------------------------

/**
 * One call does three things: mark the device alive, hand back the run this
 * device is already executing, or claim the oldest queued run.
 */
export const pollRun = async (req, res) => {
  const deviceId = text(req.body?.deviceId, 120);
  if (!deviceId) return res.status(400).json({ message: 'deviceId is required.' });

  const busy = req.body?.busy === true;
  await touchDevice(deviceId, req.user?.id, req.body?.userAgent);

  const client = await db._pool.connect();
  let claimed = null;
  try {
    await client.query('BEGIN');
    await requeueStale(client);

    const active = await client.query(
      `SELECT * FROM extractor_capture_runs
        WHERE device_id = $1 AND status IN ('claimed', 'running')
        ORDER BY claimed_at ASC
        LIMIT 1`,
      [deviceId],
    );

    if (active.rows[0]) {
      claimed = active.rows[0];
    } else if (!busy) {
      const ownerScope = await extractorOwnerScope(req.user);
      const claimParams = [deviceId];
      let ownerClause = '';
      if (ownerScope) {
        claimParams.push(ownerScope);
        ownerClause = 'AND requested_by = $2';
      }
      const claim = await client.query(
        `WITH candidate AS (
           SELECT id FROM extractor_capture_runs
            WHERE status = 'queued' ${ownerClause}
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
         )
         UPDATE extractor_capture_runs r
            SET status = 'claimed',
                device_id = $1,
                claimed_at = NOW(),
                heartbeat_at = NOW(),
                started_at = COALESCE(r.started_at, NOW()),
                message = 'The extension picked this run up.'
           FROM candidate c
          WHERE r.id = c.id
          RETURNING r.*`,
        claimParams,
      );
      claimed = claim.rows[0] || null;
    }

    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* dead connection */ }
    throw err;
  } finally {
    client.release();
  }

  if (!claimed) return res.json({ run: null, busy });

  const jobs = await db._pool.query(
    'SELECT * FROM extractor_capture_run_jobs WHERE run_id = $1 ORDER BY position ASC',
    [claimed.id],
  );

  return res.json({
    run: mapRun(claimed),
    jobs: jobs.rows.map(mapJob),
    cancel: Boolean(claimed.cancel_requested),
  });
};

/**
 * Hand a claim back to the queue (the extension could not start it). This is
 * different from finishing: the work still needs to happen, just elsewhere.
 */
export const releaseRun = async (req, res) => {
  const deviceId = text(req.body?.deviceId, 120);
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope) {
    const foundRun = await db._pool.query(
      'SELECT requested_by FROM extractor_capture_runs WHERE id = $1',
      [req.params.id],
    );
    if (foundRun.rows[0] && String(foundRun.rows[0].requested_by || '') !== ownerScope) {
      return res.status(404).json({ message: 'Run not found.' });
    }
  }
  const updated = await db._pool.query(
    `UPDATE extractor_capture_runs
        SET status = 'queued', device_id = NULL, claimed_at = NULL, heartbeat_at = NULL,
            message = 'The extension released this run; waiting for a browser.'
      WHERE id = $1
        AND status IN ('claimed', 'running')
        AND ($2::text IS NULL OR device_id = $2)
      RETURNING id, status`,
    [req.params.id, deviceId || null],
  );
  if (!updated.rows[0]) {
    const found = await db._pool.query('SELECT status FROM extractor_capture_runs WHERE id = $1', [req.params.id]);
    if (!found.rows[0]) return res.status(404).json({ message: 'Run not found.' });
    return res.json({ ok: false, status: found.rows[0].status });
  }
  return res.json({ ok: true, status: 'queued' });
};

export const heartbeatRun = async (req, res) => {
  const deviceId = text(req.body?.deviceId, 120);
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope) {
    const foundRun = await db._pool.query(
      'SELECT requested_by FROM extractor_capture_runs WHERE id = $1',
      [req.params.id],
    );
    if (foundRun.rows[0] && String(foundRun.rows[0].requested_by || '') !== ownerScope) {
      return res.status(404).json({ message: 'Run not found.' });
    }
  }
  const run = await db._pool.query(
    `UPDATE extractor_capture_runs
        SET heartbeat_at = NOW()
      WHERE id = $1 AND ($2::text IS NULL OR device_id = $2)
      RETURNING status, cancel_requested, device_id`,
    [req.params.id, deviceId || null],
  );
  if (!run.rows[0]) return res.status(404).json({ message: 'Run not found.' });

  return res.json({
    status: run.rows[0].status,
    cancel: Boolean(run.rows[0].cancel_requested),
    claimedByThisDevice: run.rows[0].device_id === deviceId,
  });
};

export const updateProgress = async (req, res) => {
  const runId = text(req.params.id, 80);
  const deviceId = text(req.body?.deviceId, 120);
  const found = await db._pool.query('SELECT * FROM extractor_capture_runs WHERE id = $1', [runId]);
  if (!found.rows[0]) return res.status(404).json({ message: 'Run not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(found.rows[0].requested_by || '') !== ownerScope) {
    return res.status(404).json({ message: 'Run not found.' });
  }

  const run = found.rows[0];
  if (deviceId && run.device_id && run.device_id !== deviceId) {
    return res.status(409).json({ message: 'This run is claimed by another browser.', cancel: true });
  }
  if (!['claimed', 'running'].includes(run.status)) {
    return res.json({ cancel: true, status: run.status });
  }

  const rawJobs = Array.isArray(req.body?.jobs) ? req.body.jobs.slice(0, 1000) : [];
  const jobs = rawJobs.map((job) => ({
    position: clampInt(job?.position, -1, 0, 9999),
    site: typeof job?.site === 'string' && isAutoSite(job.site) ? job.site : 'google_maps',
    label: String(job?.label || '').slice(0, 120),
    url: String(job?.url || '').slice(0, 2000),
    status: ['pending', 'running', 'done', 'failed'].includes(job?.status) ? job.status : 'pending',
    rows: clampInt(job?.rows, 0, 0, 1_000_000),
    phones: clampInt(job?.phones, 0, 0, 1_000_000),
    emails: clampInt(job?.emails, 0, 0, 1_000_000),
    duplicates: clampInt(job?.duplicates, 0, 0, 1_000_000),
    error: job?.error ? String(job.error).slice(0, 600) : null,
    batch_ids: Array.isArray(job?.batchIds)
      ? job.batchIds.filter((id) => typeof id === 'string' && id.length > 0).slice(0, 30)
      : [],
  }));

  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    if (jobs.length) {
      // Upsert rather than update-only: auto-runs that keep generating searches
      // add new job positions beyond the ones queued when the run was created.
      await client.query(
        `INSERT INTO extractor_capture_run_jobs
           (run_id, position, site, label, url, status, rows, phones, emails, duplicates, batch_ids, error, started_at, finished_at)
         SELECT $1,
                COALESCE(v.position, 0),
                COALESCE(v.site, 'google_maps'),
                COALESCE(v.label, ''),
                COALESCE(v.url, ''),
                COALESCE(v.status, 'pending'),
                COALESCE(v.rows, 0),
                COALESCE(v.phones, 0),
                COALESCE(v.emails, 0),
                COALESCE(v.duplicates, 0),
                COALESCE(v.batch_ids, '{}'::text[]),
                v.error,
                CASE WHEN v.status = 'running' THEN NOW() ELSE NULL END,
                CASE WHEN v.status IN ('done', 'failed') THEN NOW() ELSE NULL END
           FROM jsonb_to_recordset($2::jsonb) AS v(
             position int, site text, label text, url text, status text, rows int, phones int,
             emails int, duplicates int, error text, batch_ids text[]
           )
         ON CONFLICT (run_id, position) DO UPDATE SET
           site = EXCLUDED.site,
           label = EXCLUDED.label,
           url = EXCLUDED.url,
           status = EXCLUDED.status,
           rows = EXCLUDED.rows,
           phones = EXCLUDED.phones,
           emails = EXCLUDED.emails,
           duplicates = EXCLUDED.duplicates,
           batch_ids = EXCLUDED.batch_ids,
           error = EXCLUDED.error,
           started_at = COALESCE(extractor_capture_run_jobs.started_at, EXCLUDED.started_at),
           finished_at = CASE WHEN EXCLUDED.status IN ('done', 'failed')
                              THEN COALESCE(extractor_capture_run_jobs.finished_at, EXCLUDED.finished_at)
                              ELSE extractor_capture_run_jobs.finished_at END`,
        [runId, JSON.stringify(jobs)],
      );
    }

    const totals = await client.query(
      `UPDATE extractor_capture_runs r
          SET status = CASE WHEN r.status = 'claimed' THEN 'running' ELSE r.status END,
              heartbeat_at = NOW(),
              total_jobs = (
                SELECT COUNT(*) FROM extractor_capture_run_jobs WHERE run_id = r.id
              ),
              done_jobs = (
                SELECT COUNT(*) FROM extractor_capture_run_jobs
                 WHERE run_id = r.id AND status IN ('done', 'failed')
              ),
              rows_captured = (
                SELECT COALESCE(SUM(rows), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
              ),
              phones_captured = (
                SELECT COALESCE(SUM(phones), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
              ),
              emails_captured = (
                SELECT COALESCE(SUM(emails), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
              ),
              message = COALESCE($2, r.message)
        WHERE r.id = $1
        RETURNING status, cancel_requested`,
      [runId, text(req.body?.message, 500)],
    );

    await client.query('COMMIT');
    return res.json({
      cancel: Boolean(totals.rows[0]?.cancel_requested),
      status: totals.rows[0]?.status || run.status,
    });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* dead connection */ }
    throw err;
  } finally {
    client.release();
  }
};

export const finishRun = async (req, res) => {
  const runId = text(req.params.id, 80);
  const requested = text(req.body?.status, 20);
  const status = ['done', 'stopped', 'failed'].includes(requested) ? requested : 'done';
  const message = text(req.body?.message, 500);
  const error = text(req.body?.error, 1000);

  const existing = await db._pool.query(
    'SELECT status, requested_by FROM extractor_capture_runs WHERE id = $1',
    [runId],
  );
  if (!existing.rows[0]) return res.status(404).json({ message: 'Run not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(existing.rows[0].requested_by || '') !== ownerScope) {
    return res.status(404).json({ message: 'Run not found.' });
  }
  if (existing.rows[0].status === 'queued') {
    return res.status(409).json({ message: 'This run has not been claimed yet.' });
  }

  if (status === 'done') {
    // A successful finish means any job still marked running had actually
    // completed; older extension builds did not send the final job snapshot
    // before finishing, which used to mislabel a good capture as failed.
    await db._pool.query(
      `UPDATE extractor_capture_run_jobs
          SET status = 'done',
              error = NULL,
              finished_at = COALESCE(finished_at, NOW())
        WHERE run_id = $1 AND status = 'running'`,
      [runId],
    );
  } else {
    await db._pool.query(
      `UPDATE extractor_capture_run_jobs
          SET status = 'failed',
              error = COALESCE(error, 'Stopped before this page finished.'),
              finished_at = COALESCE(finished_at, NOW())
        WHERE run_id = $1 AND status = 'running'`,
      [runId],
    );
  }

  const updated = await db._pool.query(
    `UPDATE extractor_capture_runs r
        SET status = $2,
            finished_at = NOW(),
            heartbeat_at = NOW(),
            message = COALESCE($3, r.message),
            error = $4,
            total_jobs = (
              SELECT COUNT(*) FROM extractor_capture_run_jobs WHERE run_id = r.id
            ),
            done_jobs = (
              SELECT COUNT(*) FROM extractor_capture_run_jobs
               WHERE run_id = r.id AND status IN ('done', 'failed')
            ),
            rows_captured = (
              SELECT COALESCE(SUM(rows), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
            ),
            phones_captured = (
              SELECT COALESCE(SUM(phones), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
            ),
            emails_captured = (
              SELECT COALESCE(SUM(emails), 0) FROM extractor_capture_run_jobs WHERE run_id = r.id
            )
      WHERE r.id = $1
      RETURNING *`,
    [runId, status, message, error],
  );

  if (!updated.rows[0]) return res.status(404).json({ message: 'Run not found.' });
  return res.json({ run: mapRun(updated.rows[0]) });
};
