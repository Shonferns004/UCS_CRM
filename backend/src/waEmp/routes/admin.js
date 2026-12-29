import express from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { publicUser, q } from '../db.js';
import { AppError, asyncRoute } from '../errors.js';
import { requireAdmin, requireAuth } from '../auth.js';
import { disconnectUser, emitAdmins } from '../realtime.js';
import { validatePassword } from './auth.js';
import { wa } from '../whatsapp/manager.js';
import { config } from '../config.js';
import { getCallCount, getChatCounts, getMessageCount, listDeletionLogs } from '../store.js';

export const adminRouter = express.Router();
adminRouter.use(requireAuth, requireAdmin);

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validateName(name) {
  if (name.length < 2) throw new AppError(400, 'Enter the employee’s full name.');
  if (name.length > 80) throw new AppError(400, 'Name must be 80 characters or fewer.');
}

function validateEmail(email) {
  // Accepts both regular emails and main-DB employee login IDs such as name@ufs.
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new AppError(400, 'Enter a valid login ID or email address.');
  if (email.length > 120) throw new AppError(400, 'Login ID / email address is too long.');
}

function loosePhone(raw) {
  const text = cleanText(raw || '');
  if (!text) return '';
  if (/^[+\d][\d\s().-]{5,23}$/.test(text)) return text;
  const digits = text.replace(/[^\d]/g, '');
  return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : '';
}

function validatePhone(phone) {
  if (!phone) return '';
  if (!/^[+\d][\d\s().-]{5,23}$/.test(phone)) throw new AppError(400, 'Enter a valid phone number.');
  return phone;
}

function cleanDept(value) {
  const text = cleanText(value);
  if (text.length > 60) throw new AppError(400, 'Department must be 60 characters or fewer.');
  return text;
}

function cleanDesignation(value) {
  const text = cleanText(value);
  if (text.length > 60) throw new AppError(400, 'Designation must be 60 characters or fewer.');
  return text;
}

function generatePassword() {
  const part = crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 7);
  const digits = String(crypto.randomInt(1000, 9999));
  return `Wa${part}${digits}`;
}

async function getEmployee(id) {
  const { rows } = await q("SELECT * FROM wa_emp_users WHERE id = $1 AND role = 'employee'", [id]);
  if (!rows[0]) throw new AppError(404, 'Employee not found.');
  return rows[0];
}

function employeesChanged() {
  emitAdmins('employees:changed', { at: Date.now() });
}

adminRouter.get('/overview', asyncRoute(async (_req, res) => {
  const [{ rows: countRows }, { rows: recentRows }, chatCounts, messageCount, callCount] = await Promise.all([
    q(`SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END)::int AS active,
              SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END)::int AS suspended
       FROM wa_emp_users WHERE role = 'employee'`),
    q("SELECT * FROM wa_emp_users WHERE role = 'employee' ORDER BY created_at DESC, id DESC LIMIT 5"),
    getChatCounts(),
    getMessageCount(),
    getCallCount(),
  ]);
  const counts = countRows[0] || { total: 0, active: 0, suspended: 0 };
  const accounts = wa.getStatuses();
  const connected = accounts.filter((a) => a.status === 'connected');
  const busy = accounts.find((a) => ['qr', 'connecting', 'reconnecting'].includes(a.status));
  const lead = connected[0] || busy || accounts[0] || null;
  const waSummary = {
    status: connected.length ? 'connected' : (lead?.status || 'disconnected'),
    me: lead?.me || null,
    error: lead?.error || null,
    connectedAt: lead?.connectedAt || null,
    hasSession: accounts.some((a) => a.hasSession) || connected.length > 0,
    syncing: accounts.some((a) => a.syncing),
    sync: lead?.sync || { chats: 0, messages: 0, contacts: 0, progress: null, lastSyncAt: null },
    totalAccounts: accounts.length,
    connectedAccounts: connected.length,
    accounts: accounts.map(({ qrDataUrl: _qr, ...safe }) => safe),
    updatedAt: Date.now(),
  };
  res.json({
    stats: {
      employees: counts.total || 0,
      activeEmployees: counts.active || 0,
      suspendedEmployees: counts.suspended || 0,
      chats: chatCounts.chats,
      unread: chatCounts.unread,
      messages: messageCount,
      calls: callCount,
    },
    whatsapp: waSummary,
    recentEmployees: recentRows.map(publicUser),
    checklist: {
      whatsappConnected: connected.length > 0,
      hasEmployees: (counts.total || 0) > 0,
      hasSession: waSummary.hasSession,
    },
  });
}));

