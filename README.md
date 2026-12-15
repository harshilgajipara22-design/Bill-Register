# Shrastha Bill Register Pro

One login for every GST account you run. Bills, payments, parties, ledgers, cash flow and reports, kept strictly separate per GSTIN, with a consolidated view across all of them.

**Stack:** React 19 + Vite (client), Node.js 20+ with Express 5 (server), MySQL 8 or MariaDB 10.6+.

## Run it locally

```bash
# 1. Database (once)
mysql -u root -p -e "CREATE DATABASE billpro CHARACTER SET utf8mb4;
  CREATE USER 'billpro'@'localhost' IDENTIFIED BY 'choose-a-password';
  GRANT ALL ON billpro.* TO 'billpro'@'localhost';"

# 2. Install and configure
npm run install:all
cp server/.env.example server/.env      # fill in DB_PASSWORD and JWT_SECRET

# 3. Create the tables
npm run migrate

# 4. Start (two terminals)
npm run dev:server     # API on http://localhost:4000
npm run dev:client     # app on http://localhost:5173
```

Open http://localhost:5173. The first visit asks you to create your workspace; you become the **Owner**. Then add your GST accounts (Shrastha Tech, Trading, Infra, Services…) and start adding bills. No sample or dummy data is ever created.

## How GST isolation works

- Every financial table (`parties`, `bills`, `bill_items`, `payments`, `payment_allocations`, `ledger_entries`, `documents`) has a required `gst_account_id`.
- **Composite foreign keys** make MySQL itself refuse to link records from two different GST accounts (for example, a Trading payment settling an Infra bill).
- The account switcher sends `X-GST-Account: <id>` or `all` with each request. The server's `gstScope` middleware turns that into the list of accounts **this user** may see and rejects anything else with 403. Every query filters by that list. The frontend never decides what data a user can see.
- Consolidated view = the same queries over all the user's allowed accounts.

## How the numbers stay correct

- Money is `DECIMAL(15,2)` in MySQL and handled as integer paise in Node. No floating-point maths.
- A bill's **paid** amount is the sum of its payment allocations; **outstanding** = total minus paid; **status** (unpaid, partial, overdue, paid) is computed from those and the due date in the `bill_balances` view. Nothing on the dashboard is typed in or cached.
- Recording a payment locks the party's open bills, checks no bill is over-settled, and writes the payment, allocations, ledger entry and audit log in **one transaction**.
- Ledger entries are written by the server from bills, payments and opening balances, never by hand.
- Bills and payments are soft-deleted; every change is in `audit_logs` with before/after values.

## Roles

| Role | GST accounts | Can do |
| --- | --- | --- |
| Owner | All | Everything, including archiving and deleting empty GST accounts |
| Admin | All | Everything except owner-only actions; cannot manage other admins |
| Accountant | Only those granted (view or edit) | Bills, payments, parties, uploads; view ledger, cash flow and reports |
| Staff | Only those granted (view or edit) | Add bills, parties and uploads; view payments. No deletes, no reports |

The matrix lives in `server/src/middleware/permissions.js`.

## Sign-in and security

- **Passwords** are hashed with bcrypt (12 rounds). New passwords need 8+ characters with a letter and a number; very common passwords are refused.
- **Sessions**: signing in gives a 15-minute access token that lives only in browser memory, plus an `httpOnly`, `SameSite=Strict` cookie that only `/api/auth/refresh` and `/api/auth/logout` accept (with an `X-Requested-With: BillRegister` header). Each session is a row in `user_sessions` (only a SHA-256 hash of the cookie is stored). Sessions last 15 days (`SESSION_IDLE_DAYS` / `SESSION_MAX_DAYS`), then the user signs in again.
- **Sign-out really signs out**: logging out, changing your password (other browsers), an admin resetting a password, or disabling a user ends those sessions at once.
- **Lockout**: 5 wrong passwords in a row lock the account for 15 minutes. The Team page shows a *Locked* badge; setting a new password unlocks it. Failed attempts are also limited per computer (IP).
- **Email sign-in code (OTP)**: after the right password, a 6-digit code is emailed; it expires in 5 minutes, can be resent after 60 seconds, and wrong codes count towards the lockout. Codes are stored only as a keyed hash. `LOGIN_OTP=auto` (default) turns this on as soon as `SMTP_HOST` and `SMTP_FROM` are set; Gmail with an App Password works for free (see `server/.env.example`).
- **Audit**: sign-ins, failed sign-ins, lockouts, sign-outs and password changes are in the audit log (entity `auth`) alongside every data change.
- **Database**: the app connects as a MySQL user with rights on `billpro` and `billpro_test` only, never as root. All SQL uses placeholders.
- Tune with `ACCESS_TOKEN_TTL`, `SESSION_IDLE_DAYS`, `SESSION_MAX_DAYS`, `MAX_FAILED_LOGINS`, `LOCKOUT_MINUTES`, `COOKIE_SECURE` (see `server/.env.example`).

