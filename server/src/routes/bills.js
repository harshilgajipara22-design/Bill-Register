import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db.js';
import { requireModule, canDelete } from '../middleware/permissions.js';
import { scopeSql, targetAccount, assertWritable } from '../middleware/gstScope.js';
import { parse, money, isoDate, id as idSchema } from '../lib/validation.js';
import { conflict, notFound, forbidden, badRequest } from '../lib/errors.js';
import { toPaise } from '../lib/money.js';
import { computeBillAmounts } from '../services/bills.js';
import { writeBillLedger } from '../services/ledger.js';
import { audit } from '../services/audit.js';

const r = Router();

const itemSchema = z.object({
  description: z.string().trim().min(1).max(300),
  hsn_sac: z.string().trim().max(12).optional().nullable(),
  quantity: z.coerce.number().positive().default(1),
  unit: z.string().trim().max(20).optional().nullable(),
  rate: money.default('0'),
  taxable_amount: money.optional().nullable(),
  gst_rate: z.coerce.number().min(0).max(40).default(0),
});

const billSchema = z.object({
  gst_account_id: z.coerce.number().int().positive().optional(),
  party_id: z.coerce.number().int().positive(),
  type: z.enum(['purchase', 'sale']).default('purchase'),
  bill_no: z.string().trim().min(1).max(60),
  bill_date: isoDate,
  due_date: isoDate,
  taxable_amount: money.default('0'),
  cgst: money.default('0'),
  sgst: money.default('0'),
  igst: money.default('0'),
  cess: money.default('0'),
  round_off: z.union([z.string(), z.number()]).transform(String).refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v)).default('0'),
  total_amount: money.default('0'),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(itemSchema).max(200).optional(),
  document_id: z.coerce.number().int().positive().optional().nullable(),
}).refine((v) => v.due_date >= v.bill_date, { path: ['due_date'], message: 'Due date cannot be before the bill date' });

const SORTS = { bill_date: 'b.bill_date', due_date: 'b.due_date', total_amount: 'b.total_amount', outstanding_amount: 'b.outstanding_amount', party: 'p.name' };

r.get('/', requireModule('bills'), async (req, res) => {
  const s = scopeSql(req.scope, 'b.gst_account_id');
  const where = [s.sql]; const params = [...s.params];
  const f = req.query;
  if (f.type) { where.push('b.type = ?'); params.push(f.type); }
  if (f.status === 'open') where.push(`b.status <> 'paid'`);
  else if (f.status === 'pending') where.push(`b.status IN ('unpaid','partial')`);
  else if (f.status) { where.push('b.status = ?'); params.push(f.status); }
  if (f.party_id) { where.push('b.party_id = ?'); params.push(Number(f.party_id)); }
  if (f.due_on) { where.push(`b.due_date = ? AND b.status <> 'paid'`); params.push(f.due_on); }
  if (f.from) { where.push('b.bill_date >= ?'); params.push(f.from); }
  if (f.to) { where.push('b.bill_date <= ?'); params.push(f.to); }
  if (f.due === 'today') where.push(`b.due_date = CURRENT_DATE AND b.status <> 'paid'`);
  if (f.due === 'week') where.push(`b.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL 6 DAY AND b.status <> 'paid'`);
  if (f.q) { where.push('(b.bill_no LIKE ? OR p.name LIKE ?)'); params.push(`%${f.q}%`, `%${f.q}%`); }
  const sort = SORTS[f.sort] || 'b.bill_date';
  const dir = f.dir === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(Number(f.limit) || 50, 500);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const base = `FROM bill_balances b JOIN parties p ON p.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id WHERE ${where.join(' AND ')}`;
  const rows = await query(
    `SELECT b.*, p.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name,
       DATEDIFF(CURRENT_DATE, b.due_date) AS days_overdue
     ${base} ORDER BY ${sort} ${dir}, b.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [totals] = await query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(b.total_amount),0) AS total, COALESCE(SUM(b.paid_amount),0) AS paid,
       COALESCE(SUM(b.outstanding_amount),0) AS outstanding ${base}`, params);
  res.json({ rows, totals, limit, offset });
});

