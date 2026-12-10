import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db.js';
import { requireModule, canDelete } from '../middleware/permissions.js';
import { scopeSql, targetAccount, assertWritable } from '../middleware/gstScope.js';
import { parse, money, isoDate, optionalGstin, id as idSchema } from '../lib/validation.js';
import { conflict, notFound, forbidden } from '../lib/errors.js';
import { writeOpeningLedger } from '../services/ledger.js';
import { audit } from '../services/audit.js';

const r = Router();

const partySchema = z.object({
  gst_account_id: z.coerce.number().int().positive().optional(),
  name: z.string().trim().min(1).max(200),
  type: z.enum(['vendor', 'customer', 'both']).default('vendor'),
  gstin: optionalGstin,
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  address: z.string().trim().max(400).optional().nullable(),
  opening_balance: money.default('0'),
  opening_balance_type: z.enum(['Dr', 'Cr']).default('Dr'),
  opening_balance_date: isoDate.optional().nullable().or(z.literal('')),
  credit_days: z.coerce.number().int().min(0).max(365).optional().nullable(),
});

export const loadParty = async (req, id) => {
  const s = scopeSql(req.scope, 'p.gst_account_id');
  const [p] = await query(`SELECT p.* FROM parties p WHERE p.id = ? AND ${s.sql}`, [id, ...s.params]);
  if (!p) throw notFound('Party not found');
  return p;
};

r.get('/', requireModule('parties'), async (req, res) => {
  const s = scopeSql(req.scope, 'p.gst_account_id');
  const params = [...s.params];
  let extra = '';
  if (req.query.q) { extra += ' AND (p.name LIKE ? OR p.gstin LIKE ?)'; params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  if (req.query.type) { extra += ` AND (p.type = ? OR p.type = 'both')`; params.push(req.query.type); }
  if (req.query.active !== 'all') extra += ' AND p.is_active = 1';
  const rows = await query(
    `SELECT p.*, COALESCE(g.trade_name, g.legal_name) AS gst_account_name,
       COALESCE(l.balance, 0) AS balance,
       COALESCE(b.receivable, 0) AS receivable, COALESCE(b.payable, 0) AS payable, COALESCE(b.overdue, 0) AS overdue
     FROM parties p
     JOIN gst_accounts g ON g.id = p.gst_account_id
     LEFT JOIN (SELECT party_id, SUM(debit) - SUM(credit) AS balance FROM ledger_entries GROUP BY party_id) l ON l.party_id = p.id
     LEFT JOIN (SELECT party_id,
         SUM(IF(type='sale', outstanding_amount, 0)) AS receivable,
         SUM(IF(type='purchase', outstanding_amount, 0)) AS payable,
         SUM(IF(status='overdue', outstanding_amount, 0)) AS overdue
       FROM bill_balances GROUP BY party_id) b ON b.party_id = p.id
     WHERE ${s.sql}${extra}
     ORDER BY p.name LIMIT 1000`, params);
  res.json(rows);
});

r.get('/:id', requireModule('parties'), async (req, res) => res.json(await loadParty(req, parse(idSchema, req.params.id))));

const save = async (req, q, id, v, gstAccountId) => {
  const vals = [v.name, v.type, v.gstin, v.gstin ? v.gstin.slice(0, 2) : null, v.phone || null, v.email || null, v.address || null,
    v.opening_balance, v.opening_balance_type, v.opening_balance_date || null, v.credit_days ?? null];
  if (id) {
    await q(`UPDATE parties SET name=?, type=?, gstin=?, state_code=?, phone=?, email=?, address=?, opening_balance=?,
      opening_balance_type=?, opening_balance_date=?, credit_days=? WHERE id = ?`, [...vals, id]);
  } else {
    const ins = await q(`INSERT INTO parties (name, type, gstin, state_code, phone, email, address, opening_balance,
      opening_balance_type, opening_balance_date, credit_days, gst_account_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [...vals, gstAccountId]);
    id = ins.insertId;
  }
  const [row] = await q('SELECT * FROM parties WHERE id = ?', [id]);
  await writeOpeningLedger(q, row);
  return row;
};

r.post('/', requireModule('parties', 'edit'), async (req, res) => {
  const v = parse(partySchema, req.body);
  const gid = targetAccount(req, v.gst_account_id);
  const [dup] = await query('SELECT id FROM parties WHERE gst_account_id = ? AND name = ?', [gid, v.name]);
  if (dup) throw conflict('A party with this name already exists in this GST account', { name: 'Already exists' });
  const row = await withTransaction(async (q) => {
    const p = await save(req, q, null, v, gid);
    await audit(q, req, { action: 'create', entity: 'party', entityId: p.id, gstAccountId: gid, after: p });
    return p;
  });
  res.status(201).json(row);
});

r.put('/:id', requireModule('parties', 'edit'), async (req, res) => {
  const before = await loadParty(req, parse(idSchema, req.params.id));
  assertWritable(req, before.gst_account_id);
  const v = parse(partySchema, req.body);
  const [dup] = await query('SELECT id FROM parties WHERE gst_account_id = ? AND name = ? AND id <> ?', [before.gst_account_id, v.name, before.id]);
  if (dup) throw conflict('A party with this name already exists in this GST account', { name: 'Already exists' });
  const row = await withTransaction(async (q) => {
    const p = await save(req, q, before.id, v);
    await audit(q, req, { action: 'update', entity: 'party', entityId: p.id, gstAccountId: p.gst_account_id, before, after: p });
    return p;
  });
  res.json(row);
});

// Parties with history are deactivated, never deleted.
r.delete('/:id', requireModule('parties', 'edit'), async (req, res) => {
  if (!canDelete(req.user.role)) throw forbidden('Your role cannot delete records');
  const p = await loadParty(req, parse(idSchema, req.params.id));
  assertWritable(req, p.gst_account_id);
  const [c] = await query(`SELECT (SELECT COUNT(*) FROM bills WHERE party_id = ?) + (SELECT COUNT(*) FROM payments WHERE party_id = ?) AS n`, [p.id, p.id]);
  await withTransaction(async (q) => {
    if (Number(c.n) > 0) {
      await q('UPDATE parties SET is_active = 0 WHERE id = ?', [p.id]);
      await audit(q, req, { action: 'deactivate', entity: 'party', entityId: p.id, gstAccountId: p.gst_account_id, before: p });
    } else {
      await q(`DELETE FROM ledger_entries WHERE source_type = 'opening' AND source_id = ?`, [p.id]);
      await q('DELETE FROM parties WHERE id = ?', [p.id]);
      await audit(q, req, { action: 'delete', entity: 'party', entityId: p.id, gstAccountId: p.gst_account_id, before: p });
    }
  });
  res.json({ ok: true, deactivated: Number(c.n) > 0 });
});

export default r;
