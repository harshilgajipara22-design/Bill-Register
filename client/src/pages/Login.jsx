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
      if (r.otpRequired) { setOtp({ challenge: r.challenge, email: r.email, code: '' }); setResendIn(r.resendAfterSeconds || 60); return; }
      login(r.token);
    } catch (ex) { setErr(ex); } finally { setBusy(false); }
  };

  // Second step: the 6-digit code emailed after a correct password.
  const [otp, setOtp] = useState(null);
  const [resendIn, setResendIn] = useState(0);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const backToLogin = () => { setOtp(null); setErr(null); setNote(''); setF((x) => ({ ...x, password: '' })); };

  const verify = async (e) => {
    e.preventDefault(); setErr(null); setNote(''); setBusy(true);
    try {
      const r = await api.post('/auth/login/verify', { challenge: otp.challenge, code: otp.code });
      login(r.token);
    } catch (ex) {
      // Expired, used up or locked: the code can no longer work, so start again.
      if (ex.status === 401 || ex.status === 423) { setOtp(null); setF((x) => ({ ...x, password: '' })); }
      else setOtp((o) => ({ ...o, code: '' }));
      setErr(ex);
    } finally { setBusy(false); }
  };

  const resend = async () => {
    setErr(null); setNote('');
    try {
      const r = await api.post('/auth/login/resend', { challenge: otp.challenge });
      setResendIn(r.resendAfterSeconds || 60); setOtp((o) => ({ ...o, code: '' })); setNote('A new code has been sent.');
    } catch (ex) { setErr(ex); }
  };

  if (otp) {
    return (
      <div className="auth-wrap">
        <form className="card auth-card stack" onSubmit={verify}>
          <div className="brand" style={{ padding: 0 }}>
            <div className="brand-mark">S</div>
            <div><div className="brand-name">Shrastha</div><div className="brand-sub">BILL REGISTER PRO</div></div>
          </div>
          <div>
            <h1 className="page-title" style={{ fontSize: 22 }}>Check your email</h1>
            <div className="page-sub">We sent a 6-digit code to <b>{otp.email}</b>. It expires in 5 minutes.</div>
          </div>
          {err && <ErrorState error={err} />}
          {note && <div className="page-sub" role="status">{note}</div>}
          <Field label="Sign-in code" error={err?.fields?.code}>
            <Input required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"
              placeholder="123456" value={otp.code} style={{ letterSpacing: 6, fontSize: 20, textAlign: 'center' }}
              onChange={(e) => setOtp({ ...otp, code: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
          </Field>
          <Button variant="primary" type="submit" disabled={busy || otp.code.length !== 6} style={{ height: 42 }}>{busy ? 'Please wait…' : 'Verify and sign in'}</Button>
          <button type="button" className="btn btn-ghost" disabled={resendIn > 0} onClick={resend}>
            {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={backToLogin}>Use a different account</button>
          <div className="page-sub" style={{ fontSize: 12 }}>No email? Check the Spam folder.</div>
        </form>
      </div>
    );
  }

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
