import { Router } from 'express';
import db from '../config/db.js';
import { authenticateRole } from '../middleware/authMiddleware.js';
import { isWithinOfficeHours, normalizeAiSettings } from '../services/aiOfficeHours.js';
import { injectPluginRuntimeConfig } from '../services/openwaPluginConfig.js';

// AI responder office hours + the new-number alert feed for the dashboard.
const router = Router();
const requireAdmin = authenticateRole('master', 'super_admin', 'accounts', 'admin');

async function loadSettings() {
  const { rows } = await db._pool.query('SELECT * FROM whatsapp_ai_office_hours WHERE id = 1 LIMIT 1');
  return rows[0] || { office_hours_enabled: true };
}

router.get('/', requireAdmin, async (_req, res) => {
  try {
    const settings = normalizeAiSettings(await loadSettings());
    return res.json({ settings, openNow: isWithinOfficeHours(settings) });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load the AI settings' });
  }
});

router.put('/', requireAdmin, async (req, res) => {
  const raw = req.body?.settings || req.body || {};
  const days = Array.isArray(raw.days)
    ? raw.days
    : String(raw.days || '').split(',');
  const cleanDays = [...new Set(
    days
      .map((day) => Number(day))
      .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
  )];
  if (cleanDays.length === 0) return res.status(400).json({ message: 'Pick at least one working day.' });

  const time = (value, fallback) => {
    const text = String(value || '').trim();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : fallback;
  };
  const timezone = String(raw.timezone || 'Asia/Kolkata').trim() || 'Asia/Kolkata';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone }).format(new Date());
  } catch {
    return res.status(400).json({ message: 'That timezone is not recognised.' });
  }

  try {
    await db._pool.query(
      `UPDATE whatsapp_ai_office_hours
          SET office_hours_enabled = $1,
              office_days = $2,
              office_start = $3,
              office_end = $4,
              timezone = $5,
              updated_at = now()
        WHERE id = 1`,
      [
        raw.enabled !== false,
        cleanDays.sort((a, b) => a - b).join(','),
        time(raw.start, '10:00'),
        time(raw.end, '19:00'),
        timezone,
      ],
    );
    const settings = normalizeAiSettings(await loadSettings());
    // Keep the plugin's runtime URLs in step even when no scope was ever saved.
    const injected = await injectPluginRuntimeConfig();
    return res.json({ success: true, settings, openNow: isWithinOfficeHours(settings), injected });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not save the AI settings' });
  }
});

// GET /alerts — dashboard strip: new numbers the AI answered.
router.get('/alerts', requireAdmin, async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 8, 1), 50);
  try {
    const { rows } = await db._pool.query(
      `SELECT id, chat_id, session_id, session_name, chat_name, chat_phone,
              created_at::timestamptz AS "createdAt"
         FROM whatsapp_ai_alerts
        ORDER BY created_at DESC
        LIMIT $1`,
      [limit],
    );
    return res.json({ items: rows });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load the AI alerts' });
  }
});

export default router;
