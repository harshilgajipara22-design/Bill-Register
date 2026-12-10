import { Router } from 'express';
import { query } from '../db.js';
import { allowedAccounts } from '../middleware/gstScope.js';
import { requireModule } from '../middleware/permissions.js';

const r = Router();

// A user sees organization-wide notices and those for GST accounts they can access.
const visible = async (user) => {
  const ids = (await allowedAccounts(user)).map((a) => Number(a.id));
  return { sql: `n.organization_id = ? AND (n.gst_account_id IS NULL ${ids.length ? 'OR n.gst_account_id IN (?)' : ''})`, params: ids.length ? [user.organization_id, ids] : [user.organization_id] };
};

r.get('/', async (req, res) => {
  const v = await visible(req.user);
  const rows = await query(
    `SELECT n.id, n.type, n.title, n.message, n.bill_id, n.gst_account_id, n.created_at, (nr.user_id IS NOT NULL) AS is_read,
       COALESCE(g.trade_name, g.legal_name) AS gst_account_name
     FROM notifications n LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
     LEFT JOIN gst_accounts g ON g.id = n.gst_account_id
     WHERE ${v.sql} ORDER BY n.created_at DESC, n.id DESC LIMIT 50`, [req.user.id, ...v.params]);
  res.json({ rows, unread: rows.filter((x) => !Number(x.is_read)).length });
});

r.post('/read-all', async (req, res) => {
  const v = await visible(req.user);
  await query(`INSERT IGNORE INTO notification_reads (notification_id, user_id) SELECT n.id, ? FROM notifications n WHERE ${v.sql}`, [req.user.id, ...v.params]);
  res.json({ ok: true });
});

r.post('/:id/read', async (req, res) => {
  const v = await visible(req.user);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid notification' });
  await query(`INSERT IGNORE INTO notification_reads (notification_id, user_id) SELECT n.id, ? FROM notifications n WHERE n.id = ? AND ${v.sql}`, [req.user.id, id, ...v.params]);
  res.json({ ok: true });
});

export const auditRouter = Router();
auditRouter.get('/', requireModule('audit'), async (req, res) => {
  const entity = typeof req.query.entity === 'string' ? req.query.entity.slice(0, 40) : '';
  const rows = await query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.gst_account_id, a.created_at, a.ip, u.name AS user_name,
       COALESCE(g.trade_name, g.legal_name) AS gst_account_name
     FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN gst_accounts g ON g.id = a.gst_account_id
     WHERE a.organization_id = ? ${entity ? 'AND a.entity = ?' : ''} ORDER BY a.id DESC LIMIT 200`,
  [req.user.organization_id, ...(entity ? [entity] : [])]);
  res.json(rows);
});

export default r;
