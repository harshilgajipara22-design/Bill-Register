import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireModule } from '../middleware/permissions.js';
import { scopeSql } from '../middleware/gstScope.js';
import { parse, isoDate } from '../lib/validation.js';
import { toPaise, fromPaise } from '../lib/money.js';
import { sendExport } from '../services/export.js';

const r = Router();
// Party search: matches part of the name, and % or _ typed by the user are taken literally.
const like = (v) => `%${String(v).replace(/[\\%_]/g, '\\$&')}%`;
const sum = (rows, key) => fromPaise(rows.reduce((a, x) => a + toPaise(x[key] ?? 0), 0));
const C = {
  account: { key: 'gst_account_name', label: 'GST account', type: 'text' },
  party: { key: 'party_name', label: 'Party', type: 'text', width: 30 },
  billNo: { key: 'bill_no', label: 'Bill no', type: 'text' },
  billDate: { key: 'bill_date', label: 'Bill date', type: 'date' },
  dueDate: { key: 'due_date', label: 'Due date', type: 'date' },
  total: { key: 'total_amount', label: 'Total', type: 'money' },
  paid: { key: 'paid_amount', label: 'Paid', type: 'money' },
  outstanding: { key: 'outstanding_amount', label: 'Outstanding', type: 'money' },
};

