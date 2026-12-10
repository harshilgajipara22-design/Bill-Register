import crypto from 'node:crypto';
import { query } from '../db.js';
import { config } from '../config.js';

// Refresh tokens are random 256-bit values. Only their SHA-256 hash is stored,
// so a copy of the database cannot be used to sign in.
const COOKIE = 'brp_session';
const COOKIE_PATH = '/api/auth';
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

export const createSession = async (userId, req) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const ins = await query(
    `INSERT INTO user_sessions (user_id, token_hash, ip, user_agent, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [userId, hash(token), req.ip || null, String(req.get('user-agent') || '').slice(0, 255), config.sessionMaxDays]);
  return { token, sessionId: ins.insertId };
};

/** A session is valid while not revoked, not past its absolute expiry, and used within the idle window. */
export const findSession = async (token) => {
  if (!token || token.length > 100) return null;
  const [s] = await query(
    `SELECT s.id, s.user_id FROM user_sessions s
      WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > NOW()
        AND s.last_used_at > DATE_SUB(NOW(), INTERVAL ? DAY)`, [hash(token), config.sessionIdleDays]);
  if (s) await query('UPDATE user_sessions SET last_used_at = NOW() WHERE id = ?', [s.id]);
  return s || null;
};

export const revokeSession = (id) => query('UPDATE user_sessions SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL', [id]);

/** Signs a user out everywhere (optionally keeping the current session). Accepts a transaction runner. */
export const revokeUserSessions = (userId, exceptSessionId = 0, q = query) =>
  q('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND id <> ? AND revoked_at IS NULL', [userId, exceptSessionId]);

export const readSessionCookie = (req) => {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
};

const cookieOptions = () => ({
  httpOnly: true, // JavaScript in the page can never read it
  sameSite: 'strict', // never sent on requests started by other sites
  secure: config.cookieSecure,
  path: COOKIE_PATH, // only sent to /api/auth/*, not to every API call
});

export const setSessionCookie = (res, token) =>
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: config.sessionMaxDays * 24 * 60 * 60 * 1000 });

export const clearSessionCookie = (res) => res.clearCookie(COOKIE, cookieOptions());
