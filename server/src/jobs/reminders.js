import cron from 'node-cron';
import nodemailer from 'nodemailer';
import { query } from '../db.js';
import { config } from '../config.js';

const inr = (v) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Writes reminder notifications for bills due today, due within 3 days, and
 * newly overdue. dedupe_key makes it safe to run as often as you like.
 * Status itself never needs updating: it is computed live from due dates and payments.
 */
export const generateReminders = async () => {
  const rows = await query(
    `SELECT b.id, b.type, b.bill_no, b.due_date, b.outstanding_amount, b.gst_account_id, g.organization_id, p.name AS party_name,
       DATEDIFF(b.due_date, CURRENT_DATE) AS days_left, CURRENT_DATE AS today
     FROM bill_balances b JOIN gst_accounts g ON g.id = b.gst_account_id AND g.status = 'active'
     JOIN parties p ON p.id = b.party_id
     WHERE b.status <> 'paid' AND b.due_date <= CURRENT_DATE + INTERVAL 3 DAY`);
  let created = 0;
  for (const b of rows) {
    const verb = b.type === 'purchase' ? 'Pay' : 'Collect from';
    let type; let title; let key;
    if (b.days_left < 0) {
      type = 'overdue'; key = `overdue:${b.id}:${b.due_date}`;
      title = `Overdue: ${b.type === 'purchase' ? 'bill' : 'invoice'} ${b.bill_no} (${b.party_name})`;
    } else if (b.days_left === 0) {
      type = 'due_today'; key = `due_today:${b.id}:${b.today}`;
      title = `Due today: ${verb} ${b.party_name}`;
    } else {
      type = b.type === 'purchase' ? 'liability' : 'due_soon'; key = `soon:${b.id}:${b.due_date}`;
      title = `Due in ${b.days_left} day${b.days_left > 1 ? 's' : ''}: ${verb} ${b.party_name}`;
    }
    const res = await query(
      `INSERT IGNORE INTO notifications (organization_id, gst_account_id, type, title, message, bill_id, dedupe_key) VALUES (?,?,?,?,?,?,?)`,
      [b.organization_id, b.gst_account_id, type, title, `${b.bill_no} · ${inr(b.outstanding_amount)} outstanding · due ${b.due_date}`, b.id, key]);
    created += res.affectedRows;
  }
  return created;
};

const mailer = () => (config.smtp.host ? nodemailer.createTransport({
  host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
  auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
}) : null);

/** Weekly summary per organization to its owners and admins. Email if SMTP is set, otherwise an in-app notice. */
export const sendWeeklySummary = async () => {
  const orgs = await query('SELECT id, name FROM organizations');
  const tx = mailer();
  for (const org of orgs) {
    const [s] = await query(
      `SELECT COALESCE(SUM(IF(b.type='purchase', b.outstanding_amount, 0)),0) AS payable,
              COALESCE(SUM(IF(b.type='sale', b.outstanding_amount, 0)),0) AS receivable,
              COALESCE(SUM(IF(b.status='overdue', b.outstanding_amount, 0)),0) AS overdue,
              SUM(b.status <> 'paid' AND b.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL 6 DAY) AS due_week
       FROM bill_balances b JOIN gst_accounts g ON g.id = b.gst_account_id WHERE g.organization_id = ? AND g.status <> 'archived'`, [org.id]);
    const text = `Payable ${inr(s.payable)} · Receivable ${inr(s.receivable)} · Overdue ${inr(s.overdue)} · ${s.due_week || 0} bills due this week`;
    const week = new Date().toISOString().slice(0, 10);
    await query(`INSERT IGNORE INTO notifications (organization_id, type, title, message, dedupe_key) VALUES (?, 'report', 'Weekly summary', ?, ?)`,
      [org.id, text, `weekly:${week}`]);
    if (tx && config.smtp.from) {
      const recipients = await query(`SELECT email FROM users WHERE organization_id = ? AND role IN ('owner','admin') AND status = 'active'`, [org.id]);
      if (recipients.length) {
        await tx.sendMail({ from: config.smtp.from, to: recipients.map((r) => r.email).join(','), subject: `${org.name}: weekly bill summary`, text });
      }
    }
  }
};

export const startJobs = () => {
  // Every day at 07:00 India time, and once at start-up.
  cron.schedule('0 7 * * *', () => generateReminders().catch((e) => console.error('reminders failed', e)), { timezone: 'Asia/Kolkata' });
  // Mondays at 08:00 India time.
  cron.schedule('0 8 * * 1', () => sendWeeklySummary().catch((e) => console.error('weekly summary failed', e)), { timezone: 'Asia/Kolkata' });
  generateReminders().catch((e) => console.error('reminders failed', e));
};
