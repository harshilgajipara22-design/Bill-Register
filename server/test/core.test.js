import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, registerOwner, api, makeGstin, today, pool, query, login, PASSWORD } from './helpers.js';

let owner; let A; let B; let partyA; let partyB;
const gA = makeGstin('24', 'AAACS1234K'); // Gujarat
const gB = makeGstin('27', 'AAACT5678L'); // Maharashtra

before(async () => {
  await resetDb();
  owner = await registerOwner();
  const o = api(owner);
  A = (await o.post('/gst-accounts', { gstin: gA, legal_name: 'Shrastha Tech Pvt. Ltd.', trade_name: 'Shrastha Tech', state_code: '24' })).body;
  B = (await o.post('/gst-accounts', { gstin: gB, legal_name: 'Shrastha Trading', state_code: '27' })).body;
  assert.ok(A.id && B.id, 'accounts created');
  partyA = (await api(owner, A.id).post('/parties', { name: 'ABC Traders', type: 'vendor', gstin: makeGstin('24', 'AABCA1111A') })).body;
  partyB = (await api(owner, B.id).post('/parties', { name: 'ABC Traders', type: 'vendor' })).body;
  assert.ok(partyA.id && partyB.id, 'same party name allowed in two accounts');
});
after(() => pool.end());

test('GSTIN validation rejects a bad check digit and mismatched state', async () => {
  const bad = gA.slice(0, 14) + (gA[14] === 'A' ? 'B' : 'A');
  const r1 = await api(owner).post('/gst-accounts', { gstin: bad, legal_name: 'X', state_code: '24' });
  assert.equal(r1.status, 400);
  const r2 = await api(owner).post('/gst-accounts', { gstin: makeGstin('29', 'AAACX9999X'), legal_name: 'X', state_code: '24' });
  assert.equal(r2.status, 400);
  assert.match(r2.body.fields.state_code, /match/);
});

test('bill with partial then full payment keeps outstanding exact', async () => {
  const a = api(owner, A.id);
  const bill = await a.post('/bills', { party_id: partyA.id, type: 'purchase', bill_no: 'INV-1', bill_date: today(-10), due_date: today(5),
    taxable_amount: '1000.00', cgst: '90.00', sgst: '90.00', total_amount: '1180.00' });
  assert.equal(bill.status, 201, JSON.stringify(bill.body));
  assert.equal(bill.body.outstanding_amount, '1180.00');
  assert.equal(bill.body.status, 'unpaid');

  const p1 = await a.post('/payments', { party_id: partyA.id, direction: 'out', amount: '500.10', payment_date: today(), allocations: [{ bill_id: bill.body.id, amount: '500.10' }] });
  assert.equal(p1.status, 201, JSON.stringify(p1.body));
  let b = (await a.get(`/bills/${bill.body.id}`)).body;
  assert.equal(b.paid_amount, '500.10');
  assert.equal(b.outstanding_amount, '679.90');
  assert.equal(b.status, 'partial');

  const over = await a.post('/payments', { party_id: partyA.id, direction: 'out', amount: '700', payment_date: today(), allocations: [{ bill_id: bill.body.id, amount: '700' }] });
  assert.equal(over.status, 400, 'cannot over-allocate a bill');

  const p2 = await a.post('/payments', { party_id: partyA.id, direction: 'out', amount: '679.90', payment_date: today() });
  assert.equal(p2.status, 201);
  b = (await a.get(`/bills/${bill.body.id}`)).body;
  assert.equal(b.outstanding_amount, '0.00');
  assert.equal(b.status, 'paid');
  assert.equal(b.payments.length, 2);

  const del = await a.del(`/bills/${bill.body.id}`);
  assert.equal(del.status, 409, 'bill with payments cannot be deleted');

  await a.del(`/payments/${p2.body.id}`);
  b = (await a.get(`/bills/${bill.body.id}`)).body;
  assert.equal(b.outstanding_amount, '679.90', 'deleting a payment re-opens the bill');
});

test('tax split rules: inter-state must use IGST', async () => {
  const otherState = (await api(owner, A.id).post('/parties', { name: 'Mumbai Supplier', gstin: makeGstin('27', 'AABCM2222M') })).body;
  const r = await api(owner, A.id).post('/bills', { party_id: otherState.id, bill_no: 'M-1', bill_date: today(), due_date: today(30),
    taxable_amount: '100', cgst: '9', sgst: '9', total_amount: '118' });
  assert.equal(r.status, 400);
  const ok = await api(owner, A.id).post('/bills', { party_id: otherState.id, bill_no: 'M-1', bill_date: today(), due_date: today(30),
    taxable_amount: '100', igst: '18', total_amount: '118' });
  assert.equal(ok.status, 201);
});

