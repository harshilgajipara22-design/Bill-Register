import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db.js';
import { requireModule, canDelete } from '../middleware/permissions.js';
import { scopeSql, targetAccount, assertWritable } from '../middleware/gstScope.js';
import { parse, money, isoDate, id as idSchema } from '../lib/validation.js';
import { badRequest, notFound, forbidden } from '../lib/errors.js';
import { toPaise, fromPaise } from '../lib/money.js';
import { writePaymentLedger } from '../services/ledger.js';
import { audit } from '../services/audit.js';

const r = Router();

const paymentSchema = z.object({
  gst_account_id: z.coerce.number().int().positive().optional(),
  party_id: z.coerce.number().int().positive(),
  direction: z.enum(['in', 'out']),
  amount: money,
  payment_date: isoDate,
  mode: z.enum(['bank', 'upi', 'cash', 'cheque', 'card', 'other']).default('bank'),
  reference_no: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  // Explicit allocations, or auto = settle oldest open bills first.
  allocations: z.array(z.object({ bill_id: z.coerce.number().int().positive(), amount: money })).max(500).optional(),
  auto_allocate: z.boolean().optional(),
});

const billTypeFor = (direction) => (direction === 'out' ? 'purchase' : 'sale');

// Open bills for a party, oldest due first: used by the payment form.
r.get('/open-bills', requireModule('payments'), async (req, res) => {
  const { party_id, direction } = parse(z.object({ party_id: z.coerce.number().int().positive(), direction: z.enum(['in', 'out']) }), req.query);
  const s = scopeSql(req.scope, 'b.gst_account_id');
  const rows = await query(
    `SELECT b.id, b.bill_no, b.bill_date, b.due_date, b.total_amount, b.paid_amount, b.outstanding_amount, b.status
       FROM bill_balances b WHERE b.party_id = ? AND b.type = ? AND b.outstanding_amount > 0 AND ${s.sql}
      ORDER BY b.due_date, b.bill_date, b.id`, [party_id, billTypeFor(direction), ...s.params]);
  res.json(rows);
});

r.get('/', requireModule('payments'), async (req, res) => {
  const s = scopeSql(req.scope, 'p.gst_account_id');
  const where = ['p.deleted_at IS NULL', s.sql]; const params = [...s.params];
  const f = req.query;
  if (f.direction) { where.push('p.direction = ?'); params.push(f.direction); }
  if (f.party_id) { where.push('p.party_id = ?'); params.push(Number(f.party_id)); }
  if (f.mode) { where.push('p.mode = ?'); params.push(f.mode); }
  if (f.from) { where.push('p.payment_date >= ?'); params.push(f.from); }
  if (f.to) { where.push('p.payment_date <= ?'); params.push(f.to); }
  if (f.q) { where.push('(pt.name LIKE ? OR p.reference_no LIKE ?)'); params.push(`%${f.q}%`, `%${f.q}%`); }
  const limit = Math.min(Number(f.limit) || 50, 500);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const base = `FROM payments p JOIN parties pt ON pt.id = p.party_id JOIN gst_accounts g ON g.id = p.gst_account_id WHERE ${where.join(' AND ')}`;
  const rows = await query(
    `SELECT p.*, pt.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name,
       COALESCE((SELECT SUM(amount) FROM payment_allocations WHERE payment_id = p.id), 0) AS allocated,
       (SELECT GROUP_CONCAT(b.bill_no ORDER BY b.bill_date SEPARATOR ', ') FROM payment_allocations pa JOIN bills b ON b.id = pa.bill_id WHERE pa.payment_id = p.id) AS bill_nos
     ${base} ORDER BY p.payment_date DESC, p.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [totals] = await query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(IF(p.direction='in', p.amount, 0)),0) AS total_in, COALESCE(SUM(IF(p.direction='out', p.amount, 0)),0) AS total_out ${base}`, params);
  res.json({ rows, totals, limit, offset });
});

const loadPayment = async (req, id) => {
  const s = scopeSql(req.scope, 'p.gst_account_id');
  const [p] = await query(
    `SELECT p.*, pt.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name
       FROM payments p JOIN parties pt ON pt.id = p.party_id JOIN gst_accounts g ON g.id = p.gst_account_id
      WHERE p.id = ? AND p.deleted_at IS NULL AND ${s.sql}`, [id, ...s.params]);
  if (!p) throw notFound('Payment not found');
  p.allocations = await query(
    `SELECT pa.bill_id, pa.amount, b.bill_no, b.bill_date, b.due_date FROM payment_allocations pa JOIN bills b ON b.id = pa.bill_id WHERE pa.payment_id = ?`, [id]);
  return p;
};

