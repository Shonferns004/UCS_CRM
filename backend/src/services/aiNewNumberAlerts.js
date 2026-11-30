import db from '../config/db.js';
import { sendPushNotification } from './fcmService.js';

// A new number messaged a scoped AI session. Record it once per chat per IST day and
// put a bell/push entry on every admin, plus a row the WhatsApp dashboard can list.

const ADMIN_ROLES = ['master', 'super_admin', 'admin', 'accounts'];

function digits(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function displayPhone(value) {
  const d = digits(value);
  if (d.length === 12 && d.startsWith('91')) return `+91 ${d.slice(2, 7)} ${d.slice(7)}`;
  if (d.length === 10) return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  return d ? `+${d}` : '';
}

export async function alertNewNumber({ sessionId, chatId }) {
  if (!sessionId || !chatId) return null;
  try {
    const { rows: numbers } = await db._pool.query(
      'SELECT id, label, phone FROM whatsapp_numbers WHERE session_id = $1 LIMIT 1',
      [sessionId],
    );
    const number = numbers[0] || null;
    let chat = null;
    if (number?.id) {
      const { rows } = await db._pool.query(
        `SELECT chat_name, chat_phone, chat_key
           FROM whatsapp_chats
          WHERE number_id = $1 AND (chat_id = $2 OR chat_key = $2)
          ORDER BY (station IS NOT NULL) DESC, COALESCE(last_message_at, 0) DESC
          LIMIT 1`,
        [number.id, chatId],
      );
      chat = rows[0] || null;
    }

    const phone = displayPhone(chat?.chat_phone || chat?.chat_key);
    const name = chat?.chat_name || null;
    const sessionName = number?.label || number?.phone || sessionId;

    // IST day so a chatty number alerts once per Indian calendar day.
    const { rows: inserted } = await db._pool.query(
      `INSERT INTO whatsapp_ai_alerts
         (chat_id, alert_date, session_id, session_name, chat_name, chat_phone)
       VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, $2, $3, $4, $5)
       ON CONFLICT (chat_id, alert_date) DO NOTHING
       RETURNING id`,
      [chatId, sessionId, sessionName, name, phone || null],
    );
    if (!inserted[0]) return null;

    const label = name ? `${name} (${phone || 'new number'})` : phone || 'A new number';
    const title = 'New number answered by AI';
    const body = `${label} messaged ${sessionName} and the AI replied. It is waiting in Leads.`;

    const { rows: admins } = await db._pool.query(
      'SELECT id FROM users WHERE role = ANY($1::text[])',
      [ADMIN_ROLES],
    ).catch(() => ({ rows: [] }));
    await Promise.allSettled(
      admins.map((admin) => sendPushNotification(admin.id, title, body, 'whatsapp_ai', inserted[0].id)),
    );

    return inserted[0].id;
  } catch (error) {
    // An alert must never block a reply.
    console.error('[ai-alerts] new number alert failed:', error?.message || error);
    return null;
  }
}
