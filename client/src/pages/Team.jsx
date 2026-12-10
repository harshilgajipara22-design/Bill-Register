import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { date } from '../lib/format';
import { Card, PageHeader, Button, QueryState, Empty, Drawer, Field, Input, Select, ErrorState } from '../components/ui';

const ROLE_HELP = {
  admin: 'Everything except owner settings. Sees all GST accounts.',
  accountant: 'Bills, payments, parties, ledger, reports, uploads. Only the GST accounts you tick.',
  staff: 'Add bills, parties and uploads; view payments. No deletes, no reports. Only the GST accounts you tick.',
};

export default function Team() {
  const { me, toast } = useApp();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['team'], queryFn: () => api.get('/team') });
  const accounts = useQuery({ queryKey: ['gst-accounts-list', false], queryFn: () => api.get('/gst-accounts') });
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState(null);
  const toggle = async (u) => {
    setErr(null);
    try { await api.post(`/team/${u.id}/status`, { status: u.status === 'active' ? 'disabled' : 'active' }); qc.invalidateQueries({ queryKey: ['team'] }); toast(u.status === 'active' ? `${u.name} disabled` : `${u.name} enabled`); } catch (e) { setErr(e); }
  };
  const accName = (id) => { const a = accounts.data?.find((x) => x.id === id); return a ? a.trade_name || a.legal_name : `#${id}`; };
  return (
    <>
      <PageHeader title="Team & permissions" sub="Control who can open which GST account and module">
        <Button variant="primary" icon={Plus} onClick={() => setEdit({})}>Add member</Button>
      </PageHeader>
      {err && <div style={{ marginBottom: 16 }}><ErrorState error={err} /></div>}
      <Card pad={false}>
        <QueryState q={users} empty={{ when: (d) => !d.length, node: <Empty icon={ShieldCheck} title="No team members" /> }}>
          {(rows) => (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Name</th><th>Role</th><th>GST accounts</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
              <tbody>{rows.map((u) => (
                <tr key={u.id}>
                  <td><div className="strong">{u.name}{u.id === me.user.id && <span className="muted small"> (you)</span>}</div><div className="muted small">{u.email}</div></td>
                  <td style={{ textTransform: 'capitalize' }}>{u.role}</td>
                  <td className="wrap" style={{ maxWidth: 320 }}>{['owner', 'admin'].includes(u.role) ? <span className="muted">All accounts</span> : u.access.length ? u.access.map((a) => `${accName(a.gst_account_id)}${a.can_edit ? '' : ' (view)'}`).join(', ') : <span style={{ color: 'var(--danger)' }}>No access yet</span>}</td>
                  <td className="muted">{u.last_login_at ? date(u.last_login_at) : 'Never'}</td>
                  <td><span className={`badge ${u.status === 'active' ? 'paid' : 'overdue'}`}>{u.status === 'active' ? 'Active' : 'Disabled'}</span>{Number(u.locked) === 1 && <span className="badge overdue" style={{ marginLeft: 6 }} title="Too many wrong passwords. Set a new password to unlock now, or wait 15 minutes.">Locked</span>}</td>
                  <td className="right">{u.role !== 'owner' && u.id !== me.user.id && (me.user.role === 'owner' || u.role !== 'admin') && <>
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(u)} aria-label="Edit" />
                    <Button size="sm" onClick={() => toggle(u)}>{u.status === 'active' ? 'Disable' : 'Enable'}</Button>
                  </>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </QueryState>
      </Card>
      {edit && <MemberForm user={edit} accounts={accounts.data || []} onClose={() => setEdit(null)} />}
    </>
  );
}

function MemberForm({ user, accounts, onClose }) {
  const { me, toast } = useApp();
  const qc = useQueryClient();
  const isEdit = !!user.id;
  const [f, setF] = useState({ name: user.name || '', email: user.email || '', role: user.role || 'accountant', password: '' });
  const [access, setAccess] = useState(Object.fromEntries((user.access || []).map((a) => [a.gst_account_id, a.can_edit ? 'edit' : 'view'])));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setErr(null); setBusy(true);
    const body = { ...f, password: f.password || undefined, access: Object.entries(access).filter(([, v]) => v !== 'none').map(([id, v]) => ({ gst_account_id: Number(id), can_edit: v === 'edit' })) };
    try {
      if (isEdit) await api.put(`/team/${user.id}`, body); else await api.post('/team', body);
      await qc.invalidateQueries({ queryKey: ['team'] }); toast(isEdit ? 'Member updated' : 'Member added'); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const fe = err?.fields || {};
  const scoped = ['accountant', 'staff'].includes(f.role);
  return (
    <Drawer title={isEdit ? `Edit ${user.name}` : 'Add team member'} onClose={onClose} popup
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={submit}>{busy ? 'Saving…' : 'Save'}</Button></>}>
      <div className="stack">
        {err && <ErrorState error={err} />}
        <div className="form-grid">
          <Field label="Name" error={fe.name}><Input value={f.name} onChange={set('name')} /></Field>
          <Field label="Email" error={fe.email}><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Role" className="full" hint={ROLE_HELP[f.role]}>
            <Select value={f.role} onChange={set('role')}>
              {me.user.role === 'owner' && <option value="admin">Admin</option>}
              <option value="accountant">Accountant</option><option value="staff">Staff</option>
            </Select>
          </Field>
          <Field label={isEdit ? 'New password (leave blank to keep)' : 'Starting password'} error={fe.password} className="full" hint="At least 8 characters, with a letter and a number. Share it privately; they can change it in Settings. Setting a new password also unlocks a locked account.">
            <Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} />
          </Field>
        </div>
        {scoped && (
          <div>
            <strong>GST account access</strong>
            <div className="muted small" style={{ marginBottom: 8 }}>They will only ever see data from the accounts you allow here.</div>
            <div className="card" style={{ boxShadow: 'none' }}>
              {accounts.map((a) => (
                <div key={a.id} className="list-row" style={{ padding: '10px 14px' }}>
                  <div style={{ flex: 1 }}><div className="strong">{a.trade_name || a.legal_name}</div><div className="muted small">{a.gstin}</div></div>
                  <Select value={access[a.id] || 'none'} onChange={(e) => setAccess({ ...access, [a.id]: e.target.value })} style={{ width: 150, height: 34 }}>
                    <option value="none">No access</option><option value="view">View only</option><option value="edit">Can edit</option>
                  </Select>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