/**
 * Main-database employee directory for the "Add employee" picker.
 * Source of truth: public.workers (name + login_id + department etc.).
 * Password hashes are never sent to the client; hasPassword only tells the UI
 * whether an existing login password can be reused when adding someone.
 */
adminRouter.get('/directory', asyncRoute(async (_req, res) => {
  const [{ rows: workerRows }, { rows: usedRows }] = await Promise.all([
    q(`
      SELECT id, name, login_id, phone, department, employee_id, is_active,
             (password IS NOT NULL AND password <> '') AS has_password
      FROM workers
      WHERE COALESCE(is_test, FALSE) = FALSE
      ORDER BY is_active DESC, name ASC
      LIMIT 600
    `),
    q("SELECT lower(email) AS email FROM wa_emp_users WHERE role = 'employee'"),
  ]);
  const used = new Set(usedRows.map((r) => r.email));
  const employees = workerRows
    .map((w) => {
      const loginId = cleanText(w.login_id);
      return {
        id: w.id,
        name: cleanText(w.name),
        loginId,
        phone: loosePhone(w.phone),
        department: cleanText(w.department),
        employeeId: cleanText(w.employee_id),
        isActive: Boolean(w.is_active),
        hasPassword: Boolean(w.has_password),
        alreadyAdded: Boolean(loginId) && used.has(loginId.toLowerCase()),
      };
    })
    .filter((e) => e.name && e.loginId);
  res.json({ employees, total: employees.length });
}));

adminRouter.get('/employees', asyncRoute(async (_req, res) => {
  const { rows } = await q("SELECT * FROM wa_emp_users WHERE role = 'employee' ORDER BY created_at DESC, id DESC");
  res.json({ employees: rows.map(publicUser) });
}));

adminRouter.post('/employees', asyncRoute(async (req, res) => {
  const workerId = cleanText(req.body?.workerId) || null;
  const designation = cleanDesignation(req.body?.designation);
  const requestedPassword = String(req.body?.password || '');
  let name;
  let email;
  let phone;
  let department;
  let hash;

  if (workerId) {
    // Database-picked employee: name/login ID/phone/department come from the
    // main workers table; the WaEmp password is the fixed default (123456 by
    // default) so the admin only has to pick the person and press Add.
    const { rows: workerRows } = await q(
      `SELECT id, name, login_id, phone, department, is_active
       FROM workers WHERE id = $1 AND COALESCE(is_test, FALSE) = FALSE`,
      [workerId],
    );
    const worker = workerRows[0];
    if (!worker) throw new AppError(404, 'That employee no longer exists in the database.');
    name = cleanText(worker.name);
    email = cleanText(worker.login_id).toLowerCase();
    if (!email) throw new AppError(400, 'That employee has no login ID in the database.');
    validateName(name);
    validateEmail(email);
    phone = loosePhone(worker.phone);
    department = cleanDept(worker.department || '');
    hash = await bcrypt.hash(config.defaultEmployeePassword, 10);
  } else {
    name = cleanText(req.body?.name);
    email = cleanText(req.body?.email).toLowerCase();
    phone = validatePhone(cleanText(req.body?.phone));
    department = cleanDept(req.body?.department);
    validateName(name);
    validateEmail(email);
    const problem = validatePassword(requestedPassword, { email });
    if (problem) throw new AppError(400, problem);
    hash = await bcrypt.hash(requestedPassword, 10);
  }

  const { rows: existing } = await q('SELECT id FROM wa_emp_users WHERE email = $1', [email]);
  if (existing[0]) throw new AppError(409, 'An account with this login ID already exists in WaEmp.');

  const { rows } = await q(`
    INSERT INTO wa_emp_users (name, email, password_hash, role, phone, department, designation, status, source_worker_id, is_default_password)
    VALUES ($1, $2, $3, 'employee', $4, $5, $6, 'active', $7, $8)
    RETURNING *
  `, [name, email, hash, phone, department, designation, workerId, Boolean(workerId)]);
  employeesChanged();
  res.status(201).json({ employee: publicUser(rows[0]) });
}));

