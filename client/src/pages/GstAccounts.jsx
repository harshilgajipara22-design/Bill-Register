import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Pencil, Power, Archive, Trash2, ArrowRightLeft } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, initials } from '../lib/format';
import { Card, PageHeader, Button, QueryState, Empty, Drawer, Field, Input, Select, ErrorState, Modal } from '../components/ui';

export default function GstAccounts() {
  const { can, me, setScope, scope, toast } = useApp();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const isOwner = me.user.role === 'owner';
  const [archived, setArchived] = useState(false);
  const list = useQuery({ queryKey: ['gst-accounts-list', archived], queryFn: () => api.get(`/gst-accounts${archived ? '?archived=1' : ''}`) });
  const [edit, setEdit] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind, acc }
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState(null);
  useEffect(() => { if (sp.get('new')) { setEdit({}); setSp({}, { replace: true }); } }, [sp, setSp]);

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['gst-accounts-list'] }), qc.invalidateQueries({ queryKey: ['me'] })]);
  const setStatus = async (acc, status) => {
    setErr(null);
    try { await api.post(`/gst-accounts/${acc.id}/status`, { status }); await refresh(); toast(`${acc.trade_name || acc.legal_name} is now ${status}`); } catch (e) { setErr(e); }
    setConfirm(null);
  };
  const remove = async (acc) => {
    setErr(null);
    try { await api.del(`/gst-accounts/${acc.id}`, { confirm_gstin: typed }); await refresh(); if (String(scope) === String(acc.id)) setScope('all'); toast('GST account deleted'); } catch (e) { setErr(e); }
    setConfirm(null); setTyped('');
  };

  return (
    <>
      <PageHeader title="GST accounts" sub="Each GSTIN keeps its own bills, parties, payments and reports">
        {['owner', 'admin'].includes(me.user.role) && <label className="row small muted" style={{ gap: 6 }}><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>}
        {can('gst_accounts', 'edit') && <Button variant="primary" icon={Plus} onClick={() => setEdit({})}>Add GST account</Button>}
      </PageHeader>
      {err && <div style={{ marginBottom: 16 }}><ErrorState error={err} /></div>}
      <QueryState q={list} empty={{ when: (d) => !d.length, node: <Card><Empty icon={Building2} title="No GST accounts yet" text="Add each company with its own GSTIN." action={can('gst_accounts', 'edit') && <Button variant="primary" onClick={() => setEdit({})}>Add GST account</Button>} /></Card> }}>
        {(rows) => (
          <div className="grid g3">
            {rows.map((a) => (
              <Card key={a.id}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div className="acc-avatar" style={{ width: 40, height: 40, borderRadius: 11, fontSize: 14 }}>{initials(a.trade_name || a.legal_name)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{a.trade_name || a.legal_name}</div>
                    <div className="muted small">{a.legal_name}</div>
                  </div>
                  {a.status !== 'active' && <span className={`badge ${a.status === 'archived' ? 'overdue' : 'partial'}`} style={{ textTransform: 'capitalize' }}>{a.status}</span>}
                </div>
                <dl className="kv" style={{ gridTemplateColumns: '90px 1fr', margin: '16px 0' }}>
                  <dt>GSTIN</dt><dd className="num">{a.gstin}</dd>
                  <dt>State</dt><dd>{a.state_name} ({a.state_code})</dd>
                  {a.city && <><dt>City</dt><dd>{a.city}</dd></>}
                  {(a.email || a.phone) && <><dt>Contact</dt><dd>{[a.phone, a.email].filter(Boolean).join(' · ')}</dd></>}
                </dl>
                <div className="grid g3" style={{ gap: 8, marginBottom: 16 }}>
                  <div><div className="muted small">Receivable</div><div className="num strong">{money(a.receivable)}</div></div>
                  <div><div className="muted small">Payable</div><div className="num strong">{money(a.payable)}</div></div>
                  <div><div className="muted small">Overdue</div><div className="num strong" style={{ color: Number(a.overdue) > 0 ? 'var(--danger)' : undefined }}>{money(a.overdue)}</div></div>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {a.status !== 'archived' && <Button size="sm" icon={ArrowRightLeft} onClick={() => setScope(a.id)} disabled={String(scope) === String(a.id)}>{String(scope) === String(a.id) ? 'Selected' : 'Switch to'}</Button>}
                  <div className="spacer" />
                  {can('gst_accounts', 'edit') && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(a)} aria-label="Edit" />}
                  {can('gst_accounts', 'edit') && a.status === 'active' && <Button size="sm" variant="ghost" icon={Power} onClick={() => setConfirm({ kind: 'inactive', acc: a })} aria-label="Deactivate" />}
                  {can('gst_accounts', 'edit') && a.status !== 'active' && <Button size="sm" onClick={() => setStatus(a, 'active')}>Reactivate</Button>}
                  {isOwner && a.status !== 'archived' && <Button size="sm" variant="ghost" icon={Archive} onClick={() => setConfirm({ kind: 'archived', acc: a })} aria-label="Archive" />}
                  {isOwner && Number(a.bill_count) === 0 && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirm({ kind: 'delete', acc: a })} aria-label="Delete" />}
                </div>
              </Card>
            ))}
          </div>
        )}
      </QueryState>
      {edit && <AccountForm acc={edit} onClose={() => setEdit(null)} onSaved={refresh} />}
      {confirm?.kind === 'inactive' && (
        <Modal title="Deactivate this GST account?" onClose={() => setConfirm(null)} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={() => setStatus(confirm.acc, 'inactive')}>Deactivate</Button></>}>
          {confirm.acc.trade_name || confirm.acc.legal_name} becomes read-only: no new bills or payments. All records stay in reports. You can reactivate it any time.
        </Modal>
      )}
      {confirm?.kind === 'archived' && (
        <Modal title="Archive this GST account?" onClose={() => setConfirm(null)} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={() => setStatus(confirm.acc, 'archived')}>Archive</Button></>}>
          It disappears from the switcher and dashboards for everyone. Records are kept and it can be restored from "Show archived".
        </Modal>
      )}
      {confirm?.kind === 'delete' && (
        <Modal title="Delete this GST account permanently?" onClose={() => { setConfirm(null); setTyped(''); }}
          footer={<><Button onClick={() => { setConfirm(null); setTyped(''); }}>Cancel</Button><Button variant="primary" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} disabled={typed.trim().toUpperCase() !== confirm.acc.gstin} onClick={() => remove(confirm.acc)}>Delete</Button></>}>
          <div className="stack">
            <span>Only empty accounts can be deleted. Type the GSTIN <strong>{confirm.acc.gstin}</strong> to confirm.</span>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={confirm.acc.gstin} />
          </div>
        </Modal>
      )}
    </>
  );
}

