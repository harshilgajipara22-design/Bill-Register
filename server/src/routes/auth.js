import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { query, withTransaction } from '../db.js';
import { config } from '../config.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { allowedAccounts } from '../middleware/gstScope.js';
import { ROLE_MODULES } from '../middleware/permissions.js';
import { parse, newPassword } from '../lib/validation.js';
import { badRequest, forbidden, unauthorized, HttpError } from '../lib/errors.js';
import { auditAuth } from '../services/audit.js';
import {
  createSession, findSession, revokeSession, revokeUserSessions,
  readSessionCookie, setSessionCookie, clearSessionCookie,
} from '../services/sessions.js';
import { sendMail } from '../services/mailer.js';
import {
  otpEnabled, newChallenge, newCode, sha256, codeHash, sameHash, maskEmail, otpMail,
  OTP_MINUTES, OTP_MAX_ATTEMPTS, OTP_MAX_SENDS, OTP_RESEND_SECONDS,
} from '../services/otp.js';

const r = Router();
const isTest = process.env.NODE_ENV === 'test';

// Per-IP limits. Only failed attempts count towards the login limit, so a
// busy office sharing one IP is not blocked by people signing in correctly.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: isTest ? 1000 : 20, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many failed sign-in attempts from this computer. Please wait 15 minutes and try again.' },
});
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: isTest ? 1000 : 10, standardHeaders: true, legacyHeaders: false });
const refreshLimiter = rateLimit({ windowMs: 60 * 1000, limit: isTest ? 1000 : 60, standardHeaders: true, legacyHeaders: false });

// Used when the email is unknown, so a wrong email takes as long as a wrong
// password and nobody can find out which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-placeholder', 12);
const BCRYPT_ROUNDS = 12;

/** The refresh cookie is only accepted together with this header. Other websites
 *  cannot add custom headers to a request without CORS approval, which blocks CSRF. */
const requireAppHeader = (req, _res, next) =>
  req.get('X-Requested-With') === 'BillRegister' ? next() : next(forbidden('Missing request header'));

/** Adds one failed attempt (wrong password or wrong code) and locks the account at the limit. */
const recordFailure = async (user, failedSoFar) => {
  const fails = Number(failedSoFar) + 1;
  const lock = fails >= config.maxFailedLogins;
  await query(
    `UPDATE users SET failed_logins = ?, locked_until = ${lock ? 'DATE_ADD(NOW(), INTERVAL ? MINUTE)' : 'locked_until'} WHERE id = ?`,
    lock ? [0, config.lockoutMinutes, user.id] : [fails, user.id]);
  return lock;
};

const lockedError = (secs) => {
  const mins = Math.ceil(Number(secs) / 60);
  return new HttpError(423, `Too many wrong attempts. This account is locked for ${mins} more minute${mins === 1 ? '' : 's'}. Ask your owner or admin if you need it sooner.`);
};

/** Password was right and the account is active: let the user in. */
const finishLogin = async (req, res, user, details = null) => {
  await query('UPDATE users SET last_login_at = NOW(), failed_logins = 0, locked_until = NULL WHERE id = ?', [user.id]);
  await auditAuth(query, req, user, 'login', details);
  res.json({ token: await startSession(req, res, user) });
};

const emailCode = async (req, email, code) => {
  try {
    await sendMail({ to: email, ...otpMail(code, req.ip) });
  } catch (e) {
    console.error('[login code email]', e.message);
    throw new HttpError(502, 'Could not send the sign-in code email. Check the email settings in server/.env, or ask your admin.');
  }
};

const startSession = async (req, res, user) => {
  const { token, sessionId } = await createSession(user.id, req);
  setSessionCookie(res, token);
  return signToken(user, sessionId);
};

r.get('/setup-status', async (_req, res) => {
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM users');
  res.json({ needsSetup: Number(n) === 0, signupOpen: Number(n) === 0 || process.env.ALLOW_SIGNUP === 'true' });
});