const loadBill = async (req, id) => {
  const s = scopeSql(req.scope, 'b.gst_account_id');
  const [b] = await query(
    `SELECT b.*, p.name AS party_name, p.gstin AS party_gstin, COALESCE(g.trade_name, g.legal_name) AS gst_account_name,
       g.gstin AS gst_account_gstin, raw.notes, raw.round_off, raw.source, raw.document_id
     FROM bill_balances b JOIN bills raw ON raw.id = b.id
     JOIN parties p ON p.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id
     WHERE b.id = ? AND ${s.sql}`, [id, ...s.params]);
  if (!b) throw notFound('Bill not found');
  return b;
};

r.get('/:id', requireModule('bills'), async (req, res) => {
  const b = await loadBill(req, parse(idSchema, req.params.id));
  const items = await query('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id', [b.id]);
  const payments = await query(
    `SELECT pa.id AS allocation_id, pa.amount AS allocated, p.id AS payment_id, p.payment_date, p.mode, p.reference_no, p.amount AS payment_amount, p.direction
       FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL
      WHERE pa.bill_id = ? ORDER BY p.payment_date, p.id`, [b.id]);
  res.json({ ...b, items, payments });
});

const resolveContext = async (q, gid, partyId) => {
  const [acc] = await q('SELECT state_code FROM gst_accounts WHERE id = ?', [gid]);
  const [party] = await q('SELECT id, state_code, is_active FROM parties WHERE id = ? AND gst_account_id = ?', [partyId, gid]);
  if (!party) throw badRequest('This party does not belong to the selected GST account', { party_id: 'Choose a party from this GST account' });
  return { ourState: acc.state_code, partyState: party.state_code };
};

const writeItems = async (q, billId, gid, items) => {
  await q('DELETE FROM bill_items WHERE bill_id = ?', [billId]);
  for (const it of items) {
    await q(`INSERT INTO bill_items (bill_id, gst_account_id, description, hsn_sac, quantity, unit, rate, taxable_amount, gst_rate, tax_amount, line_total)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [billId, gid, it.description, it.hsn_sac || null, it.quantity, it.unit || null, it.rate, it.taxable_amount, it.gst_rate, it.tax_amount, it.line_total]);
  }
};

const dupCheck = async (q, gid, v, exceptId = 0) => {
  const [dup] = await q(`SELECT id FROM bills WHERE gst_account_id = ? AND party_id = ? AND type = ? AND bill_no = ? AND deleted_at IS NULL AND id <> ?`,
    [gid, v.party_id, v.type, v.bill_no, exceptId]);
  if (dup) throw conflict('This bill number already exists for this party', { bill_no: 'Duplicate bill number' });
};

r.post('/', requireModule('bills', 'edit'), async (req, res) => {
  const v = parse(billSchema, req.body);
  const gid = targetAccount(req, v.gst_account_id);
  const id = await withTransaction(async (q) => {
    const ctx = await resolveContext(q, gid, v.party_id);
    await dupCheck(q, gid, v);
    const a = computeBillAmounts(v, ctx);
    const ins = await q(
      `INSERT INTO bills (gst_account_id, party_id, type, bill_no, bill_date, due_date, taxable_amount, cgst, sgst, igst, cess, round_off,
        total_amount, notes, source, document_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [gid, v.party_id, v.type, v.bill_no, v.bill_date, v.due_date, a.taxable_amount, a.cgst, a.sgst, a.igst, a.cess, a.round_off,
        a.total_amount, v.notes || null, v.document_id ? 'upload' : 'manual', v.document_id || null, req.user.id]);
    await writeItems(q, ins.insertId, gid, a.items);
    const [bill] = await q('SELECT * FROM bills WHERE id = ?', [ins.insertId]);
    await writeBillLedger(q, bill);
    if (v.document_id) {
      const d = await q(`UPDATE documents SET status = 'verified', bill_id = ? WHERE id = ? AND gst_account_id = ? AND status IN ('pending','extracted')`,
        [bill.id, v.document_id, gid]);
      if (!d.affectedRows) throw badRequest('That uploaded document is not available for this GST account');
    }
    await audit(q, req, { action: 'create', entity: 'bill', entityId: bill.id, gstAccountId: gid, after: { ...bill, items: a.items } });
    return bill.id;
  });
  res.status(201).json(await loadBill(req, id));
});

