import db from '../config/db.js';
import { normalizeRole } from '../middleware/authMiddleware.js';
import { resolveFroIdentity, stationAccessForWorker } from '../routes/openwaAssignmentsRoutes.js';

// Deleted-message audit. The gateway only keeps a `revoked` message with an empty body, so the
// CRM records the actor, the NGO/station they worked from (permanent or temporary grant) and
// what the message said before it was cleared. Two callers land here:
//   - the gateway passthrough, for any delete made through the CRM proxy, and
//   - POST /api/openwa-message-logs/deletions, for a caller that already knows the body.
// A unique (session_id, wa_message_id) index makes the second caller update the first row
// instead of adding a duplicate.
const ADMIN_ROLES = new Set(['master', 'super_admin', 'accounts', 'admin']);
const stationKey = (ngoId, station) => `${ngoId}\u0000${station}`;

// The parser for "is this gateway call a message delete?" lives in its own pure module so the
// passthrough's decision can be tested without a server or a gateway.
export { parseMessageDeleteRequest } from './whatsappMessageDeleteIntent.js';

async function loadOriginal(sessionId, messageId) {
  const { rows } = await db._pool.query(
    `SELECT body, type, direction, "chatName", "chatId"
       FROM openwa.messages
      WHERE "sessionId" = $1 AND "waMessageId" = $2
      LIMIT 1`,
    [sessionId, messageId],
  );
  if (rows[0]) return rows[0];

  // The gateway row is already gone (or the gateway store was rebuilt). The CRM
  // archive keeps the same message, keyed by number instead of session.
  try {
    const { rows: archived } = await db._pool.query(
      `SELECT a.body,
              a.message_type AS type,
              a.direction,
              a.chat_name AS "chatName",
              a.chat_id AS "chatId"
         FROM whatsapp_messages_archive a
         JOIN whatsapp_numbers n ON n.id = a.number_id
        WHERE n.session_id = $1 AND a.wa_message_id = $2
        ORDER BY a.message_timestamp DESC NULLS LAST
        LIMIT 1`,
      [sessionId, messageId],
    );
    if (archived[0]) return archived[0];
  } catch {
    // Archive table missing on an old deployment: the gateway row is all there is.
  }
  return null;
}

/** The number behind a gateway session, or null before it is registered. */
async function numberForSession(sessionId) {
  try {
    const { rows } = await db._pool.query(
      'SELECT id FROM whatsapp_numbers WHERE session_id = $1 LIMIT 1',
      [sessionId],
    );
    return rows[0]?.id || null;
  } catch {
    return null;
  }
}

/**
 * The NGO + station a chat belongs to. Teams replaced the legacy per-session
 * assignment rows, so this reads the chat registry (which is station-owned) instead
 * of `whatsapp_session_assignments`.
 */
async function chatStation(numberId, chatId) {
  if (!numberId || !chatId) return null;
  try {
    const { rows } = await db._pool.query(
      `SELECT ngo_id, station, chat_name
         FROM whatsapp_chats
        WHERE number_id = $1 AND (chat_id = $2 OR chat_key = $2)
        ORDER BY (station IS NOT NULL) DESC, COALESCE(last_message_at, 0) DESC
        LIMIT 1`,
      [numberId, chatId],
    );
    if (rows[0]) return rows[0];
    const { rows: alias } = await db._pool.query(
      `SELECT c.ngo_id, c.station, c.chat_name
         FROM whatsapp_chat_aliases a
         JOIN whatsapp_chats c ON c.number_id = a.number_id AND c.chat_key = a.chat_key
        WHERE a.number_id = $1 AND a.chat_id = $2
        ORDER BY (c.station IS NOT NULL) DESC, COALESCE(c.last_message_at, 0) DESC
        LIMIT 1`,
      [numberId, chatId],
    );
    return alias[0] || null;
  } catch {
    return null;
  }
}

/**
 * Resolve the deleter and their station. Admins keep the CRM user's own name; an FRO is
 * resolved to their worker record, and the station is the chat's own station when they may
 * open it, otherwise any station of theirs that the number serves. A deletion is never
 * dropped for lack of a station: the actor is still recorded, with the station left blank.
 */