## Smart upload

Upload a bill PDF or image. If `ANTHROPIC_API_KEY` is set on the server, Claude reads the bill and pre-fills the form (bill no, vendor, GSTIN, dates, amounts, tax, line items) with warnings for anything that doesn't add up, a GSTIN addressed to a different account, or a duplicate bill number. **Nothing is saved until a person reviews the form and clicks Save.** Without a key, the file is still stored with the bill and the form opens empty.

## Automation

- Every day at 07:00 IST: reminders for bills due today, due within 3 days, and overdue (in-app; deduplicated).
- Every Monday at 08:00 IST: weekly summary to owners and admins (email if SMTP is configured, otherwise in-app).
- Statuses never need a job: they are computed live.

Set `DISABLE_JOBS=true` on extra server instances so only one runs the schedule.

## Tests

```bash
mysql -u root -p -e "CREATE DATABASE billpro_test; GRANT ALL ON billpro_test.* TO 'billpro'@'localhost';"
npm test
```

The suite rebuilds `billpro_test` from the migrations and checks partial/full payments to the paisa, over-allocation, GST tax-split rules, line-item maths, cross-account isolation at both API and database level, consolidated = sum of accounts, ledger running balances, role restrictions, account deactivation, and every report in every export format. It refuses to run against a database whose name doesn't contain `test`.

## Deploying to production

For Hostinger (hPanel Node.js Web App), follow [DEPLOY-HOSTINGER.md](DEPLOY-HOSTINGER.md) and [.env.production.example](.env.production.example).

1. **Back up** before every deploy:
   `mysqldump --single-transaction --routines --triggers billpro > billpro-$(date +%F-%H%M).sql`
   Copy it off the server and test-restore it into a scratch database at least once.
2. `git pull`, then `npm run install:all` and `npm run build`.
3. `npm run migrate` (applies only new migrations; `node server/src/migrate.js status` lists them).
4. Restart the server (`NODE_ENV=production npm start`, or your process manager). In production the server also serves the built React app, so one port is enough. Put it behind HTTPS (Nginx, Caddy or your host's load balancer).
5. **Rollback:** `npm --prefix server run migrate:down` undoes the latest migration; redeploy the previous git tag. If data itself is wrong, restore the backup from step 1.

Production checklist: `JWT_SECRET` of 32+ random characters (the server refuses to start without it), HTTPS (cookies are then marked `Secure`), `CLIENT_ORIGIN` left empty when the page and API share one address (set it only for a separate frontend), `ALLOW_SIGNUP=false`, nightly database backups, and the `uploads/` folder on persistent, backed-up storage.

## Project layout

```
server/
  src/migrations/       numbered .up.sql / .down.sql files
  src/middleware/       auth, gstScope (isolation), permissions (roles)
  src/routes/           one file per module
  src/services/         ledger, bill maths, exports, smart-upload reader, audit
  src/jobs/             reminders and weekly summary
  test/                 node:test suite
client/
  src/pages/            one file per screen
  src/components/       UI kit, layout with GST switcher, charts, forms
  src/context/          signed-in user and selected GST scope
```
