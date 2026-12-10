import { Router } from 'express';
import { query } from '../db.js';
import { requireModule } from '../middleware/permissions.js';
import { scopeSql } from '../middleware/gstScope.js';

const r = Router();

// Everything on the dashboard is computed from bill_balances and payments for the
// user's current scope. Nothing is stored or typed in.
r.get('/', requireModule('dashboard'), async (req, res) => {
  const b = scopeSql(req.scope, 'b.gst_account_id');
  const p = scopeSql(req.scope, 'p.gst_account_id');

  const kpiRows = await query(
    `SELECT b.type,
       COALESCE(SUM(b.outstanding_amount),0) AS outstanding,
       SUM(b.status <> 'paid') AS outstanding_count,
       COALESCE(SUM(b.paid_amount),0) AS settled,
       SUM(b.status = 'paid') AS settled_count,
       COALESCE(SUM(IF(b.status = 'overdue', b.outstanding_amount, 0)),0) AS overdue,
       SUM(b.status = 'overdue') AS overdue_count,
       COALESCE(SUM(IF(b.status <> 'paid' AND b.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL 6 DAY, b.outstanding_amount, 0)),0) AS due_week,
       SUM(b.status <> 'paid' AND b.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL 6 DAY) AS due_week_count,
       COALESCE(SUM(IF(b.status <> 'paid' AND b.due_date = CURRENT_DATE, b.outstanding_amount, 0)),0) AS due_today,
       SUM(b.status <> 'paid' AND b.due_date = CURRENT_DATE) AS due_today_count,
       SUM(b.status IN ('unpaid','partial')) AS pending_count,
       COALESCE(SUM(IF(b.status IN ('unpaid','partial'), b.outstanding_amount, 0)),0) AS pending
     FROM bill_balances b WHERE ${b.sql} GROUP BY b.type`, b.params);
  const empty = { outstanding: '0.00', outstanding_count: 0, settled: '0.00', settled_count: 0, overdue: '0.00', overdue_count: 0,
    due_week: '0.00', due_week_count: 0, due_today: '0.00', due_today_count: 0, pending: '0.00', pending_count: 0 };
  const kpis = { purchase: { ...empty }, sale: { ...empty } };
  for (const row of kpiRows) {
    const { type, ...rest } = row;
    kpis[type] = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k.endsWith('_count') ? Number(v || 0) : v]));
  }

  const attention = await query(
    `SELECT b.id, b.type, b.bill_no, b.due_date, b.outstanding_amount, b.status, pt.name AS party_name,
       COALESCE(g.trade_name, g.legal_name) AS gst_account_name, b.gst_account_id, DATEDIFF(CURRENT_DATE, b.due_date) AS days_overdue
     FROM bill_balances b JOIN parties pt ON pt.id = b.party_id JOIN gst_accounts g ON g.id = b.gst_account_id
     WHERE ${b.sql} AND b.status <> 'paid' AND b.due_date <= CURRENT_DATE + INTERVAL 1 DAY
     ORDER BY b.due_date, b.outstanding_amount DESC LIMIT 8`, b.params);

  const forecast = await query(
    `SELECT bucket, SUM(IF(type='sale', amt, 0)) AS incoming, SUM(IF(type='purchase', amt, 0)) AS outgoing FROM (
       SELECT b.type, b.outstanding_amount AS amt,
         CASE WHEN b.due_date < CURRENT_DATE THEN 'overdue'
              WHEN b.due_date <= CURRENT_DATE + INTERVAL 7 DAY THEN 'next_7'
              WHEN b.due_date <= CURRENT_DATE + INTERVAL 30 DAY THEN 'next_30'
              WHEN b.due_date <= CURRENT_DATE + INTERVAL 60 DAY THEN 'next_60'
              WHEN b.due_date <= CURRENT_DATE + INTERVAL 90 DAY THEN 'next_90'
              ELSE 'later' END AS bucket
       FROM bill_balances b WHERE ${b.sql} AND b.status <> 'paid') x GROUP BY bucket`, b.params);
  const order = ['overdue', 'next_7', 'next_30', 'next_60', 'next_90', 'later'];
  const fc = order.map((k) => forecast.find((f) => f.bucket === k) || { bucket: k, incoming: '0.00', outgoing: '0.00' });

  const accounts = await query(
    `SELECT g.id, COALESCE(g.trade_name, g.legal_name) AS name, g.gstin, g.state_name,
       COALESCE(SUM(IF(b.type='sale', b.outstanding_amount, 0)),0) AS receivable,
       COALESCE(SUM(IF(b.type='purchase', b.outstanding_amount, 0)),0) AS payable,
       COALESCE(SUM(IF(b.status='overdue', b.outstanding_amount, 0)),0) AS overdue,
       COALESCE(SUM(b.paid_amount),0) AS settled,
       COUNT(b.id) AS bills
     FROM gst_accounts g LEFT JOIN bill_balances b ON b.gst_account_id = g.id
     WHERE ${scopeSql(req.scope, 'g.id').sql}
     GROUP BY g.id ORDER BY name`, scopeSql(req.scope, 'g.id').params);

  const trends = await query(
    `SELECT DATE_FORMAT(p.payment_date, '%Y-%m') AS month,
       COALESCE(SUM(IF(p.direction='in', p.amount, 0)),0) AS incoming,
       COALESCE(SUM(IF(p.direction='out', p.amount, 0)),0) AS outgoing
     FROM payments p WHERE ${p.sql} AND p.deleted_at IS NULL
       AND p.payment_date >= DATE_FORMAT(CURRENT_DATE - INTERVAL 11 MONTH, '%Y-%m-01')
     GROUP BY month ORDER BY month`, p.params);
  const months = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    months.push(trends.find((t) => t.month === key) || { month: key, incoming: '0.00', outgoing: '0.00' });
  }

  const calendar = await query(
    `SELECT b.due_date AS date, COUNT(*) AS count,
       COALESCE(SUM(IF(b.type='sale', b.outstanding_amount, 0)),0) AS incoming,
       COALESCE(SUM(IF(b.type='purchase', b.outstanding_amount, 0)),0) AS outgoing
     FROM bill_balances b WHERE ${b.sql} AND b.status <> 'paid'
       AND b.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL 41 DAY
     GROUP BY b.due_date ORDER BY b.due_date`, b.params);

  const [{ today }] = await query('SELECT CURRENT_DATE AS today');
  res.json({ scope: req.scope.single ?? 'all', today, kpis, attention, forecast: fc, accounts, trends: months, calendar });
});

export default r;
