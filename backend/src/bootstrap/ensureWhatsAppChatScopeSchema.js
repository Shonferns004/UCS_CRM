import db from '../config/db.js';

// Station-owned WhatsApp chats.
//
// Today a gateway session is assigned to an NGO + FRO station, and every user with
// that station can read every chat in the session. One number can serve several
// stations, so those users read each other's conversations. This schema adds the
// missing layer:
//
//   number (WhatsApp SIM)  ->  stations that may use it
//   chat                    ->  exactly one station (or NULL = unassigned lead)
//
// The number is identified by its PHONE, not by the gateway session UUID, so a
// re-pair or a replacement session keeps the same station assignments and chat
// ownership. Messages are archived against the number too, so history survives a
// deleted/re-created session.
//
// All statements are idempotent: this runs on every boot.
export async function ensureWhatsAppChatScopeSchema() {
  // One row per WhatsApp number. `phone` is the identity; `session_id` is only the
  // CURRENT gateway session, which is allowed to change (re-pair / replacement).
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_numbers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      phone text UNIQUE,
      session_id text UNIQUE,
      label text,
      status text,
      replaces_number_id uuid,
      retired_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_numbers_phone
      ON whatsapp_numbers (phone)
  `);

  // Which NGO + station may use a number. This mirrors the old
  // whatsapp_session_assignments, but hangs off the number instead of the session.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_number_stations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      ngo_id uuid NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      station text NOT NULL,
      assigned_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (number_id, ngo_id, station)
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_number_stations_pair
      ON whatsapp_number_stations (ngo_id, station)
  `);

  // Which NGO + TEAM may use a number. This is the assignment surface the Accounts
  // dialog writes: a number can serve several NGOs, each with its own teams. Access
  // is resolved at read time from the team's current members, so moving a worker
  // between teams takes effect without touching this table.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_number_teams (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      ngo_id uuid NOT NULL REFERENCES ngos(id) ON DELETE CASCADE,
      team text NOT NULL,
      assigned_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (number_id, ngo_id, team)
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_number_teams_pair
      ON whatsapp_number_teams (ngo_id, team)
  `);

  // Per-session, per-person plugin scope: the AI responder may be enabled on a number
  // but answer only the chats of the named stations (the people chosen in the UI).
  // No rows for a session means "every person on the number", so existing setups keep
  // working until a scope is saved.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_plugin_scopes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      plugin_id text NOT NULL,
      session_id text NOT NULL,
      ngo_id uuid REFERENCES ngos(id) ON DELETE CASCADE,
      station text NOT NULL,
      always_reply boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (plugin_id, session_id, ngo_id, station)
    )
  `);
  await db._pool.query(`
    ALTER TABLE whatsapp_plugin_scopes
      ADD COLUMN IF NOT EXISTS always_reply boolean NOT NULL DEFAULT false
  `).catch(() => undefined);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_plugin_scopes_session
      ON whatsapp_plugin_scopes (plugin_id, session_id)
  `);

  // Media the AI responder may send (QR codes, leaflets…). The bytes live here; the
  // gateway receives a public token URL and fetches it when a reply asks for the file.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_media_library (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      token text NOT NULL UNIQUE,
      title text NOT NULL,
      keywords text,
      caption text,
      mime_type text NOT NULL,
      file_name text,
      data bytea NOT NULL,
      created_by uuid,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db._pool.query(`
    ALTER TABLE whatsapp_media_library
      ADD COLUMN IF NOT EXISTS ngo_id uuid REFERENCES ngos(id) ON DELETE CASCADE
  `).catch(() => undefined);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_media_library_ngo
      ON whatsapp_media_library (ngo_id)
  `).catch(() => undefined);

  // AI office hours: while open, donor chats are answered by humans; new numbers and
  // the per-person "always reply" rows are still answered by the bot.
  // (Named apart from the older `whatsapp_ai_settings` automation table.)
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_ai_office_hours (
      id integer PRIMARY KEY,
      office_hours_enabled boolean NOT NULL DEFAULT true,
      office_days text NOT NULL DEFAULT '1,2,3,4,5,6',
      office_start text NOT NULL DEFAULT '10:00',
      office_end text NOT NULL DEFAULT '19:00',
      timezone text NOT NULL DEFAULT 'Asia/Kolkata',
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT whatsapp_ai_office_hours_single_row CHECK (id = 1)
    )
  `);
  await db._pool.query(`
    INSERT INTO whatsapp_ai_office_hours (id) VALUES (1)
    ON CONFLICT (id) DO NOTHING
  `);

  // PDFs generated for a donor who asked for a receipt in WhatsApp. Short-lived: the
  // token is what the gateway fetches, and old rows are pruned on the next lookup.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_receipt_files (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      token text NOT NULL UNIQUE,
      receipt_id bigint,
      session_id text,
      chat_id text,
      file_name text,
      data bytea NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  // Dashboard alerts for new numbers the AI answered. One row per chat per IST day.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_ai_alerts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      chat_id text NOT NULL,
      alert_date date NOT NULL,
      session_id text,
      session_name text,
      chat_name text,
      chat_phone text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (chat_id, alert_date)
    )
  `);

  // The chat registry. `station` NULL means "lead": it is shown only on the
  // admin-only Leads page, never in a user's inbox, until an admin assigns it.
  // `assignment_source` keeps a manual assignment from being overwritten by the
  // automatic donor matcher.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_chats (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      chat_key text NOT NULL,
      chat_id text,
      chat_phone text,
      chat_name text,
      is_group boolean NOT NULL DEFAULT false,
      ngo_id uuid REFERENCES ngos(id) ON DELETE SET NULL,
      station text,
      assignment_source text NOT NULL DEFAULT 'auto',
      assigned_by uuid,
      assigned_at timestamptz,
      last_message_at bigint,
      last_message text,
      last_message_type text,
      unread_count integer NOT NULL DEFAULT 0,
      archived boolean NOT NULL DEFAULT false,
      pinned boolean NOT NULL DEFAULT false,
      muted boolean NOT NULL DEFAULT false,
      ignored_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (number_id, chat_key)
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_chats_station
      ON whatsapp_chats (number_id, ngo_id, station)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_chats_leads
      ON whatsapp_chats (station, last_message_at DESC)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_chats_pair
      ON whatsapp_chats (ngo_id, station)
  `);
  // Older builds of this table may predate a column; add it without a rewrite.
  for (const statement of [
    `ALTER TABLE whatsapp_chats ADD COLUMN IF NOT EXISTS ignored_at timestamptz`,
    `ALTER TABLE whatsapp_chats ADD COLUMN IF NOT EXISTS assignment_source text NOT NULL DEFAULT 'auto'`,
    `ALTER TABLE whatsapp_chats ADD COLUMN IF NOT EXISTS chat_phone text`,
  ]) {
    await db._pool.query(statement).catch(() => undefined);
  }

  // CRM-side message archive. Keyed by number + chat, never by session, so a new
  // session (or a number replacement) still has the old conversation. `source_id`
  // is the gateway row id, used to keep the copy idempotent.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_messages_archive (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      chat_key text NOT NULL,
      chat_id text,
      session_id text,
      wa_message_id text NOT NULL,
      source_id uuid,
      chat_name text,
      author text,
      direction text,
      body text,
      message_type text,
      status text,
      message_timestamp bigint,
      metadata jsonb,
      source_created_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (number_id, chat_key, wa_message_id)
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_archive_thread
      ON whatsapp_messages_archive (number_id, chat_key, message_timestamp DESC)
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_archive_created
      ON whatsapp_messages_archive (source_created_at)
  `);
  // One WhatsApp message is one row. The same message can appear under a phone JID
  // and a LID, so the dedupe key is the message id, not the chat key.
  await db._pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_archive_message
      ON whatsapp_messages_archive (number_id, wa_message_id)
  `).catch(() => undefined);

  // A number may serve a chat under more than one WhatsApp id spelling (phone JID
  // and LID). The alias table lets an ownership check match both without trusting
  // the raw @lid number as a phone.
  await db._pool.query(`
    CREATE TABLE IF NOT EXISTS whatsapp_chat_aliases (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      number_id uuid NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
      chat_key text NOT NULL,
      chat_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (number_id, chat_id)
    )
  `);
  await db._pool.query(`
    CREATE INDEX IF NOT EXISTS idx_whatsapp_chat_aliases_key
      ON whatsapp_chat_aliases (number_id, chat_key)
  `);

  // Backfill the number registry from the gateway's own session table, when it
  // lives in this database (the Render deployment uses the `openwa` schema on the
  // same Postgres). A separate gateway database simply skips this block.
  await backfillNumbersFromGateway().catch((error) => {
    if (error?.code !== '42P01' && !/does not exist/i.test(error?.message || '')) {
      console.error('whatsapp number backfill failed:', error?.message || error);
    }
  });

  // Mirror the legacy per-session assignments onto the number, so existing
  // stations keep working before any admin edits anything.
  await mirrorLegacyAssignments().catch((error) => {
    if (error?.code !== '42P01' && !/does not exist/i.test(error?.message || '')) {
      console.error('whatsapp station mirror failed:', error?.message || error);
    }
  });
}

async function backfillNumbersFromGateway() {
  const { rows } = await db._pool.query(`
    SELECT id, name, phone, status
      FROM openwa.sessions
     WHERE id IS NOT NULL
  `);
  for (const session of rows) {
    const phone = normalizePhoneDigits(session.phone) || null;
    if (phone) {
      await db._pool.query(
        `INSERT INTO whatsapp_numbers (phone, session_id, label, status)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (phone) DO UPDATE
           SET session_id = EXCLUDED.session_id,
               label = COALESCE(EXCLUDED.label, whatsapp_numbers.label),
               status = EXCLUDED.status,
               retired_at = NULL,
               updated_at = now()`,
        [phone, session.id, session.name || null, session.status || null],
      );
    } else {
      await db._pool.query(
        `INSERT INTO whatsapp_numbers (session_id, label, status)
         VALUES ($1, $2, $3)
         ON CONFLICT (session_id) DO UPDATE
           SET label = COALESCE(EXCLUDED.label, whatsapp_numbers.label),
               status = EXCLUDED.status,
               updated_at = now()`,
        [session.id, session.name || null, session.status || null],
      );
    }
  }
}

async function mirrorLegacyAssignments() {
  await db._pool.query(`
    INSERT INTO whatsapp_number_stations (number_id, ngo_id, station)
    SELECT n.id, a.ngo_id, a.station
      FROM whatsapp_session_assignments a
      JOIN whatsapp_numbers n ON n.session_id = a.session_id
     WHERE a.station IS NOT NULL
    ON CONFLICT (number_id, ngo_id, station) DO NOTHING
  `);
}

export function normalizePhoneDigits(value) {
  const raw = String(value ?? '').replace(/[^0-9]/g, '');
  if (!raw) return '';
  if (raw.length === 10) return `91${raw}`;
  if (raw.length === 12 && raw.startsWith('91')) return raw;
  return raw;
}
