// Test harness: runs against a separate database (DB_NAME_TEST, default billpro_test),
// rebuilt from the migrations before each test file. Never point this at production.
process.env.DB_NAME = process.env.DB_NAME_TEST || 'billpro_test';
process.env.DISABLE_JOBS = 'true';
process.env.NODE_ENV = 'test';
process.env.ANTHROPIC_API_KEY = '';

export const PASSWORD = 'Test-pass-2026';

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { runMigrations } = await import('../src/migrate.js');
const { pool, query } = await import('../src/db.js');

if (!process.env.DB_NAME.includes('test')) throw new Error('Refusing to run tests against a non-test database');

export const app = createApp();
export { request };
export { query, pool };

export const resetDb = async () => {
  await query('SET FOREIGN_KEY_CHECKS = 0');
  const tables = await query(`SELECT table_name AS t, table_type AS k FROM information_schema.tables WHERE table_schema = ?`, [process.env.DB_NAME]);
  for (const { t, k } of tables) await query(k === 'VIEW' ? `DROP VIEW \`${t}\`` : `DROP TABLE \`${t}\``);
  await query('SET FOREIGN_KEY_CHECKS = 1');
  await runMigrations('up', process.env.DB_NAME, () => {});
};

const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const makeGstin = (state, pan) => {
  const base = `${state}${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = CH.indexOf(base[i]) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36); }
  return base + CH[(36 - (sum % 36)) % 36];
};

export const api = (token, gst = 'all') => ({
  get: (u) => request(app).get(`/api${u}`).set('Authorization', `Bearer ${token}`).set('X-GST-Account', String(gst)),
  post: (u, b) => request(app).post(`/api${u}`).set('Authorization', `Bearer ${token}`).set('X-GST-Account', String(gst)).send(b),
  put: (u, b) => request(app).put(`/api${u}`).set('Authorization', `Bearer ${token}`).set('X-GST-Account', String(gst)).send(b),
  del: (u, b) => request(app).delete(`/api${u}`).set('Authorization', `Bearer ${token}`).set('X-GST-Account', String(gst)).send(b || {}),
});

export const registerOwner = async (email = 'owner@test.local') => {
  const r = await request(app).post('/api/auth/register').send({ organization: 'Test Group', name: 'Owner', email, password: PASSWORD });
  if (r.status !== 201) throw new Error(`register failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.token;
};

export const login = async (email, password = PASSWORD) => (await request(app).post('/api/auth/login').send({ email, password })).body.token;

export const today = (offsetDays = 0) => {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};
