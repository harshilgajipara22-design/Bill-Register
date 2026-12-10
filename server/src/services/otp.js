import crypto from 'node:crypto';
import { config } from '../config.js';
import { mailConfigured } from './mailer.js';

export const OTP_MINUTES = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_SENDS = 5;
export const OTP_RESEND_SECONDS = 60;

/** LOGIN_OTP=on | off | auto (default). "auto" turns the email code on as soon as email is set up,
 *  so the app never locks everyone out before Gmail is configured. Read on every call so tests can switch it. */
export const otpEnabled = () => {
  const mode = (process.env.LOGIN_OTP || 'auto').toLowerCase();
  if (mode === 'off') return false;
  if (mode === 'on') return true;
  return process.env.NODE_ENV !== 'test' && mailConfigured();
};

export const newChallenge = () => crypto.randomBytes(32).toString('base64url');
export const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
// Keyed with the server secret, so a copy of the database alone cannot be used to guess codes.
export const codeHash = (challenge, code) => crypto.createHmac('sha256', config.jwtSecret).update(`${challenge}:${code}`).digest('hex');
export const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const maskEmail = (email) => {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(name.length - 2, 3))}@${domain}`;
};

export const otpMail = (code, ip) => ({
  subject: `${code} is your Bill Register sign-in code`,
  text: `Your Bill Register sign-in code is: ${code}\n\nIt expires in ${OTP_MINUTES} minutes. Do not share it with anyone.\n\nIf you did not try to sign in${ip ? ` (request from ${ip})` : ''}, someone may know your password. Change it in Settings.`,
});
