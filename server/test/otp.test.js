import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetDb, registerOwner, api, pool, query, request, app, PASSWORD } from './helpers.js';

const { testOutbox } = await import('../src/services/mailer.js');

const signIn = (email = 'owner@test.local', password = PASSWORD) => request(app).post('/api/auth/login').send({ email, password });
const verify = (challenge, code) => request(app).post('/api/auth/login/verify').send({ challenge, code });
const resend = (challenge) => request(app).post('/api/auth/login/resend').send({ challenge });
const lastCode = () => /code is: (\d{6})/.exec(testOutbox.at(-1).text)[1];
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

before(async () => { await resetDb(); await registerOwner(); process.env.LOGIN_OTP = 'on'; });
beforeEach(async () => { testOutbox.length = 0; await query('UPDATE users SET failed_logins = 0, locked_until = NULL'); });
after(async () => { delete process.env.LOGIN_OTP; await pool.end(); });

test('right password alone does not sign in; it emails a 6-digit code', async () => {
  const r = await signIn();
  assert.equal(r.status, 200);
  assert.equal(r.body.otpRequired, true);
  assert.equal(r.body.token, undefined, 'no token before the code');
  assert.equal(r.headers['set-cookie'], undefined, 'no session cookie before the code');
  assert.match(r.body.email, /^ow\*+@test\.local$/);
  assert.equal(testOutbox.length, 1);
  assert.equal(testOutbox[0].to, 'owner@test.local');
  assert.match(lastCode(), /^\d{6}$/);
});

test('the right code signs in, and works only once', async () => {
  const { challenge } = (await signIn()).body;
  const code = lastCode();
  const ok = await verify(challenge, code);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.ok((ok.headers['set-cookie'] || []).some((c) => c.startsWith('brp_session=')));
  assert.equal((await api(ok.body.token).get('/auth/me')).status, 200);
  assert.equal((await verify(challenge, code)).status, 401, 'code cannot be reused');
});

test('wrong password sends no email', async () => {
  assert.equal((await signIn('owner@test.local', 'Wrong-pass-1')).status, 401);
  assert.equal(testOutbox.length, 0);
});

test('wrong codes count down and then end the attempt; codes are not stored in plain text', async () => {
  const { challenge } = (await signIn()).body;
  const code = lastCode();
  const rows = await query('SELECT code_hash FROM login_otps ORDER BY id DESC LIMIT 1');
  assert.notEqual(rows[0].code_hash, code);
  const w1 = await verify(challenge, wrong(code));
  assert.equal(w1.status, 400);
  assert.match(w1.body.error, /4 attempts left/);
  await verify(challenge, wrong(code));
  await verify(challenge, wrong(code));
  await verify(challenge, wrong(code));
  const w5 = await verify(challenge, wrong(code));
  assert.equal(w5.status, 423, 'five wrong attempts lock the account');
  assert.equal((await verify(challenge, code)).status, 401, 'old code dead after the limit');
});

test('expired codes are refused', async () => {
  const { challenge } = (await signIn()).body;
  await query('UPDATE login_otps SET expires_at = DATE_SUB(NOW(), INTERVAL 1 SECOND)');
  assert.equal((await verify(challenge, lastCode())).status, 401);
});

test('a new sign-in cancels the previous code', async () => {
  const first = (await signIn()).body.challenge;
  const firstCode = lastCode();
  await signIn();
  assert.equal((await verify(first, firstCode)).status, 401);
});

test('resend waits 60 seconds, then sends a new code that replaces the old one', async () => {
  const { challenge } = (await signIn()).body;
  const old = lastCode();
  const early = await resend(challenge);
  assert.equal(early.status, 429);
  await query('UPDATE login_otps SET last_sent_at = DATE_SUB(NOW(), INTERVAL 2 MINUTE)');
  assert.equal((await resend(challenge)).status, 200);
  assert.equal(testOutbox.length, 2);
  const fresh = lastCode();
  if (fresh !== old) assert.equal((await verify(challenge, old)).status, 400, 'old code no longer works');
  assert.equal((await verify(challenge, fresh)).status, 200);
});

test('LOGIN_OTP=off signs in with the password only', async () => {
  process.env.LOGIN_OTP = 'off';
  try {
    const r = await signIn();
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.equal(testOutbox.length, 0);
  } finally { process.env.LOGIN_OTP = 'on'; }
});

test('code steps are in the audit log', async () => {
  const { challenge } = (await signIn()).body;
  const ok = await verify(challenge, lastCode());
  const actions = new Set((await api(ok.body.token).get('/audit?entity=auth')).body.map((r) => r.action));
  for (const a of ['otp:sent', 'otp:failed', 'login']) assert.ok(actions.has(a), `audit has ${a}`);
});
