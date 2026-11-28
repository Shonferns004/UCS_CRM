import db from '../config/db.js';
import { canonicalChatKey, chatIdKind, getNumberForSession } from './whatsappChatScope.js';

// CRM-side message archive.
//
// The gateway stores messages against its session UUID. Delete or re-create the
// session and every old chat row becomes unreachable, which is why scanning a new
// session looked like "all history is gone". This job copies messages into the
// CRM against the NUMBER and the CHAT, so they survive a re-pair or a replacement
// session and can be served read-only afterwards.
//
// The gateway shares this Postgres, so the copy is a local SQL read; there is no
// extra network hop and no public webhook to secure.

const BATCH_SIZE = 1000;
const MAX_BATCHES_PER_RUN = 50;
const ARCHIVE_INTERVAL_MS = Number(process.env.WHATSAPP_ARCHIVE_INTERVAL_MS) || 60_000;
const RETENTION_DAYS = Math.max(1, Number(process.env.WHATSAPP_HISTORY_RETENTION_DAYS) || 60);
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

const inFlight = new Set();
const lastArchivedAt = new Map();

async function lidMapFor(chatIds) {
  const lids = [...new Set(
    (chatIds || [])
      .filter((id) => chatIdKind(id) === 'lid')
      .map((id) => String(id).split('@')[0].split(':')[0])
      .filter(Boolean),
  )];
  if (!lids.length) return new Map();
  try {
    const { rows } = await db._pool.query(
      `SELECT lid, phone FROM openwa.lid_mappings WHERE lid = ANY($1::text[])`,
      [lids],
    );
    return new Map(rows.filter((row) => row.phone).map((row) => [String(row.lid), String(row.phone).replace(/[^0-9]/g, '')]));
  } catch {
    return new Map();
  }
}

async function archiveWatermark(numberId) {
  const { rows } = await db._pool.query(
    `SELECT MAX(source_created_at) AS watermark
       FROM whatsapp_messages_archive
      WHERE number_id = $1`,
    [numberId],
  );
  return rows[0]?.watermark || null;
}

/**
 * Copy the gateway's stored messages for one session into the CRM archive.
 * Returns the number of rows copied. Safe to run repeatedly.
 */
