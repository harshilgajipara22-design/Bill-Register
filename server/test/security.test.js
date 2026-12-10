import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { resetDb, registerOwner, api, makeGstin, pool, query, request, app, PASSWORD } from './helpers.js';

let owner; let A; let B;
const H = { 'X-Requested-With': 'BillRegister' };

const signIn = (email, password = PASSWORD) => request(app).post('/api/auth/login').send({ email, password });
const cookieOf = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith('brp_session='));
const refresh = (cookie) => request(app).post('/api/auth/refresh').set(H).set('Cookie', cookie ? cookie.split(';')[0] : '');

before(async () => {
  await resetDb();
  owner = await registerOwner();
  A = (await api(owner).post('/gst-accounts', { gstin: makeGstin('24', 'AAACS1111A'), legal_name: 'Alpha', state_code: '24' })).body;
  B = (await api(owner).post('/gst-accounts', { gstin: makeGstin('27', 'AAACS2222B'), legal_name: 'Beta', state_code: '27' })).body;
  const r = await api(owner).post('/team', { name: 'Staff', email: 'staff@test.local', role: 'staff', password: PASSWORD, access: [{ gst_account_id: A.id, can_edit: true }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
after(async () => { await pool.end(); });

test('login sets an httpOnly, SameSite=Strict session cookie scoped to /api/auth', async () => {
  const r = await signIn('owner@test.local');
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  const c = cookieOf(r);
  assert.ok(c, 'session cookie set');
  assert.match(c, /HttpOnly/i);
  assert.match(c, /SameSite=Strict/i);
  assert.match(c, /Path=\/api\/auth/i);
  const payload = jwt.decode(r.body.token);
  assert.ok(payload.sid, 'access token carries the session id');
  assert.ok(payload.exp - payload.iat <= 15 * 60, 'access token is short-lived');
});

test('refresh needs the cookie and the app header, and gives a working token', async () => {
  const c = cookieOf(await signIn('owner@test.local'));
  const noHeader = await request(app).post('/api/auth/refresh').set('Cookie', c.split(';')[0]);
  assert.equal(noHeader.status, 403);
  const noCookie = await refresh(null);
  assert.equal(noCookie.status, 401);
  const ok = await refresh(c);
  assert.equal(ok.status, 200);
  assert.equal((await api(ok.body.token).get('/auth/me')).status, 200);
});

test('logout ends the session: the access token and the cookie stop working', async () => {
  const r = await signIn('owner@test.local');
  const c = cookieOf(r);
  assert.equal((await api(r.body.token).get('/auth/me')).status, 200);
  const out = await request(app).post('/api/auth/logout').set(H).set('Cookie', c.split(';')[0]);
  assert.equal(out.status, 200);
  assert.equal((await api(r.body.token).get('/auth/me')).status, 401);
  assert.equal((await refresh(c)).status, 401);
});

test('tokens that are forged, unsigned or from before the upgrade are refused', async () => {
  const [u] = await query('SELECT id, organization_id FROM users WHERE email = ?', ['owner@test.local']);
  const noSid = jwt.sign({ sub: u.id, org: u.organization_id }, process.env.JWT_SECRET, { expiresIn: '12h' });
  assert.equal((await api(noSid).get('/auth/me')).status, 401);
  const wrongKey = jwt.sign({ sub: u.id, sid: 1 }, 'x'.repeat(40), { issuer: 'billpro', audience: 'billpro-api' });
  assert.equal((await api(wrongKey).get('/auth/me')).status, 401);
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: u.id, sid: 1 })).toString('base64url')}.`;
  assert.equal((await api(none).get('/auth/me')).status, 401);
});

test('unknown email and wrong password give the same answer', async () => {
  const a = await signIn('nobody@test.local', 'Whatever-123');
  const b = await signIn('owner@test.local', 'Wrong-pass-123');
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.body.error, b.body.error);
});

test('5 wrong passwords lock the account; an admin password reset unlocks it', async () => {
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL');
  for (let i = 0; i < 5; i++) assert.equal((await signIn('staff@test.local', `Wrong-pass-${i}`)).status, 401);
  const locked = await signIn('staff@test.local');
  assert.equal(locked.status, 423, 'correct password is refused while locked');
  assert.match(locked.body.error, /locked/i);
  const team = (await api(owner).get('/team')).body;
  const staff = team.find((u) => u.email === 'staff@test.local');
  assert.equal(Number(staff.locked), 1, 'team list shows the lock');
  const reset = await api(owner).put(`/team/${staff.id}`, { name: 'Staff', email: 'staff@test.local', role: 'staff', password: 'New-staff-pass-1', access: [{ gst_account_id: A.id, can_edit: true }] });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal((await signIn('staff@test.local', 'New-staff-pass-1')).status, 200);
  await api(owner).put(`/team/${staff.id}`, { name: 'Staff', email: 'staff@test.local', role: 'staff', password: PASSWORD, access: [{ gst_account_id: A.id, can_edit: true }] });
});

test('weak passwords are refused for sign-up, team members and password change', async () => {
  for (const pw of ['short1', 'allletters', '12345678', 'password123', 'a1'.repeat(40)]) {
    const r = await api(owner).post('/team', { name: 'Weak', email: 'weak@test.local', role: 'staff', password: pw, access: [] });
    assert.equal(r.status, 400, `${pw} should be refused`);
  }
  const cp = await api(owner).post('/auth/change-password', { current: PASSWORD, next: 'abcdefgh' });
  assert.equal(cp.status, 400);
});

test('changing password signs out other browsers but keeps this one', async () => {
  const one = await signIn('owner@test.local');
  const two = await signIn('owner@test.local');
  const cp = await api(two.body.token).post('/auth/change-password', { current: PASSWORD, next: 'Another-pass-77' });
  assert.equal(cp.status, 200, JSON.stringify(cp.body));
  assert.equal((await api(one.body.token).get('/auth/me')).status, 401, 'other browser signed out');
  assert.equal((await refresh(cookieOf(one))).status, 401);
  assert.equal((await api(two.body.token).get('/auth/me')).status, 200, 'this browser stays signed in');
  const back = await api(two.body.token).post('/auth/change-password', { current: 'Another-pass-77', next: PASSWORD });
  assert.equal(back.status, 200);
  owner = two.body.token;
});

test('disabling a user ends their sessions at once', async () => {
  const s = await signIn('staff@test.local');
  assert.equal(s.status, 200);
  const staff = (await api(owner).get('/team')).body.find((u) => u.email === 'staff@test.local');
  assert.equal((await api(owner).post(`/team/${staff.id}/status`, { status: 'disabled' })).status, 200);
  assert.equal((await api(s.body.token).get('/auth/me')).status, 401);
  assert.equal((await refresh(cookieOf(s))).status, 401);
  assert.equal((await signIn('staff@test.local')).status, 401);
  assert.equal((await api(owner).post(`/team/${staff.id}/status`, { status: 'active' })).status, 200);
});

test('staff cannot open an archived GST account or manage the team', async () => {
  const C = (await api(owner).post('/gst-accounts', { gstin: makeGstin('29', 'AAACS3333C'), legal_name: 'Gamma', state_code: '29' })).body;
  assert.equal((await api(owner).post(`/gst-accounts/${C.id}/status`, { status: 'archived' })).status, 200);
  const staff = (await signIn('staff@test.local')).body.token;
  assert.equal((await api(staff).get(`/gst-accounts/${C.id}`)).status, 403);
  assert.equal((await api(staff).get(`/gst-accounts/${B.id}`)).status, 403);
  assert.equal((await api(owner).get(`/gst-accounts/${C.id}`)).status, 200);
  assert.equal((await api(staff).get('/team')).status, 403);
  assert.equal((await api(staff).get('/audit')).status, 403);
  assert.equal((await api(staff, B.id).get('/bills')).status, 403);
});

test('sign-ins, failures and lockouts are written to the audit log', async () => {
  const rows = (await api(owner).get('/audit?entity=auth')).body;
  const actions = new Set(rows.map((r) => r.action));
  for (const a of ['login', 'login:failed', 'login:lockout', 'logout', 'password:change']) assert.ok(actions.has(a), `audit has ${a}`);
});

test('odd query strings are handled without a server error', async () => {
  const r = await api(owner).get('/bills?type=sale&type=purchase&status=paid&status=unpaid');
  assert.equal(r.status, 200);
  const a = await api(owner).get('/audit?entity=auth&entity=bill');
  assert.equal(a.status, 200);
});

test('API responses are not cached and carry security headers', async () => {
  const r = await api(owner).get('/auth/me');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['x-powered-by'], undefined);
});
