import nodemailer from 'nodemailer';
import { config } from '../config.js';

// Tests read sent mail from here instead of talking to a real server.
export const testOutbox = [];

let transport = null;
const getTransport = () => {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
    });
  }
  return transport;
};

export const mailConfigured = () => !!(config.smtp.host && config.smtp.from);

export const sendMail = async ({ to, subject, text }) => {
  if (process.env.NODE_ENV === 'test') { testOutbox.push({ to, subject, text }); return; }
  if (!mailConfigured()) throw new Error('Email is not set up (SMTP_HOST / SMTP_FROM)');
  await getTransport().sendMail({ from: config.smtp.from, to, subject, text });
};