r.get('/:id', requireModule('payments'), async (req, res) => res.json(await loadPayment(req, parse(idSchema, req.params.id))));

r.post('/', requireModule('payments', 'edit'), async (req, res) => {
  const v = parse(paymentSchema, req.body);
  const gid = targetAccount(req, v.gst_account_id);
  const amountP = toPaise(v.amount);
  if (amountP <= 0) throw badRequest('Amount must be more than zero', { amount: 'Required' });

  const id = await withTransaction(async (q) => {
    const [party] = await q('SELECT id FROM parties WHERE id = ? AND gst_account_id = ?', [v.party_id, gid]);
    if (!party) throw badRequest('This party does not belong to the selected GST account', { party_id: 'Choose a party from this GST account' });

    // Lock the party's open bills so two people paying at once cannot over-settle a bill.
    const open = await q(
      `SELECT b.id, b.bill_no, b.total_amount,
         b.total_amount - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL WHERE pa.bill_id = b.id), 0) AS outstanding
       FROM bills b WHERE b.gst_account_id = ? AND b.party_id = ? AND b.type = ? AND b.deleted_at IS NULL
       ORDER BY b.due_date, b.bill_date, b.id FOR UPDATE`, [gid, v.party_id, billTypeFor(v.direction)]);
    const byId = new Map(open.map((b) => [Number(b.id), b]));

    let allocations = [];
    if (v.allocations?.length) {
      const seen = new Set();
      for (const a of v.allocations) {
        const b = byId.get(Number(a.bill_id));
        if (!b) throw badRequest('One of the selected bills does not belong to this party and GST account');
        if (seen.has(b.id)) throw badRequest(`Bill ${b.bill_no} is listed twice`);
        seen.add(b.id);
        const p = toPaise(a.amount);
        if (p <= 0) continue;
        if (p > toPaise(b.outstanding)) throw badRequest(`Bill ${b.bill_no} has only ${b.outstanding} outstanding`, { allocations: 'Too much allocated' });
        allocations.push({ bill_id: b.id, p });
      }
    } else if (v.auto_allocate !== false) {
      let left = amountP;
      for (const b of open) {
        if (left <= 0) break;
        const out = toPaise(b.outstanding);
        if (out <= 0) continue;
        const take = Math.min(out, left);
        allocations.push({ bill_id: b.id, p: take });
        left -= take;
      }
    }
    const allocated = allocations.reduce((s, a) => s + a.p, 0);
    if (allocated > amountP) throw badRequest('Allocated amount is more than the payment amount', { allocations: 'Over-allocated' });

    const ins = await q(
      `INSERT INTO payments (gst_account_id, party_id, direction, amount, payment_date, mode, reference_no, notes, created_by)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [gid, v.party_id, v.direction, fromPaise(amountP), v.payment_date, v.mode, v.reference_no || null, v.notes || null, req.user.id]);
    for (const a of allocations) {
      await q('INSERT INTO payment_allocations (gst_account_id, payment_id, bill_id, amount) VALUES (?,?,?,?)', [gid, ins.insertId, a.bill_id, fromPaise(a.p)]);
    }
    const [pay] = await q('SELECT * FROM payments WHERE id = ?', [ins.insertId]);
    await writePaymentLedger(q, pay);
    await audit(q, req, { action: 'create', entity: 'payment', entityId: pay.id, gstAccountId: gid,
      after: { ...pay, allocations: allocations.map((a) => ({ bill_id: a.bill_id, amount: fromPaise(a.p) })) } });
    return pay.id;
  });
  res.status(201).json(await loadPayment(req, id));
});

// Soft delete: the bills it settled become outstanding again; history stays in the audit log.
r.delete('/:id', requireModule('payments', 'edit'), async (req, res) => {
  if (!canDelete(req.user.role)) throw forbidden('Your role cannot delete payments');
  const p = await loadPayment(req, parse(idSchema, req.params.id));
  const gid = assertWritable(req, p.gst_account_id);
  await withTransaction(async (q) => {
    await q('UPDATE payments SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [p.id]);
    const [pay] = await q('SELECT * FROM payments WHERE id = ?', [p.id]);
    await writePaymentLedger(q, pay);
    await audit(q, req, { action: 'delete', entity: 'payment', entityId: p.id, gstAccountId: gid, before: p });
  });
  res.json({ ok: true });
});

export default r;
