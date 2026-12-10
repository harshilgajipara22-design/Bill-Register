import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { requireAuth } from './middleware/auth.js';
import { gstScope } from './middleware/gstScope.js';
import { HttpError } from './lib/errors.js';
import authRoutes from './routes/auth.js';
import gstAccountRoutes from './routes/gstAccounts.js';
import partyRoutes from './routes/parties.js';
import billRoutes from './routes/bills.js';
import paymentRoutes from './routes/payments.js';
import ledgerRoutes from './routes/ledger.js';
import dashboardRoutes from './routes/dashboard.js';
import cashflowRoutes from './routes/cashflow.js';
import reportRoutes from './routes/reports.js';
import uploadRoutes from './routes/uploads.js';
import teamRoutes from './routes/team.js';
import notificationRoutes, { auditRouter } from './routes/notifications.js';

export const createApp = () => {
  const app = express();
  // Only trust X-Forwarded-For from known proxies, so nobody can fake their IP to
  // dodge the rate limits. Locally that is the Vite dev proxy on this machine; on
  // Hostinger it is their web server in front of the app (TRUST_PROXY in .env).
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  // In production the page and the API share one address, so no CORS is needed;
  // CLIENT_ORIGIN is only set when the frontend lives on a different address.
  if (config.clientOrigin) app.use(cors({ origin: config.clientOrigin, credentials: false, exposedHeaders: ['Content-Disposition'] }));
  app.use(express.json({ limit: '1mb' }));
  // A repeated query parameter (?type=a&type=b) arrives as an array; keep only the last
  // value so every route can treat query values as plain strings.
  app.use((req, _res, next) => {
    const flat = {};
    for (const [k, v] of Object.entries(req.query || {})) flat[k] = Array.isArray(v) ? String(v[v.length - 1]) : typeof v === 'object' && v !== null ? '' : v;
    Object.defineProperty(req, 'query', { value: flat, writable: true, configurable: true, enumerable: true });
    next();
  });
  // Financial data should never be kept in a browser or proxy cache.
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // A generous overall limit per IP that only stops runaway scripts.
  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: process.env.NODE_ENV === 'test' ? 100000 : 600, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down and try again in a minute.' } }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRoutes);

  // Everything below needs a signed-in user and a resolved GST scope.
  const api = express.Router();
  api.use(requireAuth, gstScope);
  api.use('/gst-accounts', gstAccountRoutes);
  api.use('/parties', partyRoutes);
  api.use('/bills', billRoutes);
  api.use('/payments', paymentRoutes);
  api.use('/ledger', ledgerRoutes);
  api.use('/dashboard', dashboardRoutes);
  api.use('/cashflow', cashflowRoutes);
  api.use('/reports', reportRoutes);
  api.use('/uploads', uploadRoutes);
  api.use('/team', teamRoutes);
  api.use('/notifications', notificationRoutes);
  api.use('/audit', auditRouter);
  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // In production the built React app is served from the same server.
  const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, fields: err.details });
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: `File is larger than ${config.maxUploadMb} MB` });
    if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This record already exists' });
    if (err?.code === 'ER_ROW_IS_REFERENCED_2' || err?.code === 'ER_NO_REFERENCED_ROW_2') return res.status(409).json({ error: 'This change would break a link between records, so it was not saved' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error(`[${req.method} ${req.originalUrl}]`, err);
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });
  return app;
};
