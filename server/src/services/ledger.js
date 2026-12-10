// Ledger entries are derived data: they are rewritten whenever their source
// (bill, payment or opening balance) changes, inside the same transaction.
//
// Sign convention, from our side of the party's account:
//   sale bill        -> debit  (party owes us)
//   purchase bill    -> credit (we owe party)
//   payment in       -> credit (party paid us)
//   payment out      -> debit  (we paid party)
// Balance = debits - credits. Positive = receivable (Dr), negative = payable (Cr).

export const writeBillLedger = async (q, bill) => {
  await q(`DELETE FROM ledger_entries WHERE source_type = 'bill' AND source_id = ?`, [bill.id]);
  if (bill.deleted_at) return;
  const isSale = bill.type === 'sale';
  await q(
    `INSERT INTO ledger_entries (gst_account_id, party_id, entry_date, debit, credit, source_type, source_id, narration)
     VALUES (?, ?, ?, ?, ?, 'bill', ?, ?)`,
    [bill.gst_account_id, bill.party_id, bill.bill_date, isSale ? bill.total_amount : 0, isSale ? 0 : bill.total_amount,
      bill.id, `${isSale ? 'Sales' : 'Purchase'} bill ${bill.bill_no}`]);
};

export const writePaymentLedger = async (q, p) => {
  await q(`DELETE FROM ledger_entries WHERE source_type = 'payment' AND source_id = ?`, [p.id]);
  if (p.deleted_at) return;
  const isIn = p.direction === 'in';
  await q(
    `INSERT INTO ledger_entries (gst_account_id, party_id, entry_date, debit, credit, source_type, source_id, narration)
     VALUES (?, ?, ?, ?, ?, 'payment', ?, ?)`,
    [p.gst_account_id, p.party_id, p.payment_date, isIn ? 0 : p.amount, isIn ? p.amount : 0, p.id,
      `${isIn ? 'Received' : 'Paid'} via ${p.mode}${p.reference_no ? ` (${p.reference_no})` : ''}`]);
};

export const writeOpeningLedger = async (q, party) => {
  await q(`DELETE FROM ledger_entries WHERE source_type = 'opening' AND source_id = ?`, [party.id]);
  if (!party.opening_balance || Number(party.opening_balance) === 0) return;
  const dr = party.opening_balance_type === 'Dr';
  await q(
    `INSERT INTO ledger_entries (gst_account_id, party_id, entry_date, debit, credit, source_type, source_id, narration)
     VALUES (?, ?, COALESCE(?, CURRENT_DATE), ?, ?, 'opening', ?, 'Opening balance')`,
    [party.gst_account_id, party.id, party.opening_balance_date, dr ? party.opening_balance : 0, dr ? 0 : party.opening_balance, party.id]);
};
