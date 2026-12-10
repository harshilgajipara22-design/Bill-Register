// Creates the first organization and owner from the command line (alternative to the sign-up screen).
//   npm run create-owner -- "Shrastha Group" "Your Name" you@example.com 'a-strong-password'
import bcrypt from 'bcryptjs';
import { withTransaction, pool } from '../db.js';

const [org, name, email, password] = process.argv.slice(2);
if (!org || !name || !email || !password || password.length < 8) {
  console.error('Usage: npm run create-owner -- "<organization>" "<name>" <email> <password (8+ chars)>');
  process.exit(1);
}
const hash = await bcrypt.hash(password, 12);
await withTransaction(async (q) => {
  const o = await q('INSERT INTO organizations (name) VALUES (?)', [org]);
  await q(`INSERT INTO users (organization_id, name, email, password_hash, role) VALUES (?,?,?,?, 'owner')`, [o.insertId, name, email.toLowerCase(), hash]);
});
console.log(`Owner ${email} created for ${org}`);
await pool.end();