r.post('/register', registerLimiter, async (req, res) => {
  const body = parse(z.object({
    organization: z.string().trim().min(2).max(160),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(190),
    password: newPassword,
  }), req.body);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM users');
  if (Number(n) > 0 && process.env.ALLOW_SIGNUP !== 'true') throw forbidden('Sign-up is closed. Ask your owner to invite you.');
  const [exists] = await query('SELECT id FROM users WHERE email = ?', [body.email]);
  if (exists) throw badRequest('An account with this email already exists', { email: 'Already registered' });
  const hash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
  const user = await withTransaction(async (q) => {
    const org = await q('INSERT INTO organizations (name) VALUES (?)', [body.organization]);
    const u = await q(`INSERT INTO users (organization_id, name, email, password_hash, role, password_changed_at) VALUES (?, ?, ?, ?, 'owner', NOW())`,
      [org.insertId, body.name, body.email, hash]);
    const created = { id: u.insertId, organization_id: org.insertId };
    await auditAuth(q, req, created, 'register');
    return created;
  });
  res.status(201).json({ token: await startSession(req, res, user) });
});

r.post('/login', loginLimiter, async (req, res) => {
  const body = parse(z.object({ email: z.string().trim().toLowerCase().email().max(190), password: z.string().min(1).max(200) }), req.body);
  const [user] = await query(
    `SELECT id, organization_id, email, password_hash, status, failed_logins,
       GREATEST(TIMESTAMPDIFF(SECOND, NOW(), locked_until), 0) AS locked_secs
     FROM users WHERE email = ?`, [body.email]);

  if (user && Number(user.locked_secs) > 0) {
    await bcrypt.compare(body.password, DUMMY_HASH);
    await auditAuth(query, req, user, 'login:locked');
    throw lockedError(user.locked_secs);
  }

  const ok = await bcrypt.compare(body.password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    if (user) {
      const lock = await recordFailure(user, user.failed_logins);
      await auditAuth(query, req, user, lock ? 'login:lockout' : 'login:failed');
    }
    throw unauthorized('Email or password is incorrect');
  }
  if (user.status !== 'active') throw unauthorized('This account has been disabled');

  // Old hashes made with fewer rounds are upgraded silently on a successful sign-in.
  const rounds = bcrypt.getRounds(user.password_hash);
  if (rounds < BCRYPT_ROUNDS) await query('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(body.password, BCRYPT_ROUNDS), user.id]);

  if (!otpEnabled()) return finishLogin(req, res, user);

  // Second step: email a 6-digit code. Only one code per user is live at a time.
  const challenge = newChallenge();
  const code = newCode();
  await query('UPDATE login_otps SET consumed_at = NOW() WHERE user_id = ? AND consumed_at IS NULL', [user.id]);
  await query(
    `INSERT INTO login_otps (user_id, challenge_hash, code_hash, expires_at, ip) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), ?)`,
    [user.id, sha256(challenge), codeHash(challenge, code), OTP_MINUTES, req.ip || null]);
  await emailCode(req, user.email, code);
  await auditAuth(query, req, user, 'otp:sent');
  res.json({ otpRequired: true, challenge, email: maskEmail(user.email), expiresInMinutes: OTP_MINUTES, resendAfterSeconds: OTP_RESEND_SECONDS });
});

const challengeSchema = z.string().min(20).max(100);
const loadChallenge = async (challenge) => {
  const [c] = await query(
    `SELECT o.id, o.user_id, o.code_hash, o.attempts, o.sends,
       TIMESTAMPDIFF(SECOND, o.last_sent_at, NOW()) AS since_sent,
       u.organization_id, u.email, u.status, u.failed_logins,
       GREATEST(TIMESTAMPDIFF(SECOND, NOW(), u.locked_until), 0) AS locked_secs
     FROM login_otps o JOIN users u ON u.id = o.user_id
     WHERE o.challenge_hash = ? AND o.consumed_at IS NULL AND o.expires_at > NOW()`, [sha256(challenge)]);
  if (!c) throw unauthorized('This code has expired. Please sign in again.');
  const user = { id: c.user_id, organization_id: c.organization_id, email: c.email };
  if (Number(c.locked_secs) > 0) throw lockedError(c.locked_secs);
  if (c.status !== 'active') throw unauthorized('This account has been disabled');
  return { c, user };
};

r.post('/login/verify', loginLimiter, async (req, res) => {
  const body = parse(z.object({ challenge: challengeSchema, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  const { c, user } = await loadChallenge(body.challenge);
  if (!sameHash(codeHash(body.challenge, body.code), c.code_hash)) {
    const attempts = Number(c.attempts) + 1;
    await query(`UPDATE login_otps SET attempts = ?${attempts >= OTP_MAX_ATTEMPTS ? ', consumed_at = NOW()' : ''} WHERE id = ?`, [attempts, c.id]);
    const lock = await recordFailure(user, c.failed_logins);
    await auditAuth(query, req, user, lock ? 'login:lockout' : 'otp:failed');
    if (lock) throw lockedError(config.lockoutMinutes * 60);
    if (attempts >= OTP_MAX_ATTEMPTS) throw unauthorized('Too many wrong codes. Please sign in again.');
    const left = OTP_MAX_ATTEMPTS - attempts;
    throw badRequest(`Wrong code. ${left} attempt${left === 1 ? '' : 's'} left.`, { code: 'Wrong code' });
  }
  await query('UPDATE login_otps SET consumed_at = NOW() WHERE id = ?', [c.id]);
  await finishLogin(req, res, user, { otp: true });
});

r.post('/login/resend', loginLimiter, async (req, res) => {
  const body = parse(z.object({ challenge: challengeSchema }), req.body);
  const { c, user } = await loadChallenge(body.challenge);
  const wait = OTP_RESEND_SECONDS - Number(c.since_sent);
  if (wait > 0) throw new HttpError(429, `Please wait ${wait} seconds before asking for a new code.`);
  if (Number(c.sends) >= OTP_MAX_SENDS) throw new HttpError(429, 'Too many codes sent. Please sign in again.');
  const code = newCode();
  await query(
    `UPDATE login_otps SET code_hash = ?, attempts = 0, sends = sends + 1, last_sent_at = NOW(),
       expires_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?`, [codeHash(body.challenge, code), OTP_MINUTES, c.id]);
  await emailCode(req, user.email, code);
  await auditAuth(query, req, user, 'otp:sent', { resend: true });
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

// Swaps the httpOnly session cookie for a fresh short-lived access token.
r.post('/refresh', refreshLimiter, requireAppHeader, async (req, res) => {
  const session = await findSession(readSessionCookie(req));
  if (!session) { clearSessionCookie(res); throw unauthorized('Please sign in'); }
  const [user] = await query('SELECT id, organization_id, status FROM users WHERE id = ?', [session.user_id]);
  if (!user || user.status !== 'active') {
    await revokeSession(session.id);
    clearSessionCookie(res);
    throw unauthorized('This account is not active');
  }
  res.json({ token: signToken(user, session.id) });
});

r.post('/logout', requireAppHeader, async (req, res) => {
  const session = await findSession(readSessionCookie(req));
  if (session) {
    await revokeSession(session.id);
    const [user] = await query('SELECT id, organization_id FROM users WHERE id = ?', [session.user_id]);
    if (user) await auditAuth(query, req, user, 'logout');
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Ends every other signed-in browser for this user (e.g. after a lost laptop).
r.post('/logout-others', requireAuth, async (req, res) => {
  await revokeUserSessions(req.user.id, req.sessionId);
  await auditAuth(query, req, req.user, 'logout:others');
  res.json({ ok: true });
});

r.get('/me', requireAuth, async (req, res) => {
  const ids = (await allowedAccounts(req.user)).map((a) => a.id);
  const accounts = ids.length ? await query(
    `SELECT g.id, g.gstin, g.legal_name, g.trade_name, g.state_name, g.state_code, g.status
       FROM gst_accounts g WHERE g.id IN (?) ORDER BY COALESCE(g.trade_name, g.legal_name)`, [ids]) : [];
  const [org] = await query('SELECT id, name FROM organizations WHERE id = ?', [req.user.organization_id]);
  res.json({ user: req.user, organization: org, accounts, modules: ROLE_MODULES[req.user.role] });
});

r.post('/change-password', requireAuth, loginLimiter, async (req, res) => {
  const body = parse(z.object({ current: z.string().min(1).max(200), next: newPassword }), req.body);
  const [u] = await query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(body.current, u.password_hash))) throw badRequest('Current password is incorrect', { current: 'Incorrect' });
  if (body.current === body.next) throw badRequest('Choose a password different from the current one', { next: 'Same as current' });
  const hash = await bcrypt.hash(body.next, BCRYPT_ROUNDS);
  await withTransaction(async (q) => {
    await q('UPDATE users SET password_hash = ?, password_changed_at = NOW() WHERE id = ?', [hash, req.user.id]);
    // Every other browser signed in as this user is signed out.
    await revokeUserSessions(req.user.id, req.sessionId, q);
    await auditAuth(q, req, req.user, 'password:change');
  });
  res.json({ ok: true });
});

export default r;
