import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { publicUser, q } from './db.js';
import { AppError } from './errors.js';

export async function findUserByEmail(email) {
  const { rows } = await q('SELECT * FROM wa_emp_users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  return rows[0] || null;
}

export async function findUserById(id) {
  const { rows } = await q('SELECT * FROM wa_emp_users WHERE id = $1', [id]);
  return rows[0] || null;
}

export function signToken(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role, tv: user.token_version ?? 0, scope: 'waemp' },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn },
  );
}

/**
 * Validates a WaEmp JWT and re-checks the live user row, so suspensions and
 * password resets revoke access immediately. Tokens without the waemp scope
 * (including main CRM tokens) are rejected.
 */
export async function authenticateToken(token) {
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
  if (payload?.scope !== 'waemp') return null;
  const row = await findUserById(Number(payload.sub));
  if (!row) return null;
  if (row.status !== 'active') return null;
  if ((row.token_version ?? 0) !== (payload.tv ?? 0)) return null;
  return { ...publicUser(row), tokenVersion: row.token_version };
}

function bearerFrom(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

export function requireAuth(req, _res, next) {
  (async () => {
    const user = await authenticateToken(bearerFrom(req));
    if (!user) throw new AppError(401, 'Your session has expired. Please sign in again.', 'unauthorized');
    req.user = user;
  })().then(() => next(), next);
}

/** Media elements cannot send Authorization headers, so they may pass ?token=. */
export function requireMediaAuth(req, _res, next) {
  (async () => {
    const token = bearerFrom(req) || (typeof req.query.token === 'string' ? req.query.token : null);
    const user = await authenticateToken(token);
    if (!user) throw new AppError(401, 'Your session has expired. Please sign in again.', 'unauthorized');
    req.user = user;
  })().then(() => next(), next);
}

export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new AppError(401, 'Please sign in.', 'unauthorized'));
  if (req.user.role !== 'admin') return next(new AppError(403, 'Admin access is required for this action.', 'forbidden'));
  return next();
}
