import { createApp } from './app.js';
import { config } from './config.js';
import { startJobs } from './jobs/reminders.js';

createApp().listen(config.port, () => {
  console.log(`Bill Register Pro API on http://localhost:${config.port}`);
  if (process.env.DISABLE_JOBS !== 'true') startJobs();
});