// Each report: (scope, filters) -> { title, columns, rows, totalKeys }
const REPORTS = {
  'gst-outstanding': {
    title: 'GST account-wise outstanding',
    run: async (s, f) => {
      const rows = await query(
        `SELECT COALESCE(g.trade_name, g.legal_name) AS gst_account_name, g.gstin,
           COALESCE(SUM(IF(b.type='sale', b.outstanding_amount, 0)),0) AS receivable,
           COALESCE(SUM(IF(b.type='purchase', b.outstanding_amount, 0)),0) AS payable,
           COALESCE(SUM(IF(b.status='overdue', b.outstanding_amount, 0)),0) AS overdue,
           SUM(b.status <> 'paid') AS open_bills
         FROM gst_accounts g LEFT JOIN bill_balances b ON b.gst_account_id = g.id ${f.type ? 'AND b.type = ?' : ''}
         WHERE ${s('g.id').sql} GROUP BY g.id ORDER BY gst_account_name`, [...(f.type ? [f.type] : []), ...s('g.id').params]);
      return { rows, columns: [C.account, { key: 'gstin', label: 'GSTIN', type: 'text' }, { key: 'receivable', label: 'Receivable', type: 'money' },
        { key: 'payable', label: 'Payable', type: 'money' }, { key: 'overdue', label: 'Overdue', type: 'money' }, { key: 'open_bills', label: 'Open bills', type: 'number' }],
      totalKeys: ['receivable', 'payable', 'overdue'] };
    },
  },
  'party-outstanding': {
    title: 'Party-wise outstanding',
    run: async (s, f) => {
      const rows = await query(
        `SELECT p.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name, b.type,
           COUNT(*) AS bills, SUM(b.outstanding_amount) AS outstanding_amount,
           SUM(IF(b.status='overdue', b.outstanding_amount, 0)) AS overdue, MIN(b.due_date) AS oldest_due
         FROM bill_balances b JOIN parties p ON p.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id
         WHERE ${s('b.gst_account_id').sql} AND b.status <> 'paid' ${f.type ? 'AND b.type = ?' : ''} ${f.party ? 'AND p.name LIKE ?' : ''}
         GROUP BY b.party_id, b.type ORDER BY outstanding_amount DESC`, [...s('b.gst_account_id').params, ...(f.type ? [f.type] : []), ...(f.party ? [like(f.party)] : [])]);
      return { rows, columns: [C.party, C.account, { key: 'type', label: 'Type', type: 'text' }, { key: 'bills', label: 'Bills', type: 'number' },
        C.outstanding, { key: 'overdue', label: 'Overdue', type: 'money' }, { key: 'oldest_due', label: 'Oldest due', type: 'date' }],
      totalKeys: ['outstanding_amount', 'overdue'] };
    },
  },
  'monthly-summary': {
    title: 'Monthly sales and purchase summary',
    run: async (s, f) => {
      const rows = await query(
        `SELECT DATE_FORMAT(b.bill_date, '%Y-%m') AS month,
           SUM(IF(b.type='sale', b.taxable_amount, 0)) AS sales_taxable, SUM(IF(b.type='sale', b.cgst + b.sgst + b.igst + b.cess, 0)) AS sales_tax,
           SUM(IF(b.type='sale', b.total_amount, 0)) AS sales_total,
           SUM(IF(b.type='purchase', b.taxable_amount, 0)) AS purchase_taxable, SUM(IF(b.type='purchase', b.cgst + b.sgst + b.igst + b.cess, 0)) AS purchase_tax,
           SUM(IF(b.type='purchase', b.total_amount, 0)) AS purchase_total
         FROM bill_balances b WHERE ${s('b.gst_account_id').sql} AND b.bill_date BETWEEN ? AND ?
         GROUP BY month ORDER BY month`, [...s('b.gst_account_id').params, f.from, f.to]);
      return { rows, columns: [{ key: 'month', label: 'Month', type: 'text' }, { key: 'sales_taxable', label: 'Sales taxable', type: 'money' },
        { key: 'sales_tax', label: 'Output GST', type: 'money' }, { key: 'sales_total', label: 'Sales total', type: 'money' },
        { key: 'purchase_taxable', label: 'Purchase taxable', type: 'money' }, { key: 'purchase_tax', label: 'Input GST', type: 'money' },
        { key: 'purchase_total', label: 'Purchase total', type: 'money' }],
      totalKeys: ['sales_taxable', 'sales_tax', 'sales_total', 'purchase_taxable', 'purchase_tax', 'purchase_total'] };
    },
  },
  'bills': {
    title: 'Paid and unpaid bills',
    run: async (s, f) => {
      const params = [...s('b.gst_account_id').params, f.from, f.to];
      let extra = '';
      if (f.status === 'paid') extra += ` AND b.status = 'paid'`;
      else if (f.status === 'unpaid') extra += ` AND b.status <> 'paid'`;
      if (f.type) { extra += ' AND b.type = ?'; params.push(f.type); }
      if (f.party) { extra += ' AND p.name LIKE ?'; params.push(like(f.party)); }
      const rows = await query(
        `SELECT b.*, p.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name
         FROM bill_balances b JOIN parties p ON p.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id
         WHERE ${s('b.gst_account_id').sql} AND b.bill_date BETWEEN ? AND ?${extra} ORDER BY b.bill_date DESC`, params);
      return { rows, columns: [C.billNo, C.party, C.account, C.billDate, C.dueDate, C.total, C.paid, C.outstanding, { key: 'status', label: 'Status', type: 'text' }],
        totalKeys: ['total_amount', 'paid_amount', 'outstanding_amount'] };
    },
  },
  'overdue': {
    title: 'Overdue bills',
    run: async (s, f) => {
      const rows = await query(
        `SELECT b.*, p.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name, DATEDIFF(CURRENT_DATE, b.due_date) AS days_overdue,
           CASE WHEN DATEDIFF(CURRENT_DATE, b.due_date) <= 30 THEN '1-30' WHEN DATEDIFF(CURRENT_DATE, b.due_date) <= 60 THEN '31-60'
                WHEN DATEDIFF(CURRENT_DATE, b.due_date) <= 90 THEN '61-90' ELSE '90+' END AS ageing
         FROM bill_balances b JOIN parties p ON p.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id
         WHERE ${s('b.gst_account_id').sql} AND b.status = 'overdue' ${f.type ? 'AND b.type = ?' : ''} ${f.party ? 'AND p.name LIKE ?' : ''} ORDER BY b.due_date`,
      [...s('b.gst_account_id').params, ...(f.type ? [f.type] : []), ...(f.party ? [like(f.party)] : [])]);
      return { rows, columns: [C.billNo, C.party, C.account, C.dueDate, { key: 'days_overdue', label: 'Days overdue', type: 'number' },
        { key: 'ageing', label: 'Ageing', type: 'text' }, C.outstanding], totalKeys: ['outstanding_amount'] };
    },
  },
  'payments': {
    title: 'Payment history',
    run: async (s, f) => {
      const rows = await query(
        `SELECT p.payment_date, pt.name AS party_name, COALESCE(g.trade_name, g.legal_name) AS gst_account_name, p.direction, p.mode, p.reference_no,
           IF(p.direction='in', p.amount, 0) AS received, IF(p.direction='out', p.amount, 0) AS paid_out
         FROM payments p JOIN parties pt ON pt.id = p.party_id JOIN gst_accounts g ON g.id = p.gst_account_id
         WHERE ${s('p.gst_account_id').sql} AND p.deleted_at IS NULL AND p.payment_date BETWEEN ? AND ? ${f.party ? 'AND pt.name LIKE ?' : ''} ORDER BY p.payment_date DESC, p.id DESC`,
      [...s('p.gst_account_id').params, f.from, f.to, ...(f.party ? [like(f.party)] : [])]);
      return { rows, columns: [{ key: 'payment_date', label: 'Date', type: 'date' }, C.party, C.account, { key: 'mode', label: 'Mode', type: 'text' },
        { key: 'reference_no', label: 'Reference', type: 'text' }, { key: 'received', label: 'Received', type: 'money' }, { key: 'paid_out', label: 'Paid', type: 'money' }],
      totalKeys: ['received', 'paid_out'] };
    },
  },
  'cashflow': {
    title: 'Cash flow by month',
    run: async (s, f) => {
      const rows = await query(
        `SELECT DATE_FORMAT(p.payment_date, '%Y-%m') AS month, SUM(IF(p.direction='in', p.amount, 0)) AS incoming,
           SUM(IF(p.direction='out', p.amount, 0)) AS outgoing, SUM(IF(p.direction='in', p.amount, -p.amount)) AS net
         FROM payments p WHERE ${s('p.gst_account_id').sql} AND p.deleted_at IS NULL AND p.payment_date BETWEEN ? AND ?
         GROUP BY month ORDER BY month`, [...s('p.gst_account_id').params, f.from, f.to]);
      return { rows, columns: [{ key: 'month', label: 'Month', type: 'text' }, { key: 'incoming', label: 'Incoming', type: 'money' },
        { key: 'outgoing', label: 'Outgoing', type: 'money' }, { key: 'net', label: 'Net', type: 'money' }], totalKeys: ['incoming', 'outgoing', 'net'] };
    },
  },
};