test('line items compute taxable, tax and total on the server', async () => {
  const r = await api(owner, A.id).post('/bills', { party_id: partyA.id, bill_no: 'ITEMS-1', bill_date: today(), due_date: today(15),
    items: [{ description: 'Cable', quantity: 3, rate: '333.33', gst_rate: 18 }, { description: 'Labour', quantity: 1, rate: '100', gst_rate: 18 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.taxable_amount, '1099.99');
  assert.equal(r.body.cgst, '99.00');
  assert.equal(r.body.sgst, '99.00');
  assert.equal(r.body.total_amount, '1297.99');
});

test('GST isolation: account B never sees or touches account A data', async () => {
  const bA = (await api(owner, A.id).get('/bills')).body;
  const bB = (await api(owner, B.id).get('/bills')).body;
  assert.ok(bA.rows.length > 0);
  assert.equal(bB.rows.length, 0, 'B has no bills');
  assert.ok(bA.rows.every((r) => r.gst_account_id === A.id));

  const someBill = bA.rows[0];
  assert.equal((await api(owner, B.id).get(`/bills/${someBill.id}`)).status, 404, 'cannot read A bill while scoped to B');
  assert.equal((await api(owner, B.id).put(`/bills/${someBill.id}`, { party_id: partyB.id, bill_no: 'X', bill_date: today(), due_date: today(), total_amount: '1' })).status, 404);

  // A bill in B cannot use A's party, even by id.
  const cross = await api(owner, B.id).post('/bills', { party_id: partyA.id, bill_no: 'X-1', bill_date: today(), due_date: today(), total_amount: '10' });
  assert.equal(cross.status, 400);

  // A payment in B cannot settle an A bill.
  const pay = await api(owner, B.id).post('/payments', { party_id: partyB.id, direction: 'out', amount: '10', payment_date: today(), allocations: [{ bill_id: someBill.id, amount: '10' }] });
  assert.equal(pay.status, 400);

  // Database itself rejects a cross-account allocation even if the API were bypassed.
  const [pB] = await query(`INSERT INTO payments (gst_account_id, party_id, direction, amount, payment_date) VALUES (?, ?, 'out', 5, CURRENT_DATE)`, [B.id, partyB.id]).then((r) => [r]);
  await assert.rejects(query('INSERT INTO payment_allocations (gst_account_id, payment_id, bill_id, amount) VALUES (?,?,?,5)', [B.id, pB.insertId, someBill.id]));
  await assert.rejects(query('INSERT INTO payment_allocations (gst_account_id, payment_id, bill_id, amount) VALUES (?,?,?,5)', [A.id, pB.insertId, someBill.id]));
  await query('DELETE FROM payments WHERE id = ?', [pB.insertId]);
});

test('consolidated dashboard equals the sum of individual accounts', async () => {
  await api(owner, B.id).post('/bills', { party_id: partyB.id, bill_no: 'B-1', bill_date: today(-40), due_date: today(-5), total_amount: '2500.50' });
  const all = (await api(owner).get('/dashboard')).body;
  const da = (await api(owner, A.id).get('/dashboard')).body;
  const db = (await api(owner, B.id).get('/dashboard')).body;
  for (const k of ['outstanding', 'overdue', 'settled']) {
    const sum = (Number(da.kpis.purchase[k]) + Number(db.kpis.purchase[k])).toFixed(2);
    assert.equal(Number(all.kpis.purchase[k]).toFixed(2), sum, `${k} consolidates`);
  }
  assert.equal(db.kpis.purchase.overdue, '2500.50');
  assert.equal(db.kpis.purchase.overdue_count, 1);
  assert.equal(all.accounts.length, 2);
  assert.equal(da.accounts.length, 1);
});

test('party ledger: opening, running and closing balance', async () => {
  const p = (await api(owner, A.id).post('/parties', { name: 'Ledger Co', opening_balance: '1000', opening_balance_type: 'Cr', opening_balance_date: today(-60) })).body;
  await api(owner, A.id).post('/bills', { party_id: p.id, bill_no: 'L1', bill_date: today(-20), due_date: today(10), total_amount: '500' });
  await api(owner, A.id).post('/payments', { party_id: p.id, direction: 'out', amount: '1200', payment_date: today(-1) });
  const l = (await api(owner, A.id).get(`/ledger/party/${p.id}`)).body;
  assert.equal(l.entries.length, 3);
  assert.equal(l.closing, '-300.00');
  assert.equal(l.closing_label, '300.00 Cr');
  const ranged = (await api(owner, A.id).get(`/ledger/party/${p.id}?from=${today(-10)}`)).body;
  assert.equal(ranged.opening_label, '1500.00 Cr');
  assert.equal(ranged.entries.length, 1);
});

test('roles: accountant sees only granted accounts; staff cannot delete', async () => {
  await api(owner).post('/team', { name: 'Acc', email: 'acc@test.local', role: 'accountant', password: PASSWORD, access: [{ gst_account_id: B.id, can_edit: true }] });
  await api(owner).post('/team', { name: 'Staff', email: 'staff@test.local', role: 'staff', password: PASSWORD, access: [{ gst_account_id: A.id, can_edit: true }] });
  const acc = await login('acc@test.local');
  const me = (await api(acc).get('/gst-accounts')).body;
  assert.deepEqual(me.map((x) => x.id), [B.id]);
  assert.equal((await api(acc, A.id).get('/bills')).status, 403, 'accountant blocked from A');
  const allForAcc = (await api(acc).get('/bills')).body;
  assert.ok(allForAcc.rows.every((r) => r.gst_account_id === B.id), 'consolidated view for accountant only covers B');
  assert.equal((await api(acc).get('/team')).status, 403);

  const staff = await login('staff@test.local');
  const bill = (await api(staff, A.id).post('/bills', { party_id: partyA.id, bill_no: 'S-1', bill_date: today(), due_date: today(1), total_amount: '50' })).body;
  assert.ok(bill.id);
  assert.equal((await api(staff, A.id).del(`/bills/${bill.id}`)).status, 403);
  assert.equal((await api(staff, A.id).get('/reports/overdue')).status, 403);
});

test('GST account with records can be deactivated but not deleted', async () => {
  const del = await api(owner).del(`/gst-accounts/${B.id}`, { confirm_gstin: gB });
  assert.equal(del.status, 409);
  assert.equal((await api(owner).post(`/gst-accounts/${B.id}/status`, { status: 'inactive' })).status, 200);
  const w = await api(owner, B.id).post('/bills', { party_id: partyB.id, bill_no: 'B-2', bill_date: today(), due_date: today(), total_amount: '1' });
  assert.equal(w.status, 403, 'inactive account is read-only');
  await api(owner).post(`/gst-accounts/${B.id}/status`, { status: 'active' });
});

test('reports and exports run for every report', async () => {
  const list = (await api(owner).get('/reports')).body;
  for (const r of list) {
    const j = await api(owner).get(`/reports/${r.key}`);
    assert.equal(j.status, 200, r.key);
    for (const f of ['csv', 'xlsx', 'pdf']) {
      const x = await api(owner).get(`/reports/${r.key}?format=${f}`);
      assert.equal(x.status, 200, `${r.key} ${f}`);
    }
  }
});

test('payment history filters by party, and the detailed ledger lists each party with its entries', async () => {
  const a = api(owner, A.id);
  const other = (await a.post('/parties', { name: 'Zeta Traders' })).body;
  const paid = await a.post('/payments', { party_id: other.id, direction: 'out', amount: '77.00', payment_date: today(), mode: 'upi', reference_no: 'UTR-77' });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));

  assert.equal((await a.post('/payments', { party_id: partyA.id, direction: 'out', amount: '10.00', payment_date: today() })).status, 201);

  const all = (await api(owner).get('/reports/payments')).body;
  const only = (await api(owner).get('/reports/payments?party=zeta')).body;
  assert.ok(all.rows.length > only.rows.length, 'filter narrows the list');
  assert.equal(only.rows.length, 1);
  assert.equal(only.rows[0].party_name, 'Zeta Traders');
  assert.equal(Number(only.totals.paid_out), 77);
  assert.match(only.subtitle, /Party: zeta/);
  assert.equal((await api(owner).get('/reports/payments?party=%25')).body.rows.length, 0, '% is not a wildcard');
  assert.equal((await api(owner, B.id).get('/reports/payments?party=zeta')).body.rows.length, 0, 'other GST account sees nothing');
  for (const f of ['csv', 'xlsx', 'pdf']) assert.equal((await api(owner).get(`/reports/payments?party=zeta&format=${f}`)).status, 200, f);

  const det = (await api(owner).get('/ledger/detailed')).body;
  assert.ok(det.parties >= 2);
  assert.ok(det.rows.some((r) => r.party_name === 'Zeta Traders' && r.type === 'Closing balance' && r.balance_label === '77.00 Dr'));
  const one = (await api(owner).get('/ledger/detailed?q=zeta')).body;
  assert.equal(one.parties, 1);
  assert.ok(one.rows.every((r) => r.party_name === 'Zeta Traders'));
  const pay = one.rows.find((r) => r.type === 'Payment');
  assert.equal(pay.ref, 'upi · UTR-77');
  assert.equal(Number(pay.debit), 77);
  assert.equal(Number(one.totals.debit), 77);
  for (const f of ['csv', 'xlsx', 'pdf']) {
    assert.equal((await api(owner).get(`/ledger/detailed?format=${f}`)).status, 200, `detailed ${f}`);
    assert.equal((await api(owner).get(`/ledger/party/${other.id}?format=${f}`)).status, 200, `party ${f}`);
  }
  const csv = (await api(owner).get('/ledger/detailed?q=zeta&format=csv')).text;
  assert.match(csv, /Zeta Traders/);
  assert.match(csv, /upi · UTR-77/);
});
