import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db.js';
import { requireModule, requireRole } from '../middleware/permissions.js';
import { allowedAccounts } from '../middleware/gstScope.js';
import { parse, gstin, gstinChecksumOk, STATES, id as idSchema } from '../lib/validation.js';
import { badRequest, conflict, notFound, forbidden } from '../lib/errors.js';
import { audit } from '../services/audit.js';

const r = Router();

const accountSchema = z.object({
  gstin,
  legal_name: z.string().trim().min(2).max(200),
  trade_name: z.string().trim().max(200).optional().nullable(),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Invalid PAN').optional().nullable().or(z.literal('')),
  address_line1: z.string().trim().max(200).optional().nullable(),
  address_line2: z.string().trim().max(200).optional().nullable(),
  city: z.string().trim().max(100).optional().nullable(),
  state_code: z.string().regex(/^\d{2}$/),
  pincode: z.string().trim().regex(/^\d{6}$/, '6 digit PIN code').optional().nullable().or(z.literal('')),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  phone: z.string().trim().max(30).optional().nullable(),
  financial_year_start_month: z.coerce.number().int().min(1).max(12).default(4),
}).superRefine((v, ctx) => {
  if (!STATES[v.state_code]) ctx.addIssue({ path: ['state_code'], code: 'custom', message: 'Unknown state code' });
  if (v.gstin.slice(0, 2) !== v.state_code) ctx.addIssue({ path: ['state_code'], code: 'custom', message: 'State code must match the first two digits of the GSTIN' });
  if (!gstinChecksumOk(v.gstin)) ctx.addIssue({ path: ['gstin'], code: 'custom', message: 'GSTIN check digit does not match. Please re-check it.' });
  if (v.pan && v.gstin.slice(2, 12) !== v.pan) ctx.addIssue({ path: ['pan'], code: 'custom', message: 'PAN must match characters 3 to 12 of the GSTIN' });
});

const clean = (v) => ({ ...v, pan: v.pan || v.gstin.slice(2, 12), pincode: v.pincode || null, email: v.email || null, state_name: STATES[v.state_code] });

const loadOwned = async (req, id) => {
  const [acc] = await query('SELECT * FROM gst_accounts WHERE id = ? AND organization_id = ?', [id, req.user.organization_id]);
  if (!acc) throw notFound('GST account not found');
  const allowed = (await allowedAccounts(req.user)).some((a) => Number(a.id) === Number(id));
  // Archived accounts are outside everyone's scope; only the owner and admins may still open them.
  const archivedButManager = acc.status === 'archived' && ['owner', 'admin'].includes(req.user.role);
  if (!allowed && !archivedButManager) throw forbidden('You do not have access to this GST account');
  return acc;
};

r.get('/states', (_req, res) => res.json(Object.entries(STATES).map(([code, name]) => ({ code, name }))));

// Every account the user can see, with its live financial summary.
r.get('/', requireModule('gst_accounts'), async (req, res) => {
  const includeArchived = req.query.archived === '1' && ['owner', 'admin'].includes(req.user.role);
  const ids = (await allowedAccounts(req.user)).map((a) => Number(a.id));
  let rows = [];
  const where = includeArchived ? 'g.organization_id = ?' : 'g.id IN (?)';
  const param = includeArchived ? req.user.organization_id : ids;
  if (includeArchived || ids.length) {
    rows = await query(
      `SELECT g.*,
         COALESCE(s.receivable, 0) AS receivable, COALESCE(s.payable, 0) AS payable,
         COALESCE(s.overdue, 0) AS overdue, COALESCE(s.open_bills, 0) AS open_bills,
         COALESCE(s.bill_count, 0) AS bill_count
       FROM gst_accounts g
       LEFT JOIN (
         SELECT gst_account_id,
           SUM(CASE WHEN type = 'sale' THEN outstanding_amount ELSE 0 END) AS receivable,
           SUM(CASE WHEN type = 'purchase' THEN outstanding_amount ELSE 0 END) AS payable,
           SUM(CASE WHEN status = 'overdue' THEN outstanding_amount ELSE 0 END) AS overdue,
           SUM(CASE WHEN status <> 'paid' THEN 1 ELSE 0 END) AS open_bills,
           COUNT(*) AS bill_count
         FROM bill_balances GROUP BY gst_account_id
       ) s ON s.gst_account_id = g.id
       WHERE ${where}
       ORDER BY g.status = 'active' DESC, COALESCE(g.trade_name, g.legal_name)`, [param]);
  }
  res.json(rows);
});