async function resolveActor(req, sessionId, chatId) {
  const role = normalizeRole(req.user?.role);
  const admin = ADMIN_ROLES.has(role);
  const numberId = await numberForSession(sessionId);
  const chat = await chatStation(numberId, chatId);
  const chatAssignment =
    chat?.ngo_id && chat?.station ? { ngo_id: chat.ngo_id, station: chat.station } : null;

  if (admin) {
    let actorName = req.user?.name || null;
    if (!actorName && req.user?.id) {
      try {
        const { rows } = await db._pool.query(
          'SELECT COALESCE(name, login_id) AS name FROM users WHERE id = $1 LIMIT 1',
          [req.user.id],
        );
        actorName = rows[0]?.name || null;
      } catch {
        // users table unavailable: the id still identifies the account.
      }
    }
    return {
      actorId: req.user?.id || null,
      actorName,
      actorRole: role,
      assignment: chatAssignment,
    };
  }

  const identity = await resolveFroIdentity(req);
  if (!identity) return null;

  const { permanent, temporary } = await stationAccessForWorker(identity.workerId, identity.agentId);
  const allowed = new Set([...permanent, ...temporary]);

  let assignment = null;
  // The chat's own station wins when it is one the FRO holds.
  if (chatAssignment && allowed.has(stationKey(chatAssignment.ngo_id, chatAssignment.station))) {
    assignment = chatAssignment;
  }
  // Otherwise any station of theirs that this number serves (the team model has no
  // per-session assignment row to read).
  if (!assignment && numberId) {
    try {
      const { effectiveStationRows } = await import('./whatsappTeams.js');
      const rows = await effectiveStationRows({ numberId });
      const match = rows.find((row) => allowed.has(stationKey(row.ngo_id, row.station)));
      if (match) assignment = { ngo_id: match.ngo_id, station: match.station };
    } catch {
      // Team tables missing: leave the station blank rather than lose the audit row.
    }
  }

  const { rows: worker } = await db._pool.query('SELECT name FROM workers WHERE id = $1', [identity.workerId]);

  return {
    actorId: identity.workerId,
    actorName: worker[0]?.name || req.user?.name || null,
    actorRole: 'fro',
    assignment,
  };
}

export async function recordMessageDeletion(req, input) {
  const sessionId = String(input?.sessionId || '').trim();
  const messageId = String(input?.messageId || '').trim();
  if (!sessionId || !messageId) return null;

  // The row the delete is about to clear still holds the body when the passthrough calls us,
  // so look it up unless the caller already sent everything.
  const needsLookup =
    input.body === undefined ||
    input.type === undefined ||
    input.chatName === undefined ||
    input.direction === undefined;
  const original = needsLookup ? await loadOriginal(sessionId, messageId) : null;

  const chatId = String(input.chatId || original?.chatId || '').trim() || null;
  const actor = await resolveActor(req, sessionId, chatId);
  if (!actor) return null;

  let chatName =
    input.chatName !== undefined ? String(input.chatName || '').trim() || null : original?.chatName || null;
  if (!chatName) {
    // The gateway row was already cleared and the caller did not send a name: read
    // the chat registry, which keeps the display name for the number.
    const chat = await chatStation(await numberForSession(sessionId), chatId);
    chatName = chat?.chat_name || null;
  }
  const body = String((input.body !== undefined ? input.body : original?.body) || '').slice(0, 4096) || null;
  const type = String((input.type !== undefined ? input.type : original?.type) || '').trim() || null;
  const direction =
    String((input.direction !== undefined ? input.direction : original?.direction) || '').trim() || null;

  const { rows: ngo } = actor.assignment?.ngo_id
    ? await db._pool.query('SELECT name FROM ngos WHERE id = $1', [actor.assignment.ngo_id])
    : { rows: [] };
  const { rows: gatewaySession } = await db._pool.query('SELECT name FROM openwa.sessions WHERE id = $1', [
    sessionId,
  ]);

  const { rows } = await db._pool.query(
    `INSERT INTO whatsapp_message_deletions
       (session_id, session_name, ngo_id, ngo_name, station, chat_id, chat_name,
        wa_message_id, message_body, message_type, message_direction,
        actor_id, actor_name, actor_role, for_everyone)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     -- The passthrough and the explicit call can both land, in either order: keep the first
     -- actor (whoever the delete was attributed to) and let the richer body/chat fill in.
     ON CONFLICT (session_id, wa_message_id) DO UPDATE SET
       chat_id = COALESCE(whatsapp_message_deletions.chat_id, EXCLUDED.chat_id),
       chat_name = COALESCE(whatsapp_message_deletions.chat_name, EXCLUDED.chat_name),
       message_body = COALESCE(NULLIF(EXCLUDED.message_body, ''), whatsapp_message_deletions.message_body),
       message_type = COALESCE(whatsapp_message_deletions.message_type, EXCLUDED.message_type),
       message_direction = COALESCE(whatsapp_message_deletions.message_direction, EXCLUDED.message_direction),
       -- The gateway passthrough may land first with no actor/station; the explicit
       -- call fills the gaps without overwriting a row that already knows them.
       actor_id = COALESCE(whatsapp_message_deletions.actor_id, EXCLUDED.actor_id),
       actor_name = COALESCE(whatsapp_message_deletions.actor_name, EXCLUDED.actor_name),
       actor_role = COALESCE(whatsapp_message_deletions.actor_role, EXCLUDED.actor_role),
       ngo_id = COALESCE(whatsapp_message_deletions.ngo_id, EXCLUDED.ngo_id),
       ngo_name = COALESCE(whatsapp_message_deletions.ngo_name, EXCLUDED.ngo_name),
       station = COALESCE(whatsapp_message_deletions.station, EXCLUDED.station)
     RETURNING id`,
    [
      sessionId,
      gatewaySession[0]?.name || actor.assignment?.session_name || null,
      actor.assignment?.ngo_id || null,
      ngo[0]?.name || null,
      actor.assignment?.station || null,
      chatId,
      chatName,
      messageId,
      body,
      type,
      direction,
      actor.actorId,
      actor.actorName,
      actor.actorRole,
      input.forEveryone !== false,
    ],
  );

  return rows[0]?.id || null;
}
