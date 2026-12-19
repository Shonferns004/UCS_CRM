import db from '../config/db.js';
import { ingestCaptureBatch, newBatchId, normaliseBatch, WORKSPACE } from '../extractor/ingest.js';

/**
 * Shared Maps Scraper -> Extractor folder save.
 *
 * Used by the manual "Save to Extractor" button and by the automatic save
 * when a Maps job was started with a destination folder. Ingest schedules the
 * Extractor validation pipeline: email finder, email validation and phone /
 * WhatsApp validation.
 */
export async function saveMapsRowsToFolder({ job, folder, ownerUserId = null }) {
  const { rows } = await db._pool.query(
    `SELECT title, phone, emails, website, category, address
       FROM maps_scrape_job_rows
      WHERE job_id = $1 AND filtered_out = FALSE
      ORDER BY position`,
    [job.id],
  );
  if (!rows.length) throw new Error('No rows to save in this scrape.');

  const startingEmail = (value) => String(value || '').split(',')[0].trim();
  const mapped = rows.map((r) => ({
    name: r.title,
    phone: r.phone,
    email: startingEmail(r.emails),
    website: r.website,
    address: r.address,
    categoryLabel: r.category,
    city: job.city || '',
    state: '',
  }));

  const totals = { accepted: 0, updated: 0, skipped: 0, duplicatesIgnored: 0, rejected: 0 };
  const rejectionCounts = new Map();
  const country = String(job.params?.country || 'IN').toUpperCase().slice(0, 2);
  const sourceUrl = `https://www.google.com/maps/search/${encodeURIComponent(job.keyword)}`;
  for (let i = 0; i < mapped.length; i += 200) {
    const chunk = mapped.slice(i, i + 200);
    const batch = normaliseBatch({
      batchId: newBatchId('maps'),
      sessionId: `maps-${job.id}`,
      sourceName: 'Google Maps',
      sourceUrl,
      folderId: folder.id,
      capturedAt: new Date().toISOString(),
      country,
      rows: chunk,
    }, 'Google Maps');
    const result = await ingestCaptureBatch({ batch, userId: ownerUserId });
    totals.accepted += result.accepted || 0;
    totals.updated += result.updated || 0;
    totals.skipped += result.skipped || 0;
    totals.duplicatesIgnored += result.duplicatesIgnored || 0;
    totals.rejected += result.rejected || 0;
    for (const rej of result.rejections || []) {
      const reason = String(rej?.reason || 'Rejected').replace(/\s+/g, ' ').slice(0, 120);
      rejectionCounts.set(reason, (rejectionCounts.get(reason) || 0) + 1);
    }
  }

  const rejectedReasons = [...rejectionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([reason, count]) => ({ reason, count }));

  return {
    folder: { id: folder.id, name: folder.name },
    result: totals,
    rejectedReasons,
  };
}

/** Automatically save a finished Maps job into its pre-selected folder. */
export async function autoSaveMapsJob(job) {
  if (!job?.target_folder_id) return null;
  const found = await db._pool.query(
    'SELECT id, name FROM extractor_folders WHERE id = $1 AND workspace_id = $2',
    [job.target_folder_id, WORKSPACE],
  );
  const folder = found.rows[0];
  if (!folder) throw new Error('The selected destination folder no longer exists.');

  const saved = await saveMapsRowsToFolder({
    job,
    folder,
    ownerUserId: job.user_id != null ? String(job.user_id) : null,
  });
  await db._pool.query(
    'UPDATE maps_scrape_jobs SET saved_folder_id = $2, saved_at = NOW() WHERE id = $1',
    [job.id, folder.id],
  );
  return saved;
}