r.get('/:id', requireModule('gst_accounts'), async (req, res) => {
  res.json(await loadOwned(req, parse(idSchema, req.params.id)));
});

r.post('/', requireModule('gst_accounts', 'edit'), async (req, res) => {
  const v = clean(parse(accountSchema, req.body));
  const [dup] = await query('SELECT id FROM gst_accounts WHERE organization_id = ? AND gstin = ?', [req.user.organization_id, v.gstin]);
  if (dup) throw conflict('This GSTIN is already added', { gstin: 'Already exists' });
  const created = await withTransaction(async (q) => {
    const ins = await q(
      `INSERT INTO gst_accounts (organization_id, gstin, legal_name, trade_name, pan, address_line1, address_line2, city,
        state_name, state_code, pincode, email, phone, financial_year_start_month)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.organization_id, v.gstin, v.legal_name, v.trade_name || null, v.pan, v.address_line1 || null, v.address_line2 || null,
        v.city || null, v.state_name, v.state_code, v.pincode, v.email, v.phone || null, v.financial_year_start_month]);
    await audit(q, req, { action: 'create', entity: 'gst_account', entityId: ins.insertId, gstAccountId: ins.insertId, after: v });
    return ins.insertId;
  });
  res.status(201).json(await loadOwned(req, created));
});

r.put('/:id', requireModule('gst_accounts', 'edit'), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const before = await loadOwned(req, id);
  const v = clean(parse(accountSchema, req.body));
  if (v.gstin !== before.gstin) {
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM bills WHERE gst_account_id = ?', [id]);
    if (Number(n) > 0) throw conflict('GSTIN cannot be changed after bills are recorded. Add a new GST account instead.', { gstin: 'Locked' });
  }
  await withTransaction(async (q) => {
    await q(
      `UPDATE gst_accounts SET gstin=?, legal_name=?, trade_name=?, pan=?, address_line1=?, address_line2=?, city=?, state_name=?,
        state_code=?, pincode=?, email=?, phone=?, financial_year_start_month=? WHERE id = ?`,
      [v.gstin, v.legal_name, v.trade_name || null, v.pan, v.address_line1 || null, v.address_line2 || null, v.city || null,
        v.state_name, v.state_code, v.pincode, v.email, v.phone || null, v.financial_year_start_month, id]);
    await audit(q, req, { action: 'update', entity: 'gst_account', entityId: id, gstAccountId: id, before, after: v });
  });
  res.json(await loadOwned(req, id));
});

// Deactivate / reactivate / archive. Records stay intact.
r.post('/:id/status', requireModule('gst_accounts', 'edit'), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const { status } = parse(z.object({ status: z.enum(['active', 'inactive', 'archived']) }), req.body);
  if (status === 'archived' && req.user.role !== 'owner') throw forbidden('Only the owner can archive a GST account');
  const before = await loadOwned(req, id);
  await withTransaction(async (q) => {
    await q('UPDATE gst_accounts SET status = ? WHERE id = ?', [status, id]);
    await audit(q, req, { action: `status:${status}`, entity: 'gst_account', entityId: id, gstAccountId: id, before: { status: before.status }, after: { status } });
  });
  res.json({ ok: true, status });
});

// Hard delete only for an account with no financial records, by the owner, after typing the GSTIN.
r.delete('/:id', requireRole('owner'), async (req, res) => {
  const id = parse(idSchema, req.params.id);
  const acc = await loadOwned(req, id);
  const { confirm_gstin } = parse(z.object({ confirm_gstin: z.string() }), req.body || {});
  if (confirm_gstin.trim().toUpperCase() !== acc.gstin) throw badRequest('Type the GSTIN exactly to confirm', { confirm_gstin: 'Does not match' });
  const [c] = await query(
    `SELECT (SELECT COUNT(*) FROM bills WHERE gst_account_id = ?) + (SELECT COUNT(*) FROM payments WHERE gst_account_id = ?)
          + (SELECT COUNT(*) FROM parties WHERE gst_account_id = ?) + (SELECT COUNT(*) FROM documents WHERE gst_account_id = ?) AS n`,
    [id, id, id, id]);
  if (Number(c.n) > 0) throw conflict('This account has records, so it can only be deactivated or archived, not deleted.');
  await withTransaction(async (q) => {
    await q('DELETE FROM notifications WHERE gst_account_id = ?', [id]);
    await q('DELETE FROM gst_accounts WHERE id = ?', [id]);
    await audit(q, req, { action: 'delete', entity: 'gst_account', entityId: id, before: acc });
  });
  res.json({ ok: true });
});

export default r;