r.get('/', requireModule('reports'), (_req, res) => res.json(Object.entries(REPORTS).map(([key, v]) => ({ key, title: v.title }))));

export const runReport = async (key, scope, rawFilters) => {
  const rep = REPORTS[key];
  if (!rep) return null;
  const today = new Date().toISOString().slice(0, 10);
  const f = parse(z.object({
    from: isoDate.default('1900-01-01'), to: isoDate.default(today),
    type: z.enum(['purchase', 'sale']).optional().or(z.literal('').transform(() => undefined)),
    status: z.enum(['paid', 'unpaid', '']).optional(),
    party: z.string().trim().max(200).optional(),
  }), rawFilters);
  const s = (col) => scopeSql(scope, col);
  const out = await rep.run(s, f);
  const totals = Object.fromEntries(out.totalKeys.map((k) => [k, sum(out.rows, k)]));
  const subtitle = `${f.from === '1900-01-01' ? `All dates to ${f.to}` : `${f.from} to ${f.to}`}${f.party ? ` · Party: ${f.party}` : ''}`;
  return { title: rep.title, subtitle, columns: out.columns, rows: out.rows, totals };
};

r.get('/:key', requireModule('reports'), async (req, res) => {
  const result = await runReport(req.params.key, req.scope, req.query);
  if (!result) return res.status(404).json({ error: 'Unknown report' });
  const format = ['csv', 'xlsx', 'pdf'].includes(req.query.format) ? req.query.format : 'json';
  return sendExport(res, { ...result, format });
});

export default r;
