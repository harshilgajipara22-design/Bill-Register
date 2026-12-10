import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireModule } from '../middleware/permissions.js';
import { scopeSql } from '../middleware/gstScope.js';
import { parse, isoDate } from '../lib/validation.js';
import { toPaise, fromPaise } from '../lib/money.js';
import { sendExport } from '../services/export.js';
import { loadParty } from './parties.js';

const r = Router();
const range = z.object({ from: isoDate.optional(), to: isoDate.optional(), format: z.enum(['json', 'csv', 'xlsx', 'pdf']).default('json') });
const drcr = (p) => `${fromPaise(Math.abs(p))} ${p >= 0 ? 'Dr' : 'Cr'}`;

// Party ledger: opening balance before "from", every entry in range with a running balance, closing balance.
r.get('/party/:id', requireModule('ledger'), async (req, res) => {
  const party = await loadParty(req, Number(req.params.id));
  const { from = '1900-01-01', to = '2999-12-31', format } = parse(range, req.query);
  const [ob] = await query(
    `SELECT COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) AS bal FROM ledger_entries WHERE party_id = ? AND gst_account_id = ? AND entry_date < ?`,
    [party.id, party.gst_account_id, from]);
  const entries = await query(
    `SELECT id, entry_date, debit, credit, source_type, source_id, narration FROM ledger_entries
      WHERE party_id = ? AND gst_account_id = ? AND entry_date BETWEEN ? AND ?
      ORDER BY entry_date, FIELD(source_type, 'opening', 'bill', 'payment'), id`, [party.id, party.gst_account_id, from, to]);
  let run = toPaise(ob.bal); let dr = 0; let cr = 0;
  const opening = run;
  const rows = entries.map((e) => {
    dr += toPaise(e.debit); cr += toPaise(e.credit);
    run += toPaise(e.debit) - toPaise(e.credit);
    return { ...e, balance: fromPaise(run), balance_label: drcr(run) };
  });
  const result = {
    party: { id: party.id, name: party.name, gstin: party.gstin, gst_account_id: party.gst_account_id },
    from, to, opening: fromPaise(opening), opening_label: drcr(opening),
    total_debit: fromPaise(dr), total_credit: fromPaise(cr), closing: fromPaise(run), closing_label: drcr(run), entries: rows,
  };
  if (format === 'json') return res.json(result);
  const exportRows = [{ entry_date: from === '1900-01-01' ? '' : from, narration: 'Opening balance', debit: null, credit: null, balance_label: drcr(opening) }, ...rows];
  return sendExport(res, {
    title: `Ledger - ${party.name}`, subtitle: `${from === '1900-01-01' ? 'All dates' : `${from} to ${to}`} · Closing ${drcr(run)}`, format,
    columns: [{ key: 'entry_date', label: 'Date', type: 'date' }, { key: 'narration', label: 'Particulars', type: 'text', width: 40 },
      { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }, { key: 'balance_label', label: 'Balance', type: 'text' }],
    rows: exportRows, totals: { debit: fromPaise(dr), credit: fromPaise(cr) },
  });
});

// Account-wise ledger summary: every party in scope with opening, movement and closing.
r.get('/summary', requireModule('ledger'), async (req, res) => {
  const { from = '1900-01-01', to = '2999-12-31', format } = parse(range, req.query);
  const s = scopeSql(req.scope, 'p.gst_account_id');
  const rows = await query(
    `SELECT p.id AS party_id, p.name AS party_name, p.type, COALESCE(g.trade_name, g.legal_name) AS gst_account_name,
       COALESCE(SUM(IF(l.entry_date < ?, l.debit - l.credit, 0)),0) AS opening,
       COALESCE(SUM(IF(l.entry_date BETWEEN ? AND ?, l.debit, 0)),0) AS debit,
       COALESCE(SUM(IF(l.entry_date BETWEEN ? AND ?, l.credit, 0)),0) AS credit,
       COALESCE(SUM(IF(l.entry_date <= ?, l.debit - l.credit, 0)),0) AS closing
     FROM parties p JOIN gst_accounts g ON g.id = p.gst_account_id
     LEFT JOIN ledger_entries l ON l.party_id = p.id AND l.gst_account_id = p.gst_account_id
     WHERE ${s.sql} ${req.query.q ? 'AND p.name LIKE ?' : ''}
     GROUP BY p.id HAVING opening <> 0 OR debit <> 0 OR credit <> 0 OR closing <> 0
     ORDER BY p.name`, [from, from, to, from, to, to, ...s.params, ...(req.query.q ? [`%${req.query.q}%`] : [])]);
  const out = rows.map((x) => ({ ...x, opening_label: drcr(toPaise(x.opening)), closing_label: drcr(toPaise(x.closing)) }));
  const totals = {
    debit: fromPaise(rows.reduce((a, x) => a + toPaise(x.debit), 0)),
    credit: fromPaise(rows.reduce((a, x) => a + toPaise(x.credit), 0)),
    receivable: fromPaise(rows.reduce((a, x) => a + Math.max(0, toPaise(x.closing)), 0)),
    payable: fromPaise(rows.reduce((a, x) => a + Math.max(0, -toPaise(x.closing)), 0)),
  };
  if (format === 'json') return res.json({ from, to, rows: out, totals });
  return sendExport(res, {
    title: 'Ledger summary', subtitle: from === '1900-01-01' ? 'All dates' : `${from} to ${to}`, format,
    columns: [{ key: 'party_name', label: 'Party', type: 'text', width: 32 }, { key: 'gst_account_name', label: 'GST account', type: 'text' },
      { key: 'opening_label', label: 'Opening', type: 'text' }, { key: 'debit', label: 'Debit', type: 'money' },
      { key: 'credit', label: 'Credit', type: 'money' }, { key: 'closing_label', label: 'Closing', type: 'text' }],
    rows: out, totals: { debit: totals.debit, credit: totals.credit },
  });
});

export default r;