function AccountForm({ acc, onClose, onSaved }) {
  const { toast } = useApp();
  const states = useQuery({ queryKey: ['states'], queryFn: () => api.get('/gst-accounts/states'), staleTime: Infinity });
  const isEdit = !!acc.id;
  const [f, setF] = useState({
    gstin: acc.gstin || '', legal_name: acc.legal_name || '', trade_name: acc.trade_name || '', pan: acc.pan || '',
    address_line1: acc.address_line1 || '', address_line2: acc.address_line2 || '', city: acc.city || '', state_code: acc.state_code || '',
    pincode: acc.pincode || '', email: acc.email || '', phone: acc.phone || '', financial_year_start_month: acc.financial_year_start_month || 4,
  });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const onGstin = (e) => {
    const g = e.target.value.toUpperCase().replace(/\s/g, '');
    setF({ ...f, gstin: g, state_code: /^\d{2}/.test(g) ? g.slice(0, 2) : f.state_code, pan: g.length >= 12 ? g.slice(2, 12) : f.pan });
  };
  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      if (isEdit) await api.put(`/gst-accounts/${acc.id}`, f); else await api.post('/gst-accounts', f);
      await onSaved(); toast(isEdit ? 'GST account updated' : 'GST account added'); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fe = err?.fields || {};
  return (
    <Drawer title={isEdit ? 'Edit GST account' : 'Add GST account'} onClose={onClose} popup
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="stack">
        {err && <ErrorState error={err} />}
        <div className="form-grid">
          <Field label="GSTIN" error={fe.gstin} className="full" hint="State code and PAN fill in automatically"><Input value={f.gstin} onChange={onGstin} maxLength={15} placeholder="24AAACS1234K1Z5" /></Field>
          <Field label="Legal name" error={fe.legal_name} className="full"><Input value={f.legal_name} onChange={set('legal_name')} placeholder="Shrastha Tech Pvt. Ltd." /></Field>
          <Field label="Trade name" className="full"><Input value={f.trade_name} onChange={set('trade_name')} placeholder="Shrastha Tech" /></Field>
          <Field label="State" error={fe.state_code}>
            <Select value={f.state_code} onChange={set('state_code')}>
              <option value="">Choose…</option>
              {states.data?.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
            </Select>
          </Field>
          <Field label="PAN" error={fe.pan}><Input value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.toUpperCase() })} maxLength={10} /></Field>
          <Field label="Address line 1" className="full"><Input value={f.address_line1} onChange={set('address_line1')} /></Field>
          <Field label="Address line 2" className="full"><Input value={f.address_line2} onChange={set('address_line2')} /></Field>
          <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
          <Field label="PIN code" error={fe.pincode}><Input value={f.pincode} onChange={set('pincode')} maxLength={6} /></Field>
          <Field label="Email" error={fe.email}><Input value={f.email} onChange={set('email')} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        </div>
      </div>
    </Drawer>
  );
}
