-- Bill Register Pro: initial multi-GST schema
-- Every financial table carries gst_account_id. Composite foreign keys make
-- MySQL itself reject links between records of different GST accounts.

CREATE TABLE organizations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  role ENUM('owner','admin','accountant','staff') NOT NULL DEFAULT 'staff',
  status ENUM('active','disabled') NOT NULL DEFAULT 'active',
  last_login_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email),
  KEY ix_users_org (organization_id),
  CONSTRAINT fk_users_org FOREIGN KEY (organization_id) REFERENCES organizations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE gst_accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  gstin CHAR(15) NOT NULL,
  legal_name VARCHAR(200) NOT NULL,
  trade_name VARCHAR(200) NULL,
  pan CHAR(10) NULL,
  address_line1 VARCHAR(200) NULL,
  address_line2 VARCHAR(200) NULL,
  city VARCHAR(100) NULL,
  state_name VARCHAR(60) NOT NULL,
  state_code CHAR(2) NOT NULL,
  pincode VARCHAR(10) NULL,
  email VARCHAR(190) NULL,
  phone VARCHAR(30) NULL,
  financial_year_start_month TINYINT UNSIGNED NOT NULL DEFAULT 4,
  status ENUM('active','inactive','archived') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_gst_gstin (organization_id, gstin),
  KEY ix_gst_org_status (organization_id, status),
  CONSTRAINT fk_gst_org FOREIGN KEY (organization_id) REFERENCES organizations(id),
  CONSTRAINT ck_gst_state_code CHECK (state_code REGEXP '^[0-9]{2}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which accountant/staff user can see which GST account. Owners and admins
-- see every account in their organization unless restricted here.
CREATE TABLE user_gst_access (
  user_id BIGINT UNSIGNED NOT NULL,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  can_edit TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, gst_account_id),
  KEY ix_uga_gst (gst_account_id),
  CONSTRAINT fk_uga_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_uga_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE parties (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(200) NOT NULL,
  type ENUM('vendor','customer','both') NOT NULL DEFAULT 'vendor',
  gstin CHAR(15) NULL,
  state_code CHAR(2) NULL,
  phone VARCHAR(30) NULL,
  email VARCHAR(190) NULL,
  address VARCHAR(400) NULL,
  opening_balance DECIMAL(15,2) NOT NULL DEFAULT 0,
  opening_balance_type ENUM('Dr','Cr') NOT NULL DEFAULT 'Dr',
  opening_balance_date DATE NULL,
  credit_days SMALLINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_party_name (gst_account_id, name),
  UNIQUE KEY uq_party_scope (id, gst_account_id),
  CONSTRAINT fk_party_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id),
  CONSTRAINT ck_party_ob CHECK (opening_balance >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE bills (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  party_id BIGINT UNSIGNED NOT NULL,
  type ENUM('purchase','sale') NOT NULL DEFAULT 'purchase',
  bill_no VARCHAR(60) NOT NULL,
  bill_date DATE NOT NULL,
  due_date DATE NOT NULL,
  taxable_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  cgst DECIMAL(15,2) NOT NULL DEFAULT 0,
  sgst DECIMAL(15,2) NOT NULL DEFAULT 0,
  igst DECIMAL(15,2) NOT NULL DEFAULT 0,
  cess DECIMAL(15,2) NOT NULL DEFAULT 0,
  round_off DECIMAL(8,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(15,2) NOT NULL,
  notes VARCHAR(500) NULL,
  source ENUM('manual','upload','import') NOT NULL DEFAULT 'manual',
  document_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  -- Generated column so the unique key ignores soft-deleted bills.
  live_flag TINYINT AS (IF(deleted_at IS NULL, 1, NULL)) STORED,
  UNIQUE KEY uq_bill_no (gst_account_id, party_id, type, bill_no, live_flag),
  UNIQUE KEY uq_bill_scope (id, gst_account_id),
  KEY ix_bill_due (gst_account_id, deleted_at, due_date),
  KEY ix_bill_date (gst_account_id, bill_date),
  KEY ix_bill_party (party_id),
  CONSTRAINT fk_bill_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id),
  CONSTRAINT fk_bill_party FOREIGN KEY (party_id, gst_account_id) REFERENCES parties(id, gst_account_id),
  CONSTRAINT ck_bill_amounts CHECK (total_amount > 0 AND taxable_amount >= 0 AND cgst >= 0 AND sgst >= 0 AND igst >= 0 AND cess >= 0),
  CONSTRAINT ck_bill_dates CHECK (due_date >= bill_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE bill_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  bill_id BIGINT UNSIGNED NOT NULL,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  description VARCHAR(300) NOT NULL,
  hsn_sac VARCHAR(12) NULL,
  quantity DECIMAL(15,3) NOT NULL DEFAULT 1,
  unit VARCHAR(20) NULL,
  rate DECIMAL(15,2) NOT NULL DEFAULT 0,
  taxable_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  gst_rate DECIMAL(5,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(15,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  KEY ix_item_bill (bill_id),
  CONSTRAINT fk_item_bill FOREIGN KEY (bill_id, gst_account_id) REFERENCES bills(id, gst_account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  party_id BIGINT UNSIGNED NOT NULL,
  direction ENUM('in','out') NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_date DATE NOT NULL,
  mode ENUM('bank','upi','cash','cheque','card','other') NOT NULL DEFAULT 'bank',
  reference_no VARCHAR(80) NULL,
  notes VARCHAR(500) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_payment_scope (id, gst_account_id),
  KEY ix_payment_date (gst_account_id, deleted_at, payment_date),
  KEY ix_payment_party (party_id),
  CONSTRAINT fk_payment_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id),
  CONSTRAINT fk_payment_party FOREIGN KEY (party_id, gst_account_id) REFERENCES parties(id, gst_account_id),
  CONSTRAINT ck_payment_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- How much of a payment settles which bill. Both sides must share gst_account_id.
CREATE TABLE payment_allocations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  payment_id BIGINT UNSIGNED NOT NULL,
  bill_id BIGINT UNSIGNED NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_alloc (payment_id, bill_id),
  KEY ix_alloc_bill (bill_id),
  CONSTRAINT fk_alloc_payment FOREIGN KEY (payment_id, gst_account_id) REFERENCES payments(id, gst_account_id) ON DELETE CASCADE,
  CONSTRAINT fk_alloc_bill FOREIGN KEY (bill_id, gst_account_id) REFERENCES bills(id, gst_account_id),
  CONSTRAINT ck_alloc_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Written by the server from bills, payments and opening balances. Never typed by hand.
-- Debit increases what the party owes us; credit increases what we owe the party.
CREATE TABLE ledger_entries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  party_id BIGINT UNSIGNED NOT NULL,
  entry_date DATE NOT NULL,
  debit DECIMAL(15,2) NOT NULL DEFAULT 0,
  credit DECIMAL(15,2) NOT NULL DEFAULT 0,
  source_type ENUM('bill','payment','opening') NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  narration VARCHAR(300) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ledger_party (gst_account_id, party_id, entry_date),
  KEY ix_ledger_source (source_type, source_id),
  CONSTRAINT fk_ledger_party FOREIGN KEY (party_id, gst_account_id) REFERENCES parties(id, gst_account_id),
  CONSTRAINT ck_ledger_side CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  gst_account_id BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  stored_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  extracted_json JSON NULL,
  extraction_error VARCHAR(500) NULL,
  status ENUM('pending','extracted','verified','rejected') NOT NULL DEFAULT 'pending',
  bill_id BIGINT UNSIGNED NULL,
  uploaded_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_doc_gst (gst_account_id, status),
  CONSTRAINT fk_doc_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  gst_account_id BIGINT UNSIGNED NULL,
  type ENUM('due_today','due_soon','overdue','liability','report','system') NOT NULL,
  title VARCHAR(200) NOT NULL,
  message VARCHAR(500) NULL,
  bill_id BIGINT UNSIGNED NULL,
  dedupe_key VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_notif_dedupe (organization_id, dedupe_key),
  KEY ix_notif_org (organization_id, created_at),
  CONSTRAINT fk_notif_org FOREIGN KEY (organization_id) REFERENCES organizations(id),
  CONSTRAINT fk_notif_gst FOREIGN KEY (gst_account_id) REFERENCES gst_accounts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notification_reads (
  notification_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notification_id, user_id),
  CONSTRAINT fk_nr_notif FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
  CONSTRAINT fk_nr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organization_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NULL,
  gst_account_id BIGINT UNSIGNED NULL,
  action VARCHAR(40) NOT NULL,
  entity VARCHAR(40) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  before_json JSON NULL,
  after_json JSON NULL,
  ip VARCHAR(45) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_audit_org (organization_id, created_at),
  KEY ix_audit_entity (entity, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per live bill with its paid, outstanding and status, all computed
-- from allocations. Dashboards and reports read from here, never from typed totals.
CREATE VIEW bill_balances AS
SELECT
  b.id, b.gst_account_id, b.party_id, b.type, b.bill_no, b.bill_date, b.due_date,
  b.taxable_amount, b.cgst, b.sgst, b.igst, b.cess, b.total_amount,
  COALESCE(a.paid, 0) AS paid_amount,
  b.total_amount - COALESCE(a.paid, 0) AS outstanding_amount,
  CASE
    WHEN b.total_amount - COALESCE(a.paid, 0) <= 0 THEN 'paid'
    WHEN b.due_date < CURRENT_DATE THEN 'overdue'
    WHEN COALESCE(a.paid, 0) > 0 THEN 'partial'
    ELSE 'unpaid'
  END AS status,
  b.created_at
FROM bills b
LEFT JOIN (
  SELECT pa.bill_id, SUM(pa.amount) AS paid
  FROM payment_allocations pa
  JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL
  GROUP BY pa.bill_id
) a ON a.bill_id = b.id
WHERE b.deleted_at IS NULL;
