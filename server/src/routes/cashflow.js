import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireModule } from '../middleware/permissions.js';
import { scopeSql } from '../middleware/gstScope.js';
import { parse, isoDate } from '../lib/validation.js';

const r = Router();

r.get('/', requireModule('cashflow'), async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const { from = `${today.slice(0, 4) - 1}${today.slice(4, 7)}-01`, to = today } =
    parse(z.object({ from: isoDate.optional(), to: isoDate.optional() }), req.query);
  const p = scopeSql(req.scope, 'p.gst_account_id');
  const b = scopeSql(req.scope, 'b.gst_account_id');

  const [period] = await query(
    `SELECT COALESCE(SUM(IF(direction='in', amount, 0)),0) AS incoming, COALESCE(SUM(IF(direction='out', amount, 0)),0) AS outgoing
       FROM payments p WHERE ${p.sql} AND deleted_at IS NULL AND payment_date BETWEEN ? AND ?`, [...p.params, from, to]);
  const [allTime] = await query(
    `SELECT COALESCE(SUM(IF(direction='in', amount, -amount)),0) AS net FROM payments p WHERE ${p.sql} AND deleted_at IS NULL AND payment_date <= ?`,
    [...p.params, to]);
  const [expected] = await query(
    `SELECT COALESCE(SUM(IF(type='sale', outstanding_amount, 0)),0) AS expected_incoming,
            COALESCE(SUM(IF(type='purchase', outstanding_amount, 0)),0) AS upcoming_liabilities,
            COALESCE(SUM(IF(type='sale' AND due_date <= CURRENT_DATE + INTERVAL 30 DAY, outstanding_amount, 0)),0) AS incoming_30,
            COALESCE(SUM(IF(type='purchase' AND due_date <= CURRENT_DATE + INTERVAL 30 DAY, outstanding_amount, 0)),0) AS outgoing_30
       FROM bill_balances b WHERE ${b.sql} AND status <> 'paid'`, b.params);
  const monthly = await query(
    `SELECT DATE_FORMAT(payment_date, '%Y-%m') AS month,
       COALESCE(SUM(IF(direction='in', amount, 0)),0) AS incoming, COALESCE(SUM(IF(direction='out', amount, 0)),0) AS outgoing,
       COALESCE(SUM(IF(direction='in', amount, -amount)),0) AS net
     FROM payments p WHERE ${p.sql} AND deleted_at IS NULL AND payment_date BETWEEN ? AND ?
     GROUP BY month ORDER BY month`, [...p.params, from, to]);
  const byAccount = await query(
    `SELECT g.id, COALESCE(g.trade_name, g.legal_name) AS name,
       COALESCE(SUM(IF(p.direction='in', p.amount, 0)),0) AS incoming, COALESCE(SUM(IF(p.direction='out', p.amount, 0)),0) AS outgoing
     FROM gst_accounts g LEFT JOIN payments p ON p.gst_account_id = g.id AND p.deleted_at IS NULL AND p.payment_date BETWEEN ? AND ?
     WHERE ${scopeSql(req.scope, 'g.id').sql} GROUP BY g.id ORDER BY name`, [from, to, ...scopeSql(req.scope, 'g.id').params]);
  const upcoming = await query(
    `SELECT DATE_FORMAT(due_date, '%Y-%m') AS month,
       COALESCE(SUM(IF(type='sale', outstanding_amount, 0)),0) AS expected_in, COALESCE(SUM(IF(type='purchase', outstanding_amount, 0)),0) AS expected_out
     FROM bill_balances b WHERE ${b.sql} AND status <> 'paid' AND due_date <= CURRENT_DATE + INTERVAL 6 MONTH
     GROUP BY month ORDER BY month`, b.params);
  res.json({ from, to, incoming: period.incoming, outgoing: period.outgoing, net_balance: allTime.net, ...expected, monthly, by_account: byAccount, upcoming });
});

export default r;
