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
const escLike = (v) => String(v).replace(/[\\%_]/g, '\\$&');
const TYPE_LABEL = { opening: 'Opening', bill: 'Bill', payment: 'Payment' };

// Detailed, party-wise statement: for every matching party an opening line, every bill / payment
// with its number, mode and reference, a running Dr/Cr balance, and a closing line.
const statement = async (scope, { from, to, q, partyId }) => {
  const s = scopeSql(scope, 'p.gst_account_id');
  const where = [s.sql]; const params = [...s.params];
  if (q) { where.push('p.name LIKE ?'); params.push(`%${escLike(q)}%`); }
  if (partyId) { where.push('p.id = ?'); params.push(partyId); }
  const parties = await query(
    `SELECT p.id, p.name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name
       FROM parties p JOIN gst_accounts g ON g.id = p.gst_account_id WHERE ${where.join(' AND ')} ORDER BY p.name, p.id`, params);
  const rows = []; let totalDr = 0; let totalCr = 0; let shown = 0;
  if (!parties.length) return { rows, totals: { debit: 0, credit: 0 }, parties: 0 };
  const ids = parties.map((p) => p.id);
  const opens = new Map((await query(
    `SELECT party_id, SUM(debit) - SUM(credit) AS bal FROM ledger_entries WHERE party_id IN (?) AND entry_date < ? GROUP BY party_id`, [ids, from]))
    .map((o) => [o.party_id, toPaise(o.bal)]));
  const entries = await query(
    `SELECT l.party_id, l.entry_date, l.debit, l.credit, l.source_type, l.narration, b.bill_no, b.due_date, pm.mode, pm.reference_no
       FROM ledger_entries l
       LEFT JOIN bills b ON l.source_type = 'bill' AND b.id = l.source_id
       LEFT JOIN payments pm ON l.source_type = 'payment' AND pm.id = l.source_id
      WHERE l.party_id IN (?) AND l.entry_date BETWEEN ? AND ?
      ORDER BY l.party_id, l.entry_date, FIELD(l.source_type, 'opening', 'bill', 'payment'), l.id`, [ids, from, to]);
  const byParty = new Map();
  for (const e of entries) { if (!byParty.has(e.party_id)) byParty.set(e.party_id, []); byParty.get(e.party_id).push(e); }
  for (const p of parties) {
    const list = byParty.get(p.id) || [];
    const opening = opens.get(p.id) || 0;
    if (!list.length && opening === 0) continue; // nothing to show for this party
    shown += 1;
    const base = { party_name: p.name, gst_account_name: p.gst_account_name };
    let run = opening; let dr = 0; let cr = 0;
    rows.push({ ...base, entry_date: from === '1900-01-01' ? '' : from, type: 'Opening balance', balance_label: drcr(opening) });
    for (const e of list) {
      const d = toPaise(e.debit); const c = toPaise(e.credit);
      dr += d; cr += c; run += d - c;
      rows.push({
        ...base, entry_date: e.entry_date, type: TYPE_LABEL[e.source_type] || e.source_type,
        ref: e.source_type === 'bill' ? e.bill_no : e.source_type === 'payment' ? [e.mode, e.reference_no].filter(Boolean).join(' · ') : '',
        due_date: e.source_type === 'bill' ? e.due_date : null, narration: e.narration,
        debit: d ? fromPaise(d) : null, credit: c ? fromPaise(c) : null, balance_label: drcr(run),
      });
    }
    rows.push({ ...base, type: 'Closing balance', debit: fromPaise(dr), credit: fromPaise(cr), balance_label: drcr(run) });
    rows.push({}); // blank line between parties
    totalDr += dr; totalCr += cr;
  }
  if (rows.length) rows.pop();
  return { rows, totals: { debit: fromPaise(totalDr), credit: fromPaise(totalCr) }, parties: shown };
};
const statementColumns = (withParty) => [
  ...(withParty ? [{ key: 'party_name', label: 'Party', type: 'text', width: 30 }, { key: 'gst_account_name', label: 'GST account', type: 'text', width: 22 }] : []),
  { key: 'entry_date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type', type: 'text', width: 16 },
  { key: 'ref', label: 'Bill no / Payment ref', type: 'text', width: 24 }, { key: 'due_date', label: 'Due date', type: 'date' },
  { key: 'narration', label: 'Particulars', type: 'text', width: 34 }, { key: 'debit', label: 'Debit', type: 'money' },
  { key: 'credit', label: 'Credit', type: 'money' }, { key: 'balance_label', label: 'Balance', type: 'text', width: 18 },
];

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
  const det = await statement(req.scope, { from, to, partyId: party.id });
  return sendExport(res, {
    title: `Ledger - ${party.name}`, subtitle: `${from === '1900-01-01' ? 'All dates' : `${from} to ${to}`} · Closing ${drcr(run)}`, format,
    columns: statementColumns(false), rows: det.rows, totals: det.totals,
  });
});

// Every party in scope (optionally narrowed by name) with full transaction detail, in one file.
r.get('/detailed', requireModule('ledger'), async (req, res) => {
  const { from = '1900-01-01', to = '2999-12-31', format } = parse(range, req.query);
  const q = String(req.query.q || '').trim().slice(0, 100);
  const det = await statement(req.scope, { from, to, q });
  if (format === 'json') return res.json({ from, to, ...det });
  return sendExport(res, {
    title: 'Ledger - party-wise detail',
    subtitle: `${from === '1900-01-01' ? 'All dates' : `${from} to ${to}`} · ${det.parties} part${det.parties === 1 ? 'y' : 'ies'}${q ? ` · Party: ${q}` : ''}`,
    format, columns: statementColumns(true), rows: det.rows, totals: det.totals,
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
