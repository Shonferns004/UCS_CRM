import { Router } from 'express';
import crypto from 'crypto';
import db from '../config/db.js';
import { authenticateRole } from '../middleware/authMiddleware.js';
import { effectiveStationRows } from '../services/whatsappTeams.js';
import { isWithinOfficeHours, normalizeAiSettings } from '../services/aiOfficeHours.js';
import { alertNewNumber } from '../services/aiNewNumberAlerts.js';
import { injectPluginRuntimeConfig, pluginGuardKey } from '../services/openwaPluginConfig.js';

// Per-person plugin scope.
//
// A WhatsApp number can be enabled for a plugin (the AI responder) while only some of
// the people on it may be answered: each chat belongs to one station, so a saved list of
// (NGO, station) pairs is the allowlist. The plugin asks this service before spending a
// provider call, and the CRM UI edits the list per session.
const router = Router();
const requireAdmin = authenticateRole('master', 'super_admin', 'accounts', 'admin');
const PAIR = '\u0000';

function sameSecret(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function numberIdForSession(sessionId) {
  if (!sessionId) return null;
  const { rows } = await db._pool.query(
    'SELECT id FROM whatsapp_numbers WHERE session_id = $1 LIMIT 1',
    [sessionId],
  );
  return rows[0]?.id || null;
}

/** The chat registry's station for a chat id/key, including the alias spellings. */
async function chatStation(numberId, chatId) {
  if (!numberId || !chatId) return null;
  const { rows } = await db._pool.query(
    `SELECT ngo_id, station
       FROM whatsapp_chats
      WHERE number_id = $1 AND (chat_id = $2 OR chat_key = $2)
      ORDER BY (station IS NOT NULL) DESC, COALESCE(last_message_at, 0) DESC
      LIMIT 1`,
    [numberId, chatId],
  );
  if (rows[0]) return rows[0];
  const { rows: alias } = await db._pool.query(
    `SELECT c.ngo_id, c.station
       FROM whatsapp_chat_aliases a
       JOIN whatsapp_chats c ON c.number_id = a.number_id AND c.chat_key = a.chat_key
      WHERE a.number_id = $1 AND a.chat_id = $2
      ORDER BY (c.station IS NOT NULL) DESC, COALESCE(c.last_message_at, 0) DESC
      LIMIT 1`,
    [numberId, chatId],
  );
  return alias[0] || null;
}

// POST /check — called by the plugin for each incoming message. Authenticated with the
// derived shared key, not a CRM login: the caller is the gateway process.
//
// Decision order:
//   1. New number (no station yet)      -> answer, and raise the admin alert.
//   2. Known chat owned by an unlisted person -> never answer.
//   3. Listed person, "always reply"    -> answer, even in office hours.
//   4. Listed person, outside office hours -> answer.
//   5. Listed person, inside office hours  -> stay silent; humans are on duty.
router.post('/check', async (req, res) => {
  if (!sameSecret(req.headers['x-ai-guard-key'], pluginGuardKey())) {
    return res.status(401).json({ allow: false });
  }
  const pluginId = String(req.body?.pluginId || 'ai-responder');
  const sessionId = String(req.body?.sessionId || '');
  const chatId = String(req.body?.chatId || '');
  if (!sessionId || !chatId) return res.json({ allow: true });

  try {
    const { rows: scope } = await db._pool.query(
      'SELECT ngo_id, station, always_reply FROM whatsapp_plugin_scopes WHERE plugin_id = $1 AND session_id = $2',
      [pluginId, sessionId],
    );
    // No saved scope means the plugin answers every chat on the number.
    if (scope.length === 0) return res.json({ allow: true, reason: 'unscoped' });

    const numberId = await numberIdForSession(sessionId);
    if (!numberId) return res.json({ allow: false, reason: 'no-number' });
    const chat = await chatStation(numberId, chatId);

    // A chat with no station is a brand-new number: the AI always answers it, and the
    // admins get one dashboard/bell alert for that chat today.
    if (!chat?.station) {
      void alertNewNumber({ sessionId, chatId });
      return res.json({ allow: true, reason: 'new-number' });
    }

    const match = scope.find(
      (row) =>
        row.station === chat.station &&
        (!row.ngo_id || !chat.ngo_id || String(row.ngo_id) === String(chat.ngo_id)),
    );
    if (!match) return res.json({ allow: false, reason: 'not-selected' });
    if (match.always_reply) return res.json({ allow: true, reason: 'always-reply' });

    const { rows: settingsRows } = await db._pool.query(
      'SELECT * FROM whatsapp_ai_office_hours WHERE id = 1 LIMIT 1',
    );
    const settings = normalizeAiSettings(settingsRows[0] || {});
    if (isWithinOfficeHours(settings)) {
      return res.json({ allow: false, reason: 'office-hours' });
    }
    return res.json({ allow: true, reason: 'after-hours' });
  } catch (error) {
    return res.status(500).json({ allow: false, message: error?.message });
  }
});

// GET /:pluginId/:sessionId — the people/stations of this number, with the saved picks.
router.get('/:pluginId/:sessionId', requireAdmin, async (req, res) => {
  const pluginId = String(req.params.pluginId || '').trim();
  const sessionId = String(req.params.sessionId || '').trim();
  if (!pluginId || !sessionId) return res.status(400).json({ message: 'pluginId and sessionId are required' });

  try {
    const numberId = await numberIdForSession(sessionId);
    if (!numberId) return res.json({ stations: [], selected: [], configured: false });

    const [pairs, { rows: ngoRows }, { rows: stationRows }, { rows: scope }] = await Promise.all([
      effectiveStationRows({ numberId }),
      db._pool.query('SELECT id, name FROM ngos'),
      db._pool.query(`
        SELECT f.ngo_id, f.station,
               COALESCE(w.name, a.label) AS worker_name
          FROM fro_station_assignments f
          LEFT JOIN workers w ON w.id = f.fro_worker_id
          LEFT JOIN crm_agents a ON a.id = f.crm_agent_id
      `),
      db._pool.query(
        'SELECT ngo_id, station, always_reply FROM whatsapp_plugin_scopes WHERE plugin_id = $1 AND session_id = $2',
        [pluginId, sessionId],
      ),
    ]);

    const ngoName = new Map(ngoRows.map((row) => [String(row.id), row.name]));
    const worker = new Map();
    for (const row of stationRows) {
      const key = `${row.ngo_id}${PAIR}${row.station}`;
      if (!worker.has(key) && row.worker_name) worker.set(key, row.worker_name);
    }

    const seen = new Set();
    const stations = [];
    for (const row of pairs) {
      const key = `${row.ngo_id}${PAIR}${row.station}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stations.push({
        ngoId: row.ngo_id,
        ngoName: ngoName.get(String(row.ngo_id)) || null,
        station: row.station,
        workerName: worker.get(key) || null,
      });
    }
    stations.sort(
      (a, b) =>
        String(a.ngoName || '').localeCompare(String(b.ngoName || '')) ||
        a.station.localeCompare(b.station, undefined, { numeric: true, sensitivity: 'base' }),
    );

    return res.json({
      stations,
      selected: scope.map((row) => ({
        ngoId: row.ngo_id,
        station: row.station,
        alwaysReply: row.always_reply === true,
      })),
      configured: scope.length > 0,
    });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load the plugin scope' });
  }
});

// PUT /:pluginId/:sessionId — replace the allowed people. An empty list means "everyone".
router.put('/:pluginId/:sessionId', requireAdmin, async (req, res) => {
  const pluginId = String(req.params.pluginId || '').trim();
  const sessionId = String(req.params.sessionId || '').trim();
  if (!pluginId || !sessionId) return res.status(400).json({ message: 'pluginId and sessionId are required' });

  const requested = Array.isArray(req.body?.stations) ? req.body.stations : [];
  const wanted = new Map();
  for (const row of requested) {
    const station = String(row?.station || '').trim();
    const ngoId = String(row?.ngoId || '').trim() || null;
    if (!station) continue;
    wanted.set(`${ngoId || ''}${PAIR}${station}`, {
      ngoId,
      station,
      alwaysReply: row?.alwaysReply === true,
    });
  }

  try {
    const numberId = await numberIdForSession(sessionId);
    if (!numberId) return res.status(409).json({ message: 'This session has no number registered yet' });

    if (wanted.size > 0) {
      const pairs = await effectiveStationRows({ numberId });
      const valid = new Set(pairs.map((row) => `${row.ngo_id || ''}${PAIR}${row.station}`));
      for (const key of wanted.keys()) {
        if (!valid.has(key)) {
          return res.status(400).json({ message: `Station ${wanted.get(key).station} is not on this number` });
        }
      }
    }

    await db
      .from('whatsapp_plugin_scopes')
      .delete()
      .eq('plugin_id', pluginId)
      .eq('session_id', sessionId);

    if (wanted.size > 0) {
      await db.from('whatsapp_plugin_scopes').insert(
        [...wanted.values()].map((row) => ({
          plugin_id: pluginId,
          session_id: sessionId,
          ngo_id: row.ngoId,
          station: row.station,
          always_reply: row.alwaysReply === true,
        })),
      );
    }

    let guard = null;
    if (pluginId === 'ai-responder') {
      guard = await injectPluginRuntimeConfig();
    }

    return res.json({
      success: true,
      configured: wanted.size > 0,
      guard,
    });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not save the plugin scope' });
  }
});

// DELETE /:pluginId/:sessionId — clear the scope, so the plugin answers everyone again.
router.delete('/:pluginId/:sessionId', requireAdmin, async (req, res) => {
  const pluginId = String(req.params.pluginId || '').trim();
  const sessionId = String(req.params.sessionId || '').trim();
  try {
    await db
      .from('whatsapp_plugin_scopes')
      .delete()
      .eq('plugin_id', pluginId)
      .eq('session_id', sessionId);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not clear the plugin scope' });
  }
});

export default router;