export async function syncSessionArchive(sessionId, { force = false } = {}) {
  if (!sessionId) return 0;
  if (!force && inFlight.has(sessionId)) return 0;
  inFlight.add(sessionId);
  try {
    const number = await getNumberForSession(sessionId);
    if (!number?.id) return 0;

    let watermark = await archiveWatermark(number.id);
    let copied = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const { rows } = await db._pool.query(
        `SELECT id, "waMessageId", "chatId", "chatName", author, direction, body, type,
                status, timestamp, metadata, "createdAt"
           FROM openwa.messages
          WHERE "sessionId" = $1
            ${watermark ? 'AND "createdAt" > $2' : ''}
          ORDER BY "createdAt" ASC
          LIMIT $${watermark ? 3 : 2}`,
        watermark
          ? [sessionId, watermark, BATCH_SIZE]
          : [sessionId, BATCH_SIZE],
      );
      if (!rows.length) break;

      const lidMap = await lidMapFor(rows.map((row) => row.chatId));
      const params = [];
      const values = [];
      for (const row of rows) {
        const chatKey = canonicalChatKey(row.chatId, lidMap);
        if (!chatKey) continue;
        const waMessageId = String(row.waMessageId || row.id || '').trim();
        if (!waMessageId) continue;
        // Inline media is base64 and can be megabytes per row. Keeping a second
        // full copy in the CRM would double the database for no gain; the row keeps
        // a marker, and the gateway's media store stays the source for playback.
        let metadata = row.metadata || null;
        if (metadata && typeof metadata === 'object' && metadata.media) {
          metadata = {
            ...metadata,
            media: {
              omitted: true,
              mimetype: metadata.media?.mimetype || metadata.mimetype || null,
              sizeBytes: typeof metadata.media?.data === 'string'
                ? Math.floor((metadata.media.data.length * 3) / 4)
                : null,
            },
          };
        }
        params.push(
          number.id,
          chatKey,
          row.chatId || null,
          sessionId,
          waMessageId,
          row.id || null,
          row.chatName || null,
          row.author || null,
          row.direction || null,
          row.body ?? null,
          row.type || null,
          row.status || null,
          Number.isFinite(Number(row.timestamp)) ? Number(row.timestamp) : null,
          row.metadata ? JSON.stringify(metadata) : null,
          row.createdAt || null,
        );
        const base = params.length - 15;
        values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}::jsonb, $${base + 15})`);
      }
      if (values.length) {
        const result = await db._pool.query(
          `INSERT INTO whatsapp_messages_archive
             (number_id, chat_key, chat_id, session_id, wa_message_id, source_id, chat_name,
              author, direction, body, message_type, status, message_timestamp, metadata,
              source_created_at)
           VALUES ${values.join(', ')}
           ON CONFLICT DO NOTHING`,
          params,
        );
        copied += result.rowCount || 0;
      } else {
        // Nothing copyable in this batch (e.g. all rows lacked ids). Keep going
        // from the last row's createdAt so the loop cannot spin on the same page.
        watermark = rows[rows.length - 1]?.createdAt || watermark;
        continue;
      }

      watermark = rows[rows.length - 1]?.createdAt || watermark;
      if (rows.length < BATCH_SIZE) break;
    }

    if (copied) {
      lastArchivedAt.set(number.id, new Date().toISOString());
    }
    return copied;
  } catch (error) {
    if (error?.code !== '42P01' && !/does not exist/i.test(error?.message || '')) {
      console.error('[whatsappArchive] sync failed:', error?.message || error);
    }
    return 0;
  } finally {
    inFlight.delete(sessionId);
  }
}

/** Archive every number that has a live gateway session. */
export async function syncAllArchives() {
  const { rows } = await db._pool.query(
    `SELECT session_id FROM whatsapp_numbers WHERE session_id IS NOT NULL AND retired_at IS NULL`,
  );
  for (const row of rows) {
    await syncSessionArchive(row.session_id);
  }
}

/**
 * Delete messages older than the retention window, from BOTH the CRM archive and
 * the gateway's store. The gateway store is what the Chats page reads, so
 * clearing only the archive would not actually delete anything for the user.
 *
 * Default 60 days; override with WHATSAPP_HISTORY_RETENTION_DAYS. Numbers,
 * stations and chat registry rows are kept forever, as agreed.
 */
export async function pruneOldMessages() {
  const days = RETENTION_DAYS;
  const results = { archive: 0, gateway: 0 };

  const archive = await db._pool.query(
    `DELETE FROM whatsapp_messages_archive
      WHERE COALESCE(source_created_at, created_at) < now() - ($1::int * interval '1 day')`,
    [days],
  ).catch(() => ({ rowCount: 0 }));
  results.archive = archive.rowCount || 0;

  const gateway = await db._pool.query(
    `DELETE FROM openwa.messages m
      USING whatsapp_numbers n, whatsapp_messages_archive a
      WHERE n.session_id = m."sessionId"
        AND a.number_id = n.id
        AND (a.wa_message_id = m."waMessageId" OR a.source_id = m.id)
        AND m."createdAt" < now() - ($1::int * interval '1 day')`,
    [days],
  ).catch((error) => {
    if (error?.code !== '42P01' && !/does not exist/i.test(error?.message || '')) {
      console.error('[whatsappArchive] gateway prune failed:', error.message);
    }
    return { rowCount: 0 };
  });
  results.gateway = gateway.rowCount || 0;

  return results;
}

/**
 * Start the background archive + retention loop. Called once from the server
 * bootstrap. Timers are unref'd so a short-lived script/test can still exit.
 */
export function startWhatsAppArchiveJob() {
  let stopped = false;
  let archiveTimer = null;
  let retentionTimer = null;

  const runArchive = async () => {
    if (stopped) return;
    try {
      await syncAllArchives();
    } catch (error) {
      console.error('[whatsappArchive] interval failed:', error?.message || error);
    }
  };
  const runRetention = async () => {
    if (stopped) return;
    try {
      const result = await pruneOldMessages();
      if (result.archive || result.gateway) {
        console.log(`[whatsappArchive] pruned ${result.archive} archive / ${result.gateway} gateway rows`);
      }
    } catch (error) {
      console.error('[whatsappArchive] retention failed:', error?.message || error);
    }
  };

  // First run shortly after boot, then on the interval.
  const first = setTimeout(() => {
    void runArchive();
    void runRetention();
  }, 20_000);
  first.unref?.();

  archiveTimer = setInterval(runArchive, ARCHIVE_INTERVAL_MS);
  archiveTimer.unref?.();
  retentionTimer = setInterval(runRetention, RETENTION_INTERVAL_MS);
  retentionTimer.unref?.();

  return () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(archiveTimer);
    clearInterval(retentionTimer);
  };
}

export const ARCHIVE_RETENTION_DAYS = RETENTION_DAYS;
