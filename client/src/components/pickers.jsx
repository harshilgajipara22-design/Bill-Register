import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { Field, Select, Input, Button } from './ui';

/** In consolidated view, a new record must name its GST account. */
export function AccountPicker({ value, onChange, error }) {
  const { scope, activeAccounts, current } = useApp();
  if (scope !== 'all') return <Field label="GST account"><Input value={`${current?.trade_name || current?.legal_name} · ${current?.gstin}`} disabled /></Field>;
  return (
    <Field label="GST account" error={error} hint="Which company is this for?">
      <Select value={value || ''} onChange={(e) => onChange(e.target.value)} error={error}>
        <option value="">Choose GST account…</option>
        {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.trade_name || a.legal_name} · {a.gstin}</option>)}
      </Select>
    </Field>
  );
}

export const useParties = (accountId, type) => useQuery({
  queryKey: ['parties-pick', accountId, type],
  enabled: !!accountId,
  queryFn: () => api.get(`/parties${type ? `?type=${type}` : ''}`, { scope: accountId }),
});

/** Party dropdown limited to the chosen GST account, with inline quick-add. */
export function PartyPicker({ accountId, type, value, onChange, error, label = 'Party' }) {
  const qc = useQueryClient();
  const { toast, can } = useApp();
  const q = useParties(accountId, type);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [err, setErr] = useState(null);

  const add = async () => {
    setErr(null);
    try {
      const p = await api.post('/parties', { name, gstin, type: type === 'customer' ? 'customer' : 'vendor' }, { scope: accountId });
      await qc.invalidateQueries({ queryKey: ['parties-pick', accountId] });
      onChange(String(p.id), p); setAdding(false); setName(''); setGstin('');
      toast(`Added ${p.name}`);
    } catch (e) { setErr(e); }
  };

  if (adding) {
    return (
      <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
        <div className="form-grid">
          <Field label="New party name" error={err?.fields?.name}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="GSTIN (optional)" error={err?.fields?.gstin}><Input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} /></Field>
        </div>
        {err && !err.fields?.name && !err.fields?.gstin && <div className="field-err" style={{ marginTop: 8 }}>{err.message}</div>}
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <Button size="sm" onClick={() => setAdding(false)}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={!name.trim()} onClick={add}>Add party</Button>
        </div>
      </div>
    );
  }
  return (
    <Field label={label} error={error} hint={!accountId ? 'Choose the GST account first' : undefined}>
      <div className="row" style={{ gap: 8 }}>
        <Select value={value || ''} disabled={!accountId || q.isLoading} error={error}
          onChange={(e) => onChange(e.target.value, q.data?.find((p) => String(p.id) === e.target.value))}>
          <option value="">{q.isLoading ? 'Loading…' : 'Choose party…'}</option>
          {q.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.gstin ? ` · ${p.gstin}` : ''}</option>)}
        </Select>
        {can('parties', 'edit') && <Button type="button" disabled={!accountId} onClick={() => setAdding(true)}>New</Button>}
      </div>
    </Field>
  );
}
