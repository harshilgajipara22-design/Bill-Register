import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Read server/.env wherever the app is started from (server/ locally, the project
// root on Hostinger). Variables already set, such as hPanel's, always win.
dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env'), quiet: true });

const required = (name, fallback) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing environment variable ${name}`);
  return v;
};

const env = process.env.NODE_ENV || 'development';
if ((process.env.JWT_SECRET || '').length < 32 || /change-me/.test(process.env.JWT_SECRET || '')) {
  throw new Error('JWT_SECRET must be a random string of at least 32 characters (see .env.example)');
}

export const config = {
  env,
  port: Number(process.env.PORT || 4000),
  // Empty in production (same address for page and API), the Vite address in development.
  clientOrigin: process.env.CLIENT_ORIGIN ?? (env === 'production' ? '' : 'http://localhost:5173'),
  // A number = how many proxies to trust, true/false, or a list of addresses/ranges.
  trustProxy: (() => {
    const v = (process.env.TRUST_PROXY || 'loopback').trim();
    if (/^\d+$/.test(v)) return Number(v);
    if (v === 'true' || v === 'false') return v === 'true';
    return v;
  })(),
  db: {
    host: required('DB_HOST', '127.0.0.1'),
    port: Number(process.env.DB_PORT || 3306),
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    database: required('DB_NAME'),
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
  },
  jwtSecret: required('JWT_SECRET'),
  // Short-lived access token (kept only in browser memory) plus a long-lived,
  // httpOnly refresh cookie backed by a row in user_sessions.
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  sessionIdleDays: Number(process.env.SESSION_IDLE_DAYS || 15),
  sessionMaxDays: Number(process.env.SESSION_MAX_DAYS || 15),
  maxFailedLogins: Number(process.env.MAX_FAILED_LOGINS || 5),
  lockoutMinutes: Number(process.env.LOCKOUT_MINUTES || 15),
  cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : env === 'production',
  anthropicKey: process.env.ANTHROPIC_API_KEY || '',
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
  uploadDir: process.env.UPLOAD_DIR || './uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 10),
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.SMTP_FROM || '',
  },
};
