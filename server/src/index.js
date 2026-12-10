import { createApp } from './app.js';
import { config } from './config.js';
import { startJobs } from './jobs/reminders.js';
import { runMigrations } from './migrate.js';

// On a host without a terminal (Hostinger), new database changes are applied at
// start-up. Each migration runs once and is recorded in schema_migrations.
if (process.env.MIGRATE_ON_START === 'true') {
  try {
    await runMigrations('up');
  } catch (e) {
    console.error('[migrate] could not update the database:', e.message);
    process.exit(1);
  }
}

createApp().listen(config.port, () => {
  console.log(`Bill Register Pro (${config.env}) on port ${config.port}`);
  if (process.env.DISABLE_JOBS !== 'true') startJobs();
});
