import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, date, todayISO, MODES } from '../lib/format';
import { Drawer, Button, Field, Input, Select, Textarea, Segmented, ErrorState, Empty } from './ui';
import { AccountPicker, PartyPicker } from './pickers';

const toP = (v) => Math.round(Number(v || 0) * 100);
const fromP = (p) => (p / 100).toFixed(2);

/**
 * Record a payment made or received. Shows the party's open bills in the same
 * GST account and suggests settling the oldest first; the user can change it.
 */
export default function PaymentForm({ onClose, preset = {} }) {
  const { scope, toast } = useApp();
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState(preset.gst_account_id || (scope !== 'all' ? scope : ''));
  const [f, setF] = useState({
    direction: preset.direction || 'out', party_id: preset.party_id ? String(preset.party_id) : '', amount: preset.amount || '',
    payment_date: todayISO(), mode: 'bank', reference_no: '', notes: '',
  });
  const [alloc, setAlloc] = useState({});
  const [touched, setTouched] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });

  const open = useQuery({
    queryKey: ['open-bills', accountId, f.party_id, f.direction],
    enabled: !!accountId && !!f.party_id,
    queryFn: () => api.get(`/payments/open-bills?party_id=${f.party_id}&direction=${f.direction}`, { scope: accountId }),
  });

  // Suggest allocations until the user edits them: the bill they came from, else oldest first.
  useEffect(() => {
    if (touched || !open.data) return;
    let left = toP(f.amount);
    const next = {};
    const target = preset.bill_id && open.data.find((b) => String(b.id) === String(preset.bill_id));
    const order = target ? [target] : open.data;
    for (const b of order) {
      if (left <= 0) break;
      const take = Math.min(left, toP(b.outstanding_amount));
      next[b.id] = fromP(take); left -= take;
    }
    setAlloc(next);
  }, [open.data, f.amount, touched, preset.bill_id]);

  const allocated = useMemo(() => Object.values(alloc).reduce((s, v) => s + toP(v), 0), [alloc]);
  const unallocated = toP(f.amount) - allocated;

  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      const allocations = Object.entries(alloc).filter(([, v]) => toP(v) > 0).map(([bill_id, amount]) => ({ bill_id: Number(bill_id), amount }));
      await api.post('/payments', { ...f, gst_account_id: accountId, allocations, auto_allocate: false }, { scope: accountId });
      await qc.invalidateQueries();
      toast(`Payment of ${money(f.amount)} recorded`);
      onClose(true);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const out = f.direction === 'out';
  return (
    <Drawer title="Record payment" sub={out ? 'Money you paid to a vendor' : 'Money you received from a customer'} onClose={() => onClose(false)} wide popup
      footer={<><Button onClick={() => onClose(false)}>Cancel</Button><Button variant="primary" disabled={busy || !accountId || !f.party_id || toP(f.amount) <= 0 || unallocated < 0} onClick={submit}>{busy ? 'Saving…' : 'Save payment'}</Button></>}>
      <div className="stack">
        {err && <ErrorState error={err} />}
        <Segmented value={f.direction} onChange={(v) => { setF({ ...f, direction: v, party_id: '' }); setTouched(false); }} options={[['out', 'Payment made'], ['in', 'Payment received']]} />
        <div className="form-grid">
          <div className="full"><AccountPicker value={accountId} onChange={(v) => { setAccountId(v); setF({ ...f, party_id: '' }); }} error={err?.fields?.gst_account_id} /></div>
          <div className="full"><PartyPicker accountId={accountId} type={out ? 'vendor' : 'customer'} value={f.party_id} onChange={(v) => { setF({ ...f, party_id: v }); setTouched(false); }} error={err?.fields?.party_id} label={out ? 'Paid to' : 'Received from'} /></div>
          <Field label="Amount (₹)" error={err?.fields?.amount}><Input inputMode="decimal" value={f.amount} onChange={(e) => { set('amount')(e); setTouched(false); }} placeholder="0.00" /></Field>
          <Field label="Date" error={err?.fields?.payment_date}><Input type="date" value={f.payment_date} onChange={set('payment_date')} /></Field>
          <Field label="Mode"><Select value={f.mode} onChange={set('mode')}>{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Reference / UTR / cheque no."><Input value={f.reference_no} onChange={set('reference_no')} /></Field>
          <Field label="Notes" className="full"><Textarea value={f.notes} onChange={set('notes')} rows={2} /></Field>
        </div>

        {f.party_id && (
          <div>
            <div className="row" style={{ marginBottom: 8 }}>
              <strong>Settle against bills</strong><div className="spacer" />
              {touched && <Button size="sm" variant="ghost" onClick={() => setTouched(false)}>Reset to oldest first</Button>}
            </div>
            {open.isLoading ? <div className="muted">Loading open bills…</div> : open.error ? <ErrorState error={open.error} onRetry={open.refetch} />
              : !open.data?.length ? <Empty title="No open bills for this party" text="The payment will be saved as an advance (unallocated)." />
                : (
                  <div className="card table-wrap" style={{ boxShadow: 'none' }}>
                    <table className="table">
                      <thead><tr><th>Bill</th><th>Due</th><th className="right">Outstanding</th><th className="right" style={{ width: 160 }}>Settle now</th></tr></thead>
                      <tbody>
                        {open.data.map((b) => {
                          const v = alloc[b.id] || '';
                          const over = toP(v) > toP(b.outstanding_amount);
                          return (
                            <tr key={b.id}>
                              <td className="strong">{b.bill_no}<div className="muted small">{date(b.bill_date)}</div></td>
                              <td style={{ color: b.status === 'overdue' ? 'var(--danger)' : undefined }}>{date(b.due_date)}</td>
                              <td className="right num">{money(b.outstanding_amount)}</td>
                              <td className="right">
                                <Input inputMode="decimal" value={v} error={over} style={{ textAlign: 'right', height: 32 }}
                                  onChange={(e) => { setTouched(true); setAlloc({ ...alloc, [b.id]: e.target.value }); }} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
            <div className="row" style={{ marginTop: 10, justifyContent: 'flex-end', gap: 24 }}>
              <span className="muted">Allocated <strong className="num" style={{ color: 'var(--text)' }}>{money(fromP(allocated))}</strong></span>
              <span className="muted">Unallocated <strong className="num" style={{ color: unallocated < 0 ? 'var(--danger)' : 'var(--text)' }}>{money(fromP(unallocated))}</strong></span>
            </div>
            {unallocated < 0 && <div className="field-err right">You've allocated more than the payment amount.</div>}
          </div>
        )}
      </div>
    </Drawer>
  );
}
