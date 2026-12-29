import express from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { publicUser, q } from '../db.js';
import { AppError, asyncRoute } from '../errors.js';
import { findUserByEmail, findUserById, requireAuth, signToken } from '../auth.js';
import { emitAdmins } from '../realtime.js';

export const authRouter = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  // Only failed attempts count: a busy office NAT where everyone signs in
  // successfully must never lock the team out, while password guessing still hits the cap.
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.' }),
});

const dummyHash = bcrypt.hashSync('not-a-real-password-1a2b3c', 10);

export function validatePassword(password, { email = '' } = {}) {
  const value = String(password || '');
  if (value.length < 8) return 'Password must be at least 8 characters long.';
  if (value.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'Password must include at least one letter and one number.';
  if (email && value.toLowerCase() === String(email).toLowerCase()) return 'Password cannot be the same as the email address.';
  return null;
}

authRouter.get('/info', asyncRoute(async (_req, res) => {
  const admin = await findUserByEmail(config.adminEmail);
  res.json({
    defaultAdmin: admin
      ? { email: admin.email, password: admin.is_default_password ? 'Admin@12345' : null }
      : null,
  });
}));

authRouter.post('/login', loginLimiter, asyncRoute(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) throw new AppError(400, 'Enter your email and password.');

  const user = await findUserByEmail(email);
  const ok = await bcrypt.compare(password, user?.password_hash || dummyHash);
  if (!user || !ok) throw new AppError(401, 'Incorrect email or password.');
  if (user.status !== 'active') {
    throw new AppError(403, 'Your workspace access has been suspended. Contact your admin.', 'suspended');
  }

  const { rows } = await q('UPDATE wa_emp_users SET last_login_at = NOW() WHERE id = $1 RETURNING *', [user.id]);
  const fresh = rows[0];
  res.json({ token: signToken(fresh), user: publicUser(fresh) });
}));

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, asyncRoute(async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const row = await findUserById(req.user.id);
  if (!row) throw new AppError(404, 'Account not found.');

  const ok = await bcrypt.compare(currentPassword, row.password_hash);
  if (!ok) throw new AppError(400, 'Your current password is incorrect.');
  if (await bcrypt.compare(newPassword, row.password_hash)) {
    throw new AppError(400, 'Choose a new password that is different from your current one.');
  }
  const problem = validatePassword(newPassword, { email: row.email });
  if (problem) throw new AppError(400, problem);

  const hash = await bcrypt.hash(newPassword, 10);
  const { rows } = await q(
    `UPDATE wa_emp_users SET password_hash = $1, token_version = token_version + 1, is_default_password = FALSE
     WHERE id = $2 RETURNING *`,
    [hash, row.id],
  );
  const updated = rows[0];
  emitAdmins('employees:changed', { reason: 'password' });
  res.json({ token: signToken(updated), user: publicUser(updated) });
}));
