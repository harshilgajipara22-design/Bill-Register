import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { date } from '../lib/format';
import { Card, PageHeader, Button, Field, Input, ErrorState, QueryState, Empty } from '../components/ui';
import { THEMES, getTheme, setTheme } from '../lib/theme';

export default function Settings() {
  const { me, can, toast } = useApp();
  const [f, setF] = useState({ current: '', next: '' });
  const [err, setErr] = useState(null);
  const save = async (e) => {
    e.preventDefault(); setErr(null);
    try { await api.post('/auth/change-password', f); setF({ current: '', next: '' }); toast('Password changed'); } catch (ex) { setErr(ex); }
  };
  return (
    <>
      <PageHeader title="Settings" sub={`${me.organization.name} · signed in as ${me.user.email}`} />
      <div style={{ marginBottom: 16 }}><ThemePicker /></div>
      <div className="grid g2">
        <Card title="Change password">
          <form className="stack" onSubmit={save} style={{ maxWidth: 360 }}>
            {err && <ErrorState error={err} />}
            <Field label="Current password" error={err?.fields?.current}><Input type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
            <Field label="New password" error={err?.fields?.next} hint="At least 8 characters, with a letter and a number. Other signed-in browsers will be signed out."><Input type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
            <div><Button variant="primary" type="submit" disabled={!f.current || f.next.length < 8}>Update password</Button></div>
          </form>
        </Card>
        <Card title="Your access">
          <dl className="kv">
            <dt>Role</dt><dd style={{ textTransform: 'capitalize' }}>{me.user.role}</dd>
            <dt>GST accounts</dt><dd>{me.accounts.map((a) => a.trade_name || a.legal_name).join(', ') || 'None yet'}</dd>
            <dt>Modules</dt><dd>{Object.entries(me.modules).map(([m, l]) => `${m.replace('_', ' ')}${l === 'view' ? ' (view)' : ''}`).join(', ')}</dd>
          </dl>
        </Card>
      </div>
      {can('audit') && <div style={{ marginTop: 16 }}><AuditLog /></div>}
    </>
  );
}

function AuditLog() {
  const q = useQuery({ queryKey: ['audit'], queryFn: () => api.get('/audit') });
  return (
    <Card title="Audit log" sub="Last 200 changes: who changed what, and when" pad={false}>
      <QueryState q={q} empty={{ when: (d) => !d.length, node: <Empty title="No changes recorded yet" /> }}>
        {(rows) => (
          <div className="table-wrap" style={{ maxHeight: 420 }}><table className="table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>GST account</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}><td>{date(r.created_at)} <span className="muted small">{String(r.created_at).slice(11, 16)}</span></td><td>{r.user_name}</td><td style={{ textTransform: 'capitalize' }}>{r.action.replace(':', ' → ')}</td><td>{r.entity.replace('_', ' ')} #{r.entity_id}</td><td className="muted">{r.gst_account_name || '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </QueryState>
    </Card>
  );
}

function ThemePicker() {
  const [theme, set] = useState(getTheme());
  const pick = (id) => { setTheme(id); set(id); };
  return (
    <Card title="Appearance" sub="Pick the colours that feel easiest on your eyes. Saved on this browser.">
      <div className="theme-grid" role="radiogroup" aria-label="Colour theme">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className={`theme-opt ${theme === t.id ? 'on' : ''}`} onClick={() => pick(t.id)}>
            <div className="theme-swatch" style={{ background: t.swatch.bg }}>
              <div style={{ background: t.swatch.side }} />
              <div>
                <i style={{ background: t.swatch.card, height: 18, border: `1px solid ${t.swatch.b}` }} />
                <i style={{ background: t.swatch.a, width: '55%' }} />
                <i style={{ background: t.swatch.b, width: '80%' }} />
              </div>
            </div>
            <div><strong>{t.name}</strong><div className="small muted">{t.sub}</div></div>
          </button>
        ))}
      </div>
    </Card>
  );
}
