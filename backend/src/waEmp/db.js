import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import db from '../config/db.js';
import { config, accountAuthDir } from './config.js';

const AVATAR_COLORS = ['#0a7c5a', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0891b2', '#4d7c0f', '#b45309'];

/** Run a parameterised query on the main UCS CRM Postgres pool. */
export function q(text, params = [], client = null) {
  return (client || db._pool).query(text, params);
}

/** Run a set of queries inside a single Postgres transaction. */
export async function withTransaction(work) {
  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection is dead; pool will discard it */ }
    throw err;
  } finally {
    client.release();
  }
}

export function publicUser(row) {
  if (!row) return null;
  const created = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
  const lastLogin = row.last_login_at instanceof Date ? row.last_login_at.toISOString() : row.last_login_at;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    phone: row.phone || '',
    department: row.department || '',
    designation: row.designation || '',
    status: row.status,
    createdAt: created,
    lastLoginAt: lastLogin || null,
    color: AVATAR_COLORS[(Number(row.id) || 0) % AVATAR_COLORS.length],
    isDefaultPassword: Boolean(row.is_default_password),
  };
}

/* ------------------------------------------------------------------ */
/* Accounts (each linked WhatsApp number)                              */
/* ------------------------------------------------------------------ */

export async function listAccountRows() {
  const { rows } = await q('SELECT * FROM wa_emp_accounts ORDER BY created_at ASC, id ASC');
  return rows;
}

export async function getAccountRow(id) {
  const { rows } = await q('SELECT * FROM wa_emp_accounts WHERE id = $1', [id]);
  return rows[0] || null;
}

export async function insertAccountRow(id, label) {
  const now = Date.now();
  const { rows } = await q(
    `INSERT INTO wa_emp_accounts (id, label, created_at, updated_at) VALUES ($1, $2, $3, $4) RETURNING *`,
    [id, label, now, now],
  );
  return rows[0];
}

export async function renameAccountRow(id, label) {
  const { rows } = await q(
    'UPDATE wa_emp_accounts SET label = $2, updated_at = $3 WHERE id = $1 RETURNING *',
    [id, label, Date.now()],
  );
  return rows[0] || null;
}

export async function deleteAccountRow(id) {
  await q('DELETE FROM wa_emp_accounts WHERE id = $1', [id]);
}

/** Rebuilds a legacy single-column primary key into (account_id, …). */
async function ensureAccountPrimaryKey(table, expectedColumns) {
  await q(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS account_id TEXT NOT NULL DEFAULT 'default'`);
  const { rows } = await q(`
    SELECT c.conname, array_length(c.conkey, 1) AS cols
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE c.contype = 'p' AND n.nspname = 'public' AND t.relname = $1
  `, [table]);
  const pk = rows[0];
  if (pk && Number(pk.cols) === expectedColumns.length) return;
  if (pk) await q(`ALTER TABLE ${table} DROP CONSTRAINT "${String(pk.conname).replace(/"/g, '""')}"`);
  await q(`ALTER TABLE ${table} ADD PRIMARY KEY (${expectedColumns.join(', ')})`);
}

let schemaPromise = null;

/**
 * Creates / upgrades the wa_emp_* tables in the main UCS CRM database and
 * seeds the first admin. Idempotent and safe to call on every boot.
 */