r.put('/:id', requireModule('bills', 'edit'), async (req, res) => {
  const before = await loadBill(req, parse(idSchema, req.params.id));
  const gid = assertWritable(req, before.gst_account_id);
  const v = parse(billSchema, req.body);
  if (v.gst_account_id && Number(v.gst_account_id) !== gid) throw badRequest('A bill cannot be moved to another GST account');
  await withTransaction(async (q) => {
    const [locked] = await q('SELECT id FROM bills WHERE id = ? FOR UPDATE', [before.id]);
    if (!locked) throw notFound();
    const ctx = await resolveContext(q, gid, v.party_id);
    await dupCheck(q, gid, v, before.id);
    const a = computeBillAmounts(v, ctx);
    const [{ paid, n }] = await q(
      `SELECT COALESCE(SUM(pa.amount),0) AS paid, COUNT(*) AS n FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL WHERE pa.bill_id = ?`,
      [before.id]);
    if (toPaise(a.total_amount) < toPaise(paid)) throw conflict(`Total cannot be less than the ${paid} already paid against this bill`, { total_amount: `At least ${paid}` });
    if (Number(n) > 0 && Number(v.party_id) !== Number(before.party_id)) throw conflict('Party cannot be changed after payments are recorded against this bill', { party_id: 'Locked' });
    await q(`UPDATE bills SET party_id=?, type=?, bill_no=?, bill_date=?, due_date=?, taxable_amount=?, cgst=?, sgst=?, igst=?, cess=?, round_off=?,
      total_amount=?, notes=? WHERE id = ?`,
    [v.party_id, v.type, v.bill_no, v.bill_date, v.due_date, a.taxable_amount, a.cgst, a.sgst, a.igst, a.cess, a.round_off, a.total_amount, v.notes || null, before.id]);
    if (v.items) await writeItems(q, before.id, gid, a.items);
    const [bill] = await q('SELECT * FROM bills WHERE id = ?', [before.id]);
    await writeBillLedger(q, bill);
    await audit(q, req, { action: 'update', entity: 'bill', entityId: bill.id, gstAccountId: gid, before, after: bill });
  });
  res.json(await loadBill(req, before.id));
});

// Soft delete. A bill with payments against it must have those payments removed first.
r.delete('/:id', requireModule('bills', 'edit'), async (req, res) => {
  if (!canDelete(req.user.role)) throw forbidden('Your role cannot delete bills');
  const b = await loadBill(req, parse(idSchema, req.params.id));
  const gid = assertWritable(req, b.gst_account_id);
  await withTransaction(async (q) => {
    const [{ n }] = await q(
      `SELECT COUNT(*) AS n FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL WHERE pa.bill_id = ?`, [b.id]);
    if (Number(n) > 0) throw conflict('This bill has payments recorded against it. Delete or re-allocate those payments first.');
    await q('UPDATE bills SET deleted_at = NOW() WHERE id = ?', [b.id]);
    // Allocations from already-deleted payments no longer count; drop them so the bill row is clean.
    await q('DELETE FROM payment_allocations WHERE bill_id = ?', [b.id]);
    const [bill] = await q('SELECT * FROM bills WHERE id = ?', [b.id]);
    await writeBillLedger(q, bill);
    await audit(q, req, { action: 'delete', entity: 'bill', entityId: b.id, gstAccountId: gid, before: b });
  });
  res.json({ ok: true });
});

export default r;
