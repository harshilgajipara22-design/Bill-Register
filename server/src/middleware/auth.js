import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { unauthorized } from '../lib/errors.js';

export const signToken = (user) =>
  jwt.sign({ sub: user.id, org: user.organization_id }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });

/** Verifies the token and loads the user fresh from the database on every request,
 *  so a disabled user or changed role takes effect immediately. */
export const requireAuth = async (req, _res, next) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try { payload = jwt.verify(token, config.jwtSecret); } catch { throw unauthorized('Your session has expired. Please sign in again.'); }
    const [user] = await query(
      'SELECT id, organization_id, name, email, role, status FROM users WHERE id = ?', [payload.sub]);
    if (!user || user.status !== 'active') throw unauthorized('This account is not active');
    req.user = user;
    next();
  } catch (e) { next(e); }
};
