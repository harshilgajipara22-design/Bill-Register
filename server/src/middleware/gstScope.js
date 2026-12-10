import { query } from '../db.js';
import { badRequest, forbidden } from '../lib/errors.js';

/** The GST accounts this user may see. Owners and admins: every account in the
 *  organization. Accountants and staff: only those granted in user_gst_access. */
export const allowedAccounts = async (user) => {
  if (user.role === 'owner' || user.role === 'admin') {
    return query(
      `SELECT id, status, 1 AS can_edit FROM gst_accounts WHERE organization_id = ? AND status <> 'archived'`,
      [user.organization_id]);
  }
  return query(
    `SELECT g.id, g.status, a.can_edit FROM user_gst_access a
       JOIN gst_accounts g ON g.id = a.gst_account_id
      WHERE a.user_id = ? AND g.organization_id = ? AND g.status <> 'archived'`,
    [user.id, user.organization_id]);
};

/**
 * Resolves the X-GST-Account header (a GST account id, or "all") into req.scope:
 *   { ids: [allowed ids in scope], single: id | null, editable: Set<id> }
 * Every financial query must filter by req.scope.ids. This is the backend
 * isolation guarantee; the frontend switcher is only a convenience.
 */
export const gstScope = async (req, _res, next) => {
  try {
    const raw = String(req.get('X-GST-Account') || req.query.gst || 'all').trim();
    const accounts = await allowedAccounts(req.user);
    const editable = new Set(accounts.filter((a) => a.can_edit && a.status === 'active').map((a) => Number(a.id)));
    if (raw === 'all') {
      req.scope = { ids: accounts.map((a) => Number(a.id)), single: null, editable };
    } else {
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid GST account');
      if (!accounts.some((a) => Number(a.id) === id)) throw forbidden('You do not have access to this GST account');
      req.scope = { ids: [id], single: id, editable };
    }
    next();
  } catch (e) { next(e); }
};

/** Returns a SQL fragment + params restricting a column to the scope.
 *  An empty scope matches nothing (never everything). */
export const scopeSql = (scope, column = 'gst_account_id') =>
  scope.ids.length ? { sql: `${column} IN (?)`, params: [scope.ids] } : { sql: '1 = 0', params: [] };

/** For writes: the target account must be in scope and editable by this user. */
export const assertWritable = (req, gstAccountId) => {
  const id = Number(gstAccountId);
  if (!req.scope.ids.includes(id)) throw forbidden('You do not have access to this GST account');
  if (!req.scope.editable.has(id)) throw forbidden('This GST account is read-only for you or is inactive');
  return id;
};

/** Picks the GST account for a new record: the selected one, or body.gst_account_id in consolidated view. */
export const targetAccount = (req, bodyId) => {
  const id = req.scope.single ?? (bodyId ? Number(bodyId) : null);
  if (!id) throw badRequest('Choose which GST account this belongs to', { gst_account_id: 'Required' });
  return assertWritable(req, id);
};