export function ensureWaEmpSchema() {
  if (schemaPromise) return schemaPromise;
  schemaPromise = (async () => {
    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_users (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'employee')),
        phone TEXT NOT NULL DEFAULT '',
        department TEXT NOT NULL DEFAULT '',
        designation TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
        token_version INT NOT NULL DEFAULT 0,
        is_default_password BOOLEAN NOT NULL DEFAULT FALSE,
        source_worker_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ
      )
    `);
    await q('ALTER TABLE wa_emp_users ADD COLUMN IF NOT EXISTS source_worker_id TEXT');

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_chats (
        account_id TEXT NOT NULL DEFAULT 'default',
        jid TEXT NOT NULL,
        name TEXT,
        type TEXT NOT NULL DEFAULT 'dm',
        avatar_url TEXT,
        about TEXT NOT NULL DEFAULT '',
        participants JSONB NOT NULL DEFAULT '[]'::jsonb,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        pinned BOOLEAN NOT NULL DEFAULT FALSE,
        muted BOOLEAN NOT NULL DEFAULT FALSE,
        unread_count INT NOT NULL DEFAULT 0,
        last_message_at BIGINT,
        last_message_text TEXT,
        last_message_from_me BOOLEAN NOT NULL DEFAULT FALSE,
        last_message_sender TEXT,
        last_read_at BIGINT,
        created_at BIGINT,
        updated_at BIGINT,
        PRIMARY KEY (account_id, jid)
      )
    `);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_messages (
        account_id TEXT NOT NULL DEFAULT 'default',
        id TEXT NOT NULL,
        chat_jid TEXT NOT NULL,
        sender_jid TEXT,
        sender_name TEXT,
        from_me BOOLEAN NOT NULL DEFAULT FALSE,
        timestamp BIGINT NOT NULL,
        type TEXT NOT NULL DEFAULT 'text',
        body TEXT NOT NULL DEFAULT '',
        caption TEXT NOT NULL DEFAULT '',
        meta JSONB NOT NULL DEFAULT '{}'::jsonb,
        media_path TEXT,
        media_mime TEXT,
        media_filename TEXT,
        media_size BIGINT,
        duration INT,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        quoted_id TEXT,
        quoted_sender TEXT,
        quoted_body TEXT,
        quoted_type TEXT,
        status TEXT NOT NULL DEFAULT 'sent',
        starred BOOLEAN NOT NULL DEFAULT FALSE,
        deleted BOOLEAN NOT NULL DEFAULT FALSE,
        raw TEXT,
        PRIMARY KEY (account_id, id, chat_jid)
      )
    `);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_reactions (
        account_id TEXT NOT NULL DEFAULT 'default',
        message_id TEXT NOT NULL,
        chat_jid TEXT NOT NULL,
        sender_jid TEXT NOT NULL,
        sender_name TEXT,
        emoji TEXT NOT NULL,
        from_me BOOLEAN NOT NULL DEFAULT FALSE,
        PRIMARY KEY (account_id, message_id, chat_jid, sender_jid)
      )
    `);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_contacts (
        account_id TEXT NOT NULL DEFAULT 'default',
        jid TEXT NOT NULL,
        name TEXT,
        notify TEXT,
        phone TEXT,
        about TEXT,
        updated_at BIGINT,
        PRIMARY KEY (account_id, jid)
      )
    `);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_calls (
        account_id TEXT NOT NULL DEFAULT 'default',
        id TEXT NOT NULL,
        chat_jid TEXT,
        name TEXT,
        direction TEXT NOT NULL DEFAULT 'incoming',
        status TEXT NOT NULL DEFAULT 'ringing',
        video BOOLEAN NOT NULL DEFAULT FALSE,
        timestamp BIGINT NOT NULL,
        PRIMARY KEY (account_id, id)
      )
    `);

    // Upgrade single-account installs in place: every old row belongs to 'default'.
    await ensureAccountPrimaryKey('wa_emp_chats', ['account_id', 'jid']);
    await ensureAccountPrimaryKey('wa_emp_messages', ['account_id', 'id', 'chat_jid']);
    await ensureAccountPrimaryKey('wa_emp_reactions', ['account_id', 'message_id', 'chat_jid', 'sender_jid']);
    await ensureAccountPrimaryKey('wa_emp_contacts', ['account_id', 'jid']);
    await ensureAccountPrimaryKey('wa_emp_calls', ['account_id', 'id']);

    await q(`
      CREATE TABLE IF NOT EXISTS wa_emp_deletion_logs (
        id BIGSERIAL PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'default',
        account_label TEXT NOT NULL DEFAULT '',
        message_id TEXT,
        chat_jid TEXT NOT NULL DEFAULT '',
        chat_name TEXT NOT NULL DEFAULT '',
        message_type TEXT NOT NULL DEFAULT 'text',
        message_body TEXT NOT NULL DEFAULT '',
        message_caption TEXT NOT NULL DEFAULT '',
        message_sender TEXT NOT NULL DEFAULT '',
        message_from_me BOOLEAN NOT NULL DEFAULT FALSE,
        message_timestamp BIGINT,
        scope TEXT NOT NULL DEFAULT 'me',
        deleted_by_id INT,
        deleted_by_name TEXT NOT NULL DEFAULT '',
        deleted_by_email TEXT NOT NULL DEFAULT '',
        deleted_by_role TEXT NOT NULL DEFAULT '',
        deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_messages_acct_chat_time ON wa_emp_messages (account_id, chat_jid, timestamp DESC)');
    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_messages_acct_id ON wa_emp_messages (account_id, id)');
    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_contacts_acct_phone ON wa_emp_contacts (account_id, phone)');
    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_chats_acct_time ON wa_emp_chats (account_id, last_message_at DESC)');
    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_deletion_logs_time ON wa_emp_deletion_logs (deleted_at DESC, id DESC)');
    await q('CREATE INDEX IF NOT EXISTS idx_wa_emp_deletion_logs_acct ON wa_emp_deletion_logs (account_id, deleted_at DESC)');

    // First run on a single-account install: adopt the old data + Baileys auth
    // folder as the "Primary account" so nobody has to re-scan after upgrading.
    const { rows: accountRows } = await q('SELECT COUNT(*)::int AS n FROM wa_emp_accounts');
    if ((accountRows[0]?.n || 0) === 0) {
      const [{ rows: dataRows }, legacyAuthExists] = await Promise.all([
        q(`SELECT (
          (SELECT COUNT(*) FROM wa_emp_chats) +
          (SELECT COUNT(*) FROM wa_emp_messages) +
          (SELECT COUNT(*) FROM wa_emp_contacts)
        )::int AS n`),
        Promise.resolve(fs.existsSync(path.join(config.legacyAuthDir, 'creds.json'))),
      ]);
      if ((dataRows[0]?.n || 0) > 0 || legacyAuthExists) {
        let label = 'Primary account';
        let legacAuthCopied = false;
        try {
          const creds = JSON.parse(fs.readFileSync(path.join(config.legacyAuthDir, 'creds.json'), 'utf8'));
          if (creds?.me?.name) label = String(creds.me.name).trim() || label;
        } catch { /* keep default label */ }
        await insertAccountRow('default', label);
        const destination = accountAuthDir('default');
        if (legacyAuthExists && !fs.existsSync(path.join(destination, 'creds.json'))) {
          try {
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            fs.rmSync(destination, { recursive: true, force: true });
            fs.renameSync(config.legacyAuthDir, destination);
            legacAuthCopied = true;
          } catch {
            // Cross-device rename fallback: copy then remove.
            try {
              fs.cpSync(config.legacyAuthDir, destination, { recursive: true });
              fs.rmSync(config.legacyAuthDir, { recursive: true, force: true });
              legacAuthCopied = true;
            } catch { /* leave legacy folder; new accounts still work */ }
          }
        }
        void legacAuthCopied;
      }
    }

    const existing = await q('SELECT id FROM wa_emp_users WHERE email = $1', [config.adminEmail]);
    if (existing.rowCount === 0) {
      const hash = await bcrypt.hash(config.adminPassword, 10);
      await q(
        `INSERT INTO wa_emp_users (name, email, password_hash, role, status, is_default_password)
         VALUES ($1, $2, $3, 'admin', 'active', $4)
         ON CONFLICT (email) DO NOTHING`,
        [config.adminName, config.adminEmail, hash, config.usingDefaultAdminPassword],
      );
    }
  })().catch((err) => {
    schemaPromise = null;
    throw err;
  });
  return schemaPromise;
}
