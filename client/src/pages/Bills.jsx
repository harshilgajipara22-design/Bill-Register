import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Plus, Search, Trash2, Pencil, Wallet, Paperclip, ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import { api, qs, download, openFile } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, date, todayISO, addDays, MODES } from '../lib/format';
import { Card, PageHeader, Button, Segmented, StatusBadge, QueryState, Empty, Drawer, Field, Input, Select, Textarea, ErrorState, Modal, Skeleton } from '../components/ui';
import { AccountPicker, PartyPicker, useParties } from '../components/pickers';
import PaymentForm from '../components/PaymentForm';

const STATUS_CHIPS = [['', 'All'], ['open', 'Open'], ['overdue', 'Overdue'], ['partial', 'Partly paid'], ['unpaid', 'Unpaid'], ['paid', 'Paid']];
const PAGE = 50;

export default function Bills() {
  const { scope, current, can } = useApp();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const filters = {
    type: sp.get('type') || '', status: sp.get('status') || '', due: sp.get('due') || '', due_on: sp.get('due_on') || '',
    from: sp.get('from') || '', to: sp.get('to') || '', q, offset, limit: PAGE,
  };
  const setFilter = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== 'due' && k !== 'due_on') { n.delete('due'); n.delete('due_on'); } setSp(n, { replace: true }); setOffset(0); };
  const list = useQuery({ queryKey: ['bills', scope, filters], queryFn: () => api.get(`/bills${qs(filters)}`), placeholderData: (p) => p });

  const [editing, setEditing] = useState(null); // {} for new, bill for edit
  const [openId, setOpenId] = useState(sp.get('open'));
  useEffect(() => {
    const n = sp.get('new');
    if (n) { setEditing({ type: n === 'sale' ? 'sale' : 'purchase' }); const x = new URLSearchParams(sp); x.delete('new'); setSp(x, { replace: true }); }
    if (sp.get('open')) { setOpenId(sp.get('open')); const x = new URLSearchParams(sp); x.delete('open'); setSp(x, { replace: true }); }
  }, [sp, setSp]);

  const exportReport = (format) => download(`/reports/bills${qs({ format, type: filters.type, status: filters.status === 'paid' ? 'paid' : filters.status ? 'unpaid' : '', from: filters.from, to: filters.to })}`);
  const activeFilter = filters.due === 'today' ? 'Due today' : filters.due === 'week' ? 'Due this week' : filters.due_on ? `Due on ${date(filters.due_on)}` : null;

  return (
    <>
      <PageHeader title="Bills" sub={current ? `${current.trade_name || current.legal_name}` : 'All GST accounts'}>
        <Button icon={Download} onClick={() => exportReport('xlsx')}>Excel</Button>
        <Button icon={Download} onClick={() => exportReport('pdf')}>PDF</Button>
        {can('bills', 'edit') && <Button variant="primary" icon={Plus} onClick={() => setEditing({ type: filters.type || 'purchase' })}>Add bill</Button>}
      </PageHeader>

      <Card pad={false}>
        <div className="row wrap" style={{ padding: '16px 20px', gap: 10 }}>
          <Segmented value={filters.type} onChange={(v) => setFilter('type', v)} options={[['', 'All'], ['purchase', 'Purchases'], ['sale', 'Sales']]} />
          <div className="row wrap" style={{ gap: 6 }}>
            {STATUS_CHIPS.map(([v, l]) => <button key={v} className={`chip ${filters.status === v ? 'on' : ''}`} onClick={() => setFilter('status', v)}>{l}</button>)}
            {activeFilter && <button className="chip on" onClick={() => setFilter('due', '')}>{activeFilter} ×</button>}
          </div>
          <div className="spacer" />
          <Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} style={{ width: 150 }} aria-label="From date" />
          <Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} style={{ width: 150 }} aria-label="To date" />
          <div className="search" style={{ width: 240 }}><Search /><Input placeholder="Bill no or party" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} /></div>
        </div>
        <QueryState q={list} empty={{ when: (d) => !d.rows.length, node: <Empty icon={FileText} title="No bills found" text={filters.status || filters.q || filters.type ? 'Try clearing the filters.' : 'Add your first bill to start tracking dues.'} action={can('bills', 'edit') && !filters.status ? <Button variant="primary" onClick={() => setEditing({ type: 'purchase' })}>Add bill</Button> : null} /> }}>
          {(d) => (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr>
                    <th>Bill no</th><th>Party</th>{!current && <th>GST account</th>}<th>Type</th><th>Bill date</th><th>Due date</th>
                    <th className="right">Total</th><th className="right">Paid</th><th className="right">Outstanding</th><th>Status</th>
                  </tr></thead>
                  <tbody>
                    {d.rows.map((b) => (
                      <tr key={b.id} className="click" onClick={() => setOpenId(b.id)}>
                        <td className="strong">{b.bill_no}</td><td>{b.party_name}</td>{!current && <td className="muted">{b.gst_account_name}</td>}
                        <td className="muted">{b.type === 'sale' ? 'Sale' : 'Purchase'}</td>
                        <td>{date(b.bill_date)}</td>
                        <td style={{ color: b.status === 'overdue' ? 'var(--danger)' : undefined }}>{date(b.due_date)}{b.status === 'overdue' && <div className="small">{b.days_overdue} days late</div>}</td>
                        <td className="right num">{money(b.total_amount)}</td><td className="right num">{money(b.paid_amount)}</td>
                        <td className="right num strong">{money(b.outstanding_amount)}</td><td><StatusBadge status={b.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr>
                    <td colSpan={current ? 5 : 6}>{d.totals.count} bills</td>
                    <td className="right num">{money(d.totals.total)}</td><td className="right num">{money(d.totals.paid)}</td><td className="right num">{money(d.totals.outstanding)}</td><td />
                  </tr></tfoot>
                </table>
              </div>
              {d.totals.count > PAGE && (
                <div className="row" style={{ padding: '12px 20px', justifyContent: 'flex-end' }}>
                  <span className="muted small">{offset + 1}–{Math.min(offset + PAGE, d.totals.count)} of {d.totals.count}</span>
                  <Button size="sm" disabled={offset === 0} onClick={() => setOffset(offset - PAGE)}>Previous</Button>
                  <Button size="sm" disabled={offset + PAGE >= d.totals.count} onClick={() => setOffset(offset + PAGE)}>Next</Button>
                </div>
              )}
            </>
          )}
        </QueryState>
      </Card>

      {editing && <BillForm bill={editing} onClose={() => setEditing(null)} />}
      {openId && !editing && <BillDetail id={openId} onClose={() => setOpenId(null)} onEdit={(b) => setEditing(b)} />}
    </>
  );
}

export const DEFAULT_CREDIT_DAYS = 45;
const emptyItem = () => ({ description: '', hsn_sac: '', quantity: '1', rate: '', gst_rate: '18' });
const DUE_PRESETS = [0, 15, 30, 45, 60, 90];
const GST_RATES = [5, 12, 18, 28];
const daysBetween = (a, b) => (a && b ? Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) : null);
const r2 = (n) => (Math.round(n * 100) / 100).toFixed(2);

const Section = ({ n, title, sub, children, aside }) => (
  <section className="form-section">
    <div className="form-section-head">
      <span className="step-no">{n}</span>
      <div><div className="form-section-title">{title}</div>{sub && <div className="field-hint">{sub}</div>}</div>
      <div className="spacer" />{aside}
    </div>
    {children}
  </section>
);

export function BillForm({ bill, onClose, prefill }) {
  const { scope, toast, activeAccounts } = useApp();
  const qc = useQueryClient();
  const isEdit = !!bill.id;
  const onlyAccount = activeAccounts.length === 1 ? String(activeAccounts[0].id) : '';
  const [accountId, setAccountId] = useState(String(bill.gst_account_id || (scope !== 'all' ? scope : onlyAccount)));
  // Accounts can load after the drawer opens: pick the only one as soon as it is known.
  useEffect(() => { if (!accountId && onlyAccount) setAccountId(onlyAccount); }, [accountId, onlyAccount]);
  const [mode, setMode] = useState(bill.items?.length ? 'items' : Number(bill.taxable_amount) > 0 ? 'tax' : prefill?.mode || 'total');
  const [f, setF] = useState({
    type: bill.type || 'purchase', party_id: bill.party_id ? String(bill.party_id) : '', bill_no: bill.bill_no || '',
    bill_date: bill.bill_date || todayISO(), due_date: bill.due_date || addDays(todayISO(), DEFAULT_CREDIT_DAYS),
    taxable_amount: bill.taxable_amount || '', cgst: bill.cgst || '', sgst: bill.sgst || '', igst: bill.igst || '', cess: bill.cess || '',
    round_off: bill.round_off || '', total_amount: bill.total_amount || '', notes: bill.notes || '', ...prefill?.fields,
  });
  const [items, setItems] = useState(bill.items?.length ? bill.items.map((i) => ({ ...i, quantity: String(i.quantity), gst_rate: String(Number(i.gst_rate)) })) : prefill?.items?.length ? prefill.items : [emptyItem()]);
  const [picked, setPicked] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { if (err) formRef.current?.closest('.drawer-body')?.scrollTo({ top: 0, behavior: 'smooth' }); }, [err]);

  // Same cache as the party dropdown, so editing an existing bill still knows the party's state.
  const parties = useParties(accountId, f.type === 'sale' ? 'customer' : 'vendor');
  const party = picked || parties.data?.find((p) => String(p.id) === String(f.party_id)) || null;
  const acc = activeAccounts.find((a) => String(a.id) === String(accountId));
  const partyState = party?.state_code || (party?.gstin ? party.gstin.slice(0, 2) : null);
  const inter = acc && partyState ? partyState !== acc.state_code : null;

  const itemTotals = useMemo(() => {
    let t = 0; let tax = 0;
    for (const it of items) { const lt = Math.round(Number(it.quantity || 0) * Number(it.rate || 0) * 100); t += lt; tax += Math.round((lt * Number(it.gst_rate || 0)) / 100); }
    return { taxable: t / 100, tax: tax / 100, total: (t + tax) / 100 + Number(f.round_off || 0) };
  }, [items, f.round_off]);
  const taxGst = Number(f.cgst || 0) + Number(f.sgst || 0) + Number(f.igst || 0) + Number(f.cess || 0);
  const taxTotal = Number(f.taxable_amount || 0) + taxGst + Number(f.round_off || 0);
  const grandTotal = mode === 'items' ? itemTotals.total : mode === 'tax' ? taxTotal : Number(f.total_amount || 0);
  const creditDays = daysBetween(f.bill_date, f.due_date);

  const onParty = (id, p) => {
    setPicked(p || null);
    const n = { ...f, party_id: id };
    if (p?.credit_days && !isEdit) n.due_date = addDays(f.bill_date, Number(p.credit_days));
    setF(n);
  };
  // Moving the bill date keeps the same credit period.
  const onBillDate = (e) => {
    const v = e.target.value;
    setF({ ...f, bill_date: v, due_date: v && creditDays != null && creditDays >= 0 ? addDays(v, creditDays) : f.due_date });
  };
  const fillGst = (rate) => {
    const tax = Number(f.taxable_amount || 0) * rate / 100;
    setF(inter ? { ...f, igst: r2(tax), cgst: '', sgst: '' } : { ...f, cgst: r2(tax / 2), sgst: r2(tax / 2), igst: '' });
  };

  const submit = async () => {
    if (busy) return;
    setErr(null); setBusy(true);
    const body = { ...f, gst_account_id: accountId };
    if (mode === 'items') { body.items = items.filter((i) => i.description); body.taxable_amount = '0'; body.cgst = '0'; body.sgst = '0'; body.igst = '0'; }
    else if (mode === 'tax') body.total_amount = taxTotal.toFixed(2);
    else { body.taxable_amount = '0'; body.cgst = '0'; body.sgst = '0'; body.igst = '0'; body.cess = '0'; body.round_off = '0'; if (isEdit) body.items = []; }
    if (mode !== 'items' && isEdit) body.items = [];
    if (prefill?.document_id) body.document_id = prefill.document_id;
    Object.keys(body).forEach((k) => { if (body[k] === '') body[k] = k === 'notes' ? null : body[k]; });
    ['taxable_amount', 'cgst', 'sgst', 'igst', 'cess', 'round_off'].forEach((k) => { if (!body[k]) body[k] = '0'; });
    try {
      const saved = isEdit ? await api.put(`/bills/${bill.id}`, body, { scope: accountId }) : await api.post('/bills', body, { scope: accountId });
      await qc.invalidateQueries();
      toast(isEdit ? 'Bill updated' : `Bill ${saved.bill_no} added`);
      onClose(saved);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const onKeyDown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); } };

  const isSale = f.type === 'sale';
  // Plain-language text for the usual "left it empty" errors; any other server message is shown as is.
  const FRIENDLY = { gst_account_id: 'Choose the GST account', party_id: isSale ? 'Choose a customer' : 'Choose a vendor', bill_no: 'Enter the bill number', total_amount: 'Enter the bill amount' };
  const fe = Object.fromEntries(Object.entries(err?.fields || {}).map(([k, v]) => [k, FRIENDLY[k] && /^(too small|invalid|required|expected)/i.test(String(v)) ? FRIENDLY[k] : v]));
  const dueLabel = creditDays == null ? '' : creditDays === 0 ? 'Due on bill date' : creditDays > 0 ? `Due in ${creditDays} days` : 'Due date is before bill date';
  return (
    <Drawer title={isEdit ? `Edit bill ${bill.bill_no}` : prefill ? 'Review and save bill' : 'Add bill'} onClose={() => onClose(null)} wide popup
      sub={isEdit ? undefined : 'Fill the four steps below. Ctrl/⌘ + Enter saves.'}
      footer={<>
        <div className="bill-summary">
          <span className="muted small">{isSale ? 'You receive' : 'You pay'}</span>
          <strong className="num">{money(grandTotal)}</strong>
          {dueLabel && <span className={`small ${creditDays < 0 ? 'text-danger' : 'muted'}`}>{dueLabel}{f.due_date ? ` · ${date(f.due_date)}` : ''}</span>}
        </div>
        <Button onClick={() => onClose(null)}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : isEdit ? 'Save changes' : 'Save bill'}</Button>
      </>}>
      <div className="stack bill-form" ref={formRef} onKeyDown={onKeyDown}>
        {err && <ErrorState error={err} />}
        {prefill?.banner}

        <Section n={1} title={isSale ? 'Who is paying you' : 'Who you are paying'}>
          {!isEdit && (
            <div className="type-cards" role="radiogroup" aria-label="Bill type">
              {[['purchase', ArrowUpRight, 'Purchase bill', 'You pay a vendor'], ['sale', ArrowDownLeft, 'Sales invoice', 'A customer pays you']].map(([v, I, t, s]) => (
                <button key={v} type="button" role="radio" aria-checked={f.type === v} className={`type-card ${f.type === v ? 'on' : ''} ${v}`}
                  onClick={() => { if (f.type !== v) { setF({ ...f, type: v, party_id: '' }); setPicked(null); } }}>
                  <span className="type-icon"><I size={18} /></span>
                  <span><strong>{t}</strong><span className="small muted">{s}</span></span>
                </button>
              ))}
            </div>
          )}
          <div className="form-grid">
            {!isEdit && <div className="full"><AccountPicker value={accountId} onChange={(v) => { setAccountId(v); setF({ ...f, party_id: '' }); setPicked(null); }} error={fe.gst_account_id} /></div>}
            <div className="full">
              <PartyPicker accountId={accountId} type={isSale ? 'customer' : 'vendor'} value={f.party_id} onChange={onParty} error={fe.party_id} label={isSale ? 'Customer' : 'Vendor'} />
              {party && (party.gstin || party.credit_days) && (
                <div className="party-meta small muted">
                  {party.gstin && <span>GSTIN {party.gstin}</span>}
                  {inter != null && <span>{inter ? 'Other state (IGST)' : 'Same state (CGST + SGST)'}</span>}
                  {party.credit_days ? <span>{party.credit_days} days credit</span> : null}
                </div>
              )}
            </div>
          </div>
        </Section>

        <Section n={2} title="Bill details">
          <div className="form-grid">
            <Field label="Bill number" error={fe.bill_no} className="full"><Input value={f.bill_no} onChange={set('bill_no')} placeholder={isSale ? 'e.g. INV-0042' : 'As printed on the bill'} error={fe.bill_no} /></Field>
            <Field label="Bill date" error={fe.bill_date}><Input type="date" value={f.bill_date} onChange={onBillDate} error={fe.bill_date} /></Field>
            <Field label="Due date" error={fe.due_date}><Input type="date" value={f.due_date} onChange={set('due_date')} error={fe.due_date} /></Field>
            <div className="full due-presets">
              <span className="small muted">Credit period</span>
              {DUE_PRESETS.map((d) => (
                <button key={d} type="button" className={`chip chip-sm ${creditDays === d ? 'on' : ''}`} disabled={!f.bill_date}
                  onClick={() => setF({ ...f, due_date: addDays(f.bill_date, d) })}>{d === 0 ? 'On receipt' : `${d} days`}</button>
              ))}
            </div>
          </div>
        </Section>

        <Section n={3} title="Amount" aside={<Segmented value={mode} onChange={setMode} options={[['total', 'Total only'], ['tax', 'GST breakup'], ['items', 'Line items']]} />}>
          {mode === 'total' && (
            <Field label="Total amount, including GST" error={fe.total_amount} hint="Switch to GST breakup or Line items if you want tax details in reports.">
              <div className={`amount-input ${fe.total_amount ? 'err' : ''}`}><span>₹</span><input inputMode="decimal" value={f.total_amount} onChange={set('total_amount')} placeholder="0.00" aria-label="Total amount" /></div>
            </Field>
          )}
          {mode === 'tax' && (
            <div className="stack" style={{ gap: 14 }}>
              <Field label="Taxable value (₹)" error={fe.taxable_amount}>
                <div className={`amount-input ${fe.taxable_amount ? 'err' : ''}`}><span>₹</span><input inputMode="decimal" value={f.taxable_amount} onChange={set('taxable_amount')} placeholder="0.00" aria-label="Taxable value" /></div>
              </Field>
              <div className="due-presets">
                <span className="small muted">Fill GST at</span>
                {GST_RATES.map((r) => <button key={r} type="button" className="chip chip-sm" disabled={!Number(f.taxable_amount)} onClick={() => fillGst(r)}>{r}%</button>)}
                <span className="small muted">{inter === true ? 'Party is in another state: IGST.' : inter === false ? 'Same state: CGST + SGST.' : 'Choose a party with GSTIN to know IGST vs CGST + SGST.'}</span>
              </div>
              <div className="form-grid g-tax">
                {inter !== true && <Field label="CGST (₹)" error={fe.cgst}><Input inputMode="decimal" value={f.cgst} onChange={set('cgst')} placeholder="0.00" /></Field>}
                {inter !== true && <Field label="SGST (₹)" error={fe.sgst}><Input inputMode="decimal" value={f.sgst} onChange={set('sgst')} placeholder="0.00" /></Field>}
                {inter !== false && <Field label="IGST (₹)" error={fe.igst}><Input inputMode="decimal" value={f.igst} onChange={set('igst')} placeholder="0.00" /></Field>}
                <Field label="Cess (₹)"><Input inputMode="decimal" value={f.cess} onChange={set('cess')} placeholder="0.00" /></Field>
                <Field label="Round off (₹)"><Input inputMode="decimal" value={f.round_off} onChange={set('round_off')} placeholder="0.00" /></Field>
              </div>
              <div className="total-strip">
                <span>Taxable <b className="num">{money(f.taxable_amount)}</b></span>
                <span>GST <b className="num">{money(taxGst)}</b></span>
                <div className="spacer" />
                <span>Total <strong className="num">{money(taxTotal)}</strong></span>
              </div>
              {fe.total_amount && <div className="field-err">{fe.total_amount}</div>}
            </div>
          )}
          {mode === 'items' && (
            <div>
              <div className="card table-wrap" style={{ boxShadow: 'none' }}>
                <table className="table items-table">
                  <thead><tr><th>Description</th><th style={{ width: 96 }}>HSN/SAC</th><th style={{ width: 70 }}>Qty</th><th style={{ width: 110 }}>Rate</th><th style={{ width: 84 }}>GST %</th><th className="right" style={{ width: 110 }}>Amount</th><th style={{ width: 44 }} /></tr></thead>
                  <tbody>
                    {items.map((it, i) => {
                      const up = (k) => (e) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
                      return (
                        <tr key={i}>
                          <td><Input value={it.description} onChange={up('description')} style={{ height: 32 }} placeholder="Item or service" /></td>
                          <td><Input value={it.hsn_sac || ''} onChange={up('hsn_sac')} style={{ height: 32 }} /></td>
                          <td><Input inputMode="decimal" value={it.quantity} onChange={up('quantity')} style={{ height: 32 }} /></td>
                          <td><Input inputMode="decimal" value={it.rate} onChange={up('rate')} style={{ height: 32 }} /></td>
                          <td><Select value={it.gst_rate} onChange={up('gst_rate')} style={{ height: 32 }}>{['0', '0.25', '3', '5', '12', '18', '28', '40'].map((r) => <option key={r} value={r}>{r}</option>)}</Select></td>
                          <td className="right num">{money(Number(it.quantity || 0) * Number(it.rate || 0))}</td>
                          <td><Button size="sm" variant="ghost" icon={Trash2} onClick={() => setItems(items.length > 1 ? items.filter((_, j) => j !== i) : [emptyItem()])} aria-label="Remove line" /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="row" style={{ marginTop: 10, alignItems: 'flex-start' }}>
                <Button size="sm" icon={Plus} onClick={() => setItems([...items, emptyItem()])}>Add line</Button>
                <div className="spacer" />
                <div className="kv" style={{ gridTemplateColumns: 'auto auto', textAlign: 'right' }}>
                  <dt>Taxable</dt><dd className="num">{money(itemTotals.taxable)}</dd>
                  <dt>GST {inter ? '(IGST)' : '(CGST + SGST)'}</dt><dd className="num">{money(itemTotals.tax)}</dd>
                  <dt>Round off</dt><dd><Input inputMode="decimal" value={f.round_off} onChange={set('round_off')} style={{ height: 30, width: 100, textAlign: 'right' }} /></dd>
                  <dt><strong>Total</strong></dt><dd className="num"><strong>{money(itemTotals.total)}</strong></dd>
                </div>
              </div>
              {fe.total_amount && <div className="field-err">{fe.total_amount}</div>}
            </div>
          )}
        </Section>

        <Section n={4} title="Notes" sub="Optional">
          <Textarea rows={2} value={f.notes} onChange={set('notes')} placeholder="Anything to remember about this bill" />
        </Section>
      </div>
    </Drawer>
  );
}

function BillDetail({ id, onClose, onEdit }) {
  const { scope, can, canDelete, toast } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['bill', scope, id], queryFn: () => api.get(`/bills/${id}`) });
  const [paying, setPaying] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState(null);
  const b = q.data;

  const remove = async () => {
    setErr(null);
    try { await api.del(`/bills/${id}`); await qc.invalidateQueries(); toast('Bill deleted'); onClose(); } catch (e) { setErr(e); setConfirm(false); }
  };

  if (paying) return <PaymentForm preset={{ gst_account_id: b.gst_account_id, direction: b.type === 'sale' ? 'in' : 'out', party_id: b.party_id, amount: b.outstanding_amount, bill_id: b.id }} onClose={() => setPaying(false)} />;

  return (
    <Drawer title={b ? `Bill ${b.bill_no}` : 'Bill'} sub={b ? `${b.party_name} · ${b.gst_account_name}` : ''} onClose={onClose} wide
      footer={b && (
        <>
          {canDelete && can('bills', 'edit') && <Button variant="danger" icon={Trash2} onClick={() => setConfirm(true)}>Delete</Button>}
          <div className="spacer" />
          {can('bills', 'edit') && <Button icon={Pencil} onClick={() => onEdit(b)}>Edit</Button>}
          {can('payments', 'edit') && Number(b.outstanding_amount) > 0 && <Button variant="primary" icon={Wallet} onClick={() => setPaying(true)}>{b.type === 'sale' ? 'Record receipt' : 'Record payment'}</Button>}
        </>
      )}>
      {q.isLoading ? <div className="stack"><Skeleton h={80} /><Skeleton h={160} /></div> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : (
        <div className="stack">
          {err && <ErrorState error={err} />}
          <div className="grid g3">
            <div className="card kpi"><div className="kpi-label">Total</div><div className="kpi-value">{money(b.total_amount)}</div></div>
            <div className="card kpi"><div className="kpi-label">Paid</div><div className="kpi-value">{money(b.paid_amount)}</div></div>
            <div className="card kpi"><div className="kpi-label">Outstanding</div><div className="kpi-value">{money(b.outstanding_amount)}</div><div><StatusBadge status={b.status} /></div></div>
          </div>
          <div className="progress"><div style={{ width: `${Math.min(100, (Number(b.paid_amount) / Number(b.total_amount)) * 100)}%` }} /></div>
          <dl className="kv">
            <dt>Type</dt><dd>{b.type === 'sale' ? 'Sales invoice' : 'Purchase bill'}</dd>
            <dt>Party</dt><dd>{b.party_name}{b.party_gstin && <span className="muted"> · {b.party_gstin}</span>}</dd>
            <dt>GST account</dt><dd>{b.gst_account_name} <span className="muted">· {b.gst_account_gstin}</span></dd>
            <dt>Bill date</dt><dd>{date(b.bill_date)}</dd>
            <dt>Due date</dt><dd>{date(b.due_date)}</dd>
            {Number(b.taxable_amount) > 0 && <><dt>Taxable value</dt><dd className="num">{money(b.taxable_amount)}</dd></>}
            {Number(b.cgst) > 0 && <><dt>CGST / SGST</dt><dd className="num">{money(b.cgst)} / {money(b.sgst)}</dd></>}
            {Number(b.igst) > 0 && <><dt>IGST</dt><dd className="num">{money(b.igst)}</dd></>}
            {b.notes && <><dt>Notes</dt><dd>{b.notes}</dd></>}
            {b.document_id && <><dt>Source</dt><dd><button className="btn btn-sm" onClick={() => openFile(`/uploads/${b.document_id}/file`)}><Paperclip size={14} /> View uploaded bill</button></dd></>}
          </dl>
          {b.items.length > 0 && (
            <Card title="Line items" pad={false}>
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Description</th><th>HSN/SAC</th><th className="right">Qty</th><th className="right">Rate</th><th className="right">GST</th><th className="right">Total</th></tr></thead>
                <tbody>{b.items.map((i) => <tr key={i.id}><td className="wrap">{i.description}</td><td className="muted">{i.hsn_sac}</td><td className="right num">{Number(i.quantity)}</td><td className="right num">{money(i.rate)}</td><td className="right num">{Number(i.gst_rate)}%</td><td className="right num">{money(i.line_total)}</td></tr>)}</tbody>
              </table></div>
            </Card>
          )}
          <Card title="Payment history" pad={false}>
            {!b.payments.length ? <Empty title="No payments yet" /> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Date</th><th>Mode</th><th>Reference</th><th className="right">Applied to this bill</th></tr></thead>
                <tbody>{b.payments.map((p) => <tr key={p.allocation_id}><td>{date(p.payment_date)}</td><td>{MODES.find(([m]) => m === p.mode)?.[1]}</td><td className="muted">{p.reference_no || '—'}</td><td className="right num">{money(p.allocated)}</td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
        </div>
      )}
      {confirm && (
        <Modal title="Delete this bill?" onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={remove}>Delete bill</Button></>}>
          The bill is removed from lists and reports, and kept in the audit log. Bills with payments must have those payments removed first.
        </Modal>
      )}
    </Drawer>
  );
}
