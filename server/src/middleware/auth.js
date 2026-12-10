import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { unauthorized } from '../lib/errors.js';

const JWT_OPTS = { algorithm: 'HS256', issuer: 'billpro', audience: 'billpro-api' };

/** Short-lived access token, tied to one server-side session (sid). */
export const signToken = (user, sessionId) =>
  jwt.sign({ sub: user.id, org: user.organization_id, sid: sessionId }, config.jwtSecret, { ...JWT_OPTS, expiresIn: config.accessTokenTtl });

/** Verifies the token, then loads the user and their session fresh from the database on
 *  every request, so sign-out, a disabled account or a changed role take effect at once. */
export const requireAuth = async (req, _res, next) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: JWT_OPTS.issuer, audience: JWT_OPTS.audience });
    } catch { throw unauthorized('Your session has expired. Please sign in again.'); }
    if (!payload.sid) throw unauthorized('Your session has expired. Please sign in again.');
    const [user] = await query(
      `SELECT u.id, u.organization_id, u.name, u.email, u.role, u.status
         FROM users u JOIN user_sessions s ON s.user_id = u.id
        WHERE u.id = ? AND s.id = ? AND s.revoked_at IS NULL AND s.expires_at > NOW()`, [payload.sub, payload.sid]);
    if (!user) throw unauthorized('Your session has ended. Please sign in again.');
    if (user.status !== 'active') throw unauthorized('This account is not active');
    req.user = user;
    req.sessionId = payload.sid;
    next();
  } catch (e) { next(e); }
};
