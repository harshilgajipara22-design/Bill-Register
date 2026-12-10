import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { Button, Field, Input, ErrorState } from '../components/ui';

export default function Login() {
  const { login } = useApp();
  const [mode, setMode] = useState('login');
  const [status, setStatus] = useState(null);
  const [f, setF] = useState({ email: '', password: '', name: '', organization: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/auth/setup-status').then((s) => { setStatus(s); if (s.needsSetup) setMode('register'); }).catch(() => setStatus({})); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const r = mode === 'login' ? await api.post('/auth/login', { email: f.email, password: f.password }) : await api.post('/auth/register', f);
      login(r.token);
    } catch (ex) { setErr(ex); } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">S</div>
          <div><div className="brand-name">Shrastha</div><div className="brand-sub">BILL REGISTER PRO</div></div>
        </div>
        <div>
          <h1 className="page-title" style={{ fontSize: 22 }}>{mode === 'login' ? 'Sign in' : status?.needsSetup ? 'Set up your workspace' : 'Create an account'}</h1>
          <div className="page-sub">{mode === 'login' ? 'Manage every GST account from one place.' : 'You will be the owner and can add GST accounts and team members next.'}</div>
        </div>
        {err && <ErrorState error={err} />}
        {mode === 'register' && (
          <>
            <Field label="Business group name" error={err?.fields?.organization}><Input required value={f.organization} onChange={set('organization')} placeholder="Shrastha Group" /></Field>
            <Field label="Your name" error={err?.fields?.name}><Input required value={f.name} onChange={set('name')} /></Field>
          </>
        )}
        <Field label="Email" error={err?.fields?.email}><Input required type="email" autoComplete="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Password" error={err?.fields?.password} hint={mode === 'register' ? 'At least 8 characters, with a letter and a number' : undefined}>
          <Input required type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={f.password} onChange={set('password')} />
        </Field>
        <Button variant="primary" type="submit" disabled={busy} style={{ height: 42 }}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create workspace'}</Button>
        {status?.signupOpen && !status?.needsSetup && (
          <button type="button" className="btn btn-ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(null); }}>
            {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
          </button>
        )}
      </form>
    </div>
  );
}
