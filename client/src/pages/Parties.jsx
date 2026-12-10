import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Users, BookOpen, Pencil } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money } from '../lib/format';
import { Card, PageHeader, Button, Segmented, QueryState, Empty, Input, Drawer, Field, Select, Textarea, ErrorState } from '../components/ui';
import { AccountPicker } from '../components/pickers';

export default function Parties() {
  const { scope, current, can } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['parties', scope, type, q], queryFn: () => api.get(`/parties${qs({ type, q })}`), placeholderData: (p) => p });
  const [edit, setEdit] = useState(null);
  useEffect(() => { if (sp.get('new')) { setEdit({}); setSp({}, { replace: true }); } }, [sp, setSp]);

  return (
    <>
      <PageHeader title="Parties" sub="Vendors and customers, kept separately for each GST account">
        {can('parties', 'edit') && <Button variant="primary" icon={Plus} onClick={() => setEdit({})}>Add party</Button>}
      </PageHeader>
      <Card pad={false}>
        <div className="row wrap" style={{ padding: '16px 20px', gap: 10 }}>
          <Segmented value={type} onChange={setType} options={[['', 'All'], ['vendor', 'Vendors'], ['customer', 'Customers']]} />
          <div className="spacer" />
          <div className="search" style={{ width: 260 }}><Search /><Input placeholder="Name or GSTIN" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        <QueryState q={list} empty={{ when: (d) => !d.length, node: <Empty icon={Users} title="No parties yet" text="Parties are created when you add bills, or you can add them here." /> }}>
          {(rows) => (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th>{!current && <th>GST account</th>}<th>Type</th><th>GSTIN</th><th className="right">Receivable</th><th className="right">Payable</th><th className="right">Overdue</th><th className="right">Ledger balance</th><th /></tr></thead>
                <tbody>
                  {rows.map((p) => {
                    const bal = Number(p.balance);
                    return (
                      <tr key={p.id}>
                        <td className="strong">{p.name}</td>{!current && <td className="muted">{p.gst_account_name}</td>}
                        <td style={{ textTransform: 'capitalize' }}>{p.type}</td><td className="muted">{p.gstin || '—'}</td>
                        <td className="right num">{money(p.receivable)}</td><td className="right num">{money(p.payable)}</td>
                        <td className="right num" style={{ color: Number(p.overdue) > 0 ? 'var(--danger)' : undefined }}>{money(p.overdue)}</td>
                        <td className="right num">{money(Math.abs(bal))} <span className="muted small">{bal >= 0 ? 'Dr' : 'Cr'}</span></td>
                        <td className="right">
                          {can('ledger') && <Button size="sm" variant="ghost" icon={BookOpen} onClick={() => nav(`/ledger?party=${p.id}&gst=${p.gst_account_id}`)} aria-label="Open ledger" />}
                          {can('parties', 'edit') && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(p)} aria-label="Edit party" />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </Card>
      {edit && <PartyForm party={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function PartyForm({ party, onClose }) {
  const { scope, toast } = useApp();
  const qc = useQueryClient();
  const isEdit = !!party.id;
  const [accountId, setAccountId] = useState(String(party.gst_account_id || (scope !== 'all' ? scope : '')));
  const [f, setF] = useState({
    name: party.name || '', type: party.type || 'vendor', gstin: party.gstin || '', phone: party.phone || '', email: party.email || '', address: party.address || '',
    opening_balance: party.opening_balance && Number(party.opening_balance) ? party.opening_balance : '', opening_balance_type: party.opening_balance_type || 'Cr',
    opening_balance_date: party.opening_balance_date || '', credit_days: party.credit_days ?? '',
  });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setErr(null); setBusy(true);
    const body = { ...f, gst_account_id: accountId, opening_balance: f.opening_balance || '0', credit_days: f.credit_days === '' ? null : f.credit_days };
    try {
      if (isEdit) await api.put(`/parties/${party.id}`, body, { scope: accountId }); else await api.post('/parties', body, { scope: accountId });
      await qc.invalidateQueries(); toast(isEdit ? 'Party updated' : 'Party added'); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fe = err?.fields || {};
  return (
    <Drawer title={isEdit ? `Edit ${party.name}` : 'Add party'} onClose={onClose} popup
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="stack">
        {err && <ErrorState error={err} />}
        <div className="form-grid">
          {!isEdit && <div className="full"><AccountPicker value={accountId} onChange={setAccountId} error={fe.gst_account_id} /></div>}
          <Field label="Name" error={fe.name} className="full"><Input value={f.name} onChange={set('name')} /></Field>
          <Field label="Type"><Select value={f.type} onChange={set('type')}><option value="vendor">Vendor</option><option value="customer">Customer</option><option value="both">Both</option></Select></Field>
          <Field label="GSTIN" error={fe.gstin}><Input value={f.gstin} maxLength={15} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Email" error={fe.email}><Input value={f.email} onChange={set('email')} /></Field>
          <Field label="Address" className="full"><Textarea rows={2} value={f.address} onChange={set('address')} /></Field>
          <Field label="Credit days" hint="Sets the default due date on new bills"><Input inputMode="numeric" value={f.credit_days} onChange={set('credit_days')} /></Field>
          <div />
          <Field label="Opening balance (₹)" error={fe.opening_balance}><Input inputMode="decimal" value={f.opening_balance} onChange={set('opening_balance')} placeholder="0.00" /></Field>
          <Field label="Balance type" hint="Cr = you owe them · Dr = they owe you"><Select value={f.opening_balance_type} onChange={set('opening_balance_type')}><option value="Cr">Cr (payable)</option><option value="Dr">Dr (receivable)</option></Select></Field>
          <Field label="Opening balance as of"><Input type="date" value={f.opening_balance_date} onChange={set('opening_balance_date')} /></Field>
        </div>
      </div>
    </Drawer>
  );
}
