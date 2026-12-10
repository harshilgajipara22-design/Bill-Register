import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, withTransaction } from '../db.js';
import { requireModule } from '../middleware/permissions.js';
import { parse, id as idSchema, newPassword } from '../lib/validation.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../services/audit.js';
import { revokeUserSessions } from '../services/sessions.js';

const r = Router();
r.use(requireModule('team'));

const accessSchema = z.array(z.object({ gst_account_id: z.coerce.number().int().positive(), can_edit: z.boolean().default(true) })).default([]);
const userSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(190),
  role: z.enum(['admin', 'accountant', 'staff']),
  password: newPassword.optional().or(z.literal('').transform(() => undefined)),
  access: accessSchema,
});

const listUsers = async (orgId) => {
  const users = await query(
    `SELECT id, name, email, role, status, last_login_at, created_at, (locked_until > NOW()) AS locked FROM users WHERE organization_id = ? ORDER BY FIELD(role,'owner','admin','accountant','staff'), name`, [orgId]);
  const access = await query(
    `SELECT a.user_id, a.gst_account_id, a.can_edit FROM user_gst_access a JOIN users u ON u.id = a.user_id WHERE u.organization_id = ?`, [orgId]);
  return users.map((u) => ({ ...u, access: access.filter((a) => a.user_id === u.id).map((a) => ({ gst_account_id: a.gst_account_id, can_edit: !!a.can_edit })) }));
};

const checkAccounts = async (orgId, access) => {
  if (!access.length) return;
  const ids = access.map((a) => a.gst_account_id);
  const rows = await query('SELECT id FROM gst_accounts WHERE organization_id = ? AND id IN (?)', [orgId, ids]);
  if (rows.length !== new Set(ids).size) throw badRequest('One of the GST accounts is not in your organization');
};

const writeAccess = async (q, userId, access) => {
  await q('DELETE FROM user_gst_access WHERE user_id = ?', [userId]);
  for (const a of access) await q('INSERT INTO user_gst_access (user_id, gst_account_id, can_edit) VALUES (?,?,?)', [userId, a.gst_account_id, a.can_edit ? 1 : 0]);
};

// Admins cannot manage the owner or other admins; only the owner can.
const guardTarget = (actor, target, newRole) => {
  if (target?.role === 'owner') throw forbidden('The owner account can only be changed by the owner in Settings');
  if (actor.role !== 'owner' && (target?.role === 'admin' || newRole === 'admin')) throw forbidden('Only the owner can add or change admins');
};

r.get('/', async (req, res) => res.json(await listUsers(req.user.organization_id)));

r.post('/', requireModule('team', 'edit'), async (req, res) => {
  const v = parse(userSchema, req.body);
  if (!v.password) throw badRequest('Set a starting password', { password: 'Required' });
  guardTarget(req.user, null, v.role);
  await checkAccounts(req.user.organization_id, v.access);
  const [dup] = await query('SELECT id FROM users WHERE email = ?', [v.email]);
  if (dup) throw conflict('This email is already used', { email: 'Already used' });
  const hash = await bcrypt.hash(v.password, 12);
  await withTransaction(async (q) => {
    const ins = await q('INSERT INTO users (organization_id, name, email, password_hash, role, password_changed_at) VALUES (?,?,?,?,?,NOW())', [req.user.organization_id, v.name, v.email, hash, v.role]);
    await writeAccess(q, ins.insertId, v.access);
    await audit(q, req, { action: 'create', entity: 'user', entityId: ins.insertId, after: { name: v.name, email: v.email, role: v.role, access: v.access } });
  });
  res.status(201).json(await listUsers(req.user.organization_id));
});

r.put('/:id', requireModule('team', 'edit'), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const [target] = await query('SELECT id, role, name, email, status FROM users WHERE id = ? AND organization_id = ?', [id, req.user.organization_id]);
  if (!target) throw notFound('User not found');
  const v = parse(userSchema, req.body);
  guardTarget(req.user, target, v.role);
  await checkAccounts(req.user.organization_id, v.access);
  const [dup] = await query('SELECT id FROM users WHERE email = ? AND id <> ?', [v.email, id]);
  if (dup) throw conflict('This email is already used', { email: 'Already used' });
  await withTransaction(async (q) => {
    await q('UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?', [v.name, v.email, v.role, id]);
    if (v.password) {
      // A reset password also unlocks the account and signs the user out everywhere.
      await q('UPDATE users SET password_hash = ?, password_changed_at = NOW(), failed_logins = 0, locked_until = NULL WHERE id = ?', [await bcrypt.hash(v.password, 12), id]);
      await revokeUserSessions(id, 0, q);
    }
    await writeAccess(q, id, v.access);
    await audit(q, req, { action: 'update', entity: 'user', entityId: id, before: target, after: { name: v.name, email: v.email, role: v.role, access: v.access, password_reset: !!v.password } });
  });
  res.json(await listUsers(req.user.organization_id));
});

r.post('/:id/status', requireModule('team', 'edit'), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const { status } = parse(z.object({ status: z.enum(['active', 'disabled']) }), req.body);
  const [target] = await query('SELECT id, role FROM users WHERE id = ? AND organization_id = ?', [id, req.user.organization_id]);
  if (!target) throw notFound('User not found');
  if (target.id === req.user.id) throw badRequest('You cannot disable your own account');
  guardTarget(req.user, target, target.role);
  await withTransaction(async (q) => {
    await q(`UPDATE users SET status = ?${status === 'active' ? ', failed_logins = 0, locked_until = NULL' : ''} WHERE id = ?`, [status, id]);
    if (status === 'disabled') await revokeUserSessions(id, 0, q);
    await audit(q, req, { action: `status:${status}`, entity: 'user', entityId: id });
  });
  res.json(await listUsers(req.user.organization_id));
});

export default r;
