import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Search, Wallet, Trash2 } from 'lucide-react';
import { api, qs, download } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, date, MODES } from '../lib/format';
import { Card, PageHeader, Button, Segmented, QueryState, Empty, Input, Kpi, Modal, ErrorState } from '../components/ui';
import PaymentForm from '../components/PaymentForm';

export default function Payments() {
  const { scope, current, can, canDelete, toast } = useApp();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState({ direction: '', from: '', to: '', q: '' });
  const list = useQuery({ queryKey: ['payments', scope, f], queryFn: () => api.get(`/payments${qs({ ...f, limit: 200 })}`), placeholderData: (p) => p });
  const [form, setForm] = useState(null);
  const [del, setDel] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    const n = sp.get('new');
    if (n) { setForm({ direction: n === 'in' ? 'in' : 'out' }); const x = new URLSearchParams(sp); x.delete('new'); setSp(x, { replace: true }); }
  }, [sp, setSp]);

  const remove = async () => {
    setErr(null);
    try { await api.del(`/payments/${del.id}`); await qc.invalidateQueries(); toast('Payment deleted. Its bills are open again.'); } catch (e) { setErr(e); }
    setDel(null);
  };

  const t = list.data?.totals;
  return (
    <>
      <PageHeader title="Payments" sub={current ? current.trade_name || current.legal_name : 'All GST accounts'}>
        <Button icon={Download} onClick={() => download(`/reports/payments${qs({ format: 'xlsx', from: f.from, to: f.to })}`)}>Excel</Button>
        <Button icon={Download} onClick={() => download(`/reports/payments${qs({ format: 'pdf', from: f.from, to: f.to })}`)}>PDF</Button>
        {can('payments', 'edit') && <Button variant="primary" icon={Plus} onClick={() => setForm({ direction: 'out' })}>Record payment</Button>}
      </PageHeader>
      {err && <div style={{ marginBottom: 16 }}><ErrorState error={err} /></div>}
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kpi loading={list.isLoading} tone="green" label="Received" dot="var(--series-in)" value={money(t?.total_in)} foot="In the selected period" />
        <Kpi loading={list.isLoading} tone="amber" label="Paid out" dot="var(--series-out)" value={money(t?.total_out)} foot="In the selected period" />
        <Kpi loading={list.isLoading} tone="sage" label="Net" value={money(Number(t?.total_in || 0) - Number(t?.total_out || 0))} foot={`${t?.count ?? 0} payments`} />
      </div>
      <Card pad={false}>
        <div className="row wrap" style={{ padding: '16px 20px', gap: 10 }}>
          <Segmented value={f.direction} onChange={(v) => setF({ ...f, direction: v })} options={[['', 'All'], ['out', 'Paid out'], ['in', 'Received']]} />
          <div className="spacer" />
          <Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={{ width: 150 }} aria-label="From" />
          <Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={{ width: 150 }} aria-label="To" />
          <div className="search" style={{ width: 240 }}><Search /><Input placeholder="Party or reference" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
        </div>
        <QueryState q={list} empty={{ when: (d) => !d.rows.length, node: <Empty icon={Wallet} title="No payments yet" text="Record a payment against a bill to see it here." /> }}>
          {(d) => (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Party</th>{!current && <th>GST account</th>}<th>Mode</th><th>Reference</th><th>Bills settled</th><th className="right">Received</th><th className="right">Paid</th><th /></tr></thead>
                <tbody>
                  {d.rows.map((p) => (
                    <tr key={p.id}>
                      <td>{date(p.payment_date)}</td><td className="strong">{p.party_name}</td>{!current && <td className="muted">{p.gst_account_name}</td>}
                      <td>{MODES.find(([m]) => m === p.mode)?.[1]}</td><td className="muted">{p.reference_no || '—'}</td>
                      <td className="muted wrap" style={{ maxWidth: 240 }}>{p.bill_nos || <span className="badge">Advance</span>}{p.bill_nos && Number(p.allocated) < Number(p.amount) && <span className="small"> + {money(Number(p.amount) - Number(p.allocated))} advance</span>}</td>
                      <td className="right num" style={{ color: 'var(--success)' }}>{p.direction === 'in' ? money(p.amount) : ''}</td>
                      <td className="right num">{p.direction === 'out' ? money(p.amount) : ''}</td>
                      <td className="right">{canDelete && can('payments', 'edit') && <Button size="sm" variant="ghost" icon={Trash2} aria-label="Delete payment" onClick={() => setDel(p)} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </Card>
      {form && <PaymentForm preset={form} onClose={() => setForm(null)} />}
      {del && (
        <Modal title="Delete this payment?" onClose={() => setDel(null)} footer={<><Button onClick={() => setDel(null)}>Cancel</Button><Button variant="primary" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={remove}>Delete payment</Button></>}>
          {money(del.amount)} {del.direction === 'in' ? 'from' : 'to'} {del.party_name} on {date(del.payment_date)}. The bills it settled will show as outstanding again. The audit log keeps a record.
        </Modal>
      )}
    </>
  );
}
