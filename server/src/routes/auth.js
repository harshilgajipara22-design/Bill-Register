import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { query, withTransaction } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { allowedAccounts } from '../middleware/gstScope.js';
import { ROLE_MODULES } from '../middleware/permissions.js';
import { parse } from '../lib/validation.js';
import { badRequest, forbidden, unauthorized } from '../lib/errors.js';

const r = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

const password = z.string().min(8, 'At least 8 characters').max(100);

r.get('/setup-status', async (_req, res) => {
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM users');
  res.json({ needsSetup: Number(n) === 0, signupOpen: Number(n) === 0 || process.env.ALLOW_SIGNUP === 'true' });
});

r.post('/register', limiter, async (req, res) => {
  const body = parse(z.object({
    organization: z.string().trim().min(2).max(160),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email(),
    password,
  }), req.body);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM users');
  if (Number(n) > 0 && process.env.ALLOW_SIGNUP !== 'true') throw forbidden('Sign-up is closed. Ask your owner to invite you.');
  const [exists] = await query('SELECT id FROM users WHERE email = ?', [body.email]);
  if (exists) throw badRequest('An account with this email already exists', { email: 'Already registered' });
  const hash = await bcrypt.hash(body.password, 12);
  const user = await withTransaction(async (q) => {
    const org = await q('INSERT INTO organizations (name) VALUES (?)', [body.organization]);
    const u = await q(`INSERT INTO users (organization_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, 'owner')`,
      [org.insertId, body.name, body.email, hash]);
    return { id: u.insertId, organization_id: org.insertId };
  });
  res.status(201).json({ token: signToken(user) });
});

r.post('/login', limiter, async (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) }), req.body);
  const [user] = await query('SELECT id, organization_id, password_hash, status FROM users WHERE email = ?', [body.email]);
  const ok = user && (await bcrypt.compare(body.password, user.password_hash));
  if (!ok) throw unauthorized('Email or password is incorrect');
  if (user.status !== 'active') throw unauthorized('This account has been disabled');
  await query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
  res.json({ token: signToken(user) });
});

r.get('/me', requireAuth, async (req, res) => {
  const ids = (await allowedAccounts(req.user)).map((a) => a.id);
  const accounts = ids.length ? await query(
    `SELECT g.id, g.gstin, g.legal_name, g.trade_name, g.state_name, g.state_code, g.status
       FROM gst_accounts g WHERE g.id IN (?) ORDER BY COALESCE(g.trade_name, g.legal_name)`, [ids]) : [];
  const [org] = await query('SELECT id, name FROM organizations WHERE id = ?', [req.user.organization_id]);
  res.json({ user: req.user, organization: org, accounts, modules: ROLE_MODULES[req.user.role] });
});

r.post('/change-password', requireAuth, async (req, res) => {
  const body = parse(z.object({ current: z.string().min(1), next: password }), req.body);
  const [u] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(body.current, u.password_hash))) throw badRequest('Current password is incorrect', { current: 'Incorrect' });
  await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(body.next, 12), req.user.id]);
  res.json({ ok: true });
});

export default r;