adminRouter.patch('/employees/:id', asyncRoute(async (req, res) => {
  const target = await getEmployee(Number(req.params.id));
  const body = req.body || {};
  const sets = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    sets.push(`${sql} = $${params.length}`);
  };

  if (body.name !== undefined) {
    const name = cleanText(body.name);
    validateName(name);
    add('name', name);
  }
  if (body.phone !== undefined) add('phone', validatePhone(cleanText(body.phone)));
  if (body.department !== undefined) add('department', cleanDept(body.department));
  if (body.designation !== undefined) add('designation', cleanDesignation(body.designation));
  if (body.status !== undefined) {
    if (!['active', 'suspended'].includes(body.status)) throw new AppError(400, 'Status must be active or suspended.');
    add('status', body.status);
  }
  let passwordChanged = false;
  if (body.password) {
    const problem = validatePassword(body.password, { email: target.email });
    if (problem) throw new AppError(400, problem);
    const hash = await bcrypt.hash(String(body.password), 10);
    add('password_hash', hash);
    sets.push('token_version = token_version + 1');
    sets.push('is_default_password = FALSE');
    passwordChanged = true;
  }
  if (!sets.length) throw new AppError(400, 'Nothing to update.');

  params.push(target.id);
  const { rows } = await q(`UPDATE wa_emp_users SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`, params);
  const updated = publicUser(rows[0]);

  if (updated.status === 'suspended' || passwordChanged) disconnectUser(updated.id);
  employeesChanged();
  res.json({ employee: updated });
}));

adminRouter.delete('/employees/:id', asyncRoute(async (req, res) => {
  const target = await getEmployee(Number(req.params.id));
  await q('DELETE FROM wa_emp_users WHERE id = $1', [target.id]);
  disconnectUser(target.id);
  employeesChanged();
  res.json({ ok: true });
}));

adminRouter.post('/employees/:id/reset-password', asyncRoute(async (req, res) => {
  const target = await getEmployee(Number(req.params.id));
  const password = generatePassword();
  const hash = await bcrypt.hash(password, 10);
  const { rows } = await q(`
    UPDATE wa_emp_users SET password_hash = $1, token_version = token_version + 1, is_default_password = FALSE
    WHERE id = $2 RETURNING *
  `, [hash, target.id]);
  disconnectUser(target.id);
  employeesChanged();
  res.json({ password, employee: publicUser(rows[0]) });
}));

/* ---------------------- Deleted message log ----------------------- */

adminRouter.get('/deletion-logs', asyncRoute(async (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 300));
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const logs = await listDeletionLogs({ limit, accountId, search });
  res.json({ logs });
}));

/* ------------------- Multiple WhatsApp accounts ------------------- */

adminRouter.get('/whatsapp/accounts', (_req, res) => {
  res.json({ accounts: wa.getStatuses() });
});

adminRouter.post('/whatsapp/accounts', asyncRoute(async (req, res) => {
  const account = await wa.createAccount(req.body?.label);
  res.status(201).json({ account });
}));

adminRouter.patch('/whatsapp/accounts/:id', asyncRoute(async (req, res) => {
  const account = await wa.renameAccount(req.params.id, req.body?.label);
  res.json({ account });
}));

adminRouter.delete('/whatsapp/accounts/:id', asyncRoute(async (req, res) => {
  await wa.removeAccount(req.params.id);
  res.json({ ok: true });
}));

adminRouter.post('/whatsapp/accounts/:id/connect', asyncRoute(async (req, res) => {
  const session = wa.requireSession(req.params.id);
  const account = await session.connect(Boolean(req.body?.force));
  res.json({ account });
}));

adminRouter.post('/whatsapp/accounts/:id/logout', asyncRoute(async (req, res) => {
  const session = wa.requireSession(req.params.id);
  const account = await session.logout();
  res.json({ account });
}));
