// Simple, explicit migration runner.
//   node src/migrate.js up      apply every pending NNN_name.up.sql in order
//   node src/migrate.js down    roll back the most recent migration only
//   node src/migrate.js status  list applied and pending migrations
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from './config.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export const runMigrations = async (direction = 'up', dbName = config.db.database, log = console.log) => {
  const conn = await mysql.createConnection({ ...config.db, database: dbName, multipleStatements: true });
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    const [rows] = await conn.query('SELECT name FROM schema_migrations ORDER BY name');
    const applied = new Set(rows.map((r) => r.name));
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.up.sql')).map((f) => f.replace('.up.sql', '')).sort();

    if (direction === 'status') {
      for (const m of all) log(`${applied.has(m) ? 'applied ' : 'pending '} ${m}`);
      return;
    }
    if (direction === 'up') {
      for (const m of all.filter((x) => !applied.has(x))) {
        log(`Applying ${m}`);
        // MySQL DDL auto-commits, so each file is written to be safe to re-run after a fix.
        await conn.query(fs.readFileSync(path.join(dir, `${m}.up.sql`), 'utf8'));
        await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [m]);
      }
      log('Database is up to date');
    } else if (direction === 'down') {
      const last = [...applied].sort().pop();
      if (!last) return log('Nothing to roll back');
      log(`Rolling back ${last}`);
      await conn.query(fs.readFileSync(path.join(dir, `${last}.down.sql`), 'utf8'));
      await conn.query('DELETE FROM schema_migrations WHERE name = ?', [last]);
    }
  } finally {
    await conn.end();
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runMigrations(process.argv[2] || 'up').catch((e) => { console.error(e.message); process.exit(1); });
}
